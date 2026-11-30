/* PTA 键盘输入模拟 —— 页面脚本
 *
 * 把一段代码按真人的打字节奏逐字符敲进 PTA 的编辑器。
 * 页面拿到的每个字符都是 isTrusted === true 的真实键盘事件，
 * 全程不产生 paste / insertFromPaste，也不碰剪贴板。
 */

(function () {
  'use strict';

  /* lang.js 必须先加载（manifest 里排在 content.js 前面）。
     丢了它就等于没有语言规格，早点停下比后面满屏 undefined 好。 */
  if (!window.PTA_LANG) {
    console.error('[pta-typer] lang.js 没加载：请确认扩展目录里有 lang.js，且 manifest 的 content_scripts 先加载它');
    return;
  }

  const VERSION = '1.5.0';
  const HOST_ID = 'pta-typer-host';

  /* Chrome / Edge / Brave / Opera / 360 用的是 chrome.*；Firefox 两套都有。
     统一成一个入口，别让某个浏览器缺 API 时整个脚本炸掉。 */
  const EXT = (typeof chrome !== 'undefined' && chrome && chrome.runtime)
    ? chrome
    : ((typeof browser !== 'undefined' && browser) ? browser : chrome);

  const S = {
    running: false,
    stopFlag: false,
    speed: 1,
    lastText: '',
    typed: 0,
    total: 0,
    compat: false,      // 没有 chrome.debugger 时走页面内输入
    browserName: '',
    aiReqId: '',
    aiBusy: false
  };

  /* ---------- 小工具 ---------- */

  const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
  const rand = (a, b) => a + Math.random() * (b - a);

  /* Key 只以掩码形式出现在日志和调试接口里 */
  function maskKey(k) {
    const s = String(k || '');
    if (!s) return '';
    if (s.length <= 8) return '****';
    return s.slice(0, 3) + '****' + s.slice(-4);
  }

  /* 发消息给后台。必须有超时：
     扩展刚重载、或 debugger 会话被浏览器掐掉时，
     Chrome 的回调可能永远不来，整个输入流程就会无声地卡死。 */
  function send(msg, timeoutMs) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(v);
      };
      const timer = setTimeout(
        () => finish({ ok: false, error: '后台 ' + Math.round((timeoutMs || 8000) / 1000) + ' 秒没响应（扩展可能刚重载过，刷新页面再试）' }),
        timeoutMs || 8000
      );
      try {
        EXT.runtime.sendMessage(msg, (res) => {
          const err = EXT.runtime.lastError;
          if (err) finish({ ok: false, error: err.message });
          else finish(res || { ok: false, error: '没有响应' });
        });
      } catch (e) {
        finish({ ok: false, error: String(e && e.message || e) });
      }
    });
  }

  /* 发一次按键，失败就重发。
     长代码要打几分钟，中间浏览器随时可能把调试连接掐掉一次
     （MV3 的后台脚本空转会被回收）。只要重发就能接上，
     不重发的话整段输入就在那个字数上停住 —— 这正是
     「600 字打到 400 字就不动了」最常见的成因。 */
  async function keyOk(msg, tries) {
    /* 兼容模式：这个浏览器没有 chrome.debugger（Firefox / Safari 等），
       只能在页面里合成事件。isTrusted 是 false，但至少能跑完流程。 */
    if (S.compat) return compatKey(msg);

    msg.type = 'PTA_KEY';
    msg.sentAt = Date.now();
    const n = tries || 3;
    let last = null;
    for (let i = 0; i < n; i++) {
      last = await send(msg, 6000);
      if (last && last.ok !== false) return last;
      if (i < n - 1) await sleep(180 + i * 220);
    }
    return last || { ok: false, error: '按键发不出去' };
  }

  /* ---------- 兼容输入通道（无 CDP 时） ---------- */

  /* 优先 execCommand('insertText')：CodeMirror / Monaco / Ace 都监听它，
     比自己改 value 更接近原生输入。不行再退到直接改 value + 派发 input。 */
  function compatInsert(target, text) {
    if (!target || !text) return false;
    try {
      if (document.execCommand && document.execCommand('insertText', false, text)) return true;
    } catch (_) {}
    if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') {
      const start = typeof target.selectionStart === 'number' ? target.selectionStart : (target.value || '').length;
      const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : start;
      target.value = (target.value || '').slice(0, start) + text + (target.value || '').slice(end);
      target.selectionStart = target.selectionEnd = start + text.length;
      try {
        target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      } catch (_) {
        target.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return true;
    }
    if (target.isContentEditable) {
      target.textContent = (target.textContent || '') + text;
      try {
        target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      } catch (_) {
        target.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return true;
    }
    return false;
  }

  /* 兼容模式下的导航/删除：只能对 textarea 的 selectionStart 做文章 */
  function compatNav(t, key, times) {
    const n = Math.max(1, times | 0);
    if (!t || (t.tagName !== 'TEXTAREA' && t.tagName !== 'INPUT')) return;
    for (let i = 0; i < n; i++) {
      const v = t.value || '';
      let s = typeof t.selectionStart === 'number' ? t.selectionStart : v.length;
      let e = typeof t.selectionEnd === 'number' ? t.selectionEnd : s;
      if (key === 'Home' || key === 'CtrlHome') {
        s = e = key === 'CtrlHome' ? 0 : (v.lastIndexOf('\n', s - 1) + 1);
      } else if (key === 'End' || key === 'CtrlEnd') {
        const nl = v.indexOf('\n', s);
        s = e = key === 'CtrlEnd' ? v.length : (nl < 0 ? v.length : nl);
      } else if (key === 'ShiftEnd') {
        const nl = v.indexOf('\n', s);
        e = nl < 0 ? v.length : nl;
      } else if (key === 'ShiftHome') {
        s = v.lastIndexOf('\n', s - 1) + 1;
      } else if (key === 'ArrowLeft') {
        s = e = Math.max(0, s - 1);
      } else if (key === 'ArrowRight') {
        s = e = Math.min(v.length, s + 1);
      } else if (key === 'Delete') {
        if (s === e && s < v.length) {
          t.value = v.slice(0, s) + v.slice(s + 1);
          t.dispatchEvent(new Event('input', { bubbles: true }));
        }
        continue;
      } else if (key === 'Backspace') {
        if (s === e && s > 0) {
          t.value = v.slice(0, s - 1) + v.slice(s);
          s = e = s - 1;
          t.dispatchEvent(new Event('input', { bubbles: true }));
        }
        continue;
      }
      t.selectionStart = s;
      t.selectionEnd = e;
    }
  }

  async function compatKey(msg) {
    const t = focusTarget(findEditor());
    if (!t) return { ok: false, error: '找不到可以输入的编辑器' };
    try { t.focus(); } catch (_) {}

    if (msg.key === 'CtrlA') {
      if (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT') {
        t.selectionStart = 0;
        t.selectionEnd = (t.value || '').length;
        return { ok: true };
      }
      const range = document.createRange();
      range.selectNodeContents(t);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return { ok: true };
    }
    if (msg.key && /^(Home|End|CtrlHome|CtrlEnd|ShiftEnd|ShiftHome|ArrowLeft|ArrowRight|Delete|Backspace)$/.test(msg.key)) {
      compatNav(t, msg.key, msg.times || 1);
      return { ok: true };
    }
    if (msg.key === 'Enter') return compatInsert(t, '\n') ? { ok: true } : { ok: false, error: '插不进换行' };
    if (msg.key === 'Tab') return compatInsert(t, '\t') ? { ok: true } : { ok: false, error: '插不进 Tab' };
    if (typeof msg.text === 'string') return compatInsert(t, msg.text) ? { ok: true } : { ok: false, error: '插不进文本' };
    if (msg.ch) {
      for (const c of String(msg.ch)) {
        if (!compatInsert(t, c)) return { ok: false, error: '插不进文本' };
      }
    }
    return { ok: true };
  }

  /* ---------- 编辑器定位 ---------- */

  /* PTA 的代码区在不同版本里换过实现，这里按可能性从高到低排。
     注意 CodeMirror 的 textarea 是视觉上隐藏的（宽高 1px），
     所以不能用「可见」来筛，只能看它在不在文档里。 */
  const EDITOR_SELS = [
    '.CodeMirror textarea',
    '.CodeMirror-code',
    '.cm-editor [contenteditable="true"]',
    '.monaco-editor textarea',
    'textarea.ace_text-input',
    '.ace_content',
    'textarea.inputarea',
    'textarea'
  ];

  function findEditor() {
    for (const sel of EDITOR_SELS) {
      const list = Array.from(document.querySelectorAll(sel));
      for (const el of list) {
        if (!el.isConnected) continue;
        if (el.closest('#pta-typer-host')) continue;
        if (el.disabled) continue;
        return el;
      }
    }
    return null;
  }

  /* 真正要 focus 的元素。CodeMirror 5 的 textarea 才是事件接收方，
     外层 .CodeMirror 只是个 div。 */
  function focusTarget(el) {
    if (!el) return null;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') return el;
    if (el.isContentEditable) return el;
    const ta = el.querySelector && el.querySelector('textarea');
    if (ta) return ta;
    const cm = el.closest && el.closest('.CodeMirror');
    if (cm) {
      const t = cm.querySelector('textarea');
      if (t) return t;
    }
    return el;
  }

  /* CodeMirror 5 的实例：拿得到就能 O(1) 读行、读行数，
     长代码输入时这是「越打越慢」和「一直很快」的分水岭。 */
  function cmInstance(el) {
    try {
      const wrap = el && el.closest && el.closest('.CodeMirror');
      if (wrap && wrap.CodeMirror) return wrap.CodeMirror;
      const cmEl = document.querySelector('.CodeMirror');
      if (cmEl && cmEl.CodeMirror) return cmEl.CodeMirror;
    } catch (_) {}
    return null;
  }

  function lineCount(el) {
    const cm = cmInstance(el);
    if (cm && typeof cm.lineCount === 'function') {
      try { return cm.lineCount(); } catch (_) {}
    }
    return editorText(el).split('\n').length;
  }

  /* 读编辑器里的完整内容。CodeMirror 有实例就直接 getValue，
     那是唯一准确的方式 —— 它的 textarea 里永远只有一行。 */
  function editorText(el) {
    if (!el) return '';
    try {
      const cm = cmInstance(el);
      if (cm && typeof cm.getValue === 'function') return cm.getValue();
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') return el.value || '';
      if (el.isContentEditable) return el.innerText || '';
      const inner = el.querySelector && el.querySelector('[contenteditable="true"]');
      if (inner) return inner.innerText || '';
      return el.innerText || '';
    } catch (_) {
      return '';
    }
  }

  function describe(el) {
    if (!el) return '（没找到）';
    const bits = [`<${el.tagName.toLowerCase()}>`];
    if (el.className) bits.push('.' + String(el.className).split(/\s+/).filter(Boolean).slice(0, 2).join('.'));
    if (el.id) bits.push('#' + el.id);
    const r = el.getBoundingClientRect();
    bits.push(`${Math.round(r.width)}x${Math.round(r.height)}`);
    const wrap = el.closest && el.closest('.CodeMirror');
    if (wrap) bits.push('在 CodeMirror 里');
    return bits.join(' ');
  }

  /* ---------- 聚焦 ---------- */

  async function ensureFocus(raw) {
    const target = focusTarget(raw);
    if (!target) return false;

    for (let i = 0; i < 6; i++) {
      try {
        const r = target.getBoundingClientRect();
        const x = r.left + Math.max(1, Math.min(r.width - 1, r.width / 2));
        const y = r.top + Math.max(1, Math.min(r.height - 1, r.height / 2));
        const opt = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
        target.dispatchEvent(new MouseEvent('mousedown', opt));
        target.dispatchEvent(new MouseEvent('mouseup', opt));
        target.dispatchEvent(new MouseEvent('click', opt));
      } catch (_) {}

      try { target.focus(); } catch (_) {}

      await sleep(60 + i * 40);

      const ae = document.activeElement;
      if (ae === target || (target.contains && target.contains(ae))) return true;
    }
    return false;
  }

  /* 把焦点死死钉在编辑器上。
     dispatchEvent 造的鼠标事件不会被浏览器的焦点系统当真，
     所以这里改用 CDP 发真实指针事件点一下编辑器中心。
     打完字焦点跑到面板按钮上（就是你点「开始输入」那下留下的），
     键盘事件就会打到按钮上，输入就串行了 —— pinFocus 专治这个。 */
  async function pinFocus(raw) {
    const target = focusTarget(raw);
    if (!target) return false;

    for (let i = 0; i < 3; i++) {
      try {
        const r = target.getBoundingClientRect();
        if (r.width > 1 && r.height > 1) {
          const x = r.left + r.width / 2;
          const y = r.top + Math.min(r.height / 2, 40);
          const res = await send({ type: 'PTA_CLICK', x, y }, 5000);
          if (!res || !res.ok) {
            // CDP 不通就退回合成事件，至少试一把
            const opt = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
            target.dispatchEvent(new MouseEvent('mousedown', opt));
            target.dispatchEvent(new MouseEvent('mouseup', opt));
            target.dispatchEvent(new MouseEvent('click', opt));
          }
        }
      } catch (_) {}
      try { window.focus(); } catch (_) {}
      try { target.focus(); } catch (_) {}
      await sleep(90);

      const ae = document.activeElement;
      if (ae === target || (target.contains && target.contains(ae))) return true;
    }
    return false;
  }

  /* 焦点还在不在编辑器里。每打一批字就查一次，
     不在了说明有东西把焦点抢走了，必须重新钉住，
     否则后面的字全打到别的地方去。 */
  function focusHeld(raw) {
    const target = focusTarget(raw);
    if (!target) return false;
    const ae = document.activeElement;
    return ae === target || (target.contains && target.contains(ae));
  }

  /* ---------- 打字节奏 ---------- */

  /* 节奏设计的目标不是「快」，是「像人」：
     - 常规字符 45-110ms
     - 连续空格（缩进）加速到 25-50ms，人会顺手带过
     - 换行后停顿一下，这一下最难伪装也最值得做
     - 每 40 字符左右来一次 300-700ms 的长停，像在想下一行 */
  function charDelay(ch, state) {
    let base;

    if (ch === '\n') {
      base = rand(180, 420);
    } else if (ch === ' ') {
      base = state.spaceRun > 1 ? rand(22, 48) : rand(55, 95);
    } else if (/[(){}\[\]:,]/.test(ch)) {
      base = rand(60, 130);
    } else {
      base = rand(45, 110);
    }

    if (state.sinceBreath > 40) {
      base += rand(280, 700);
      state.sinceBreath = 0;
    }
    state.sinceBreath++;

    return base * S.speed;
  }

  /* ---------- 缩进相关 ----------
   *
   * PTA 的编辑器经常会自己动手：
   *   按回车时自动补上上一行的缩进（smartIndent），
   *   或者把行首空格吃掉。
   * 结果是「我们发的缩进 + 编辑器自己补的」叠在一起变成双倍空格，
   * 或者我们的缩进被它吃掉变成没有空格。
   *
   * 所以不能傻乎乎地照发全量空格。做法是：每行开头先看编辑器当前
   * 这一行已经有多少个前导空格，再补差值 —— 它补多了就删，补少了就加。
   */

  function indentOf(line) {
    const m = /^[ \t]*/.exec(line || '');
    return m ? m[0].length : 0;
  }

  /* 读光标所在那一行的完整文字 */
  function cursorLine(raw) {
    try {
      const cm = cmInstance(raw);
      if (cm && typeof cm.getCursor === 'function' && typeof cm.getLine === 'function') {
        const cur = cm.getCursor();
        return cm.getLine(cur.line) || '';
      }
      const t = focusTarget(raw);
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) {
        const v = t.value || '';
        const pos = typeof t.selectionStart === 'number' ? t.selectionStart : v.length;
        const before = v.slice(0, pos);
        const idx = before.lastIndexOf('\n');
        return idx < 0 ? before : before.slice(idx + 1);
      }
    } catch (_) {}
    return '';
  }

  /* 按行号读一整行。CodeMirror 有实例就精确读；否则从全文里切。
     绝不依赖隐藏 textarea 的 selectionStart —— CodeMirror 那个镜像
     只同步视口附近的内容，位置跟真实文档对不上。 */
  function lineAt(raw, i) {
    try {
      const cm = cmInstance(raw);
      if (cm && typeof cm.getLine === 'function' && typeof i === 'number') {
        const v = cm.getLine(i);
        if (typeof v === 'string') return v;
      }
    } catch (_) {}
    if (typeof i === 'number') {
      const arr = editorText(raw).replace(/\r/g, '').split('\n');
      return arr[i] == null ? '' : arr[i];
    }
    return cursorLine(raw);
  }

  /* 按一次回车，并且确认真的换行了。
     CodeMirror 在自动补全、自动补括号的时候会把 Enter 吞掉 ——
     结果就是 else: 粘到上一行末尾变成 `n //= 2  else:`。
     判据很简单：整篇的行数有没有 +1。没有就再按一次。 */
  async function pressEnter(raw) {
    const count = () => lineCount(raw);
    const before = count();
    for (let i = 0; i < 3; i++) {
      const r = await keyOk({ key: 'Enter' });
      if (r && r.ok === false) return r;
      await sleep(Math.max(150, rand(110, 240) * S.speed));
      if (count() > before) return { ok: true };
      log('  ⚠ 回车没生效（行数没变），再按一次');
    }
    return { ok: false, error: '按了三次回车都没换行' };
  }

  /* 把第 li 行整行改成 want。用于打完一行发现对不上时当场修，
     不让错误累积到后面的行。
     删的时候用 Shift+End 选中到行尾再按 Delete —— 一次删干净，
     而且不会像连按 Delete 那样把下一行并上来。
     重写同样逐字符打。整串插入会被 PTA 当成粘贴，弹「禁止复制粘贴」。 */
  async function rewriteLine(raw, li, want) {
    const cur0 = lineAt(raw, li);
    if (cur0 === want) return true;

    await keyOk({ key: 'CtrlHome' });
    await sleep(70);
    // 走到第 li 行
    for (let i = 0; i < li; i++) {
      await keyOk({ key: 'End' });
      await sleep(22);
      await keyOk({ key: 'ArrowRight' });
      await sleep(22);
    }
    // 选中整行到行尾
    await keyOk({ key: 'Home', times: 2 });
    await sleep(70);
    await keyOk({ key: 'ShiftEnd' });
    await sleep(60);
    await keyOk({ key: 'Delete' });
    await sleep(90);

    // 逐字符重打。不能用整串插入：PTA 会把「一次进来一整行」当成粘贴，
    // 弹「禁止复制粘贴」。
    const ind = indentOf(want);
    if (ind > 0) {
      await keyOk({ ch: ' '.repeat(ind) });
      await sleep(60 + ind * 12);
    }
    const body = want.slice(ind);
    for (let k = 0; k < body.length; k++) {
      if (S.stopFlag) return false;
      await keyOk({ ch: body[k] });
      await sleep(rand(10, 26));
    }
    await sleep(110);
    return lineAt(raw, li) === want;
  }

  /* 把指定行的行首缩进调整成 target 个空格。返回净补的字符数。
     传了 lineIndex 就按行号读，不传就按光标读。 */
  async function fixIndent(raw, target, lineIndex) {
    let cur = indentOf(lineAt(raw, lineIndex));
    const start = cur;
    if (cur === target) return 0;

    if (cur < target) {
      const need = target - cur;
      await keyOk({ ch: ' '.repeat(need) });
      await sleep(40 + need * 9);
    } else {
      // 编辑器补多了：回到行首，先跨过要保留的那几个空格，再把后面的删掉
      // 注意 CodeMirror 的 Home 是 smartHome：第一次跳到第一个非空白字符，
      // 再按一次才到真正的行首，所以要连按两次。
      await keyOk({ key: 'Home', times: 2 });
      await sleep(90);
      if (target > 0) {
        await keyOk({ key: 'ArrowRight', times: target });
        await sleep(35 + target * 9);
      }
      await keyOk({ key: 'Delete', times: cur - target });
      await sleep(70 + (cur - target) * 12);
    }

    cur = indentOf(lineAt(raw, lineIndex));
    // 补的空格可能和编辑器自己的自动缩进撞上，变成两倍。
    // 这里再量一次，多了就删掉多出来的那部分。
    if (cur > target) {
      await keyOk({ key: 'Home', times: 2 });
      await sleep(90);
      if (target > 0) {
        await keyOk({ key: 'ArrowRight', times: target });
        await sleep(35 + target * 9);
      }
      await keyOk({ key: 'Delete', times: cur - target });
      await sleep(80 + (cur - target) * 12);
      cur = indentOf(lineAt(raw, lineIndex));
    }
    if (cur !== target) {
      log(`  ⚠ 缩进没调过来（想要 ${target} 个空格，实际 ${cur} 个）`);
    }
    return cur - start;
  }

  /* ---------- 输入主流程 ---------- */

  /* 批量通道：一条消息打一小段。CDP 事件仍然逐个发（isTrusted 不变），
     省掉的只是「每个字符一次消息往返」——长代码能快好几倍。
     返回 done 是已经打进去的字符数，断线重连后前端据此续打。 */
  async function typeBatchLine(text, size) {
    const chunk = Math.max(4, (size | 0) || 12);
    let done = 0;
    for (let i = 0; i < text.length; i += chunk) {
      if (S.stopFlag) return { ok: false, stopped: true, done };
      const part = text.slice(i, i + chunk);
      const r = await send({ type: 'PTA_TYPE_BATCH', chars: part, delay: 5 }, 30000);
      if (!r || r.ok === false) {
        return { ok: false, error: (r && r.error) || '批量输入失败', done: done + ((r && r.done) || 0) };
      }
      done += part.length;
    }
    return { ok: true, done };
  }

  async function typeCode(raw, code) {
    const target = focusTarget(raw);
    if (!target) { log('✗ 找不到可以打字的元素'); return false; }

    const ok = await pinFocus(raw) || await ensureFocus(raw);
    if (!ok) {
      log('⚠ 点不进编辑器（focus 失败），先手动点一下代码区，再点开始');
      return false;
    }
    const sp = SPEEDS[speedIdx];
    log(`✓ 已经聚焦到编辑器，开始输入（${sp.name}${sp.batch && !S.compat ? ` · 批量 ${sp.batch} 字/条` : ' · 逐字符'}）`);

    const clean = code.replace(/\r/g, '');
    const lines = clean.split('\n');
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();

    const state = { spaceRun: 0, sinceBreath: 0 };
    let sent = 0;
    let autoIndentSeen = 0;
    let indentFixed = 0;
    let lineFixes = 0;
    let spaceFixed = 0;
    /* 进度看门狗：每隔几十个字核对一次编辑器里的真实字数。
       浏览器把调试连接掐掉之后，按键会「发出去但没人接」——
       流程不会报错，只会一直等到天荒地老，看着就像卡在某个字数不动。 */
    let lastCheck = 0;
    let lastLen = -1;
    let stuckTimes = 0;

    for (let li = 0; li < lines.length; li++) {
      if (S.stopFlag) { log(`⏹ 手动停止，已输入 ${S.typed} / ${S.total} 字`); return false; }

      const line = lines[li];
      const indent = indentOf(line);
      const body = line.slice(indent);

      // 换行
      if (li > 0) {
        const r = await pressEnter(raw);
        if (r && r.ok === false) {
          log(`✗ ${r.error || '回车发不出去'}`);
          failKey(r, sent);
          return false;
        }
        sent++;
        S.typed = sent; updateProgress();
        state.spaceRun = 0;
        state.sinceBreath++;
      }

      // 行首缩进自适应
      if (indent > 0 || li > 0) {
        const have = indentOf(lineAt(raw, li));
        if (li > 0 && have > 0) autoIndentSeen++;
        const delta = await fixIndent(raw, indent, li);
        if (delta !== 0) { indentFixed++; sent += delta; S.typed = sent; updateProgress(); }
      }

      /* 正文。极速/闪电档走批量通道：一条消息打一小段，CDP 事件照样逐个发，
         省掉的只是「每个字符一次消息往返」。标准/快速档仍逐字符，
         这样能当场发现编辑器把空格插成两个。 */
      const speedConf = SPEEDS[speedIdx];
      const useBatch = speedConf.batch > 0 && !S.compat && body.length > 0;

      if (useBatch) {
        const r = await typeBatchLine(body, speedConf.batch);
        if (!r.ok) {
          sent += r.done || 0;
          S.typed = sent; updateProgress();
          if (r.stopped) { log(`⏹ 手动停止，已输入 ${S.typed} / ${S.total} 字`); return false; }
          failKey(r, sent);
          return false;
        }
        sent += body.length;
        S.typed = sent; updateProgress();
        state.sinceBreath = 0;
      } else {
        const focusEvery = S.speed <= 0.25 ? 80 : 25;
        for (let k = 0; k < body.length; k++) {
          if (S.stopFlag) { log(`⏹ 手动停止，已输入 ${S.typed} / ${S.total} 字`); return false; }

          /* 每 25（极速档 80）个字复查一次焦点。
             焦点被别的东西抢走（点面板、切窗口、PTA 自己弹提示）之后，
             键盘事件就打不到编辑器里了，字会跑到别处去 —— 这就是「串行」。 */
          if (k > 0 && k % focusEvery === 0 && !focusHeld(raw)) {
            log(`  ⚠ 焦点跑了（第 ${li + 1} 行第 ${k} 字），重新点回编辑器`);
            if (!(await pinFocus(raw))) {
              log(`✗ 抢不回焦点，已输入 ${sent} 字。手动点一下代码区，再点「开始输入」继续`);
              failKey({ error: '焦点被抢走且抢不回来' }, sent);
              return false;
            }
          }

          const ch = body[k];
          if (ch === ' ') state.spaceRun++; else state.spaceRun = 0;

          if (ch === ' ') {
            /* 空格要防编辑器自动缩进把它插成两个。但只有行首那几十个空格
               才可能被自动缩进碰到 —— 正文中间的空格不用每敲一个就读一遍全文，
               那正是长代码「越打越慢」的元凶。 */
            const checkSpace = k < 40;
            const before = checkSpace ? lineAt(raw, li).length : 0;
            const r = await keyOk({ ch: ' ' });
            if (r && r.ok === false) { failKey(r, sent); return false; }
            await sleep(34);

            if (checkSpace) {
              const extra = lineAt(raw, li).length - before - 1;
              if (extra > 0 && extra <= 3) {
                for (let j = 0; j < extra; j++) {
                  await keyOk({ key: 'Backspace' });
                  await sleep(14);
                }
                spaceFixed += extra;
                log(`  空格被插成 ${extra + 1} 个，已回删 ${extra} 个`);
              }
            }
          } else {
            const r = await keyOk({ ch });
            if (r && r.ok === false) { failKey(r, sent); return false; }
          }

          sent++;
          S.typed = sent;
          updateProgress();
          await sleep(charDelay(ch, state));
        }
      }

      // 这一行打完当场校验：内容和缩进都要对。不对就整行重写，
      // 免得错位一路带到后面几十行去。
      await sleep(S.speed <= 0.25 ? 20 : 120);

      /* 看门狗：整篇字数有没有涨。
         连两次没涨就是按键已经打不进去了，别再傻等。 */
      if (sent - lastCheck >= (S.speed <= 0.25 ? 160 : 40)) {
        const nowLen = editorText(raw).replace(/\r/g, '').trimEnd().length;
        if (lastLen >= 0 && nowLen <= lastLen) {
          stuckTimes++;
          log(`  ⚠ 字数停在 ${nowLen}（目标是 ${clean.trimEnd().length}），第 ${stuckTimes} 次没进展`);
          if (stuckTimes >= 2) {
            log(`✗ 输入卡死了：编辑器停在 ${nowLen} 字，再打也不增长`);
            log('  → 通常是浏览器把调试连接掐了（顶部黄色提示条被点掉，或者页面重载过）');
            log('  → 刷新页面、到 chrome://extensions 重新加载扩展，再点「开始输入」');
            failKey({ error: '按键打不进去了' }, sent);
            return false;
          }
        } else {
          stuckTimes = 0;
        }
        lastLen = nowLen;
        lastCheck = sent;
      }

      if (lineAt(raw, li) !== line) {
        const got = lineAt(raw, li);
        log(`  ⚠ 第 ${li + 1} 行不对，整行重写`);
        log(`    期望 │${visualize(line)}│`);
        log(`    实际 │${visualize(got)}│`);
        const fixedLine = await rewriteLine(raw, li, line);
        lineFixes++;
        if (!fixedLine) {
          const after = lineAt(raw, li);
          log(`  ✗ 重写后还是不对 │${visualize(after)}│ —— 后面的行可能跟着错位`);
        } else {
          log(`  ✓ 第 ${li + 1} 行重写成功`);
        }
      }
    }

    await sleep(200);
    const finalText = editorText(raw).replace(/\r/g, '');
    log(`✓ 输入完成，编辑器里 ${finalText.trimEnd().length} 字（目标 ${clean.trimEnd().length} 字）`);
    if (autoIndentSeen > 0) {
      log(`  编辑器自动补缩进 ${autoIndentSeen} 次${indentFixed ? `，已当场校正 ${indentFixed} 行` : '，没有需要校正的'}`);
    }
    if (lineFixes > 0) log(`  有 ${lineFixes} 行打完当场对不上，已逐行重写修正`);
    if (spaceFixed > 0) log(`  有 ${spaceFixed} 个空格被编辑器插成两个，已当场回删`);
    return true;
  }

  function failKey(r, sent) {
    log(`✗ 第 ${sent + 1} 个字符发不出去：${r.error}`);
    if (/debugger/i.test(r.error || '')) {
      log('  → 调试权限被拒绝了。关掉 F12 开发者工具再点开始');
    }
  }

  /* ---------- 空格检视 ---------- */

  /* 空格用 · 显示，Tab 用 → 显示，行尾空格单独标出来 ——
     不然在日志里全是空白，根本看不出差在哪。 */
  function visualize(s) {
    return String(s)
      .replace(/ /g, '·')
      .replace(/\t/g, '→');
  }

  function diffReport(expected, actual) {
    const exp = String(expected).replace(/\r/g, '').split('\n');
    const act = String(actual).replace(/\r/g, '').split('\n');

    // 末尾的空行不算差异
    while (exp.length && exp[exp.length - 1].trim() === '') exp.pop();
    while (act.length && act[act.length - 1].trim() === '') act.pop();

    if (exp.join('\n') === act.join('\n')) {
      log('✓ 逐行比对通过：内容和缩进都对得上');
      return true;
    }

    log(`— 逐行对照（目标 ${exp.length} 行 / 实际 ${act.length} 行）—`);
    const n = Math.max(exp.length, act.length);
    let bad = 0;
    const reasons = { indentMore: 0, indentLess: 0, content: 0, missing: 0, extra: 0 };

    for (let i = 0; i < n; i++) {
      const e = exp[i] === undefined ? null : exp[i];
      const a = act[i] === undefined ? null : act[i];
      if (e === a) continue;

      bad++;
      if (e === null) { reasons.extra++; }
      else if (a === null) { reasons.missing++; }
      else if (indentOf(e) !== indentOf(a)) {
        if (indentOf(a) > indentOf(e)) reasons.indentMore++;
        else reasons.indentLess++;
      } else reasons.content++;

      if (bad > 10) continue;

      const ei = e === null ? '-' : indentOf(e);
      const ai = a === null ? '-' : indentOf(a);
      if (e !== null && a !== null && ei !== ai) {
        const d = ai - ei;
        log(`  第 ${i + 1} 行：缩进 ${ai} 个空格（应为 ${ei}，${d > 0 ? '多了 ' + d : '少了 ' + (-d)}）`);
      } else if (e === null) {
        log(`  第 ${i + 1} 行：多出来的行`);
      } else if (a === null) {
        log(`  第 ${i + 1} 行：缺了这行`);
      } else {
        log(`  第 ${i + 1} 行：内容不同`);
      }
      log(`    目标 │${visualize(e === null ? '' : e)}│`);
      log(`    实际 │${visualize(a === null ? '' : a)}│`);
    }

    if (bad > 10) log(`  …（共 ${bad} 行有差异，只列了前 10 行）`);

    const parts = [];
    if (reasons.indentMore) parts.push(`缩进多了 ${reasons.indentMore} 行`);
    if (reasons.indentLess) parts.push(`缩进少了 ${reasons.indentLess} 行`);
    if (reasons.content) parts.push(`内容不同 ${reasons.content} 行`);
    if (reasons.missing) parts.push(`缺行 ${reasons.missing}`);
    if (reasons.extra) parts.push(`多行 ${reasons.extra}`);
    log(`  → 汇总：${parts.join('，')}`);

    if (reasons.indentMore) log('  → 这是编辑器自动缩进叠上去的，点「修正缩进」可以一键抹平');
    if (reasons.indentLess) log('  → 行首空格被编辑器吃掉了，点「修正缩进」可以补回来');
    return false;
  }

  /* 只修缩进，不动内容。逐行走，每行把行首调成目标值。 */
  async function fixIndentOnly(raw, code) {
    const clean = code.replace(/\r/g, '');
    const lines = clean.split('\n');
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();

    await ensureFocus(raw);
    // 全选之后光标停在选区末尾，用 Ctrl+Home 跳回文档第一个字符
    await keyOk({ key: 'CtrlA' });
    await sleep(90);
    await keyOk({ key: 'CtrlHome' });
    await sleep(110);

    const cur0 = indentOf(lineAt(raw, 0));
    if (cur0 < 0) { log('✗ 读不到第一行，先手动点一下代码区再试'); return; }

    let fixed = 0;
    const report = [];
    for (let li = 0; li < lines.length; li++) {
      if (S.stopFlag) { log('⏹ 已停止'); break; }
      const want = indentOf(lines[li]);
      const before = indentOf(lineAt(raw, li));
      const delta = await fixIndent(raw, want, li);
      const after = indentOf(lineAt(raw, li));
      if (delta !== 0) {
        fixed++;
        report.push(`    第 ${li + 1} 行：${before} → ${after}`);
      }
      if (after !== want) report.push(`    第 ${li + 1} 行：还是 ${after}（想要 ${want}）`);
      if (li < lines.length - 1) {
        await keyOk({ key: 'End' });
        await sleep(45);
        await keyOk({ key: 'ArrowRight' });
        await sleep(35);
      }
    }

    if (report.length) log(report.slice(0, 14).join('\n'));
    log(`  缩进修正完成，动了 ${fixed} 行`);

    const got = editorText(raw);
    if (got.replace(/\r/g, '') !== clean) {
      log('  ⚠ 修完之后还是和框里的代码不一致，看上面的「检视缩进」');
    }
  }

  /* 面板「检视缩进」按钮：拿编辑器里实际的内容跟框里的代码对一遍 */
  function inspectIndent() {
    const ed = findEditor();
    if (!ed) { log('✗ 找不到编辑器'); return false; }
    const want = ui.code.value;
    if (!want.trim()) { log('先把代码贴进上面的框里，才能跟编辑器里的对'); return false; }
    const got = editorText(ed);
    log('— 检视缩进 —');
    log(`  目标 ${want.trimEnd().split('\n').length} 行 / 实际 ${got.trimEnd().split('\n').length} 行`);
    return diffReport(want, got);
  }

  /* ---------- 清空 ---------- */

  async function clearEditor(raw) {
    const target = focusTarget(raw);
    if (!target) { log('✗ 找不到编辑器'); return; }
    await ensureFocus(raw);

    const before = editorText(raw).length;
    if (!before) { log('编辑器本来就是空的'); return; }

    await keyOk({ key: 'CtrlA' });
    await sleep(rand(90, 160));
    await keyOk({ key: 'Backspace' });
    await sleep(rand(180, 320));

    let after = editorText(raw).length;
    let guard = 0;
    while (after > 0 && guard < 5) {
      guard++;
      await keyOk({ key: 'CtrlA' });
      await sleep(70);
      await keyOk({ key: 'Backspace' });
      await sleep(200);
      after = editorText(raw).length;
    }

    log(after === 0 ? `✓ 清空了（原来 ${before} 字）` : `⚠ 没清干净，还剩 ${after} 字，手动按 Ctrl+A 再 Delete`);
  }

  /* ---------- 体检 ---------- */

  function inspect() {
    log('— 页面结构 —');
    log(`  地址：${location.href.slice(0, 90)}`);
    log(`  标题：${(document.title || '').slice(0, 60)}`);

    const cm = document.querySelector('.CodeMirror');
    if (cm) {
      const hasInst = !!(cm.CodeMirror && typeof cm.CodeMirror.getValue === 'function');
      log(`  CodeMirror：有，实例${hasInst ? '可用（能准确读到全文）' : '拿不到（只能读 textarea）'}`);
    } else {
      log('  CodeMirror：没有');
    }
    if (document.querySelector('.cm-editor')) log('  新版 CodeMirror 6：有');
    if (document.querySelector('.monaco-editor')) log('  Monaco：有');
    if (document.querySelector('.ace_content')) log('  Ace：有');

    const ed = findEditor();
    log(`  选中的编辑器：${describe(ed)}`);

    if (ed) {
      const t = focusTarget(ed);
      log(`  实际接收键盘的元素：${describe(t)}`);
      log(`  当前内容：${editorText(ed).length} 字`);
    }

    const tas = document.querySelectorAll('textarea').length;
    log(`  页面上 textarea 共 ${tas} 个`);

    log('— 输入通道 —');
    log('  走 CDP 真实键盘事件：isTrusted=true，inputType=insertText，无 paste');
  }

  /* ---------- AI 解题 ---------- */

  const AI_DEFAULT = {
    apiBase: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    temperature: 0.2,
    lang: 'auto',
    remember: true,       // false → Key 只放 storage.session，关浏览器就没
    timeoutMs: 90000
  };

  let aiCfg = Object.assign({}, AI_DEFAULT);

  /* 读配置。优先 session（上次选了「不记住」时那里才有值），没有读 local。 */
  function loadAICfg() {
    const merge = (saved) => {
      aiCfg = Object.assign({}, AI_DEFAULT, saved || {});
      return aiCfg;
    };
    return new Promise((resolve) => {
      const readLocal = () => {
        try {
          EXT.storage.local.get('ai', (v) => resolve(merge(v && v.ai)));
        } catch (_) {
          resolve(merge({}));
        }
      };
      try {
        if (EXT.storage && EXT.storage.session && EXT.storage.session.get) {
          EXT.storage.session.get('ai', (v) => {
            const err = EXT.runtime && EXT.runtime.lastError;
            if (!err && v && v.ai) resolve(merge(v.ai));
            else readLocal();
          });
          return;
        }
      } catch (_) {}
      readLocal();
    });
  }

  /* 写配置。remember=false 时把 Key 放进 session（进程内存），local 里的旧值删掉。 */
  function saveAICfg(patch) {
    aiCfg = Object.assign({}, aiCfg, patch || {});
    const payload = { ai: aiCfg };
    const remember = aiCfg.remember !== false;
    try {
      if (remember) {
        EXT.storage.local.set(payload, () => {});
        if (EXT.storage && EXT.storage.session && EXT.storage.session.remove) {
          EXT.storage.session.remove('ai', () => {});
        }
      } else if (EXT.storage && EXT.storage.session && EXT.storage.session.set) {
        EXT.storage.session.set(payload, () => {});
        if (EXT.storage.local.remove) EXT.storage.local.remove('ai', () => {});
      } else {
        /* 浏览器没有 storage.session：只能落 local，但界面会标明 */
        EXT.storage.local.set(payload, () => {});
      }
    } catch (_) {}
    return aiCfg;
  }

  /* 题面关键词。命中越多，容器越可能是完整的题面块。 */
  const PROBLEM_KW = [
    '输入格式', '输出格式', '输入样例', '输出样例',
    '样例输入', '样例输出', '题目描述', '输入样例:', '输出样例:',
    '限制', '题目', '输入：', '输出：'
  ];

  function grabTitle() {
    const h1 = document.querySelector('h1');
    if (h1 && h1.innerText && h1.innerText.trim()) return h1.innerText.trim();
    const h = document.querySelector('[class*="problemTitle"], [class*="title"]');
    if (h && h.innerText && h.innerText.trim().length < 120) return h.innerText.trim();
    return String(document.title || '').replace(/\s*[-–|].*$/, '').trim();
  }

  /* 找题面：在所有可见容器里挑「关键词命中最多」的，
     命中数相同时取最短的那个 —— 最短的那个才最贴近题面本身，
     不会把侧栏、讨论区一起带进来。 */
  function grabProblemText() {
    const nodes = document.querySelectorAll('div, section, article, main, form');
    let best = null;

    for (const el of nodes) {
      if (el.closest('#' + HOST_ID)) continue;
      const t = (el.innerText || '').trim();
      if (t.length < 40 || t.length > 14000) continue;
      if (!el.getClientRects().length) continue;   // 不可见

      let hit = 0;
      for (const k of PROBLEM_KW) {
        if (t.indexOf(k) >= 0) hit++;
      }
      if (hit < 2) continue;

      if (!best || hit > best.hit || (hit === best.hit && t.length < best.t.length)) {
        best = { t, hit };
      }
    }

    if (best) return best.t;

    // 兜底：整页正文，掐掉尾部
    const body = String(document.body && document.body.innerText || '').trim();
    return body.length > 8000 ? body.slice(0, 8000) : body;
  }

  /* ---------- 语言识别 ---------- */
  // 语言清单、prompt 组装、清洗与判定都在 lang.js 里（纯逻辑，能单测）。
  // 这里只做页面上的事：从下拉框/工具栏/代码里认语言，并把「手动指定」接进来。
  const LANG = window.PTA_LANG;

  function matchLang(text) {
    return LANG.matchLang(text);
  }

  function isShown(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  /* 工具栏那种「一大段文字里混着语言名」的情况：先把候选词抠出来 */
  const LANG_WORD_RE = /(python\s*[23]|python3|python2|javascript|typescript|objective[\s-]?c|c\+\+|c#|java|kotlin|scala|groovy|golang|rust|swift|ruby|perl|php|lua|bash|haskell|ocaml|f#|pascal|fortran|matlab|octave|dart|zig|nim|crystal|clojure|scheme|lisp|erlang|elixir|prolog|cobol|nasm|assembly|sql|\bgo\b|\bc\b|\br\b)/i;

  /* 认出当前编辑器用的是哪门语言。
     顺序：手动指定 → 页面下拉框 → 原生 select → 工具栏文字 → 编辑器里的代码。
     全都认不出来就返回「自动」，由模型挑这道题最稳的语言 —— 不再默认 Python。 */
  function detectLang() {
    // 0) 面板下拉里手动选了语言，就以它为准
    const picked = aiCfg.lang;
    if (picked && picked !== 'auto') {
      const L = LANG.get(picked);
      if (L) return { lang: L, source: '面板手动指定' };
    }

    // 1) Ant Design 的 Select 当前选中项
    const sels = [
      '.ant-select-selection-item',
      '[class*="select"] [class*="selection-item"]',
      '[class*="Select"] [class*="selection"]',
      '[class*="lang"] [title]',
      '[class*="lang"]'
    ];
    for (const sel of sels) {
      const list = Array.from(document.querySelectorAll(sel)).filter(isShown);
      for (const el of list) {
        const txt = (el.getAttribute && el.getAttribute('title')) || el.textContent || '';
        const L = matchLang(txt);
        if (L) return { lang: L, source: '下拉框：' + txt.trim().slice(0, 30) };
      }
    }

    // 2) 原生 select
    for (const s of Array.from(document.querySelectorAll('select')).filter(isShown)) {
      if (s.closest && s.closest('#' + HOST_ID)) continue;   // 别把自己的语言下拉当成判题语言
      const txt = (s.options && s.selectedIndex >= 0 && s.options[s.selectedIndex].text) || s.value || '';
      const L = matchLang(txt);
      if (L) return { lang: L, source: 'select：' + String(txt).trim().slice(0, 30) };
    }

    // 3) 页面顶部那一行（工具栏）里找
    const heads = Array.from(document.querySelectorAll('header, [class*="toolbar"], [class*="header"]')).filter(isShown);
    for (const h of heads) {
      const txt = String(h.innerText || '').slice(0, 200);
      const word = txt.match(LANG_WORD_RE);
      if (!word) continue;
      const L = matchLang(word[0]);
      if (L) return { lang: L, source: '工具栏' };
    }

    // 4) 编辑器里已经有代码：按代码特征认
    const byCode = LANG.detectFromCode(editorText(findEditor()));
    if (byCode) return { lang: byCode, source: '代码特征像 ' + byCode.name };

    return { lang: LANG.AUTO, source: '没认出来，可在「判题语言」里手动选' };
  }

  function buildSolveMessages(problemText, title, lang) {
    return LANG.buildMessages(problemText, title, lang);
  }

  /* 模型经常忍不住加 markdown 围栏或开场白，这里统一扒掉 */
  function cleanCode(s, langKey) {
    return LANG.cleanCode(s, langKey);
  }

  function looksLikeCode(code, langKey) {
    return LANG.looksLikeCode(code, langKey);
  }

  async function solveProblem(autoType) {
    if (S.running) { log('正在输入中，先等它跑完'); return; }
    if (S.aiBusy) { log('上一次请求还没结束，点「停止」可以中断它'); return; }

    if (!aiCfg.apiKey) {
      log('✗ 还没填 API Key');
      log('  → 展开下面的「AI 设置」，填 DeepSeek 的 sk-... 再点保存');
      if (ui && ui.cfgBox) ui.cfgBox.open = true;
      return;
    }

    const problem = grabProblemText();
    if (!problem || problem.length < 40) {
      log('✗ 抓不到题面');
      log('  → 确认你停在题目页（地址里有 /problems/），题面已经完全显示出来');
      return;
    }

    const title = grabTitle();
    const langInfo = detectLang();
    const langKey = langInfo.lang.key;
    log(`— AI 解题 · ${title || '未命名'} · 题面 ${problem.length} 字 —`);
    log(`  语言 ${langKey === 'auto' ? '自动（没识别到，让模型按 C++/Python 3 里最稳的写）' : langInfo.lang.name}`);
    log(`  依据 ${langInfo.source}`);
    log(`  模型 ${aiCfg.model} · ${aiCfg.apiBase}`);

    if (ui) ui.btnAI.disabled = true;
    S.aiBusy = true;
    S.aiReqId = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const t0 = Date.now();

    /* 请求超时要比后台自己的预算长一点，别让前端先放弃、
       后台还在跑 —— 那样重试会打出两份请求。 */
    const budget = Math.min(180000, Math.max(15000, Number(aiCfg.timeoutMs) || 90000));

    try {
      const res = await send({
        type: 'PTA_AI',
        reqId: S.aiReqId,
        cfg: aiCfg,
        messages: buildSolveMessages(problem, title, langInfo.lang)
      }, budget + 20000);

      if (!res || !res.ok) {
        const err = String((res && res.error) || '未知错误');
        if (/已中断/.test(err)) { log('⏹ 已中断本次请求'); return; }
        log('✗ 调用失败：' + err);
        if (/401|403|Unauthorized|invalid.*api.*key/i.test(err)) {
          log('  → Key 不对、没余额、或者端点填错了，检查「AI 设置」');
        } else if (/404/.test(err)) {
          log('  → 404 一般是接口地址不对，DeepSeek 填 https://api.deepseek.com/v1');
        } else if (/超时/.test(err)) {
          log('  → 网络慢或模型在长考；换 deepseek-chat，或在「AI 设置」里把超时调大');
        } else if (/https/.test(err)) {
          log('  → 接口地址必须 https，只有本地模型能用 http://127.0.0.1');
        } else if (/授权/.test(err)) {
          log('  → 到 chrome://extensions → 本扩展「详情」→ 网站访问权限 里放行');
        }
        return;
      }

      const code = cleanCode(res.data, langKey);
      if (!code) { log('✗ 模型返回了空内容，再点一次试试'); return; }

      ui.code.value = code;
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      log(`✓ 生成完成（${secs}s，${code.split('\n').length} 行，${code.length} 字）`);

      if (!looksLikeCode(code, langKey)) {
        log(`⚠ 生成的内容不太像完整的${langKey === 'auto' ? '' : ' ' + langInfo.lang.name + ' '}代码，先自己看一眼再输入`);
      }

      diffPreview(code, langKey);

      if (autoType) {
        log('  → 接着自动输入');
        await startRun();
      } else {
        log('  代码已放进上面的框，检查没问题就点「开始输入」');
      }
    } catch (e) {
      log('✗ 出错：' + String(e && e.message || e));
    } finally {
      S.aiBusy = false;
      S.aiReqId = '';
      if (ui) ui.btnAI.disabled = false;
    }
  }

  /* 「停止」按钮的中断入口：AI 请求在后台跑着的时候也能掐掉 */
  async function abortAI() {
    if (!S.aiBusy || !S.aiReqId) return false;
    const res = await send({ type: 'PTA_AI_ABORT', reqId: S.aiReqId }, 3000);
    log(res && res.aborted ? '⏹ 已通知后台中断请求' : '（后台没有正在跑的请求）');
    return !!(res && res.aborted);
  }

  /* 生成后立刻在日志里过一遍关键行，省得用户滚上滚下去看。
     读入/输出按语言判断 —— 不能拿 Python 的 input/print 去套所有题。 */
  function diffPreview(code, langKey) {
    const lines = code.replace(/\n+$/, '').split('\n');
    log(`  首行：${lines[0] || '（空）'}`);
    if (lines.length > 1) log(`  末行：${lines[lines.length - 1]}`);
    const { hasIn, hasOut } = LANG.inOut(code, langKey);
    if (!hasIn) log('  ⚠ 没看到读入语句 —— 这题可能确实不读输入，也可能漏了');
    if (!hasOut) log('  ⚠ 没看到输出语句 —— 确认一下这题是不是真的不用输出');
  }

  /* 用一条最短的请求验证 Key / 端点 / 模型三件套。
     输入框留空表示沿用已保存的 Key —— Key 平时不回填进 DOM。 */
  async function testAI() {
    const typed = ui.aiKey.value.trim();
    const cfgNow = {
      apiBase: (ui.aiBase.value.trim() || AI_DEFAULT.apiBase),
      apiKey: typed || aiCfg.apiKey,
      model: (ui.aiModel.value.trim() || AI_DEFAULT.model),
      temperature: 0,
      timeoutMs: 30000
    };
    if (!cfgNow.apiKey) { log('✗ 先填 API Key 再点测试'); return; }

    log(`— 测试接口 · ${cfgNow.model} —`);
    const t0 = Date.now();

    const res = await send({
      type: 'PTA_AI',
      reqId: 't' + Date.now().toString(36),
      cfg: cfgNow,
      messages: [
        { role: 'system', content: '只回一个词。' },
        { role: 'user', content: '说“通了”。' }
      ]
    }, 40000);

    if (res && res.ok) {
      log(`✓ 接口通了（${((Date.now() - t0) / 1000).toFixed(1)}s）`);
      log(`  模型回了：${String(res.data).slice(0, 40).replace(/\n/g, ' ')}`);
      const patch = {
        apiBase: cfgNow.apiBase,
        model: cfgNow.model,
        temperature: 0,
        remember: ui.aiRemember ? !!ui.aiRemember.checked : aiCfg.remember
      };
      if (typed) patch.apiKey = typed;
      const cfg = saveAICfg(patch);
      resetKeyInput(cfg);
      log('  配置已自动保存' + (cfg.apiKey ? '（Key ' + maskKey(cfg.apiKey) + '）' : ''));
    } else {
      log('✗ 失败：' + String((res && res.error) || '未知错误'));
      log('  → 逐项检查：Key 有没有复制全、余额够不够、模型名对不对、地址末尾有没有多加 /');
    }
  }

  /* Key 不回填到输入框：页面上任何脚本都读不到明文 */
  function resetKeyInput(cfg) {
    if (!ui) return;
    ui.aiKey.value = '';
    ui.aiKey.placeholder = (cfg || aiCfg).apiKey
      ? ('已保存 ' + maskKey((cfg || aiCfg).apiKey) + '，留空表示不修改')
      : 'sk-...（只存在本机浏览器里）';
  }

  function fillAIForm() {
    if (!ui) return;
    ui.aiBase.value = aiCfg.apiBase || AI_DEFAULT.apiBase;
    ui.aiModel.value = aiCfg.model || AI_DEFAULT.model;
    ui.aiTemp.value = (aiCfg.temperature === undefined ? AI_DEFAULT.temperature : aiCfg.temperature);
    if (ui.aiTimeout) ui.aiTimeout.value = Math.round((Number(aiCfg.timeoutMs) || AI_DEFAULT.timeoutMs) / 1000);
    resetKeyInput();
    if (ui.aiRemember) ui.aiRemember.checked = aiCfg.remember !== false;
    if (ui.langPick) {
      ui.langPick.value = (aiCfg.lang === 'auto' || LANG.get(aiCfg.lang)) ? aiCfg.lang : 'auto';
    }
  }

  function fillAIForm() {
    if (!ui) return;
    ui.aiBase.value = aiCfg.apiBase || AI_DEFAULT.apiBase;
    ui.aiKey.value = aiCfg.apiKey || '';
    ui.aiModel.value = aiCfg.model || AI_DEFAULT.model;
    ui.aiTemp.value = (aiCfg.temperature === undefined ? AI_DEFAULT.temperature : aiCfg.temperature);
    if (ui.langPick) {
      ui.langPick.value = (aiCfg.lang === 'auto' || LANG.get(aiCfg.lang)) ? aiCfg.lang : 'auto';
    }
  }

  /* ---------- 面板 ---------- */

  let ui = null;

  function panelCSS() {
    return `
      :host { all: initial; }
      .wrap {
        position: fixed; right: 16px; bottom: 16px; width: 380px;
        max-height: calc(100vh - 32px);
        background: #16181d; color: #e7e9ee; border: 1px solid #2b2f38;
        border-radius: 12px; font: 13px/1.5 "Segoe UI", system-ui, sans-serif;
        box-shadow: 0 12px 40px rgba(0,0,0,.5); z-index: 2147483647;
        overflow: hidden; user-select: none;
        display: flex; flex-direction: column;
      }
      .head {
        display: flex; align-items: center; gap: 8px; padding: 9px 12px;
        background: #1c1f26; border-bottom: 1px solid #2b2f38; cursor: default;
      }
      .title { font-weight: 600; font-size: 12.5px; }
      .ver { opacity: .4; font-weight: 400; font-size: 11px; }
      .grow { flex: 1; }
      .mini {
        background: transparent; border: 0; color: #8b93a3; cursor: pointer;
        font-size: 15px; line-height: 1; padding: 2px 4px; border-radius: 4px;
      }
      .mini:hover { background: #2b2f38; color: #e7e9ee; }
      .body { padding: 10px 12px 12px; overflow-y: auto; }
      textarea {
        width: 100%; height: 150px; resize: vertical; box-sizing: border-box;
        background: #0f1116; color: #d7dbe3; border: 1px solid #2b2f38;
        border-radius: 8px; padding: 8px 9px; font: 12px/1.55 Consolas, "Cascadia Mono", monospace;
        outline: none; user-select: text;
      }
      textarea:focus { border-color: #3d6ff5; }
      .row { display: flex; gap: 7px; margin-top: 8px; }
      .btn {
        flex: 1; border: 0; border-radius: 7px; padding: 8px 10px; cursor: pointer;
        font-size: 12.5px; font-weight: 500; background: #3d6ff5; color: #fff;
      }
      .btn:hover { filter: brightness(1.1); }
      .btn:disabled { opacity: .45; cursor: default; filter: none; }
      .btn.ghost { background: #262a33; color: #c5cbd6; }
      .btn.ghost:hover { background: #2f3540; }
      .btn.warn { background: #4a2b2b; color: #f0b4b4; }
      .stat { display: flex; gap: 12px; margin-top: 8px; font-size: 11.5px; color: #8b93a3; }
      .stat b { color: #e7e9ee; font-weight: 600; }
      .bar { height: 3px; background: #23262e; border-radius: 2px; margin-top: 6px; overflow: hidden; }
      .bar > i { display: block; height: 100%; width: 0; background: #3d6ff5; transition: width .15s; }
      .log {
        margin-top: 9px; max-height: 132px; overflow-y: auto; background: #0c0e12;
        border: 1px solid #23262e; border-radius: 7px; padding: 7px 8px;
        font: 11px/1.6 Consolas, monospace; color: #97a0b0; white-space: pre-wrap;
        word-break: break-all; user-select: text;
      }
      .log div:last-child { color: #cfd6e3; }
      .hint { margin-top: 7px; font-size: 11px; color: #6b7383; line-height: 1.5; }
      .collapsed .body { display: none; }
      .btn.ai { background: linear-gradient(135deg, #6b4bf5, #3d6ff5); }
      details.cfg {
        margin-top: 8px; border: 1px solid #2b2f38; border-radius: 8px;
        background: #12141a; overflow: hidden;
      }
      details.cfg > summary {
        padding: 6px 9px; cursor: pointer; font-size: 11.5px; color: #9aa3b2;
        list-style: none; user-select: none;
      }
      details.cfg > summary::-webkit-details-marker { display: none; }
      details.cfg > summary::before { content: '▸ '; }
      details.cfg[open] > summary::before { content: '▾ '; }
      details.cfg > summary:hover { color: #e7e9ee; background: #1a1d24; }
      .cfg-body { padding: 4px 9px 9px; }
      .cfg-row { display: flex; align-items: center; gap: 7px; margin-top: 6px; }
      .cfg-row > span {
        width: 58px; flex: none; font-size: 11px; color: #7c8494;
      }
      .cfg-row > input, .cfg-row > select {
        flex: 1; min-width: 0; background: #0f1116; color: #d7dbe3;
        border: 1px solid #2b2f38; border-radius: 6px; padding: 5px 7px;
        font: 11.5px/1.4 Consolas, monospace; outline: none;
      }
      .cfg-row > input:focus, .cfg-row > select:focus { border-color: #3d6ff5; }
      .cfg-row > select { cursor: pointer; }
      .lang-row { margin: 0 0 8px; }
      .lang-row > span { width: 62px; }
      .chk {
        display: flex; align-items: center; gap: 6px; margin-top: 7px;
        font-size: 10.8px; color: #8b93a3; cursor: pointer; user-select: none;
      }
      .chk > input { accent-color: #3d6ff5; }
      .cfg-tip { margin-top: 7px; font-size: 10.5px; color: #666e7d; line-height: 1.5; }
    `;
  }

  function buildPanel() {
    const host = document.createElement('div');
    host.id = HOST_ID;
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>${panelCSS()}</style>
      <div class="wrap">
        <div class="head">
          <span class="title">PTA 键盘模拟 <span class="ver">v${VERSION}</span></span>
          <span class="grow"></span>
          <button class="mini" id="btnFold" title="收起">—</button>
        </div>
        <div class="body">
          <textarea id="code" placeholder="把要提交的代码贴到这里（贴到这里不会被 PTA 看到），或者点下面的「AI 解题」自动生成"></textarea>
          <div class="cfg-row lang-row">
            <span>判题语言</span>
            <select id="langPick" title="自动识别：读取 PTA 的语言下拉；识别不到就按编辑器里的代码判断。也可以在这里手动锁死一门语言。"></select>
          </div>
          <div class="row">
            <button class="btn ai" id="btnAI">AI 解题</button>
            <button class="btn ghost" id="btnAIType">解题并输入</button>
          </div>
          <div class="row">
            <button class="btn" id="btnRun">开始输入</button>
            <button class="btn ghost" id="btnStop">停止</button>
          </div>
          <div class="bar"><i id="bar"></i></div>
          <div class="stat">
            <span>已输入 <b id="sTyped">0</b></span>
            <span>共 <b id="sTotal">0</b></span>
            <span>速度 <b id="sSpeed">标准</b></span>
          </div>
          <div class="row">
            <button class="btn ghost" id="btnInspect">体检</button>
            <button class="btn ghost" id="btnDiff">检视缩进</button>
            <button class="btn ghost" id="btnFixIndent">修正缩进</button>
          </div>
          <div class="row">
            <button class="btn ghost" id="btnClear">清空代码区</button>
            <button class="btn ghost" id="btnPace">节奏</button>
          </div>
          <details class="cfg" id="aiCfgBox">
            <summary>AI 设置</summary>
            <div class="cfg-body">
              <div class="cfg-row"><span>接口地址</span><input id="aiBase" spellcheck="false"></div>
              <div class="cfg-row"><span>API Key</span><input id="aiKey" type="password" spellcheck="false" autocomplete="off"></div>
              <div class="cfg-row"><span>模型</span><input id="aiModel" spellcheck="false"></div>
              <div class="cfg-row"><span>温度</span><input id="aiTemp" type="number" step="0.1" min="0" max="2"></div>
              <div class="cfg-row"><span>超时</span><input id="aiTimeout" type="number" step="5" min="15" max="180" title="秒"></div>
              <label class="chk"><input type="checkbox" id="aiRemember" checked> 记住 Key（不勾 = 只保留到关闭浏览器）</label>
              <div class="row">
                <button class="btn" id="btnAISave">保存</button>
                <button class="btn ghost" id="btnAITest">测试</button>
              </div>
              <div class="row">
                <button class="btn warn" id="btnAIClearKey">清除 Key</button>
              </div>
              <div class="cfg-tip">DeepSeek：地址 https://api.deepseek.com/v1，模型 deepseek-chat 或 deepseek-reasoner。Key 只存在本机浏览器里，读取时不回填进页面，日志里一律显示成掩码。<br>换别的接口（OpenAI / 本地 Ollama 等）要先到 chrome://extensions → 本扩展「详情」→ 网站访问权限 里放行；非 https 的地址会被直接拒绝（127.0.0.1 / localhost 除外）。</div>
            </div>
          </details>
          <div class="log" id="log"></div>
          <div class="hint">模拟真实按键，不触发粘贴检测。保持这个标签页在前台。支持 Chrome / Edge 等 Chromium 浏览器；其他浏览器自动降级为页面内输入。</div>
        </div>
      </div>
    `;
    document.documentElement.appendChild(host);

    /* 面板按钮不抢焦点。
       点「开始输入」之后浏览器会把焦点给那个按钮，接着 CDP 敲出来的
       每个字就都打在这个按钮上 —— 表现就是输入串行、内容跑到面板那一行去。
       两个办法一起用：buttons 不可 tab 到，且按下时不抢焦点。 */
    root.addEventListener('mousedown', (e) => {
      const t = e.target;
      if (t && t.closest && t.closest('button')) e.preventDefault();
    }, true);
    root.querySelectorAll('button').forEach((b) => { b.tabIndex = -1; });

    const $ = (id) => root.getElementById(id);
    ui = {
      host, root,
      code: $('code'),
      langPick: $('langPick'),
      btnRun: $('btnRun'), btnStop: $('btnStop'),
      btnInspect: $('btnInspect'), btnClear: $('btnClear'), btnPace: $('btnPace'),
      btnDiff: $('btnDiff'), btnFixIndent: $('btnFixIndent'),
      btnFold: $('btnFold'),
      btnAI: $('btnAI'), btnAIType: $('btnAIType'),
      cfgBox: $('aiCfgBox'),
      aiBase: $('aiBase'), aiKey: $('aiKey'), aiModel: $('aiModel'), aiTemp: $('aiTemp'),
      aiTimeout: $('aiTimeout'), aiRemember: $('aiRemember'),
      sTyped: $('sTyped'), sTotal: $('sTotal'), sSpeed: $('sSpeed'),
      bar: $('bar'), logBox: $('log')
    };

    /* 判题语言下拉：自动 + 全部支持的语言。
       手动选了一门就锁死它，不再去猜页面上的下拉。 */
    for (const o of LANG.pickerOptions()) {
      const op = document.createElement('option');
      op.value = o.value;
      op.textContent = o.label;
      ui.langPick.appendChild(op);
    }
    const curLang = (aiCfg.lang === 'auto' || LANG.get(aiCfg.lang)) ? aiCfg.lang : 'auto';
    ui.langPick.value = curLang;
    ui.langPick.tabIndex = -1;
    ui.langPick.addEventListener('change', () => {
      const v = ui.langPick.value;
      saveAICfg({ lang: v });
      const L = LANG.get(v);
      log(`判题语言：${v === 'auto' ? '自动识别' : (L ? L.name : v)}（已记住）`);
      if (v !== 'auto') log('  之后每次解题都按这门语言生成，不再读页面下拉');
    });

    $('btnRun').addEventListener('click', startRun);
    $('btnStop').addEventListener('click', () => {
      S.stopFlag = true;
      /* AI 请求在后台跑着的时候，「停止」顺手把它掐掉，别让它在后台继续烧 token */
      if (S.aiBusy) abortAI();
    });
    $('btnAI').addEventListener('click', () => solveProblem(false));
    $('btnAIType').addEventListener('click', () => solveProblem(true));
    $('btnAISave').addEventListener('click', () => {
      const typed = ui.aiKey.value.trim();
      const patch = {
        apiBase: ui.aiBase.value.trim() || AI_DEFAULT.apiBase,
        model: ui.aiModel.value.trim() || AI_DEFAULT.model,
        temperature: Number(ui.aiTemp.value),
        timeoutMs: Math.min(180000, Math.max(15000, (Number(ui.aiTimeout.value) || 90) * 1000)),
        remember: ui.aiRemember ? !!ui.aiRemember.checked : true
      };
      if (typed) patch.apiKey = typed;
      const cfg = saveAICfg(patch);
      resetKeyInput(cfg);
      log(`✓ AI 设置已保存 · ${cfg.model} · ${cfg.apiBase}`);
      log(`  Key ${cfg.apiKey ? maskKey(cfg.apiKey) : '（空）'} · ${cfg.remember ? '记在本机' : '只在本次浏览器会话内有效'}`);
      if (!cfg.apiKey) log('  提醒：Key 还是空的，解题会失败');
    });
    $('btnAIClearKey').addEventListener('click', () => {
      const cfg = saveAICfg({ apiKey: '' });
      resetKeyInput(cfg);
      log('✓ 已清除 API Key（local / session 里的都删了）');
    });
    $('btnAITest').addEventListener('click', testAI);
    $('btnInspect').addEventListener('click', inspect);
    $('btnDiff').addEventListener('click', inspectIndent);
    $('btnFixIndent').addEventListener('click', async () => {
      const ed = findEditor();
      if (!ed) { log('✗ 找不到编辑器'); return; }
      const want = ui.code.value;
      if (!want.trim()) { log('先把代码贴进上面的框里'); return; }
      log('— 开始修正缩进 —');
      await fixIndentOnly(ed, want);
      diffReport(want, editorText(ed));
    });
    $('btnClear').addEventListener('click', async () => {
      const ed = findEditor();
      if (ed) await clearEditor(ed);
    });
    $('btnPace').addEventListener('click', cycleSpeed);
    $('btnFold').addEventListener('click', () => {
      const w = root.querySelector('.wrap');
      w.classList.toggle('collapsed');
      ui.btnFold.textContent = w.classList.contains('collapsed') ? '+' : '—';
    });

    log(`PTA 键盘模拟 v${VERSION} 已就绪${S.browserName ? ' · ' + S.browserName : ''}`);
    log(S.compat
      ? '  ⚠ 兼容模式：这个浏览器没有 chrome.debugger，输入走页面内事件（isTrusted=false，判题页可能识别为脚本输入）'
      : '  输入通道：CDP 真实按键（isTrusted=true，无 paste）');
    if (!aiCfg.apiKey) {
      log('AI 解题需要 API Key —— 展开「AI 设置」填一个，填一次就记住了');
    } else {
      log(`AI 已配置：${aiCfg.model} · Key ${maskKey(aiCfg.apiKey)}`);
    }
    log('用法：点「AI 解题」自动生成代码 → 点「开始输入」敲进编辑器');
    log('速度：连点「节奏」到「极速 / 闪电」走批量通道，长代码快 3 到 5 倍');
  }

  function log(msg) {
    if (!ui) return;
    const line = document.createElement('div');
    line.textContent = msg;
    ui.logBox.appendChild(line);
    const kids = ui.logBox.children;
    while (kids.length > 60) ui.logBox.removeChild(kids[0]);
    ui.logBox.scrollTop = ui.logBox.scrollHeight;
  }

  function updateProgress() {
    if (!ui) return;
    ui.sTyped.textContent = S.typed;
    ui.sTotal.textContent = S.total;
    const pct = S.total ? Math.min(100, (S.typed / S.total) * 100) : 0;
    ui.bar.style.width = pct + '%';
  }

  /* 四档速度。batch > 0 的档位走「一条消息一小段」的批量通道，
     长代码快得多；代价是空格被编辑器插成两个时只能靠行末整行重写修正。 */
  const SPEEDS = [
    { k: 1, name: '标准', batch: 0 },
    { k: 0.45, name: '快速', batch: 0 },
    { k: 0.2, name: '极速', batch: 18 },
    { k: 0.08, name: '闪电', batch: 32 }
  ];
  let speedIdx = 0;

  function cycleSpeed() {
    speedIdx = (speedIdx + 1) % SPEEDS.length;
    const sp = SPEEDS[speedIdx];
    S.speed = sp.k;
    ui.sSpeed.textContent = sp.name;
    if (sp.batch && S.compat) {
      log(`打字速度：${sp.name}（兼容模式没有 CDP，批量通道用不上，按逐字符打）`);
    } else {
      log(`打字速度：${sp.name}（间隔 ×${S.speed}${sp.batch ? ` · 批量 ${sp.batch} 字/条` : ''}）`);
    }
  }

  async function startRun() {
    if (S.running) { log('正在输入中，先停止'); return; }

    const code = ui.code.value;
    if (!code.trim()) { log('先把代码贴进上面的框里'); return; }

    const ed = findEditor();
    if (!ed) {
      log('✗ 页面上找不到代码编辑器');
      log('  → 确认你停在「代码提交」那一页，代码区已经加载出来');
      return;
    }

    S.running = true;
    S.stopFlag = false;
    S.typed = 0;
    S.total = code.replace(/\r/g, '').length;
    ui.btnRun.disabled = true;
    updateProgress();

    log(`— 开始 · 共 ${S.total} 字 · ${SPEEDS[speedIdx].name} —`);
    log(`  目标编辑器：${describe(ed)}`);

    try {
      const ok = await typeCode(ed, code);
      if (ok) {
        // 输完立刻对一遍。PTA 的自动缩进只在某些行触发，
        // 光看字数是查不出来的，必须逐行比。
        // 不管对不对都不清空 —— 打完就留着，改哪行由你决定。
        const same = diffReport(code, editorText(ed));
        if (same) {
          log('🎉 全部输入完成，内容和缩进都对得上，现在点「提交本题作答」');
        } else {
          log('↑ 上面标出来的行和框里的代码不一致');
          log('  内容留着不动了。想自动对齐就点「修正缩进」，想自己改就手工改那几行');
        }
      }
    } catch (e) {
      log(`✗ 出错：${String(e && e.message || e)}`);
    } finally {
      S.running = false;
      ui.btnRun.disabled = false;
      updateProgress();
    }
  }

  /* ---------- 启动 ---------- */

  async function boot() {
    if (document.getElementById(HOST_ID)) return;

    /* 先问后台：这个浏览器支不支持 CDP。
       Firefox / Safari 没有 chrome.debugger，问完就走兼容输入通道。 */
    const res = await send({ type: 'PTA_PING' }, 4000);
    if (!res || !res.ok) {
      console.warn('[pta-typer] 后台没起来，扩展可能没加载好');
      S.compat = true;
    } else {
      const f = res.features || {};
      S.compat = f.cdp === false;
      S.browserName = f.browser || '';
    }

    await loadAICfg();
    buildPanel();
    fillAIForm();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  window.__PTA_TYPER__ = {
    start: startRun,
    stop: () => { S.stopFlag = true; },
    state: () => ({ ...S }),
    inspect,
    findEditor,
    editorText: () => editorText(findEditor()),
    diff: (want, got) => diffReport(want, got === undefined ? editorText(findEditor()) : got),
    cursorLine: () => cursorLine(findEditor()),
    indentOf,
    solve: (autoType) => solveProblem(autoType === true),
    abortAI,
    testAI,
    /* 敏感信息不出扩展：这里永远只有掩码，页面脚本拿到也没用 */
    aiCfg: () => ({
      apiBase: aiCfg.apiBase,
      model: aiCfg.model,
      temperature: aiCfg.temperature,
      timeoutMs: aiCfg.timeoutMs,
      lang: aiCfg.lang,
      remember: aiCfg.remember !== false,
      hasKey: !!aiCfg.apiKey,
      keyHint: maskKey(aiCfg.apiKey)
    }),
    features: () => ({ compat: S.compat, browser: S.browserName, version: VERSION }),
    grabProblem: grabProblemText,
    grabTitle,
    cleanCode,
    looksLikeCode,
    detectLang: () => detectLang(),
    matchLang,
    LANG,
    langList: () => LANG.pickerOptions(),
    buildSolveMessages
  };
})();
