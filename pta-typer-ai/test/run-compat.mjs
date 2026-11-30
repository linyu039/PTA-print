/* 兼容模式（无 chrome.debugger）：headless Chrome 打开仿真台并伪装成「没有 CDP 的浏览器」，
   验证插件不会崩、会自动切到页面内输入、且内容仍然一致。
   跑法：node test/run-compat.mjs */

import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9351;
const MOCK = new URL('./mock-pta.html', import.meta.url).href + '#no-cdp';
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-compat-'));
const CODE = [
  'n = int(input())',
  'total = 0',
  'for i in range(1, n + 1):',
  '    total += i',
  'print(total)'
].join('\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
function check(name, cond, extra = '') {
  if (cond) { console.log(`  ✓ ${name}`); pass++; }
  else { console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); fail++; }
}

async function main() {
  const child = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
    '--allow-file-access-from-files', MOCK
  ], { stdio: 'ignore' });

  let ws = null;
  let msgId = 0;
  const pending = new Map();

  try {
    let target = null;
    for (let i = 0; i < 60; i++) {
      await sleep(250);
      try {
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
        target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (target) break;
      } catch (_) {}
    }
    if (!target) throw new Error('连不上调试端口');

    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    });
    const sendRaw = (method, params) => new Promise((resolve, reject) => {
      const id = ++msgId;
      pending.set(id, (m) => m.error ? reject(new Error(m.error.message)) : resolve(m.result));
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
    const evaluate = async (expr) => {
      const r = await sendRaw('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
      return r.result.value;
    };

    await sendRaw('Runtime.enable');
    await sleep(900);

    const ready = await evaluate(`!!(document.getElementById('pta-typer-host') && window.__PTA_TYPER__)`);
    check('面板注入', ready);

    const feat = await evaluate(`window.__PTA_TYPER__.features()`);
    check('识别为兼容模式', feat && feat.compat === true, JSON.stringify(feat));

    const bootLog = await evaluate(`document.getElementById('pta-typer-host').shadowRoot.getElementById('log').innerText`);
    check('日志说明了降级原因', /兼容模式/.test(bootLog), bootLog.split('\n')[0]);

    await evaluate(`(() => {
      const root = document.getElementById('pta-typer-host').shadowRoot;
      root.getElementById('code').value = ${JSON.stringify(CODE)};
      window.__MOCK.reset();
      root.getElementById('btnRun').click();
      return true;
    })()`);

    let running = true;
    for (let i = 0; i < 200; i++) {
      await sleep(150);
      running = await evaluate(`window.__PTA_TYPER__.state().running`);
      if (!running) break;
    }
    check('流程跑完没崩', !running);

    const got = await evaluate(`window.__MOCK.text`);
    check('兼容模式内容一致', got === CODE, `\n---期望---\n${CODE}\n---实际---\n${got}`);
    check('兼容模式零 paste', (await evaluate(`window.__MOCK.paste`)) === 0);

    const logs = await evaluate(`document.getElementById('pta-typer-host').shadowRoot.getElementById('log').innerText`);
    check('没有致命错误', !/✗ 出错/.test(logs), logs.split('\n').filter((l) => l.includes('✗')).join(' / '));

    /* 极速档在兼容模式下也必须退回逐字符，不能去发批量消息 */
    await evaluate(`document.getElementById('pta-typer-host').shadowRoot.getElementById('btnPace').click()`);
    await evaluate(`document.getElementById('pta-typer-host').shadowRoot.getElementById('btnPace').click()`);
    const speed = await evaluate(`document.getElementById('pta-typer-host').shadowRoot.getElementById('sSpeed').textContent`);
    check('切到极速档', speed === '极速', speed);
    await evaluate(`window.__batchCalls = 0; true`);
    await evaluate(`(() => {
      const root = document.getElementById('pta-typer-host').shadowRoot;
      root.getElementById('code').value = 'a = 1\\nprint(a)';
      window.__MOCK.reset();
      root.getElementById('btnRun').click();
      return true;
    })()`);
    for (let i = 0; i < 120; i++) {
      await sleep(120);
      if (!(await evaluate(`window.__PTA_TYPER__.state().running`))) break;
    }
    check('兼容模式不发批量消息', (await evaluate(`window.__batchCalls || 0`)) === 0);
    check('兼容模式极速档内容也对', (await evaluate(`window.__MOCK.text`)) === 'a = 1\nprint(a)');

  } finally {
    try { ws && ws.close(); } catch (_) {}
    try { child.kill(); } catch (_) {}
    await sleep(300);
    try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (_) {}
  }

  console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('测试崩了：', e.message); process.exit(1); });
