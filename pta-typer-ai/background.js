/* PTA 键盘输入模拟 —— 后台
 *
 * 职责两件：
 *   1. 用 Chrome DevTools Protocol 往页面里发真实的键盘事件。
 *      这是唯一能让页面看到 isTrusted === true 的输入方式，
 *      也是唯一能保证 inputType 是 insertText（而不是 insertFromPaste）的方式。
 *   2. 代替页面去调 AI 接口（页面自己 fetch 会被 PTA 的 CSP 拦掉）。
 *
 * 兼容性说明：
 *   - Chrome / Edge / Brave / Opera / 360 等 Chromium 系：chrome.debugger 可用，走真实按键通道。
 *   - Firefox / Safari 之类没有 chrome.debugger 的：这里不崩，PING 会告诉前端走兼容输入通道。
 */

const DBG_VERSION = '1.3';

/* 扩展 API 命名空间。Chromium 系有 chrome，Firefox 同时有 browser；
   不管哪个，优先用 chrome（回调风格在各家都有人实现）。 */
const EXT = (typeof chrome !== 'undefined' && chrome && chrome.runtime)
  ? chrome
  : ((typeof browser !== 'undefined' && browser) ? browser : chrome);

const HAS_CDP = !!(EXT.debugger && EXT.debugger.attach && EXT.debugger.sendCommand);

function browserName() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  if (/Edg\//.test(ua)) return 'Edge';
  if (/OPR\//.test(ua)) return 'Opera';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return '未知浏览器';
}

/* ---------- 安全小工具（纯函数，测试直接从这里取） ---------- */

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/i;

/* 接口地址只能是 https；只有本机模型允许 http。 */
function isSecureEndpoint(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:' && LOOPBACK_HOST.test(u.hostname)) return true;
    return false;
  } catch (_) {
    return false;
  }
}

/* 日志里出现的 Key 只能是这个形状 */
function maskKey(k) {
  const s = String(k || '');
  if (!s) return '';
  if (s.length <= 8) return '****';
  return s.slice(0, 3) + '****' + s.slice(-4);
}

/* 错误信息、日志落盘前统一过一遍，别让 Key / token 混进去 */
function redact(s) {
  return String(s == null ? '' : s)
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, 'sk-****')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1****')
    .replace(/("?(?:api[_-]?key|authorization|access[_-]?token|token)"?\s*[:=]\s*"?)[^"\s,}]{8,}/gi, '$1****');
}

function clampTimeout(v, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(180000, Math.max(15000, n));
}

let attachedTab = null;

async function dbgAttach(tabId) {
  if (!HAS_CDP) throw new Error('这个浏览器没有 chrome.debugger，无法发送真实按键');
  if (attachedTab === tabId) return;
  if (attachedTab !== null) await dbgDetach().catch(() => {});
  try {
    await EXT.debugger.attach({ tabId }, DBG_VERSION);
  } catch (e) {
    const msg = String(e && e.message || e);
    // 已经挂着（比如用户开着 F12）不算失败
    if (!/already attached/i.test(msg)) throw e;
  }
  attachedTab = tabId;
}

async function dbgDetach() {
  if (attachedTab === null || !HAS_CDP) return;
  const id = attachedTab;
  attachedTab = null;
  try { await EXT.debugger.detach({ tabId: id }); } catch (_) {}
}

function dbgSend(tabId, method, params) {
  return new Promise((resolve, reject) => {
    if (!HAS_CDP) { reject(new Error('这个浏览器没有 chrome.debugger')); return; }
    try {
      EXT.debugger.sendCommand({ tabId }, method, params || {}, (res) => {
        const err = (EXT.runtime && EXT.runtime.lastError) || null;
        if (err) reject(new Error(err.message));
        else resolve(res);
      });
    } catch (e) {
      reject(e);
    }
  });
}

/* 可打印 ASCII 的虚拟键码。只覆盖最常用的那批，
   其余字符（中文、emoji、全角）统一走 insertText。 */
const VK = {
  ' ': 32, '!': 49, '"': 222, '#': 51, '$': 52, '%': 53, '&': 55, "'": 222,
  '(': 57, ')': 48, '*': 56, '+': 187, ',': 188, '-': 189, '.': 190, '/': 191,
  '0': 48, '1': 49, '2': 50, '3': 51, '4': 52, '5': 53, '6': 54, '7': 55, '8': 56, '9': 57,
  ':': 186, ';': 186, '<': 188, '=': 187, '>': 190, '?': 191, '@': 50,
  'A': 65, 'B': 66, 'C': 67, 'D': 68, 'E': 69, 'F': 70, 'G': 71, 'H': 72, 'I': 73,
  'J': 74, 'K': 75, 'L': 76, 'M': 77, 'N': 78, 'O': 79, 'P': 80, 'Q': 81, 'R': 82,
  'S': 83, 'T': 84, 'U': 85, 'V': 86, 'W': 87, 'X': 88, 'Y': 89, 'Z': 90,
  '[': 219, '\\': 220, ']': 221, '^': 54, '_': 189, '`': 192,
  '{': 219, '|': 220, '}': 221, '~': 192
};

const CODE = (ch) => {
  const u = ch.toUpperCase();
  if (/[A-Z]/.test(u)) return 'Key' + u;
  if (/[0-9]/.test(ch)) return 'Digit' + ch;
  return '';
};

const SHIFTED = '~!@#$%^&*()_+{}|:"<>?';

/* 单个可见字符：完整的 keyDown → keyUp 序列，和真人按一下键一模一样 */
async function typeChar(tabId, ch) {
  const vk = VK[ch] || (VK[ch.toUpperCase()] || 0);
  // 大写字母和上面那批符号都要按着 Shift 才打得出来
  const modifiers = (SHIFTED.includes(ch) || /[A-Z]/.test(ch)) ? 8 : 0;

  if (!vk) {
    // 中文、emoji、全角标点：没有对应的物理键，走输入法提交路径
    await dbgSend(tabId, 'Input.insertText', { text: ch });
    return;
  }

  await dbgSend(tabId, 'Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: ch,
    code: CODE(ch),
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: vk,
    text: ch,
    unmodifiedText: ch,
    modifiers: modifiers
  });
  await dbgSend(tabId, 'Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: ch,
    code: CODE(ch),
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: vk,
    modifiers: modifiers
  });
}

/* 换行：真实的 Enter 键 */
async function typeEnter(tabId) {
  await dbgSend(tabId, 'Input.dispatchKeyEvent', {
    type: 'keyDown', key: 'Enter', code: 'Enter',
    windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r'
  });
  await dbgSend(tabId, 'Input.dispatchKeyEvent', {
    type: 'keyUp', key: 'Enter', code: 'Enter',
    windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13
  });
}

/* Tab：用来让编辑器自动缩进（很多编辑器按 Tab 补空格） */
async function typeTab(tabId) {
  await dbgSend(tabId, 'Input.dispatchKeyEvent', {
    type: 'keyDown', key: 'Tab', code: 'Tab',
    windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, text: '\t'
  });
  await dbgSend(tabId, 'Input.dispatchKeyEvent', {
    type: 'keyUp', key: 'Tab', code: 'Tab',
    windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9
  });
}

/* 光标移动与删除。修缩进全靠它们：
   行首多了空格 → Home 之后按 Delete；
   行首少了空格 → 直接补空格。 */
const NAV = {
  Home: { key: 'Home', code: 'Home', vk: 36 },
  End: { key: 'End', code: 'End', vk: 35 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  Delete: { key: 'Delete', code: 'Delete', vk: 46 },
  ShiftEnd: { key: 'End', code: 'End', vk: 35, modifiers: 8 },
  ShiftHome: { key: 'Home', code: 'Home', vk: 36, modifiers: 8 },
  CtrlA: { key: 'a', code: 'KeyA', vk: 65, modifiers: 2 },
  CtrlHome: { key: 'Home', code: 'Home', vk: 36, modifiers: 2 },
  CtrlEnd: { key: 'End', code: 'End', vk: 35, modifiers: 2 }
};

async function pressNav(tabId, name, times) {
  const k = NAV[name];
  if (!k) return;
  const n = Math.max(1, times | 0);
  const base = {
    key: k.key, code: k.code,
    windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk,
    modifiers: k.modifiers || 0
  };
  for (let i = 0; i < n; i++) {
    await dbgSend(tabId, 'Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, base));
    await dbgSend(tabId, 'Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
  }
}

/* 退格：打错字时用 */
async function typeBackspace(tabId, times) {
  const n = Math.max(1, times | 0);
  for (let i = 0; i < n; i++) {
    await dbgSend(tabId, 'Input.dispatchKeyEvent', {
      type: 'keyDown', key: 'Backspace', code: 'Backspace',
      windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8
    });
    await dbgSend(tabId, 'Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'Backspace', code: 'Backspace',
      windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8
    });
  }
}

/* 全选：清空整段代码时用 */
async function selectAll(tabId) {
  const base = { code: 'KeyA', windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 2 };
  await dbgSend(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', text: '', ...base });
  await dbgSend(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', ...base });
}

/* 真正的鼠标点击。合成事件（dispatchEvent）骗不过 focus 相关的逻辑：
   浏览器只认真实指针事件才会把「用户点过这里」记到焦点系统里。
   坐标是视口坐标，左键单击一次。 */
async function clickAt(tabId, x, y) {
  const base = {
    x: Math.round(x), y: Math.round(y),
    modifiers: 0, pointerType: 'mouse', button: 'left', clickCount: 1
  };
  // 先移个位再落点：不少前端框架要看到 pointermove 才认为鼠标真的进来了
  await dbgSend(tabId, 'Input.dispatchMouseEvent',
    Object.assign({ type: 'mouseMoved' }, base, { x: Math.round(x) - 3, y: Math.round(y) - 2 }));
  await dbgSend(tabId, 'Input.dispatchMouseEvent', Object.assign({ type: 'mouseMoved' }, base));
  await dbgSend(tabId, 'Input.dispatchMouseEvent', Object.assign({ type: 'mousePressed', buttons: 1 }, base));
  await dbgSend(tabId, 'Input.dispatchMouseEvent', Object.assign({ type: 'mouseReleased', buttons: 0 }, base));
}

/* 带自动重连的发送。
   长代码要打好几分钟，中间浏览器可能把调试会话回收掉
   （MV3 的 service worker 空转会被杀，杀完 attachedTab 状态就丢了）。
   报错一般是 "Debugger is not attached to the tab"，这种情况下
   强制 detach 再 attach 一次，然后原样重试 —— 不重试的话
   输入就会在某个字数上无声地停住。 */
async function withDebugger(tabId, fn, retries) {
  const n = retries == null ? 2 : retries;
  let lastErr = null;
  for (let i = 0; i <= n; i++) {
    try {
      await dbgAttach(tabId);
      return await fn();
    } catch (e) {
      lastErr = e;
      const msg = String(e && e.message || e);
      const retriable = /not attached|Detached|Target closed|No target|Cannot access|could not be found/i.test(msg);
      if (i >= n || !retriable) throw e;
      attachedTab = null;
      try { await EXT.debugger.detach({ tabId }); } catch (_) {}
      await new Promise((r) => setTimeout(r, 320 + i * 220));
    }
  }
  throw lastErr;
}

async function handleKey(tabId, msg) {
  await withDebugger(tabId, () => doKey(tabId, msg));
}

async function doKey(tabId, msg) {
  // 整串一次插入：等价于输入法上屏，inputType 是 insertText，
  // 不产生 paste。逐字符打会被编辑器的自动行为放大（空格变两个），
  // 修错行的时候用这条路最稳。
  if (typeof msg.text === 'string') {
    await dbgSend(tabId, 'Input.insertText', { text: msg.text });
    return;
  }
  if (msg.key === 'Enter') return typeEnter(tabId);
  if (msg.key === 'Tab') return typeTab(tabId);
  if (msg.key === 'Backspace') return typeBackspace(tabId, msg.times || 1);
  if (msg.key === 'CtrlA') return selectAll(tabId);
  if (NAV[msg.key]) return pressNav(tabId, msg.key, msg.times || 1);
  const ch = String(msg.ch || '');
  for (const c of ch) await typeChar(tabId, c);
}

/* 批量输入：一条消息打一小段，省掉「每个字符一次消息往返」的开销。
   逐字符的 CDP 事件不变（isTrusted 照样是 true），只是不再让页面脚本
   为每个字符等一次 service worker。
   断线重连时按已完成的字数续打，返回 done 让前端知道打到哪了。 */
async function typeBatch(tabId, chars, delay) {
  const s = String(chars || '');
  const gap = Math.max(0, Math.min(200, Number(delay) || 0));
  let i = 0;
  let tries = 0;

  while (i < s.length) {
    try {
      await dbgAttach(tabId);
      for (; i < s.length; i++) {
        const ch = s[i];
        if (ch === '\n') await typeEnter(tabId);
        else if (ch === '\t') await typeTab(tabId);
        else await typeChar(tabId, ch);
        if (gap > 0) await new Promise((r) => setTimeout(r, gap));
      }
      return { ok: true, done: i };
    } catch (e) {
      const msg = String(e && e.message || e);
      const retriable = /not attached|Detached|Target closed|No target|Cannot access|could not be found/i.test(msg);
      if (!retriable || tries >= 1) {
        return { ok: false, done: i, error: redact(msg) };
      }
      tries++;
      attachedTab = null;
      try { await EXT.debugger.detach({ tabId }); } catch (_) {}
      await new Promise((r) => setTimeout(r, 260));
    }
  }
  return { ok: true, done: i };
}

/* ---------- AI 解题 ----------
 *
 * 放在后台而不是页面里，理由有两条：
 *   1. 页面脚本发 fetch 会被 PTA 的 CSP 拦掉；
 *   2. API Key 只在后台内存里过一遍，不会出现在页面上下文。
 */

const AI_DEFAULT_BASE = 'https://api.deepseek.com/v1';
const AI_TIMEOUT = 90000;
const AI_MAX_BODY = 2 * 1024 * 1024;   // 2MB，正常 chat 响应远小于这个

/* 正在跑的请求：reqId → AbortController。前端可以随时中断。 */
const inflight = new Map();

/* 各家协议：openai = OpenAI 兼容；anthropic / gemini = 各家原生协议。
   面板会带上 provider；自定义接口按地址猜。 */
function protocolOf(cfg) {
  const pid = String((cfg && cfg.provider) || '');
  if (pid === 'anthropic') return 'anthropic';
  if (pid === 'gemini') return 'gemini';
  if (pid && pid !== 'custom') return 'openai';
  const u = String((cfg && cfg.apiBase) || '');
  if (/api\.anthropic\.com/i.test(u)) return 'anthropic';
  if (/generativelanguage\.googleapis\.com/i.test(u)) return 'gemini';
  return 'openai';
}

function normalizeBase(base) {
  let b = String(base || AI_DEFAULT_BASE).trim();
  if (!b) b = AI_DEFAULT_BASE;
  b = b.replace(/\/+$/, '');
  if (!/\/chat\/completions$/i.test(b)) {
    if (/\/v\d+$/i.test(b)) b += '/chat/completions';
    else b += '/v1/chat/completions';
  }
  return b;
}

/* 自定义接口（OpenAI、本地 Ollama 之类）走的是可选主机权限。
   没授权时 fetch 只会吐一个含糊的 "Failed to fetch"，这里提前说清楚。 */
async function hasHost(url) {
  try {
    if (!EXT.permissions || !EXT.permissions.contains) return true;
    const u = new URL(url);
    const pattern = u.protocol + '//' + u.host + '/*';
    return await EXT.permissions.contains({ origins: [pattern] });
  } catch (_) {
    return true;
  }
}

/* 响应体上限：别让一个奇葩中转站把后台内存吃满 */
async function readLimited(res, max) {
  const len = Number(res.headers && res.headers.get && res.headers.get('content-length'));
  if (Number.isFinite(len) && len > max) {
    throw new Error('响应超过 ' + Math.round(max / 1024 / 1024) + 'MB，已拒绝');
  }
  const text = await res.text();
  if (text.length > max) throw new Error('响应过大，已拒绝');
  return text;
}

/* 有些地址看起来像「AI 接口」，但协议根本不同。早点说清楚，别让用户对着 404 猜。 */
function endpointHint(url) {
  const u = String(url || '');
  if (/\/messages$/i.test(u)) {
    return '这是 Anthropic 原生端点：把「AI 设置」里的服务商选成 Claude 就会按原生协议发送；自定义服务商则需要一个 OpenAI 兼容中转地址';
  }
  if (/:(generateContent|streamGenerateContent)$/i.test(u)) {
    return '这是 Gemini 原生端点：把「AI 设置」里的服务商选成 Gemini（Google）即可；自定义服务商则需要一个 OpenAI 兼容中转地址';
  }
  if (/openai\.azure\.com/i.test(u)) {
    return 'Azure OpenAI 要 api-version 查询参数和 api-key 头，本扩展不直接支持：请走兼容网关，或换 OpenAI 官方地址';
  }
  return '';
}

/* 各家「OpenAI 兼容」其实都有差异，常见几种响应形状这里都认：
   choices[0].message.content（标准）/ content 为数组（分段）/ choices[0].text（旧格式）/
   顶层 content（有些中转把 Anthropic 响应原样透传）。 */
function extractContent(data) {
  if (!data) return '';
  const choice = data.choices && data.choices[0];
  if (choice) {
    const m = choice.message && choice.message.content;
    if (typeof m === 'string' && m.trim()) return m;
    if (Array.isArray(m)) {
      const t = m.map((x) => (typeof x === 'string' ? x : (x && x.text) || '')).join('');
      if (t.trim()) return t;
    }
    if (typeof choice.text === 'string' && choice.text.trim()) return choice.text;
  }
  if (typeof data.content === 'string' && data.content.trim()) return data.content;
  if (Array.isArray(data.content)) {
    const t = data.content.map((x) => (x && x.text) || '').join('');
    if (t.trim()) return t;
  }
  return '';
}

/* 400/415/422 里出现这些词，基本就是「你多带了个参数」。
   401/403/404/429 不在此列 —— 那些重试也没用。 */
function isParamError(status, raw) {
  if (![400, 415, 422].includes(Number(status))) return false;
  return /temperature|unsupported|unknown (field|parameter|argument)|invalid (field|parameter|argument)|not supported|extra (field|input)/i.test(String(raw || ''));
}

/* 响应形状按协议各取各的：OpenAI choices、Anthropic content[]、Gemini candidates[].content.parts[] */
function extractText(data, proto) {
  if (proto === 'anthropic') {
    const parts = (data && data.content) || [];
    const t = parts.map((x) => (x && x.type === 'text' && x.text) || '').join('');
    if (String(t).trim()) return t;
  }
  if (proto === 'gemini') {
    const cand = data && data.candidates && data.candidates[0];
    const parts = (cand && cand.content && cand.content.parts) || [];
    const t = parts.map((x) => (x && x.text) || '').join('');
    if (String(t).trim()) return t;
  }
  return extractContent(data);
}

async function callAI(cfg, messages, reqId) {
  const proto = protocolOf(cfg);
  const msgs = Array.isArray(messages) ? messages : [];
  const sysText = msgs.filter((m) => m && m.role === 'system' && m.content).map((m) => String(m.content)).join('\n\n');
  const talk = msgs.filter((m) => m && m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', text: String(m.content || '') }));
  if (!talk.length) return { ok: false, error: '没有要发送的消息' };

  let url = '';
  let payload = null;
  let extraHeaders = null;

  if (proto === 'anthropic') {
    const base = String(cfg.apiBase || 'https://api.anthropic.com').replace(/\/+$/, '').replace(/\/v1\/messages$/i, '');
    url = base + '/v1/messages';
    payload = {
      model: cfg.model || 'claude-sonnet-4-20250514',
      max_tokens: 8192,
      messages: talk.map((t) => ({ role: t.role, content: t.text }))
    };
    if (sysText) payload.system = sysText;
    extraHeaders = { 'x-api-key': String(cfg.apiKey || ''), 'anthropic-version': '2023-06-01' };
  } else if (proto === 'gemini') {
    let base = String(cfg.apiBase || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    if (!/\/(v1beta|v1)$/i.test(base)) base += '/v1beta';
    const model = String(cfg.model || 'gemini-2.5-flash').replace(/^models\//, '');
    url = base + '/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(String(cfg.apiKey || ''));
    payload = {
      contents: talk.map((t) => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.text }] })),
      generationConfig: {
        temperature: (cfg.temperature === null || cfg.temperature === undefined || cfg.temperature === '')
          ? 0.2 : Number(cfg.temperature)
      }
    };
    if (sysText) payload.system_instruction = { parts: [{ text: sysText }] };
  } else {
    url = normalizeBase(cfg.apiBase);
    const hint = endpointHint(url);
    if (hint) return { ok: false, error: hint };
    payload = { model: cfg.model || 'deepseek-chat', messages: msgs, stream: false };
    const t = (cfg.temperature === null || cfg.temperature === undefined || cfg.temperature === '')
      ? NaN : Number(cfg.temperature);
    if (Number.isFinite(t)) payload.temperature = t;
  }

  if (!isSecureEndpoint(url)) {
    return {
      ok: false,
      error: '接口地址必须是 https（本地模型可用 http://127.0.0.1 或 http://localhost）：' + redact(url)
    };
  }

  if (!(await hasHost(url))) {
    let host = url;
    try { host = new URL(url).host; } catch (_) {}
    return {
      ok: false,
      error: '接口域名 ' + host + ' 还没授权：chrome://extensions → 本扩展「详情」→ 网站访问权限 里打开，或把接口换回 https://api.deepseek.com/v1'
    };
  }

  const id = String(reqId || ('r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)));
  const ctl = new AbortController();
  inflight.set(id, ctl);
  const budget = clampTimeout(cfg.timeoutMs, AI_TIMEOUT);
  const timer = setTimeout(() => ctl.abort(), budget);

  const headers = { 'Content-Type': 'application/json' };
  if (proto === 'openai') headers['Authorization'] = 'Bearer ' + String(cfg.apiKey || '');
  if (extraHeaders) Object.assign(headers, extraHeaders);

  try {
    const doFetch = (p) => fetch(url, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(p),
      signal: ctl.signal,
      /* 会话安全：不带 cookie、不跟随跳转、不缓存、不发 Referer */
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer'
    });

    let res = await doFetch(payload);
    let raw = await readLimited(res, AI_MAX_BODY);

    /* 有的模型不认 temperature（推理模型只接受默认值）：
       去掉参数重试一次，别让用户以为地址填错了。 */
    if (!res.ok && proto === 'openai' && payload.temperature !== undefined && isParamError(res.status, raw)) {
      const retry = Object.assign({}, payload);
      delete retry.temperature;
      res = await doFetch(retry);
      raw = await readLimited(res, AI_MAX_BODY);
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: 'HTTP ' + res.status + '：' + redact(String(raw).slice(0, 300))
      };
    }

    let data;
    try { data = JSON.parse(raw); }
    catch (_) { return { ok: false, error: '返回不是 JSON：' + redact(String(raw).slice(0, 200)) }; }

    const content = extractText(data, proto);
    if (!content) {
      const reason = (data && data.error && data.error.message) || '模型返回空内容（响应里没有 choices / content / candidates 字段，可能不是宣称的那家协议）';
      return { ok: false, error: redact(reason) };
    }
    return { ok: true, data: content, model: cfg.model, reqId: id };
  } catch (e) {
    const msg = String(e && e.message || e);
    if (/abort/i.test(msg)) {
      const abortedByUser = !inflight.has(id);
      return {
        ok: false,
        error: abortedByUser ? '已中断（你点了停止）' : ('请求超时（' + Math.round(budget / 1000) + ' 秒没返回）'),
        aborted: abortedByUser
      };
    }
    if (/redirect/i.test(msg)) return { ok: false, error: '接口地址发生跳转，已按安全策略拒绝（不要用会 302 的短链）' };
    return { ok: false, error: redact(msg) };
  } finally {
    clearTimeout(timer);
    inflight.delete(id);
  }
}

/* 调试器被外部关掉（用户点「取消」）时清理状态 */
try {
  if (EXT.debugger && EXT.debugger.onDetach) {
    EXT.debugger.onDetach.addListener((src) => {
      if (attachedTab !== null && src && src.tabId === attachedTab) attachedTab = null;
    });
  }
} catch (_) {}

/* 读 CodeMirror 6 的完整文档。CM6 的 EditorView 挂在页面主世界的
   DOM 节点上（content.cmView.rootView.view），隔离世界读不到；
   所以用 scripting.executeScript 在 MAIN world 里取行模型全文。 */
function readCM6Text(tabId) {
  return new Promise((resolve) => {
    try {
      if (!EXT.scripting || !EXT.scripting.executeScript) { resolve(null); return; }
      EXT.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: () => {
          try {
            const content = document.querySelector('.cm-editor .cm-content');
            if (!content) return null;
            const cv = content.cmView;
            const view = cv && cv.rootView && cv.rootView.view;
            const doc = view && view.state && view.state.doc;
            return doc ? doc.toString() : null;
          } catch (_) { return null; }
        }
      }, (res) => {
        const err = EXT.runtime.lastError;
        if (err) { resolve(null); return; }
        const r = res && res[0] && res[0].result;
        resolve(typeof r === 'string' ? r : null);
      });
    } catch (_) {
      resolve(null);
    }
  });
}

EXT.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab && sender.tab.id;

  if (msg && msg.type === 'PTA_CM6_TEXT') {
    if (tabId == null) { sendResponse({ ok: false, error: '拿不到标签页 ID' }); return false; }
    readCM6Text(tabId).then((text) => {
      if (text === null) sendResponse({ ok: false, error: '读不到编辑器内容' });
      else sendResponse({ ok: true, text });
    });
    return true;
  }

  if (msg && msg.type === 'PTA_PING') {
    sendResponse({
      ok: true,
      data: 'pong',
      features: { cdp: HAS_CDP, browser: browserName() }
    });
    return false;
  }

  if (msg && msg.type === 'PTA_AI') {
    callAI(msg.cfg || {}, msg.messages || [], msg.reqId)
      .then(sendResponse)
      .catch((e) => sendResponse({ ok: false, error: redact(String(e && e.message || e)) }));
    return true;
  }

  if (msg && msg.type === 'PTA_AI_ABORT') {
    const ctl = inflight.get(String(msg.reqId || ''));
    if (ctl) ctl.abort();
    sendResponse({ ok: true, aborted: !!ctl });
    return false;
  }

  if (msg && msg.type === 'PTA_KEY') {
    if (tabId == null) { sendResponse({ ok: false, error: '拿不到标签页 ID' }); return false; }
    handleKey(tabId, msg)
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: redact(String(e && e.message || e)) }));
    return true;
  }

  if (msg && msg.type === 'PTA_TYPE_BATCH') {
    if (tabId == null) { sendResponse({ ok: false, error: '拿不到标签页 ID' }); return false; }
    typeBatch(tabId, msg.chars, msg.delay)
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, done: 0, error: redact(String(e && e.message || e)) }));
    return true;
  }

  if (msg && msg.type === 'PTA_CLICK') {
    if (tabId == null) { sendResponse({ ok: false, error: '拿不到标签页 ID' }); return false; }
    dbgAttach(tabId)
      .then(() => clickAt(tabId, Number(msg.x) || 0, Number(msg.y) || 0))
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: redact(String(e && e.message || e)) }));
    return true;
  }

  if (msg && msg.type === 'PTA_DETACH') {
    dbgDetach().then(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});

/* ---------- 工具栏按钮 ----------
 * 面板默认藏在页面里：点一下工具栏图标弹出，再点一下收回。
 * 没有 default_popup 的 action，点击才会触发 onClicked。 */
try {
  if (EXT.action && EXT.action.onClicked) {
    EXT.action.onClicked.addListener((tab) => {
      const tabId = tab && tab.id;
      if (tabId == null) return;
      EXT.tabs.sendMessage(tabId, { type: 'PTA_TOGGLE' }, () => {
        /* 当前页面没有内容脚本（不是 pintia.cn）时这里会报
           "Receiving end does not exist"，吞掉即可，按钮点击不报错。 */
        void EXT.runtime.lastError;
      });
    });
  }
} catch (_) {}

/* ---------- 快捷键 ----------
 * 和点工具栏图标等价：Ctrl+Shift+Y 显示 / 隐藏面板。
 * 快捷键可在 chrome://extensions/shortcuts 里自定义。 */
try {
  if (EXT.commands && EXT.commands.onCommand) {
    EXT.commands.onCommand.addListener((command, tab) => {
      if (command !== 'toggle-panel') return;
      const tabId = tab && tab.id;
      if (tabId == null) return;
      EXT.tabs.sendMessage(tabId, { type: 'PTA_TOGGLE' }, () => {
        void EXT.runtime.lastError;
      });
    });
  }
} catch (_) {}
