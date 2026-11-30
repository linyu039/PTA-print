/* lang.js 单测：语言识别、prompt 组装、清洗、代码判定。
   跑法：node test/lang.mjs */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const LANG = require('../lang.js');

let pass = 0;
let fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
}

/* ---------- 1. 表完整性 ---------- */
console.log('\n[1] 语言表完整性');
check('语言数量 ≥ 40', LANG.LANGS.length >= 40, `实际 ${LANG.LANGS.length}`);

const keys = new Set();
const names = new Set();
let dupKey = '', dupName = '', badEntry = '';
for (const L of LANG.LANGS) {
  if (keys.has(L.key)) dupKey = L.key;
  keys.add(L.key);
  if (names.has(L.name)) dupName = L.name;
  names.add(L.name);
  if (!L.name || !L.fence || !(L.match instanceof RegExp) || !Array.isArray(L.probe) || L.probe.length < 3
    || !L.io || !Array.isArray(L.tips) || !L.tips.length || !(L.inRe instanceof RegExp) || !(L.outRe instanceof RegExp)) {
    badEntry = L.key;
  }
}
check('key 无重复', !dupKey, dupKey);
check('name 无重复', !dupName, dupName);
check('每条都有 match/probe/io/tips/inRe/outRe', !badEntry, badEntry);

const pick = LANG.pickerOptions();
check('下拉选项 = 语言数 + 自动', pick.length === LANG.LANGS.length + 1, `实际 ${pick.length}`);
check('下拉第一项是自动', pick[0].value === 'auto', pick[0].value);
check('下拉 value 无重复', new Set(pick.map((o) => o.value)).size === pick.length);

/* ---------- 2. 名字 → 语言 ---------- */
console.log('\n[2] 名字识别（每种语言用展示名回认自己）');
for (const L of LANG.LANGS) {
  const got = LANG.matchLang(L.name);
  check(`${L.name} → ${L.key}`, got && got.key === L.key, got ? got.key : 'null');
}

console.log('\n[3] PTA 下拉里的真实写法');
const UI_STRINGS = [
  ['C (gcc)', 'c'],
  ['C++ (g++)', 'cpp'],
  ['C# (mono)', 'csharp'],
  ['Java (javac)', 'java'],
  ['Python 2 (python2)', 'python2'],
  ['Python 3 (python3)', 'python3'],
  ['Go (golang)', 'go'],
  ['JavaScript (Node)', 'javascript'],
  ['Kotlin (kotlinc)', 'kotlin'],
  ['Rust (rustc)', 'rust'],
  ['Swift (swiftc)', 'swift'],
  ['Pascal (fpc)', 'pascal'],
  ['Haskell (ghc)', 'haskell'],
  ['Ruby (ruby)', 'ruby'],
  ['PHP (php)', 'php'],
  ['Perl (perl)', 'perl'],
  ['Lua (lua)', 'lua'],
  ['Bash (bash)', 'bash'],
  ['Fortran (gfortran)', 'fortran'],
  ['Octave (octave)', 'matlab']
];
for (const [txt, want] of UI_STRINGS) {
  const got = LANG.matchLang(txt);
  check(`${txt} → ${want}`, got && got.key === want, got ? got.key : 'null');
}
check('无关文字返回 null', LANG.matchLang('输入格式') === null);
check('空字符串返回 null', LANG.matchLang('') === null);

/* ---------- 3. prompt ---------- */
console.log('\n[4] prompt 组装');
for (const L of LANG.LANGS) {
  const msgs = LANG.buildMessages('题目内容：输入两个整数，输出它们的和。', 'A+B', L);
  const sys = msgs[0].content;
  const user = msgs[1].content;
  const hasName = sys.includes(L.name) && user.includes(L.name);
  const hasIo = sys.includes(L.io);
  const noPython = L.family.startsWith('python')
    ? true
    : /python|input\s*\(\)|print\s*\(\)/i.test(sys) === false;
  check(`${L.key}: 带语言名 + io，且没有 Python 专属说法`, hasName && hasIo && noPython,
    `name=${hasName} io=${hasIo} pythonFree=${noPython}`);
}
const autoMsgs = LANG.buildMessages('题面', 'T', 'auto');
check('auto: 提示 C++ 优先', /C\+\+/.test(autoMsgs[0].content));
check('auto: 带通用收尾要求', autoMsgs[0].content.includes('不写注释'));
const py = LANG.buildMessages('题面', 'T', 'python3')[0].content;
check('python3: 有 map(int, input().split()) 这类读入建议', /input\(\)\.split/.test(py));
const cppMsg = LANG.buildMessages('题面', 'T', 'cpp')[0].content;
check('cpp: 有 bits/stdc++.h 建议', /bits\/stdc\+\+\.h/.test(cppMsg));

/* ---------- 4. cleanCode ---------- */
console.log('\n[5] 清洗模型输出');
const fenced = LANG.cleanCode('```cpp\n#include <bits/stdc++.h>\nint main(){return 0;}\n```', 'cpp');
check('剥掉围栏', fenced.trim() === '#include <bits/stdc++.h>\nint main(){return 0;}', JSON.stringify(fenced));

const chatty = LANG.cleanCode('好的，下面是完整代码：\n```python\nprint(1)\n```\n希望有帮助', 'python3');
check('剥掉中文开场白', chatty.trim() === 'print(1)', JSON.stringify(chatty));

const plain = LANG.cleanCode('#include <stdio.h>\nint main(void){return 0;}\n', 'c');
check('真实 C 代码首行不被误删', plain.startsWith('#include <stdio.h>'), JSON.stringify(plain));

const javaKeep = LANG.cleanCode('public class Main {\n  public static void main(String[] a) {}\n}', 'java');
check('Java 类头不被误删', javaKeep.startsWith('public class Main'), JSON.stringify(javaKeep));

const hashKeep = LANG.cleanCode('#!/bin/bash\nread -r n\necho "$n"\n', 'bash');
check('shebang 不被误删', hashKeep.startsWith('#!/bin/bash'), JSON.stringify(hashKeep));

/* ---------- 5. 代码样例：识别 + 判定 + 读入输出 ---------- */
const SAMPLES = {
  c: '#include <stdio.h>\nint main(void){int a,b;scanf("%d %d",&a,&b);printf("%d\\n",a+b);return 0;}',
  cpp: '#include <bits/stdc++.h>\nusing namespace std;\nint main(){int a,b;cin>>a>>b;cout<<a+b<<endl;return 0;}',
  java: 'import java.util.*;\npublic class Main{\n  public static void main(String[] a){Scanner sc=new Scanner(System.in);System.out.println(sc.nextInt());}\n}',
  python3: 'n = int(input())\nprint(n * 2)',
  python2: 'n = int(raw_input())\nprint n * 2',
  go: 'package main\nimport (\n"bufio"\n"fmt"\n"os"\n)\nfunc main(){sc:=bufio.NewScanner(os.Stdin);fmt.Println(sc.Text())}',
  rust: 'use std::io::{self, Read};\nfn main(){let mut s=String::new();io::stdin().read_to_string(&mut s).unwrap();println!("{}",s);}',
  javascript: "const fs=require('fs');\nconst d=fs.readFileSync(0,'utf8');\nconsole.log(d);",
  php: "<?php\n$line = trim(fgets(STDIN));\necho $line;\n",
  ruby: 'n = gets.to_i\nputs n * 2',
  kotlin: 'fun main(){\n val n = readLine()!!.toInt()\n println(n*2)\n}',
  swift: 'import Foundation\nlet n = Int(readLine()!)!\nprint(n*2)',
  pascal: 'program Main;\nvar n: integer;\nbegin\n  readln(n);\n  writeln(n*2);\nend.',
  haskell: 'main = interact $ show . (*2) . read',
  sql: 'SELECT name FROM users WHERE id = 1 ORDER BY name;',
  bash: '#!/bin/bash\nread -r n\necho "$((n*2))"',
  csharp: 'using System;\nclass Program{static void Main(){Console.WriteLine(Console.ReadLine());}}',
  typescript: "import fs from 'fs';\nconst d: string = fs.readFileSync(0,'utf8');\nconsole.log(d);"
};

console.log('\n[6] 代码样例：识别、像不像代码、读入/输出');
for (const [key, code] of Object.entries(SAMPLES)) {
  const got = LANG.detectFromCode(code);
  check(`detectFromCode(${key})`, got && got.key === key, got ? got.key : 'null');
  check(`looksLikeCode(${key})`, LANG.looksLikeCode(code, key) === true);
  const io = LANG.inOut(code, key);
  check(`inOut(${key}) 读+写`, io.hasIn && io.hasOut, JSON.stringify(io));
}

console.log('\n[7] 反例');
check('闲聊不算代码', LANG.looksLikeCode('好的，这道题可以用双指针来做，复杂度是 O(n)。', 'cpp') === false);
check('空内容不算代码', LANG.looksLikeCode('', 'c') === false);
check('过短不算代码', LANG.looksLikeCode('print(1)', 'python3') === false);
check('detectFromCode 对闲聊返回 null', LANG.detectFromCode('这是一段说明文字，没有任何代码。') === null);
const junk = LANG.inOut('随便一段话', 'cpp');
check('inOut 对无代码内容判定为都没有', junk.hasIn === false && junk.hasOut === false, JSON.stringify(junk));

/* ---------- 6. 自动模式的清洗 ---------- */
console.log('\n[8] auto 模式');
const autoCode = LANG.cleanCode('```\n#include <stdio.h>\nint main(void){return 0;}\n```', 'auto');
check('auto: 剥围栏', autoCode.startsWith('#include'), JSON.stringify(autoCode));
check('auto: 认得像代码', LANG.looksLikeCode(autoCode, 'auto') === true);

console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
