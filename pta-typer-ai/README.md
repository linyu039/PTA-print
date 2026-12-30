# PTA 键盘输入模拟 · PTA Keyboard Input Simulator

> 中文在下，English below · Chinese first, English follows the divider.

---

# PTA 键盘输入模拟（中文）

> [!WARNING]
> **使用前请先读 [DISCLAIMER.md](DISCLAIMER.md)（免责声明）。**
>
> 本项目与 PTA / pintia.cn、浙江大学、哈尔滨工业大学、DeepSeek 均无关联，未获授权或背书。
> 仅面向个人学习与自动化输入研究；**提交内容的正确性与合规性由使用者自行负责**。
> 若你所在课程或机构禁止 AI 辅助与自动化提交，请勿使用。
> 通过 CDP 派发真实按键的行为可能违反平台服务条款，由此导致的账号限制或处罚与本项目作者无关。
>
> 下载、安装或使用即表示你已阅读并接受全部条款。若不同意，请立即停止使用并删除。

把一段代码按真人的打字节奏逐字符敲进 PTA 的代码编辑器。

页面收到的每一个字符都是 `isTrusted === true` 的真实键盘事件，全程不产生 `paste`，也不碰剪贴板。

判题语言不是只有 Python —— 插件会读 PTA 的语言下拉（读不到就看编辑器里已有的代码），按当前语言生成题解，覆盖 **43 种**：C / C++ / C# / Java / Kotlin / Scala / Groovy / Python 2 / Python 3 / Go / Rust / Swift / Objective-C / JavaScript / TypeScript / PHP / Ruby / Perl / Lua / Bash / R / Julia / Haskell / OCaml / F# / Visual Basic / Pascal / Fortran / MATLAB / Octave / Dart / Zig / Nim / Crystal / Clojure / Scheme / Common Lisp / Erlang / Elixir / Prolog / COBOL / Assembly / SQL / D。认不出来时还可以在面板下拉里手动锁死一门。

## 为什么直接用 Ctrl+V 不行

PTA 在代码编辑器上挂了至少三层检测：

| 检测点 | 监听什么 | 直接粘贴会怎样 |
|---|---|---|
| `paste` 事件 | `document.addEventListener('paste')` | 触发，被记为「粘贴」 |
| `beforeinput` | `e.inputType === 'insertFromPaste'` | 触发，同上 |
| 输入节奏 | 记录每次 `input` 的时间戳 | 一次几百字，明显不像人 |

只要检测到其中任意一条，轻则标黄，重则整题判无效。

这个插件走的是第四条路 —— **浏览器的调试协议**。

## 原理

```
页面脚本 ──chrome.runtime──▶ 后台 ──chrome.debugger──▶ Chrome 内核
                                                        │
                                          Input.dispatchKeyEvent
                                                        ▼
                                              页面收到真实按键
```

关键点：

- `Input.dispatchKeyEvent` 是 Chrome 内核直接派发的事件，`isTrusted` 为 `true`。页面上的 JS 伪造不出来这个属性。
- 它走的是键盘输入通道，`beforeinput` 的 `inputType` 是 `insertText`，不是 `insertFromPaste`。
- 全程不触发 `paste` 事件 —— 因为没有粘贴动作发生。
- 中文、emoji 这类没有物理键的字符走 `Input.insertText`，它同样是 `isTrusted`、`inputType = insertText`，等价于输入法上屏。

## 安装

1. 打开 `chrome://extensions/`
2. 右上角打开「开发者模式」
3. 点「加载已解压的扩展程序」，选这个文件夹
4. 装好后到 `chrome://extensions/` 看一眼，确认版本是 `1.5.0`

面板只注入 `pintia.cn` / `*.pintia.cn`：题库列表、博客、别的网站都不会出现这个浮窗，也不会去读那些页面的内容。

装完第一次打开 PTA 页面时，浏览器会弹「已开始调试此浏览器」的黄条，这是 CDP 通道在工作，几秒自己消失。

## 配置 AI

面板里展开「AI 设置」，填两样东西：

| 项 | 填什么 |
|---|---|
| 接口地址 | `https://api.deepseek.com/v1` |
| API Key | 去 [platform.deepseek.com](https://platform.deepseek.com/api_keys) 建一个，`sk-` 开头 |
| 模型 | `deepseek-chat`（快、便宜）；想要更强推理填 `deepseek-reasoner`（慢一倍左右） |
| 温度 | `0.2` 就行，解题不需要发散；**留空 = 不发送该参数**（推理模型用） |
| 超时 | 默认 90 秒，范围 15–180 秒。`deepseek-reasoner` 想得更久，可以调到 150 |
| 记住 Key | 勾上 = 存进 `chrome.storage.local`；不勾 = 只放 `storage.session`，关浏览器就没了 |

填完点「保存」，再点「测试」验证一下。

接口地址支持任意 OpenAI 兼容端点，中转站也可以 —— 填 `https://你的中转/v1` 就自动补成 `/v1/chat/completions`。不过除了 `deepseek.com` 和 `pintia.cn`，别的域名默认没有访问权限（manifest 只预授权了这两个），第一次用会提示你去 `chrome://extensions/` → 本扩展「详情」→ **网站访问权限** 里放行。这样装扩展时也不会要求「读取所有网站的数据」。

## 支持哪些 AI

插件只会说一种话：`POST {你的地址}/chat/completions`，请求体是 `{model, messages, stream:false, temperature?}`，响应里读 `choices[0].message.content`（兼容分段数组、旧 `choices[].text`、顶层 `content` 这几种变体）。所以判断标准不是「哪一家」，而是**这家有没有 OpenAI 兼容端点**。

### 直接能用（填地址 + 模型名即可）

| 服务 | 接口地址 | 模型名示例 | 备注 |
|---|---|---|---|
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` / `deepseek-reasoner` | 默认，已预授权域名 |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` / `gpt-4.1` | 需要授权域名 |
| Kimi / Moonshot | `https://api.moonshot.cn/v1` | `moonshot-v1-8k` | |
| 通义千问 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` | 必须用 compatible-mode 路径 |
| 智谱 GLM | `https://open.bigmodel.cn/api/paas/v4` | `glm-4-flash` | 填 `/v4` 会自动补 `/chat/completions` |
| 硅基流动 | `https://api.siliconflow.cn/v1` | `Qwen/Qwen2.5-Coder-32B-Instruct` | |
| OpenRouter | `https://openrouter.ai/api/v1` | 任意上游模型名 | 一家转全部 |
| Groq | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` | |
| Ollama（本地） | `http://127.0.0.1:11434/v1` | `qwen2.5-coder:7b` | 本地允许 http |
| LM Studio（本地） | `http://127.0.0.1:1234/v1` | 本地加载的模型名 | |
| OneAPI / NewAPI 中转 | `https://你的域名/v1` | 取决于后端 | 想「一个地址用所有模型」就这么干 |
| Gemini（走兼容层） | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.0-flash` | Gemini 官方的 OpenAI 兼容端点 |

### 不能直接用（会被明确指出来，不会让你对着 404 猜）

| 端点 | 为什么不行 | 怎么办 |
|---|---|---|
| `https://api.anthropic.com/v1/messages` | Anthropic 原生协议：`x-api-key` 头 + `anthropic-version` + 顶层 `system`，响应在 `content[].text` | 用 one-api / new-api 转成 OpenAI 兼容，或换官方 OpenAI 端点 |
| `...:generateContent`（Gemini 原生） | 请求体和响应结构都不一样 | 改用上面那个 `v1beta/openai` 地址 |
| `https://x.openai.azure.com/...` | 要 `api-version` 查询参数 + `api-key` 头，不是 Bearer | 走局域网关，或用 OpenAI 官方地址 |
| ChatGPT / Kimi / 文心 网页版 | 没有公开 API，只有网页会话 | 无解，得用 API Key |
| Copilot 之类 OAuth 服务 | 需要 OAuth 流程拿 token | 不支持 |

### 兼容细节（这些坑已经填了）

- **温度留空 = 不发送**：`o1` / `o3` / `gpt-5` 只接受默认温度，传 `0.2` 会 400；面板里把温度清空即可。
- **参数错误自动重试**：接口返回 400 / 415 / 422 且提示 `temperature` 之类不支持时，后台会去掉温度再发一次，不会一上来就报失败。
- **响应形状**：`choices[0].message.content`、分段数组、旧 `choices[0].text`、顶层 `content`（某些中转把 Anthropic 响应原样透传）都能取到代码。
- **地址补全**：填 `.../v1` → `.../v1/chat/completions`；填 `.../v4` → `.../v4/chat/completions`；填完整端点则原样使用。
- **只有 https**：`http://` 公网地址直接拒绝，只有 `127.0.0.1` / `localhost` 放行（本地模型）。
- **一次只用一个 AI**：面板只有一套配置。想在 DeepSeek 和本地模型之间来回切，改地址 + 模型 + Key 再保存即可；想同时保留两套，可以把扩展目录复制一份分别加载（两个 ID，互不干扰）。

## 接口返回非 2xx 怎么读

面板日志里出现 `✗ 调用失败：HTTP xxx` 时，按这张表对号：

| 日志 | 真实原因 | 动哪里 |
|---|---|---|
| `HTTP 400` | 模型名写错；或该模型不接受 `temperature` | 核对模型名；把「温度」留空（会自动去参重试一次） |
| `HTTP 401` | Key 无效、带空格、被撤销 | 重新复制完整 Key |
| `HTTP 402` | 余额不足 | 去服务商后台充值 |
| `HTTP 403` | Key 没开通该模型；或域名没授权 | 换模型；或在扩展详情里放开网站访问权限 |
| `HTTP 404` | 端点或模型不存在 | 地址填到 `/v1` 就行（会自动补 `/chat/completions`）；模型名要和后台完全一致 |
| `HTTP 413` | 题面太长，请求体超限 | 手动删几行题面，或换大上下文模型 |
| `HTTP 429` | 被限流 / 超额 | 等 30–60 秒，或换模型、降频 |
| `HTTP 5xx` | 服务端问题 | 不是你的配置，等会儿再试 |
| `请求根本没发出去 / Failed to fetch` | 域名没授权、断网、或该服务不允许浏览器跨域 | `chrome://extensions` → 详情 → 网站访问权限 |
| `返回不是 JSON` | 地址填成了网页地址，或被登录页/网关拦了 | 确认地址是 API 端点 |
| `请求超时` | 模型思考太久 / 网络慢 | 换 `deepseek-chat`；超时调到 150–180 秒 |

拿不准就点面板上的 **「诊断」**：它会把版本、浏览器、输入通道、接口地址（补全后）、模型、温度、超时、Key 掩码、语言识别结果和候选文本、编辑器、最近一次请求的状态码/耗时/错误原文，全部打成一段可复制的文本 —— 里面没有明文 Key，可以直接贴出来。

## 判题结果非零怎么查

插件只负责把字敲进去，判题是 PTA 的事。判题非零分几种，处理方式完全不同：

| PTA 结果 | 典型原因 | 怎么办 |
|---|---|---|
| **非零返回（全部测试点 0 分，十几毫秒）** | 程序一启动就崩：① 函数定义头被删、只剩函数体 ② 缩进错乱 ③ Python 2/3 语法混用 | v1.7.0 起会拦住这类结构错误；先看日志里有没有 `✗ 结构错误` |
| 编译错误 | 语法用了判题机不支持的版本（Python 3.10 的 `match`、`list[int]`；C 用了 `gets`） | 换老语法；插件会提示这几类 |
| 运行错误 | 读入方式不对（该读多行只读一行）、数组越界、除零、第三方库不存在 | 看样例输入逐行对照；插件会把样例摊在日志里 |
| 答案错误 | 逻辑错，或**把样例输出写死了** | 换几组自己造的数据试；插件会警告「直接写了样例输出」 |
| 格式错误 | 行末多空格、该换行没换、多了提示文字 | 严格按样例逐字符对齐；插件会警告「请输入」这类提示语 |
| 超时 | Python 用 `input()` 逐行读大数据、O(n²) 写法 | 换 `sys.stdin.read().split()`；或换 C++ |
| 内存超限 | Python 开了超大 list | 边读边算，别 `readlines()` 全存 |

### 「非零返回」这一条要单独说

v1.6.0 及以前有一个真实 bug：`cleanCode` 剥开场白时，会把**任何以冒号结尾且不含 `;{}=` 的行**当成话术删掉 —— 包括 `def analyze_number(n):`、`if x:`、`for i in range(n):`、`class Main:`。结果模型明明生成了函数定义，落进面板时那一行没了，函数体顶格、后面几行还带缩进，PTA 一编译就崩，10 个测试点全是 `非零返回`。

v1.7.0 修了三处：

1. `cleanCode` 加了代码行白名单（`def/if/for/while/class/try/...` 开头一律不删），冒号结尾的代码行不会再被误伤
2. `lintCode` 增加结构检测：首行带缩进、第 2 行缩进跳变但第 1 行不是块头、顶层 `return` 却没有 `def`、题目要求函数却没有函数定义 —— 命中任一即标 `✗ 结构错误`
3. 有结构错误时，**「解题并输入」会拒绝自动输入**，先把问题摆在你面前，而不是把坏代码敲进编辑器再让你提交

**v1.6.0 起，生成代码后插件会做一次静态自检**，命中就在日志里标 ⚠：

1. 输出里带「请输入 / 结果是 / 答案」这类提示文字
2. `import numpy / pandas / requests` 这类第三方库
3. Python 用了 3.9+ 才有的 `list[int]`、3.10 的 `match`、3.8 的 `:=`
4. 代码里直接写了样例输出的内容（换数据必错）
5. 样例输入是多行，但代码只调了一次 `input()`
6. `print(..., end="")` 这类「确认一下题目要不要换行」

同时把题面的样例输入 / 输出摊在日志里（`⏎` 表示换行），提交前照着跑一遍最快。

**自查顺序**（按命中率排）：

1. 日志里的样例输入复制出来，本地跑生成的代码，逐字符比对输出（尤其行末空格和结尾换行）
2. 看有没有 ⚠ 自检提示和 ✗ 结构错误
3. 自己再造一组边界数据（0、1、最大值、重复元素）
4. 题目若有「使用循环 / 不能用公式」这类约束，确认代码遵守了
5. 都不对就把题目 + 生成代码发出来，按样例手推一遍

## API Key 与会话安全

这一版把 Key 当成「只该在扩展里活着的东西」处理：

| 措施 | 具体做法 |
|---|---|
| 不回填 DOM | 保存后输入框永远是空的，只显示 `已保存 sk-****abcd`。PTA 页面脚本就算拿到面板的 shadow root，也读不到明文 |
| 调试接口脱敏 | `window.__PTA_TYPER__.aiCfg()` 只返回 `hasKey` 和 `keyHint`（掩码），没有 `apiKey` 字段 |
| 日志脱敏 | 保存、启动、报错都只打 `sk-****abcd`；后台在把错误信息交给页面之前，会先把 `sk-…`、`Bearer …`、`api_key: …` 全部替换成 `****` |
| 只在后台发请求 | 页面上下文不持有 Key，也不发请求（顺便绕开 PTA 的 CSP） |
| 只走 https | 非 `https://` 的接口地址直接拒绝，只有 `127.0.0.1` / `localhost` 例外（本地 Ollama 之类） |
| 不跟随跳转 | `redirect: 'error'`，防止中转站 302 到别处把 `Authorization` 带过去 |
| 不带 cookie / Referer | `credentials: 'omit'`、`referrerPolicy: 'no-referrer'`、`cache: 'no-store'` |
| 响应大小上限 | 2 MB，超出直接拒，防止恶意中转站把后台内存吃满 |
| 超时与中断 | 请求有预算（默认 90s）；面板「停止」会顺手 `AbortController.abort()`，后台立刻断流，不会继续烧 token |
| 会话存储可选 | 「记住 Key」不勾时，Key 只进 `storage.session`（进程内存），关浏览器即失效 |
| 一键清除 | 「清除 Key」把 `storage.local` 和 `storage.session` 里的都删掉 |

注意：浏览器扩展没有办法给你的 Key 做「真加密」—— 扩展要能自己解密，密钥就必然和它放在一起。所以这里做的是「缩小暴露面」：不落 DOM、不进日志、不进页面上下文、不上明文 http。真正的最小化做法是不勾「记住 Key」，每次会话现填。

## 判题语言

面板顶部有一行「判题语言」，默认 **自动识别**，顺序是：

1. 面板下拉里手动选了语言 → 直接用，不再猜
2. PTA 的语言下拉（Ant Design Select / 原生 select 的当前选中项），`Python (python3)`、`C++ (g++)`、`C# (mono)` 这些写法都认
3. 页面工具栏文字里出现的语言名
4. 编辑器里已经有代码 → 按代码特征反推（`#include` + `scanf` 是 C，`package main` + `bufio` 是 Go……）
5. 都没有 → 交给模型按「C++ 优先、题目要求 Python 就 Python 3」写，并在日志里提示你可以手动指定

认出来的语言会写在日志第二行（`语言 C++` / `依据 下拉框：C++ (g++)`）。如果你发现识别错了，直接在面板下拉里选对的那门 —— 选择会记住，之后每次解题都按它生成。

语言规格（读入写法、收尾要求、代码特征）都在 `lang.js` 里，加一门语言只需要往 `LANGS` 表里补一条，不用碰 `content.js`。

## 使用

**方式一：AI 一把梭**

1. 打开题目页（地址里有 `/problems/`），让题面完整显示出来
2. 点「AI 解题」→ 插件抓题面 → 调模型 → 代码回填到面板输入框
3. 看一眼代码，点「开始输入」敲进编辑器
4. 点「提交本题作答」

想省一步就点「解题并输入」，它会生成完直接开始敲。

**方式二：自己写代码**

1. 打开 PTA 的代码提交页，等代码编辑器加载出来
2. 右下角会出现面板
3. **先把要提交的代码贴进面板的输入框**（这一步粘贴的是插件自己的框，PTA 看不到）
4. 用鼠标点一下 PTA 的代码区（让它拿到焦点）
5. 点「开始输入」
6. 等进度条跑完，确认代码无误，再点「提交本题作答」

输入过程中**不要切走标签页**，也不要点别的窗口 —— CDP 的键盘事件只送到当前前台页面。

## AI 解题是怎么抓题的

PTA 的 DOM 换过好几版，写死选择器迟早失效，所以用关键词打分：

1. 遍历页面上所有可见的 `div / section / article / main / form`
2. 每个容器统计它包含多少个题面关键词（`输入格式`、`输出格式`、`输入样例`、`输出样例`、`题目描述`……）
3. 命中少于 2 个的直接扔掉
4. 剩下的按「命中数降序、文本长度升序」排序，取第一个

取最短的那个是关键 —— 命中数相同的情况下，越短的容器越贴近题面本身，不会把侧边栏、讨论区、提交记录一起带进去。

标题取 `h1`，没有就退回 `document.title`。

## 面板上的按钮

| 按钮 | 作用 |
|---|---|
| AI 解题 | 抓题面 → 调模型 → 代码回填到输入框，不会自动输入 |
| 解题并输入 | 上一步做完直接接「开始输入」 |
| 开始输入 | 逐字符敲进去，敲完自动逐行比对缩进 |
| 停止 | 立刻中断输入，已输入的部分保留；如果 AI 请求还在跑，会一起 `abort` 掉 |
| 体检 | 打印页面结构：用的什么编辑器、选中的是哪个元素、当前多少字。装完第一次用先点这个 |
| 检视缩进 | 把编辑器和面板里的代码逐行对照，标出哪一行的缩进多了、少了，空格用 `·` 显示 |
| 修正缩进 | 按面板里的代码重新对齐每一行的行首缩进，不动正文 |
| 清空代码区 | 全选 + 删除，把编辑器清干净 |
| 节奏 | 循环切换 标准 / 快速 / 慢速 |

## 模型输出怎么清洗

模型十个里有八个会给你包一层 markdown 围栏，或者加一句「以下是代码」。清洗按顺序做：

1. 抓第一个 ```` ``` ```` 围栏里的内容（围栏标签是什么语言都行，`cpp`、`java`、`rust`、不写标签，都认）
2. 没有闭合围栏时，只剥掉开头那一行围栏和结尾残留的围栏
3. 从上往下删掉「以下是代码」「好的，下面是完整实现」这类开场白行：判据是「中文行且几乎不含代码标点」或者英文客套句（Here is / Sure / Below…）。`#include <stdio.h>`、`public class Main {`、`#!/bin/bash` 都不会被误删
4. 三个以上连续空行压成一个
5. 末尾补一个换行

清洗完还会判一次「像不像代码」：指定了语言就按该语言的特征正则看（C 看 `#include` / `scanf` / `int main`，Java 看 `public class` / `System.out`，Go 看 `package main` / `bufio`……），一条特征都不沾的长文本会在日志里提醒一句，但不拦你。

生成后会顺手打两行预览（首行、末行），以及「没看到读入语句」「没看到输出语句」这类提醒 —— 判断用的是当前语言的读入/输出写法，不再拿 `input()` / `print()` 去套所有题。有些题确实只输出不输入，但多数时候是模型漏了。


## 自动缩进：PTA 时有时无是怎么坑人的

PTA 的代码框在回车之后，有时候会照着上一行补一串空格，有时候一个都不补。还有极少数情况会反过来，把你打进去的行首空格吃掉。

这三种行为组合起来，同一段代码交两次可能得到三种不同的结果：

| 你打的 | PTA 干的 | 交上去的 |
|---|---|---|
| `    return 0`（4 空格） | 回车后自动补 4 个 | `        return 0`（8 个，缩进翻倍） |
| `        x = 1`（8 空格） | 一个都不补 | `x = 1`（0 个，缩进全丢） |
| `    y = 2`（4 空格） | 边打边吃掉行首空格 | `y = 2`（0 个） |

Python 对缩进敏感到一个空格都不能差，所以这三种情况全都会报 `IndentationError`。

**1.1.0 的处理方式是逐行校正**，不是打完再统一修：

```
每行开始
  ↓ 发回车
  ↓ 编辑器自动补了 N 个空格（可能 0 个，也可能照抄上一行）
  ↓ 读当前行真实的缩进
  ↓ 和目标缩进比：少了就补空格，多了就 Home → 右移 N 格 → Delete 掉多的
  ↓ 确认行首正好是目标个数的空格
  ↓ 才开始打这一行的正文
```

日志里会打 `编辑器自动补缩进 N 次，已当场校正 M 行`。

**1.1.2 又加了一道：每行打完当场验，不对就整行重写。**

**1.1.3 再往前挪一步：空格打完就量，多了当场删。**

**1.1.4 修回车被吞 —— 这是最要命的一个。**

CodeMirror 在补全、补括号的时候会把 Enter 吃掉。吞掉之后光标还停在原行，后面整行的内容全粘上去：

```
n //= 2  else:            ← else: 粘到上一行了
n = 3 * n + 1cnt += 1     ← cnt += 1 也粘了
```

行号一错位，后面每一行的缩进判断都跟着错，这就是你看到的「有的没打上」。

1.1.4 每次回车都验一次：按完读全文行数，没 +1 就是被吞了，再按一次，最多三次。日志会打 `⚠ 回车没生效（行数没变），再按一次`。

**同时把「整串一次插入」全撤了。** 1.1.2 / 1.1.3 为了让空格不出双份，用了 `Input.insertText` 一次插一整行。结果 PTA 把这个当成粘贴，弹「禁止复制粘贴」。

现在全部回到逐按键：`isTrusted === true`、`inputType = insertText`、零 `paste` 事件，和手敲没有区别。

那两个毛病靠「打完立刻量」解决，不靠换输入方式：

| 毛病 | 怎么治 |
|---|---|
| 空格变两个 | 打完量这一行长度，多出来的按 Backspace 删 |
| 回车被吞 | 打完数行数，没 +1 就再按 |
| 缩进补两次 | 回车后等编辑器落定再量，补完再量一次 |

行内的空格和行首的缩进是两个不同的问题。行首是「补几次」，行内是「插几个」：

| 现象 | 谁干的 | 1.1.3 怎么处理 |
|---|---|---|
| `if n % 2 == 0:` → `if  n  %  2  ==  0:` | 编辑器把一次空格插成两个 | 每打完一个空格立刻量这一行的长度，多出来的按 Backspace 删掉 |
| `    return 0` → `        return 0` | 自动缩进 + 我们补的，两头都补 | 回车后等编辑器落定再量，补完再量一次，多了删 |
| `    y = 2` → `y = 2` | 编辑器吃行首空格 | 补回去 |

空格这一步的做法是：

```
打空格前 → 记下这一行有多长
插入一个空格（走一次性 insertText，不是逐按键）
等 34ms 让编辑器落定
再量一次这一行 → 比刚才多 1 个字符是正常，多 2 个就是被插成两个了
多了就按 Backspace 回删，删到刚好
```

日志会打 `空格被插成 2 个，已回删 1 个`，结尾汇总 `有 N 个空格被编辑器插成两个，已当场回删`。

这样做的好处是**根本不依赖事后整行重写**。空格一多就当场纠回来，后面的字符接着往正确的位置打，不会错位。

缩进还有第二种翻车方式 —— 不是行首，是**行内**。打 `if n % 2 == 0:` 的时候，中间那几个空格可能被编辑器插成两个，变成 `if  n  %  2  ==  0:`。这行的报错信息还会把行号带偏，下面每一行跟着错一位或两位。

1.1.1 只能打完全篇再比对，那时候已经错了一片。1.1.2 改成**每一行打完立刻读回来比**：

```
打完一行
  ↓ 停 120ms 让编辑器落定
  ↓ 读这一行的完整内容
  ↓ 和期望行逐字符比
  ↓ 不一样 → 日志指出差异 → 整行重写
```

整行重写的做法是：`Ctrl+Home` 回到文档开头 → 走到这一行 → `Home` 两次到真正行首 → `Shift+End` 选中整行 → `Delete` 删掉 → **一次性插入整行**。

最后一步是关键。不用逐字符重打，因为逐字符会再触发一遍「空格变两个」，等于白重写。走的是一次性 `Input.insertText`（输入法上屏路径，`inputType` 仍是 `insertText`，不产生 `paste`），一次落一整行，编辑器没有插入两次的机会。

日志长这样：

```
  ⚠ 第 2 行不对，整行重写
    期望 │if·n·%·2·==·0:│
    实际 │if··n··%··2··==··0:│
  ✓ 第 2 行重写成功
```

结尾会汇总 `有 N 行打完当场对不上，已逐行重写修正`。只要看到这行且没报「重写后还是不对」，交上去的就是对的。

全部打完之后还会自动做一次**逐行比对**。对不上时**不会清空重来** —— 输进去的内容原样留着，日志会指出具体哪一行错、错多少个空格：

```
— 逐行对照（目标 4 行 / 实际 4 行）—
  第 4 行：缩进 0 个空格（应为 4，少了 4）
    目标 │····return·0│
    实际 │return·0····│
  → 汇总：缩进少了 1 行
  → 行首空格被编辑器吃掉了，点「修正缩进」可以补回来
```

`·` 就是空格，一行几个点就是几个空格，肉眼能数。

看到这种提示，点**「修正缩进」**即可。它做的事是：全选 → 回行首 → 逐行把行首空格调整到正确个数，正文一个字都不动。比清空重打快得多。

## 三个按钮怎么配合用

```
装完 → 体检（确认能找对编辑器）
  ↓
打一段 3 行的短代码试水
  ↓
跑完看日志：✓ 逐行比对通过 → 直接提交
  ↓
✗ 对不上 → 点「检视缩进」看是哪一行 → 点「修正缩进」
  ↓
还不行 → 清空代码区，把代码里的缩进改成 4 个空格的倍数再重来
```

## 四档速度

| 档位 | 间隔系数 | 输入通道 | 100 行代码大约 | 适合 |
|---|---|---|---|---|
| 标准 | ×1 | 逐字符 | 1 分 40 秒 | 默认，最像人 |
| 快速 | ×0.45 | 逐字符 | 40 秒 | 赶时间，且确认平台不看速度 |
| 极速 | ×0.2 | 批量 18 字/条 | 15 秒 | 长代码，追求快 |
| 闪电 | ×0.08 | 批量 32 字/条 | 8 秒 | 特别长的代码，或者只是自己练习 |

「节奏」按钮循环切这四档，日志会写明当前走的是哪条通道。

**批量通道是怎么快的**：以前每个字符都要 `页面 → service worker → CDP` 走一个来回；极速/闪电档把一小段字符一次交给后台，后台再逐个发 `Input.dispatchKeyEvent`。页面收到的仍然是一个个字真实按键（`isTrusted === true`），只是省掉了几百次消息往返 —— 长代码实测快 3 到 5 倍。

代价：批量档不再逐字符检查「编辑器有没有把空格插成两个」，改成每行打完统一核对，不一致就整行重写。行首缩进仍由 `fixIndent` 逐行校正，所以缩进不会漂。

节奏不是固定间隔，是按字符类型变的（逐字符档）：

- 普通字符 45–110ms
- 连续空格（缩进）压到 22–48ms，人会顺手带过
- 换行后停 180–420ms
- 每 40 个字符左右来一次 280–700ms 的长停，像在想下一行

这个分布是为了让时间戳看起来像人敲的，不是为了快。

## 兼容性：Chrome / Edge / 其他

| 浏览器 | 输入通道 | 说明 |
|---|---|---|
| Chrome 116+ | CDP 真实按键 | 主路径 |
| Edge / Brave / Opera / Vivaldi / 360 / QQ 浏览器 | CDP 真实按键 | 同为 Chromium 内核，行为和 Chrome 一致 |
| Firefox 115+ | 页面内合成事件（兼容模式） | 没有 `chrome.debugger`，插件会自动降级，`isTrusted=false` |
| Safari | 页面内合成事件（兼容模式） | 同上；Safari 对扩展 API 支持有限，属于「能跑」级别 |

启动日志第二行会直接写清楚当前是哪条通道：

```
PTA 键盘模拟 v1.5.0 已就绪 · Edge
  输入通道：CDP 真实按键（isTrusted=true，无 paste）
```

兼容模式下会显示：

```
  ⚠ 兼容模式：这个浏览器没有 chrome.debugger，输入走页面内事件（isTrusted=false，判题页可能识别为脚本输入）
```

兼容模式用的顺序是 `document.execCommand('insertText')` → 直接改 `value` + 派发 `input`，所以 CodeMirror / Monaco / Ace 都能进字，但它产生的事件不是浏览器可信事件。**在 PTA 上请优先用 Chromium 系浏览器**；兼容模式主要是给 Firefox、内嵌浏览器、或者 CDP 被占用（F12 开着）时兜底。

安装：Chrome / Edge 都是「加载已解压的扩展程序」。manifest 里 `minimum_chrome_version` 写的是 116，Edge 也按这个字段判断，低于这条线会直接拒绝加载。

## 装完先做这三件事

**第一件事：点「体检」**

日志会打出：

```
— 页面结构 —
  CodeMirror：有，实例可用（能准确读到全文）
  选中的编辑器：<textarea> .inputarea 0x0 在 CodeMirror 里
  实际接收键盘的元素：<textarea> .inputarea
  当前内容：0 字
```

如果显示 `选中的编辑器：（没找到）`，说明这个页面的代码区还没渲染出来，或者 PTA 换了实现 —— 把这几行发我。

**第二件事：拿一段 3 行的短代码试**

```
a = 1
b = 2
print(a + b)
```

跑完看编辑器里是不是正好三行。这是最省时间的验证，比拿 100 行去试快得多。

**第三件事：手动确认焦点**

点「开始输入」前，用鼠标点一下代码区。插件自己也会尝试聚焦，但页面拿不到焦点时点了也白点。

## 常见问题

**面板没出现**

刷新页面。还不行就去 `chrome://extensions/` 看插件有没有报错。

**浏览器顶部弹出「已开始调试此浏览器」黄条**

正常现象。CDP 需要挂上调试器才能发按键，输入结束会自动断开，黄条也就消失了。中途点黄条上的「取消」会让输入中断。

**输入到一半停了**

看日志最后一行。常见的是：

- `✗ 第 N 个字符发不出去：...` —— 调试权限被拒。关掉 F12 开发者工具再试
- `⚠ 点不进编辑器（focus 失败）` —— 先手动点代码区
- `⏹ 手动停止` —— 点了停止按钮

**字数对不上**

日志会打 `⚠ 已发 N 字，但编辑器里只有 M 字`，紧跟着的「逐行对照」会指出差在哪一行。已经打进去的内容会保留，不会被自动清掉。

**提交后报 IndentationError**

说明缩进和你的代码不一致。点「检视缩进」看具体哪行，`·` 的个数就是空格个数。再点「修正缩进」对齐。

如果修正后还是错，多半是代码里混了 Tab。这个插件统一按空格处理缩进 —— 把源码里的 Tab 全换成 4 个空格再贴进来。

**AI 解题报 `✗ 抓不到题面`**

确认你在题目页，不是题库列表页。地址里要有 `/problems/`。如果题面还没渲染完，等一秒再点。

实在抓不到就手动把题面复制到输入框里，自己写代码。

**AI 解题报 `HTTP 401` / `HTTP 403`**

Key 不对、没余额、或者填了带空格的。重新复制一遍，注意别把换行带进去。

**AI 解题报 `HTTP 404`**

接口地址填错了。DeepSeek 填 `https://api.deepseek.com/v1`，末尾不要多加 `/`。

**AI 生成的代码跑不过**

模型不是每次都一次对。三个自查点：

1. 日志里有没有警告「没看到读入语句」—— 有的话这题八成要读输入（C 的 `scanf`、Java 的 `Scanner`、Go 的 `bufio.Scanner` 都算读入，不只看 Python 的 `input()`）
2. 输出格式对不对：题目要求 `1 2 3` 还是 `1\n2\n3`，空格数量对不对
3. 题目里的特殊约束（「使用循环」「不要用 sort」）模型有没有遵守

改完再点「开始输入」重敲。面板的输入框可以直接编辑。

**语言识别不对 / 生成的语言不是编辑器里选的那门**

面板顶部「判题语言」下拉里直接选对的那门，之后就一直按它生成。选完日志会打「判题语言：XXX（已记住）」。

常见原因是 PTA 的语言下拉不在新版的 `.ant-select-selection-item` 里（改了类名）。手动指定是最稳的兜底。

**面板在别的网站上不出现**

这是故意的：v1.4.0 起 content script 只注入 `pintia.cn` / `*.pintia.cn`，`localhost`、`file://` 和普通网站都不再插浮窗。要在本地 mock 页调试，直接打开 `test/mock-pta.html`（它自己 `<script>` 加载 `lang.js` + `content.js`），不需要装扩展。

**AI 解题报 `请求超时`**

默认预算 90 秒。`deepseek-reasoner` 在难题上有可能想更久，去「AI 设置」把超时调到 150–180 秒。中途不想要了，直接点「停止」，后台会 `abort` 掉，不会继续计费。

**极速 / 闪电档出现「整行重写」**

批量通道不逐字符检查空格，靠行末整行核对。某些题目的编辑器会在行首自动补缩进，导致那一行和面板里的代码差一个空格 —— 日志会打「第 N 行不对，整行重写」，重写后通常就对上了。如果频繁出现，换回「标准 / 快速」档，那一档是逐字符实时纠偏的。

**关闭浏览器后 Key 没了**

「AI 设置」里的「记住 Key」没勾。勾上会存 `storage.local`；不勾只放 `storage.session`（进程内存），关浏览器即失效 —— 这是有意的取舍。

**兼容模式下平台提示「检测到脚本输入」**

兼容模式没有 `chrome.debugger`，只能合成事件，`isTrusted` 必然是 `false`。换 Chrome / Edge 等 Chromium 浏览器即可回到真实按键通道。

**点「测试」提示「接口域名 xxx 还没授权」**

manifest 只预授权了 `deepseek.com` 和 `pintia.cn`。到 `chrome://extensions/` → 本扩展「详情」→ **网站访问权限** 里放行；或者换回 DeepSeek 官方地址。

**提交后判错**

插件只负责把字敲进去，不负责代码对不对。先在本地跑一遍。

## 测试脚本

| 脚本 | 端口 | 验证什么 |
|---|---|---|
| `test/run-check.mjs` | 9346 | 完整流程：面板注入、找编辑器、逐字符输入、内容一致、零粘贴、清空；另外验证极速档批量通道 |
| `test/run-cdp.mjs` | 9348 | CDP 通道本身：字符、空格、回车、中文都进得去，`isTrusted` 为 true，零粘贴 |
| `test/run-indent.mjs` | 9349 | 缩进：识别翻倍/丢失、自动缩进开着和关着都对、吃缩进后能靠「修正缩进」补回 |
| `test/run-ai.mjs` | 9350 | AI 解题：抓题命中、prompt 带题面、代码清洗、回填输入框、401 路径、中断请求、Key 不回填 DOM、语言识别与手动锁定 |
| `test/run-compat.mjs` | 9351 | 兼容模式：伪装成没有 `chrome.debugger` 的浏览器，插件不崩、自动降级、内容仍一致、且不发批量消息 |
| `test/unit-ai-base.mjs` | — | 接口地址拼装的九种写法 |
| `test/net.mjs` | — | 安全工具单测：https 白名单、Key 掩码、错误信息脱敏、超时钳制 |
| `test/lang.mjs` | — | 语言库单测（不用浏览器）：43 种语言的名称识别、prompt 组装、围栏/开场白清洗、代码判定、读入输出自检 |

```
cd "C:\Users\18125\Desktop\pta-typer-ai"
node test\lang.mjs
node test\net.mjs
node test\run-check.mjs
node test\run-cdp.mjs
node test\run-indent.mjs
node test\run-ai.mjs
node test\run-compat.mjs
node test\unit-ai-base.mjs
```

全跑出 `结果：通过 N，失败 0` 才算正常。

## 许可与免责

- 代码以 [MIT License](LICENSE) 发布。
- 使用条款、学术诚信要求、第三方 AI 服务说明、责任限制见 [DISCLAIMER.md](DISCLAIMER.md)。
- 再分发时请一并保留 `LICENSE` 与 `DISCLAIMER.md`。

---

# PTA Keyboard Input Simulator

## Which AI services are supported

> [!WARNING]
> **Read [DISCLAIMER.md](DISCLAIMER.md) before use.**
>
> This project is not affiliated with, endorsed by, or authorized by PTA / pintia.cn, Zhejiang University, Harbin Institute of Technology, or DeepSeek.
> It is for personal study and research on automated input only; **you are solely responsible for the correctness and compliance of what you submit**.
> If your course or institution forbids AI assistance and automated submission, do not use this tool.
> Dispatching real key events via CDP may violate the platform's terms of service; any account restriction or penalty resulting from it is unrelated to the project author.
>
> By downloading, installing, or using this software you acknowledge that you have read and accepted all terms. If you disagree, stop using it and delete it immediately.

Types a piece of code character by character into the PTA code editor at a human-like typing pace.

Every character the page receives is a real keyboard event with `isTrusted === true`; no `paste` is ever generated and the clipboard is never touched.

The judge language is not limited to Python — the extension reads PTA's language dropdown (falling back to the code already in the editor), generates a solution for the current language, and covers **43 languages**: C / C++ / C# / Java / Kotlin / Scala / Groovy / Python 2 / Python 3 / Go / Rust / Swift / Objective-C / JavaScript / TypeScript / PHP / Ruby / Perl / Lua / Bash / R / Julia / Haskell / OCaml / F# / Visual Basic / Pascal / Fortran / MATLAB / Octave / Dart / Zig / Nim / Crystal / Clojure / Scheme / Common Lisp / Erlang / Elixir / Prolog / COBOL / Assembly / SQL / D. If the language cannot be detected, you can lock one manually in the panel dropdown.

## Why Ctrl+V alone does not work

PTA installs at least three layers of detection on the code editor:

| Detection point | What it watches | What a direct paste does |
|---|---|---|
| `paste` event | `document.addEventListener('paste')` | Fires and is recorded as "pasted" |
| `beforeinput` | `e.inputType === 'insertFromPaste'` | Fires, same as above |
| Typing rhythm | Records the timestamp of every `input` | Hundreds of characters at once is obviously not human |

If any of these triggers, the submission is marked yellow at best and the whole problem may be judged invalid at worst.

This extension takes a fourth path — **the browser debugging protocol**.

## How it works

```
Page script ──chrome.runtime──▶ background ──chrome.debugger──▶ Chrome core
                                                        │
                                          Input.dispatchKeyEvent
                                                        ▼
                                              page receives real key events
```

## Installation

1. Open `chrome://extensions/`
2. Turn on "Developer mode" in the top-right corner
3. Click "Load unpacked" and select this folder
4. After installing, check `chrome://extensions/` and confirm the version is `1.7.3`

The panel is injected only into `pintia.cn` / `*.pintia.cn`: it does not appear on problem lists, blogs, or other sites, and it does not read those pages.

On the first PTA page load after installation, the browser shows a yellow "started debugging this browser" bar — that is the CDP channel at work, and it disappears on its own after a few seconds.

## Configuring AI

Expand "AI settings" in the panel and fill in:

| Field | What to enter |
|---|---|
| Endpoint | `https://api.deepseek.com/v1` |
| API Key | Create one at [platform.deepseek.com](https://platform.deepseek.com/api_keys); it starts with `sk-` |
| Model | `deepseek-chat` (fast, cheap); for stronger reasoning use `deepseek-reasoner` (roughly twice as slow) |
| Temperature | `0.2` is fine; solving problems needs no divergence. **Leave blank = do not send the parameter** (for reasoning models) |
| Timeout | Default 90 s, range 15–180 s. `deepseek-reasoner` thinks longer; you can raise it to 150 |
| Remember Key | Checked = stored in `chrome.storage.local`; unchecked = kept only in `storage.session` and gone when the browser closes |

Click "Save", then "Test" to verify.

The endpoint accepts any OpenAI-compatible service, relays included — enter `https://your-relay/v1` and it automatically appends `/v1/chat/completions`. However, apart from `deepseek.com` and `pintia.cn`, other domains have no default access (the manifest pre-authorizes only these two). On first use you will be prompted to allow it in `chrome://extensions/` → this extension "Details" → **Site access**. This way the extension does not ask for "read all your data on all websites" at install time.


The extension speaks one dialect: `POST {your endpoint}/chat/completions`, with a request body of `{model, messages, stream:false, temperature?}`; it reads `choices[0].message.content` from the response (also handles array parts, legacy `choices[].text`, and top-level `content`). So the criterion is not "which vendor" but **whether the vendor has an OpenAI-compatible endpoint**.



### Plug and play (enter the URL and model name)

| Service | Endpoint | Model name example | Notes |
|---|---|---|---|
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` / `deepseek-reasoner` | Default; domain pre-authorized |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` / `gpt-4.1` | Domain permission required |
| Kimi / Moonshot | `https://api.moonshot.cn/v1` | `moonshot-v1-8k` | |
| Qwen (DashScope) | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` | Must use the compatible-mode path |
| Zhipu GLM | `https://open.bigmodel.cn/api/paas/v4` | `glm-4-flash` | Entering `/v4` auto-appends `/chat/completions` |
| SiliconFlow | `https://api.siliconflow.cn/v1` | `Qwen/Qwen2.5-Coder-32B-Instruct` | |
| OpenRouter | `https://openrouter.ai/api/v1` | Any upstream model name | One gateway for all providers |
| Groq | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` | |
| Ollama (local) | `http://127.0.0.1:11434/v1` | `qwen2.5-coder:7b` | http allowed for local hosts |
| LM Studio (local) | `http://127.0.0.1:1234/v1` | Model name loaded locally | |
| OneAPI / NewAPI relay | `https://your-domain/v1` | Depends on the backend | Use this to reach all models via one URL |
| Gemini (via compatibility layer) | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.0-flash` | Gemini's official OpenAI-compatible endpoint |

### Not usable directly (reported explicitly instead of letting you guess at a 404)

| Endpoint | Why not | What to do |
|---|---|---|
| `https://api.anthropic.com/v1/messages` | Anthropic native protocol: `x-api-key` header + `anthropic-version` + top-level `system`; response in `content[].text` | Convert via one-api / new-api to OpenAI-compatible, or use an official OpenAI endpoint |
| `...:generateContent` (Gemini native) | Request body and response structure are different | Use the `v1beta/openai` URL above |
| `https://x.openai.azure.com/...` | Requires `api-version` query parameter + `api-key` header; not Bearer | Put a gateway in front, or use the official OpenAI URL |
| ChatGPT / Kimi / Ernie web UI | No public API, only web sessions | No way; use an API Key |
| OAuth services such as Copilot | Requires an OAuth flow to obtain a token | Not supported |

### Compatibility details (handled already)

- **Blank temperature = not sent**: `o1` / `o3` / `gpt-5` accept only the default temperature; sending `0.2` returns 400. Clear the temperature field in the panel.
- **Automatic retry on parameter errors**: if the endpoint returns 400 / 415 / 422 complaining about `temperature` or similar, the background strips the temperature and retries once instead of failing immediately.
- **Response shapes**: `choices[0].message.content`, array parts, legacy `choices[0].text`, and top-level `content` (some relays pass the Anthropic response through unchanged) all yield the code.
- **URL completion**: `.../v1` → `.../v1/chat/completions`; `.../v4` → `.../v4/chat/completions`; a full endpoint is used as-is.
- **HTTPS only**: public `http://` endpoints are rejected outright; only `127.0.0.1` / `localhost` are allowed (local models).
- **One AI at a time**: the panel has a single configuration. To switch between DeepSeek and a local model, change URL + model + key and save again; to keep both, copy the extension folder and load it twice (two IDs, independent).

## Reading non-2xx API responses

When the panel log shows `✗ 调用失败：HTTP xxx`, match it against this table:

| Log | Actual cause | What to change |
|---|---|---|
| `HTTP 400` | Wrong model name; or model rejects `temperature` | Check the model name; leave "temperature" blank (auto-retries once without it) |
| `HTTP 401` | Invalid key, trailing space, or revoked | Copy the full key again |
| `HTTP 402` | Out of balance | Top up in the provider console |
| `HTTP 403` | Key not enabled for this model; or domain not authorized | Switch model; or allow site access in the extension details |
| `HTTP 404` | Endpoint or model does not exist | Enter the URL up to `/v1` (auto-appends `/chat/completions`); model name must match the console exactly |
| `HTTP 413` | Problem statement too long; request body over limit | Manually delete a few lines, or use a larger-context model |
| `HTTP 429` | Rate limited / quota exceeded | Wait 30–60 s, or switch model / lower frequency |
| `HTTP 5xx` | Server-side issue | Not your configuration; try again later |
| `请求根本没发出去 / Failed to fetch` | Domain not authorized, offline, or CORS disallowed by the service | `chrome://extensions` → Details → Site access |
| `返回不是 JSON` | URL points to a web page, or was intercepted by a login page / gateway | Confirm the URL is an API endpoint |
| `请求超时` | Model thinks too long / slow network | Switch to `deepseek-chat`; raise timeout to 150–180 s |

If unsure, click **"诊断" (Diagnose)** in the panel: it dumps version, browser, input channel, endpoint (after completion), model, temperature, timeout, masked key, language detection result and candidate text, editor, and the last request's status code / elapsed time / raw error into one copyable text block — with no plaintext key, safe to paste anywhere.

## Checking a non-zero judge result

The extension only types the characters; judging is PTA's job. Non-zero scores have several causes with completely different fixes:

| PTA result | Typical cause | What to do |
|---|---|---|
| **Non-zero return (all test points 0 points, ~10 ms)** | Program crashes on startup: ① function header deleted leaving only the body ② broken indentation ③ mixed Python 2/3 syntax | Since v1.7.0 this structure error is blocked; check the log for `✗ 结构错误` first |
| Compile error | Syntax uses a version the judge does not support (Python 3.10 `match`, `list[int]`; C `gets`) | Use older syntax; the extension warns about these |
| Runtime error | Wrong input reading (reads one line when several lines needed), array out of bounds, division by zero, missing third-party library | Compare against sample input line by line; the extension shows samples in the log |
| Wrong answer | Logic error, or **sample output hardcoded** | Try more self-made data; the extension warns when sample output is hardcoded |
| Presentation error | Trailing spaces, missing newline, extra prompt text | Align with the sample character by character; the extension warns about prompts like "请输入" |
| Time limit exceeded | Python uses `input()` line by line for large data, or O(n²) | Use `sys.stdin.read().split()`; or switch to C++ |
| Memory limit exceeded | Python keeps a huge list | Compute while reading; do not `readlines()` everything |

### About "non-zero return" specifically

v1.6.0 and earlier had a real bug: when `cleanCode` stripped the preamble, it deleted **any line ending with a colon that contained no `;{}=`** — including `def analyze_number(n):`, `if x:`, `for i in range(n):`, `class Main:`. The model generated a function definition, that line disappeared into the panel, the body was left at column 0 with indented following lines, PTA crashed on compile, and all 10 test points showed `非零返回`.

v1.7.0 fixed three things:

1. `cleanCode` gained a code-line whitelist (lines starting with `def/if/for/while/class/try/...` are never deleted); colon-ending code lines are no longer touched
2. `lintCode` gained structure checks: indented first line, indent jump at line 2 when line 1 is not a block header, top-level `return` without `def`, problem requires a function but no function definition — any hit marks `✗ 结构错误`
3. On a structure error, **"解题并输入" (solve and type) refuses to auto-type**, showing the problem to you instead of typing broken code into the editor for you to submit

**Since v1.6.0, the extension runs a static self-check after generating code**, marking ⚠ in the log on a hit:

1. Output contains prompt text like "请输入 / 结果是 / 答案"
2. Imports third-party libraries like `import numpy / pandas / requests`
3. Python uses `list[int]` (3.9+), `match` (3.10), `:=` (3.8)
4. Code hardcodes the sample output (wrong on any other data)
5. Sample input has multiple lines but the code calls `input()` only once
6. `print(..., end="")` — "confirm whether the problem wants a newline"

It also dumps the statement's sample input / output into the log (`⏎` marks a newline); running against them before submitting is fastest.

**Self-check order** (by hit rate):

1. Copy the sample input from the log, run the generated code locally, compare output character by character (especially trailing spaces and final newline)
2. Check for ⚠ self-check warnings and ✗ structure errors
3. Make your own boundary data (0, 1, maximum values, duplicate elements)
4. If the problem has constraints like "use loops / no formulas", verify the code obeys them
5. If still wrong, share the problem + generated code and trace by hand against the sample

## API Key and session security

This version treats the key as "something that should only live inside the extension":

| Measure | Implementation |
|---|---|
| No DOM refill | After saving, the input stays empty and shows only `已保存 sk-****abcd`. Even if a PTA page script obtained the panel's shadow root, it cannot read plaintext |
| Debug API masking | `window.__PTA_TYPER__.aiCfg()` returns only `hasKey` and `keyHint` (masked); no `apiKey` field |
| Log masking | Save, startup, and error logs show only `sk-****abcd`; before handing error text to the page, the background replaces `sk-…`, `Bearer …`, `api_key: …` with `****` |
| Requests only from background | The page context holds no key and sends no requests (also bypasses PTA's CSP) |
| HTTPS only | Non-`https://` endpoints are rejected, except `127.0.0.1` / `localhost` (local Ollama etc.) |
| No redirects followed | `redirect: 'error'`, preventing a relay's 302 from carrying `Authorization` elsewhere |
| No cookies / Referer | `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, `cache: 'no-store'` |
| Response size limit | 2 MB; rejected beyond that, preventing a malicious relay from exhausting background memory |
| Timeout and abort | Requests have a budget (default 90 s); the panel's "停止" (Stop) calls `AbortController.abort()` and immediately cuts the stream so tokens stop burning |
| Optional session storage | With "Remember Key" unchecked, the key goes only into `storage.session` (process memory) and vanishes when the browser closes |
| One-click clear | "清除 Key" (Clear Key) deletes from both `storage.local` and `storage.session` |

Note: a browser extension cannot truly encrypt your key — if the extension can decrypt it, the secret necessarily sits with it. So the goal here is "narrow the exposure surface": not in the DOM, not in logs, not in the page context, not over plaintext http. The true minimal approach is to leave "Remember Key" unchecked and enter it per session.

## Judge language

The panel's top row shows "判题语言" (judge language), default **auto-detect**, in this order:

1. Language manually selected in the panel dropdown → used directly, no guessing
2. PTA's language dropdown (current selection of an Ant Design Select / native select), recognizing `Python (python3)`, `C++ (g++)`, `C# (mono)` etc.
3. Language name appearing in the page toolbar text
4. Code already in the editor → inferred from code features (`#include` + `scanf` means C, `package main` + `bufio` means Go…)
5. None of the above → left to the model with "C++ preferred, Python 3 if the problem requires Python", with a log note that you can set it manually

The detected language is written on the log's second line (`语言 C++` / `依据 下拉框：C++ (g++)`). If detection is wrong, pick the right one in the panel dropdown — the choice is remembered and used for every subsequent solve.

Language specs (input syntax, finalization requirements, code features) live in `lang.js`; adding a language means adding one entry to the `LANGS` table without touching `content.js`.

## Usage

**Way 1: All-in-one AI**

1. Open a problem page (URL contains `/problems/`) and let the statement fully render
2. Click "AI 解题" (AI solve) → the extension grabs the statement → calls the model → fills the code into the panel input
3. Review the code, click "开始输入" (start typing) to type it into the editor
4. Click "提交本题作答" (submit answer for this problem)

To save a step, click "解题并输入" (solve and type): it starts typing right after generation.

**Way 2: Write your own code**

1. Open PTA's code submission page and wait for the editor to load
2. The panel appears in the bottom-right corner
3. **Paste the code into the panel's input first** (this paste goes into the extension's own box; PTA cannot see it)
4. Click inside PTA's code area with the mouse (so it has focus)
5. Click "开始输入" (start typing)
6. When the progress bar finishes, verify the code, then click "提交本题作答" (submit answer for this problem)

During typing, **do not switch tabs and do not click other windows** — CDP key events go only to the current foreground page.

## How AI solving grabs the problem statement

PTA's DOM has changed several versions; hardcoded selectors eventually break, so scoring uses keywords:

1. Iterate over all visible `div / section / article / main / form` on the page
2. For each container, count how many statement keywords it contains (`输入格式`, `输出格式`, `输入样例`, `输出样例`, `题目描述`…)
3. Discard anything with fewer than 2 hits
4. Sort the rest by "hit count descending, text length ascending" and take the first

Taking the shortest is key — with the same hit count, the shorter container is closer to the statement itself and will not drag in the sidebar, discussion, or submission history.

The title comes from `h1`, falling back to `document.title`.

## Panel buttons

| Button | Function |
|---|---|
| AI 解题 (AI solve) | Grab statement → call model → fill code into the input; does not auto-type |
| 解题并输入 (Solve and type) | The step above followed directly by "start typing" |
| 开始输入 (Start typing) | Type character by character, then auto-compare indentation line by line |
| 停止 (Stop) | Interrupt typing immediately, keeping what was typed; if an AI request is running, `abort` it too |
| 体检 (Health check) | Print page structure: editor type, selected element, character count. Click this first after installing |
| 检视缩进 (Inspect indent) | Compare editor and panel code line by line, marking lines with too much / too little indentation, spaces shown as `·` |
| 修正缩进 (Fix indent) | Re-align each line's leading indentation to the panel's code without touching line content |
| 清空代码区 (Clear editor) | Select all + delete to empty the editor |
| 节奏 (Pace) | Cycle through 标准 / 快速 / 慢速 |


## How model output is cleaned

Eight out of ten models wrap the answer in a markdown fence or add a line like "以下是代码". Cleaning goes in order:

1. Grab the content inside the first ```` ``` ```` fence (any language tag: `cpp`, `java`, `rust`, or none)
2. If no closing fence exists, strip only the opening fence line and any trailing leftover fence
3. Drop preamble lines from the top like "以下是代码" / "好的，下面是完整实现": the criterion is "a Chinese line with almost no code punctuation" or an English pleasantry (Here is / Sure / Below…). `#include <stdio.h>`, `public class Main {`, `#!/bin/bash` are never deleted by mistake
4. Collapse three or more consecutive blank lines into one
5. Append a trailing newline

After cleaning, it judges once more "does it look like code": with a language set, feature regexes are checked (C looks for `#include` / `scanf` / `int main`, Java for `public class` / `System.out`, Go for `package main` / `bufio`…). A long text hitting none of the features gets a log warning but is not blocked.

After generation it prints a two-line preview (first line, last line) and reminders like "no input statement seen" / "no output statement seen" — judged by the current language's input/output syntax, no longer applying `input()` / `print()` to every problem. Some problems output only, but usually the model missed something.

## Auto-indent: how PTA's intermittent behavior hurts

In PTA's code box, pressing Enter sometimes inserts a bunch of spaces copying the previous line, sometimes none. In rare cases it does the opposite and eats the leading spaces you typed.

These three behaviors combine so the same code submitted twice can produce three different results:

| What you type | What PTA does | What gets submitted |
|---|---|---|
| `    return 0` (4 spaces) | Auto-appends 4 after Enter | `        return 0` (8, doubled indent) |
| `        x = 1` (8 spaces) | Appends none | `x = 1` (0, indent lost) |
| `    y = 2` (4 spaces) | Eats leading spaces as you type | `y = 2` (0) |

Python is so sensitive to indentation that any of these three raises `IndentationError`.

**1.1.0 handles it by line-by-line correction**, not fixing everything after typing:

```
start of line
  ↓ send Enter
  ↓ editor auto-inserted N spaces (maybe 0, maybe copied from previous line)
  ↓ read the line's real indentation
  ↓ compare with target: insert spaces if too few, Home → right N → Delete if too many
  ↓ confirm the line starts with exactly the target number of spaces
  ↓ only then type the line's content
```

The log prints `编辑器自动补缩进 N 次，已当场校正 M 行`.

**1.1.2 added another layer: verify each line right after typing, rewrite the whole line if wrong.**

**1.1.3 went further: measure right after typing a space, delete surplus immediately.**

**1.1.4 fixed swallowed Enter — the worst one.**

CodeMirror swallows Enter while completing/closing brackets. With Enter swallowed, the cursor stays on the same line and the next line's content glues onto it:

```
n //= 2  else:            ← else: glued to the previous line
n = 3 * n + 1cnt += 1     ← cnt += 1 glued too
```

Once line numbers drift, every subsequent indentation check drifts too — that is the "some lines didn't get typed" you saw.

1.1.4 verifies each Enter: read the total line count after pressing; if it did not +1, Enter was swallowed, press again, up to three times. The log prints `⚠ 回车没生效（行数没变），再按一次`.

**At the same time, "insert whole string at once" was fully reverted.** 1.1.2 / 1.1.3 used `Input.insertText` to insert a whole line at once to avoid doubled spaces. PTA then treated that as paste and showed "禁止复制粘贴".

Now everything is back to per-key: `isTrusted === true`, `inputType = insertText`, zero `paste` events — no different from typing by hand.

Those two problems are fixed by "measure right after typing", not by changing the input method:

| Problem | Fix |
|---|---|
| Space becomes two | Measure the line length after typing; Backspace the surplus |
| Enter swallowed | Count lines after pressing; press again if not +1 |
| Indent added twice | Wait for the editor to settle after Enter before measuring; measure again after adding |
| In-line spaces vs line-header indent | Header is "how many times to add", in-line is "how many inserted" |

| Symptom | Who did it | How 1.1.3 handles it |
|---|---|---|
| `if n % 2 == 0:` → `if  n  %  2  ==  0:` | Editor inserts one space as two | Measure the line length right after each space; Backspace the surplus |
| `    return 0` → `        return 0` | Auto-indent + our own supplement, both add | Wait for the editor to settle after Enter; measure after adding; delete surplus |
| `    y = 2` → `y = 2` | Editor eats leading spaces | Put them back |

The space step works like this:

```
before typing a space → record the line length
insert one space (one-shot insertText, not per-key)
wait 34 ms for the editor to settle
measure the line again → +1 char is normal, +2 means it was inserted as two
if too many, Backspace back to exactly right
```

The log prints `空格被插成 2 个，已回删 1 个`, and summarizes at the end `有 N 个空格被编辑器插成两个，已当场回删`.

The benefit is **no reliance on after-the-fact whole-line rewrite**. As soon as a space doubles it is corrected on the spot, and the following characters go to the right position without drifting.

There is a second way indentation breaks — not at the line header but **in-line**. When typing `if n % 2 == 0:`, those spaces in the middle may be inserted as two, giving `if  n  %  2  ==  0:`. The error message for this line also skews line numbers, and every line below is off by one or two.

1.1.1 could only compare the whole text after typing, when a lot was already wrong. 1.1.2 changed to **read back and compare right after each line**:

```
line typed
  ↓ wait 120 ms for the editor to settle
  ↓ read the line's full content
  ↓ compare character by character with the expected line
  ↓ mismatch → log the difference → rewrite the whole line
```

Whole-line rewrite: `Ctrl+Home` to document start → go to this line → `Home` twice to true line start → `Shift+End` select the line → `Delete` → **insert the whole line at once**.

The last step is key. It does not re-type character by character, because per-character would trigger "space becomes two" again and waste the rewrite. It uses one-shot `Input.insertText` (the IME commit path, `inputType` is still `insertText`, no `paste`), dropping a whole line at once so the editor has no chance to insert twice.

The log looks like:

```
  ⚠ 第 2 行不对，整行重写
    期望 │if·n·%·2·==·0:│
    实际 │if··n··%··2··==··0:│
  ✓ 第 2 行重写成功
```

At the end it summarizes `有 N 行打完当场对不上，已逐行重写修正`. As long as you see that line and no "rewrite still wrong", what gets submitted is correct.

After everything is typed it runs one automatic **line-by-line comparison**. On mismatch it **does not clear and restart** — typed content stays as-is, and the log points out exactly which line is wrong and by how many spaces:

```
— 逐行对照（目标 4 行 / 实际 4 行）—
  第 4 行：缩进 0 个空格（应为 4，少了 4）
    目标 │····return·0│
    实际 │return·0····│
  → 汇总：缩进少了 1 行
  → 行首空格被编辑器吃掉了，点「修正缩进」可以补回来
```

`·` is a space: count dots to count spaces with the naked eye.

On such a prompt, click **"修正缩进" (Fix indent)**: select all → go to line starts → adjust each line's leading spaces to the right count without touching content. Much faster than clearing and retyping.

## How the three buttons work together

```
after install → 体检 (confirm the editor is found)
  ↓
try a short 3-line snippet
  ↓
check log: ✓ line-by-line compare passed → submit
  ↓
✗ mismatch → 检视缩进 (inspect indent) to find which line → 修正缩进 (fix indent)
  ↓
still wrong → 清空代码区 (clear editor), change indent in code to multiples of 4 spaces, retry
```

## Four pace levels

| Level | Interval factor | Input channel | ~100 lines of code | Suited for |
|---|---|---|---|---|
| Standard | ×1 | per-character | 1 min 40 s | Default, most human-like |
| Fast | ×0.45 | per-character | 40 s | In a hurry and sure the platform does not watch speed |
| Extreme | ×0.2 | batch 18 chars/message | 15 s | Long code, speed priority |
| Lightning | ×0.08 | batch 32 chars/message | 8 s | Very long code, or just self-practice |

The "节奏" (Pace) button cycles these four levels; the log states which channel is in use.

**How the batch channel is fast**: previously every character made a `page → service worker → CDP` round trip; Extreme/Lightning hand a short string to the background at once, and the background dispatches `Input.dispatchKeyEvent` one by one. The page still receives real key events (`isTrusted === true`), just with hundreds of message round trips saved — measured 3–5× faster on long code.

Cost: batch levels no longer check per character "did the editor insert the space as two"; they check once per line and rewrite the whole line on mismatch. Leading indentation is still corrected line-by-line by `fixIndent`, so indentation does not drift.

Pacing is not a fixed interval; it varies by character type (per-character levels):

- Normal characters 45–110 ms
- Consecutive spaces (indentation) 22–48 ms, as a human brushes past
- After newline, pause 180–420 ms
- Every ~40 characters, a long pause of 280–700 ms, as if thinking about the next line

This distribution is to make timestamps look human, not to be fast.

## Compatibility: Chrome / Edge / others

| Browser | Input channel | Notes |
|---|---|---|
| Chrome 116+ | CDP real key events | Main path |
| Edge / Brave / Opera / Vivaldi / 360 / QQ Browser | CDP real key events | Same Chromium core, behaves like Chrome |
| Firefox 115+ | In-page synthetic events (compat mode) | No `chrome.debugger`; the extension falls back automatically, `isTrusted=false` |
| Safari | In-page synthetic events (compat mode) | Same; Safari has limited extension API support, "runs" level |

The second startup log line states the current channel:

```
PTA 键盘模拟 v1.5.0 已就绪 · Edge
  输入通道：CDP 真实按键（isTrusted=true，无 paste）
```

In compat mode it shows:

```
  ⚠ 兼容模式：这个浏览器没有 chrome.debugger，输入走页面内事件（isTrusted=false，判题页可能识别为脚本输入）
```

Compat mode uses `document.execCommand('insertText')` → set `value` + dispatch `input`; CodeMirror / Monaco / Ace all accept characters, but the events are not browser-trusted. **On PTA prefer Chromium browsers**; compat mode is mainly fallback for Firefox, embedded browsers, or when CDP is occupied (F12 open).

Install: "Load unpacked" for both Chrome and Edge. `minimum_chrome_version` in the manifest is 116; Edge also honors this field and refuses to load below it.

## Three things to do after install

**First: click "体检" (Health check)**

The log prints:

```
— 页面结构 —
  CodeMirror：有，实例可用（能准确读到全文）
  选中的编辑器：<textarea> .inputarea 0x0 在 CodeMirror 里
  实际接收键盘的元素：<textarea> .inputarea
  当前内容：0 字
```

If it shows `选中的编辑器：（没找到）`, the code area has not rendered or PTA changed its implementation — send these lines to me.

**Second: try a short 3-line snippet**

```
a = 1
b = 2
print(a + b)
```

Check the editor has exactly three lines after running. This is the fastest verification, much faster than trying 100 lines.

**Third: confirm focus manually**

Click inside the code area with the mouse before clicking "开始输入" (start typing). The extension also tries to focus itself, but if the page cannot take focus clicking is useless.

## FAQ

**Panel does not appear**

Refresh the page. If still not, check `chrome://extensions/` for extension errors.

**Yellow "started debugging this browser" bar at the top**

Normal. CDP needs a debugger attached to send keys; it disconnects automatically when typing ends and the bar disappears. Clicking "Cancel" on the bar mid-typing interrupts input.

**Typing stops halfway**

Check the last log line. Common ones:

- `✗ 第 N 个字符发不出去：...` — debug permission denied. Close F12 DevTools and retry
- `⚠ 点不进编辑器（focus 失败）` — click the code area manually first
- `⏹ 手动停止` — the stop button was clicked

**Character count mismatch**

The log prints `⚠ 已发 N 字，但编辑器里只有 M 字`, followed by "逐行对照" pointing out the differing line. Typed content is kept and not auto-cleared.

**IndentationError after submit**

Indentation differs from your code. Click "检视缩进" (inspect indent) to see which line; the count of `·` is the space count. Then "修正缩进" (fix indent) to align.

If still wrong after fixing, tabs are probably mixed into the code. This extension treats indentation as spaces only — replace all tabs in the source with 4 spaces before pasting.

**AI solve reports `✗ 抓不到题面` (cannot grab statement)**

Confirm you are on a problem page, not a problem list. The URL must contain `/problems/`. If the statement has not finished rendering, wait a second and click again.

If it truly cannot grab, copy the statement into the input manually and write the code yourself.

**AI solve reports `HTTP 401` / `HTTP 403`**

Wrong key, no balance, or a key with spaces. Copy again, do not bring newlines in.

**AI solve reports `HTTP 404`**

Wrong endpoint URL. For DeepSeek use `https://api.deepseek.com/v1` and do not add a trailing `/`.

**AI-generated code fails**

The model is not right every time. Three self-check points:

1. Does the log warn "没看到读入语句" (no input statement seen) — this problem almost surely needs input (C `scanf`, Java `Scanner`, Go `bufio.Scanner` all count as input, not just Python `input()`)
2. Is the output format right: `1 2 3` or `1\n2\n3`, right number of spaces
3. Does the code obey special constraints ("use loops", "do not use sort")

Edit and click "开始输入" again. The panel input is editable.

**Wrong language detected / generated language is not the one selected in the editor**

Select the right one in the panel's top "判题语言" (judge language) dropdown; every solve after that uses it. The log prints `判题语言：XXX（已记住）`.

The common cause is PTA's language dropdown no longer being in the newer `.ant-select-selection-item` (class name changed). Manual selection is the stable fallback.

**Panel does not appear on other sites**

Intentional: since v1.4.0 the content script injects only into `pintia.cn` / `*.pintia.cn`; `localhost`, `file://`, and ordinary sites no longer get the floating panel. To debug a local mock page, open `test/mock-pta.html` directly (it `<script>`-loads `lang.js` + `content.js`), no extension install needed.

**AI solve reports `请求超时` (timeout)**

Default budget 90 s. `deepseek-reasoner` may think longer on hard problems; raise timeout to 150–180 s in "AI 设置" (AI settings). If you change your mind mid-way, click "停止" (Stop): the background `abort`s and stops billing.

**Extreme / Lightning shows "整行重写" (whole-line rewrite)**

The batch channel does not check spaces per character; it checks at line end. On some problems the editor auto-inserts indentation at line start, making the line differ by one space from the panel code — the log prints "第 N 行不对，整行重写" (line N wrong, rewriting whole line), and after rewrite it usually matches. If frequent, switch back to Standard / Fast, which correct per character in real time.

**Key is gone after closing the browser**

"记住 Key" (Remember Key) in "AI 设置" is unchecked. Checked stores in `storage.local`; unchecked keeps only `storage.session` (process memory), invalid after closing the browser — an intentional tradeoff.

**Compat mode: platform says "检测到脚本输入" (script input detected)**

Compat mode has no `chrome.debugger`, only synthetic events, so `isTrusted` is necessarily `false`. Switch to Chrome / Edge or another Chromium browser to return to the real key channel.

**Clicking "测试" (Test) says "接口域名 xxx 还没授权" (endpoint domain xxx not authorized)**

The manifest pre-authorizes only `deepseek.com` and `pintia.cn`. Go to `chrome://extensions/` → this extension "Details" → **Site access** to allow; or switch back to the official DeepSeek endpoint.

**Wrong answer after submit**

The extension only types the characters; it does not guarantee the code is correct. Run it locally first.

## Test scripts

| Script | Port | What it verifies |
|---|---|---|
| `test/run-check.mjs` | 9346 | Full flow: panel injection, editor found, per-character typing, content match, zero paste, clear; also verifies the Extreme batch channel |
| `test/run-cdp.mjs` | 9348 | The CDP channel itself: characters, spaces, Enter, Chinese all go in, `isTrusted` is true, zero paste |
| `test/run-indent.mjs` | 9349 | Indentation: detect doubling/loss, works with auto-indent on and off, eaten indent recoverable via "fix indent" |
| `test/run-ai.mjs` | 9350 | AI solve: statement grab hits, prompt includes statement, code cleaning, refill input, 401 path, request abort, key not refilled into DOM, language detect and manual lock |
| `test/run-compat.mjs` | 9351 | Compat mode: pretend a browser has no `chrome.debugger`, extension does not crash, falls back automatically, content still matches, no batch messages sent |
| `test/unit-ai-base.mjs` | — | Nine forms of endpoint URL assembly |
| `test/net.mjs` | — | Security utility unit tests: https allow-list, key masking, error text sanitization, timeout clamping |
| `test/lang.mjs` | — | Language library unit tests (no browser): name recognition for 43 languages, prompt assembly, fence/preamble cleaning, code judgement, input/output self-check |

```
cd "C:\Users\18125\Desktop\pta-typer-ai"
node test\lang.mjs
node test\net.mjs
node test\run-check.mjs
node test\run-cdp.mjs
node test\run-indent.mjs
node test\run-ai.mjs
node test\run-compat.mjs
node test\unit-ai-base.mjs
```

All must print `结果：通过 N，失败 0` to count as normal.

## License and disclaimer

- Code is released under the [MIT License](LICENSE).
- Terms of use, academic integrity requirements, third-party AI service notes, and liability limits are in [DISCLAIMER.md](DISCLAIMER.md).
- Keep `LICENSE` and `DISCLAIMER.md` when redistributing.
