/* 后台安全小工具的单测：接口地址白名单、Key 掩码、错误信息脱敏、超时钳制。
   跑法：node test/net.mjs */

import vm from 'node:vm';
import fs from 'node:fs';

const code = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
const ctx = {
  chrome: {
    runtime: { onMessage: { addListener() {} }, lastError: null },
    debugger: { onDetach: { addListener() {} }, attach: async () => {}, detach: async () => {}, sendCommand() {} }
  },
  fetch: async () => {},
  console,
  setTimeout,
  clearTimeout,
  AbortController,
  URL
};
vm.createContext(ctx);
vm.runInContext(code, ctx);

const { isSecureEndpoint, maskKey, redact, clampTimeout } = ctx;

let pass = 0;
let fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
}

console.log('[1] 接口地址白名单');
const SECURE = [
  ['https 正常', 'https://api.deepseek.com/v1/chat/completions', true],
  ['https 中转', 'https://relay.example.com/v1/chat/completions', true],
  ['本地 127.0.0.1', 'http://127.0.0.1:11434/v1/chat/completions', true],
  ['本地 localhost', 'http://localhost:8080/v1/chat/completions', true],
  ['IPv6 本地', 'http://[::1]:8080/v1', true],
  ['http 公网', 'http://api.deepseek.com/v1', false],
  ['ftp', 'ftp://example.com/x', false],
  ['javascript 伪协议', 'javascript:alert(1)', false],
  ['空字符串', '', false],
  ['乱写', 'api.deepseek.com/v1', false]
];
for (const [name, url, want] of SECURE) {
  check(name, isSecureEndpoint(url) === want, `得到 ${isSecureEndpoint(url)}`);
}

console.log('\n[2] Key 掩码');
check('空 Key', maskKey('') === '');
check('短 Key 全遮', maskKey('sk-abc') === '****');
check('长 Key 留头尾', maskKey('sk-1234567890abcd') === 'sk-****abcd');
check('不泄露中段', !maskKey('sk-verysecretmiddle1234').includes('secret'));

console.log('\n[3] 错误信息脱敏');
const CASES = [
  ['裸 sk-', 'HTTP 401：{"error":"Incorrect API key provided: sk-abcdef123456789"}'],
  ['Bearer', 'Authorization: Bearer abcdefghijklmnopqrst failed'],
  ['JSON 字段', '{"api_key":"abcdefgh12345678","model":"deepseek-chat"}'],
  ['token 字段', 'access_token=abcdefgh12345678']
];
for (const [name, raw] of CASES) {
  const out = redact(raw);
  const leaked = /abcdef|abcdefgh/.test(out);
  check(`${name} 被脱敏`, !leaked, out);
}
check('普通文字原样', redact('HTTP 404：Not Found') === 'HTTP 404：Not Found');

console.log('\n[4] 超时钳制');
check('太小抬到 15s', clampTimeout(5000, 90000) === 15000);
check('太大压到 180s', clampTimeout(999999, 90000) === 180000);
check('正常值保留', clampTimeout(45000, 90000) === 45000);
check('字符串数字可用', clampTimeout('30000', 90000) === 30000);
check('非数字用默认', clampTimeout('abc', 90000) === 90000);
check('undefined 用默认', clampTimeout(undefined, 90000) === 90000);

console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
if (fail > 0) process.exitCode = 1;
