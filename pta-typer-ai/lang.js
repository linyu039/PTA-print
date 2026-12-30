/* PTA 多语言判题规格库 —— 纯逻辑，不碰 DOM
 *
 * 职责：
 *   1. 维护 PTA 判题机支持（以及常见判题平台会出现）的语言清单与别名；
 *   2. 从下拉框文字或编辑器里已有的代码认出语言；
 *   3. 按语言拼「解题 prompt」；
 *   4. 清洗模型输出、判断像不像完整代码、给出读入/输出自检提示。
 *
 * content.js 里通过 window.PTA_LANG 使用；node 测试里通过 globalThis.PTA_LANG 使用。
 */

(function (root) {
  'use strict';

  /* 条目字段：
       key    内部标识
       name   展示名（写进 prompt）
       fence  markdown 围栏名
       family 语系（注释风格、共性规则用）
       match  识别正则 —— 表内顺序即优先级，长名/易混名排在前面
       probe  代码特征正则，命中 2 条才算「像这门语言」
       io     读入要求（写进 prompt）
       tips   该语言的收尾要求（写进 prompt）
       inRe / outRe  生成后自检「有没有读入 / 输出」
  */

  const LANGS = [
    {
      key: 'objectivec', name: 'Objective-C', fence: 'objectivec', family: 'c',
      match: /^(objective[\s-]?c|objc|obj-c)(?![a-z])/i,
      probe: [/@autoreleasepool/, /#import\s*</, /NSLog\s*\(/, /NSString/, /int\s+main\s*\(/],
      io: '用 scanf/fgets 按题意读入，printf 输出；也可以用 NSString + NSScanner，但判题机上 scanf 最稳。',
      tips: ['main 里套 @autoreleasepool { }，只 import 用到的 Foundation 头', '不要用 ARC 之外的手工 retain/release，不要写 .h'],
      inRe: /scanf\s*\(|fgets\s*\(|getchar\s*\(|NSFileHandle/, outRe: /printf\s*\(|NSLog\s*\(|puts\s*\(/
    },
    {
      key: 'cpp', name: 'C++', fence: 'cpp', family: 'cpp',
      match: /^(c\+\+|cpp|cxx|g\+\+)(?![a-z])/i,
      probe: [/int\s+main\s*\(/, /#include\s*</, /cin\s*>>/, /cout\s*<</, /return\s+0\s*;/, /std::|using\s+namespace\s+std/],
      io: '用 cin 按题意读入；和 getline 混用时先 cin.ignore()。输出用 cout，行末换行。',
      tips: [
        '只写 #include <bits/stdc++.h> 一行就够，不要拆成一堆头文件',
        'main 写 int main() 并 return 0；数据量大时加 ios::sync_with_stdio(false); cin.tie(0);',
        '不要写类、模板、lambda，除非题目明确要求'
      ],
      inRe: /cin\s*>>|getline\s*\(|scanf\s*\(|std::cin/, outRe: /cout\s*<<|printf\s*\(|std::cout/
    },
    {
      key: 'csharp', name: 'C#', fence: 'csharp', family: 'csharp',
      match: /^(c#|csharp|c\s*sharp|mono|dotnet|\.net)(?![a-z])/i,
      probe: [/static\s+void\s+Main/, /Console\.(ReadLine|WriteLine)/, /using\s+System/, /public\s+class|class\s+Program/],
      io: '用 Console.ReadLine() 读行再 Split 解析；输出用 Console.WriteLine，别带提示语。',
      tips: ['类名用 Program，入口 static void Main()', '只 using System;（要用集合时再加 System.Collections.Generic）', '不要写注释，不要抽多余的方法'],
      inRe: /Console\.Read(Line)?|Console\.In/, outRe: /Console\.Write/
    },
    {
      key: 'c', name: 'C', fence: 'c', family: 'c',
      match: /^(c|gcc|clang)(?![a-z+#])/i,
      probe: [/int\s+main\s*\(/, /#include\s*</, /\bscanf\s*\(/, /\bprintf\s*\(/, /return\s+0\s*;/],
      io: '用 scanf 按题意读入（%d/%lld/%s/%c 与变量类型对应，读字符前先吃掉换行），printf 严格按样例格式输出。',
      tips: ['只 include 真正用到的头（一般 stdio.h，用到字符串再加 string.h）', 'int main(void) 结尾必须 return 0；数组按题目上界 +5 开够', '用 scanf/printf，不要用 gets'],
      inRe: /\bscanf\s*\(|\bgets\s*\(|\bfgets\s*\(|\bgetchar\s*\(/, outRe: /\bprintf\s*\(|\bputs\s*\(|\bputchar\s*\(/
    },
    {
      key: 'javascript', name: 'JavaScript', fence: 'javascript', family: 'js',
      match: /^(javascript|ecmascript|js|node(\.?js)?)(?![a-z])/i,
      probe: [/console\.log/, /require\s*\(/, /readFileSync/, /process\.stdin/, /function\s*\w*\s*\(|=>/],
      io: '用 fs.readFileSync(0, "utf8") 一次读完整个输入再按空白切分，console.log 输出。',
      tips: ['不要用框架、不要用第三方包，只用 node 内置模块', '一次读完再 split，不要边读边算', '不要写注释，通常 10 到 25 行'],
      inRe: /readFileSync|process\.stdin|require\('fs'\)|readline/, outRe: /console\.log|process\.stdout/
    },
    {
      key: 'typescript', name: 'TypeScript', fence: 'typescript', family: 'js',
      match: /^(typescript|ts|deno)(?![a-z])/i,
      probe: [/readFileSync/, /console\.log/, /: string|: number|: void/, /interface\s+\w+|type\s+\w+\s*=/],
      io: '用 fs.readFileSync(0, "utf8") 读全部输入，split 后解析，console.log 输出；判题机一般跑在 Node 上。',
      tips: ['不要依赖 tsconfig、不要 import 第三方包，标准 node API 直接用', '类型标注能省就省，别为类型写一堆 interface', '不要写注释，通常 10 到 25 行'],
      inRe: /readFileSync|process\.stdin/, outRe: /console\.log|process\.stdout/
    },
    {
      key: 'java', name: 'Java', fence: 'java', family: 'java',
      match: /^(java|javac|openjdk)(?![a-z])/i,
      probe: [/public\s+class/, /static\s+void\s+main/, /System\.out\.print/, /new\s+Scanner/, /import\s+java\./],
      io: '用 Scanner 按题意读；nextInt 和 nextLine 混用时先多读一次吃掉换行。大数据用 BufferedReader + StringTokenizer。',
      tips: ['类名必须是 Main：public class Main', '只用 import java.util.*; 一行', 'main 里直接写逻辑，不要抽太多方法；不要写 getter/setter'],
      inRe: /new\s+Scanner|BufferedReader|System\.in/, outRe: /System\.out\.print/
    },
    {
      key: 'kotlin', name: 'Kotlin', fence: 'kotlin', family: 'jvm',
      match: /^kotlin(?![a-z])/i,
      probe: [/fun\s+main/, /readLine\s*\(\)/, /println\s*\(/, /val\s+\w+|var\s+\w+/],
      io: '用 readLine() 逐行读，或 generateSequence(::readLine).toList() 一次读全部；println 输出。',
      tips: ['入口写 fun main() { }，不要写 class', '只用 Kotlin 标准库，不用 Java 生态的框架', '不要写注释'],
      inRe: /readLine|Scanner|System\.in/, outRe: /println|print\s*\(/
    },
    {
      key: 'scala', name: 'Scala', fence: 'scala', family: 'jvm',
      match: /^scala(?![a-z])/i,
      probe: [/object\s+\w+/, /def\s+main/, /StdIn\./, /println\s*\(/],
      io: '用 scala.io.StdIn.readLine() / Source.stdin 读入，println 输出。',
      tips: ['入口用 object Main extends App 或 def main(args: Array[String])', '不要用第三方库，只用标准库', '不要写注释，别为可读性拆行'],
      inRe: /StdIn|Source\.stdin|readLine/, outRe: /println|print\s*\(/
    },
    {
      key: 'groovy', name: 'Groovy', fence: 'groovy', family: 'jvm',
      match: /^(groovy|gradle)(?![a-z])/i,
      probe: [/def\s+\w+\s*\(/, /println/, /System\.in/, /\.each\s*\{/],
      io: '用 System.in.newReader().readLines() 或 System.in.text 读入，println 输出。',
      tips: ['脚本式写法：顶层直接写逻辑，不需要 class', '只用标准库，不要 Grape/@Grab', '不要写注释，通常 10 到 25 行'],
      inRe: /System\.in|readLines/, outRe: /println|print\s*\(/
    },
    {
      key: 'python2', name: 'Python 2', fence: 'python', family: 'python2',
      match: /^(python\s*2|python2|py2)(?![a-z0-9])/i,
      probe: [/raw_input\s*\(/, /print\s+[^(]/, /xrange\s*\(/, /sys\.stdin/, /def\s+\w+\s*\(/],
      io: '用 raw_input() 读一行（不是 input，py2 的 input 会执行表达式），sys.stdin.read() 读全部；print 用语句形式。',
      tips: ['print 用语句：print x（不要 print(x)，会打成元组）', '除法注意 / 是整除：需要小数就 float(a)/b', '不要写注释、不要写 main 壳，通常 5 到 15 行'],
      inRe: /raw_input\s*\(|sys\.stdin|input\s*\(/, outRe: /print\b|sys\.stdout/
    },
    {
      key: 'python3', name: 'Python 3', fence: 'python', family: 'python',
      match: /^(python\s*3|python3|py3|python|py)(?![a-z0-9])/i,
      probe: [/input\s*\(/, /sys\.stdin/, /print\s*\(/, /def\s+\w+\s*\(/, /for\s+.+\s+in\s+/, /while\s+.+:/],
      io: '严格按题目给的输入格式读：一行一个值、一行多个值还是多行都要对上（a, b = map(int, input().split()) 这类写法最省事），print 输出。',
      tips: [
        '不要写 main 函数、不要写 if __name__ == "__main__" 那套壳',
        '能用 sum/max/min/sorted/divmod/enumerate/zip 就别手写循环',
        '不要写异常处理、不要打印中间过程、不要留调试代码；通常 5 到 15 行'
      ],
      inRe: /\binput\s*\(|sys\.stdin|open\s*\(\s*0/, outRe: /\bprint\s*\(|sys\.stdout/
    },
    {
      key: 'go', name: 'Go', fence: 'go', family: 'go',
      match: /^(go|golang)(?![a-z])/i,
      probe: [/package\s+main/, /func\s+main\s*\(/, /fmt\.(Print|Scan)/, /import\s*\(/, /bufio\./],
      io: '用 bufio.NewScanner(os.Stdin) 按行读再 strings.Fields 切分（fmt.Scan 在数据量大时慢），fmt.Print* 输出。',
      tips: ['package main + 只 import 真正用到的包', '读完一定检查 scanner.Err() 之外别写多余逻辑；不要写注释', '不要拆多余函数，通常 20 到 35 行'],
      inRe: /bufio\.|fmt\.Scan|os\.Stdin/, outRe: /fmt\.Print|os\.Stdout/
    },
    {
      key: 'rust', name: 'Rust', fence: 'rust', family: 'rust',
      match: /^rust(?![a-z])/i,
      probe: [/fn\s+main\s*\(/, /use\s+std::/, /let\s+mut/, /println!\s*\(/, /\.unwrap\(\)/],
      io: '用 std::io::read_to_string(std::io::stdin()) 一次读完（或 read_line 逐行），按空白切分解析；println! 输出。',
      tips: ['入口写 fn main() { }，只 use std 里的东西，不要引第三方 crate', '不要写 impl、trait、错误处理链，解析失败直接 unwrap 或 unwrap_or 兜底', '不要写注释，通常 15 到 30 行'],
      inRe: /stdin|read_line|read_to_string/, outRe: /println!|print!|stdout/
    },
    {
      key: 'swift', name: 'Swift', fence: 'swift', family: 'swift',
      match: /^swift(?![a-z])/i,
      probe: [/import\s+Foundation/, /readLine\s*\(\)/, /print\s*\(/, /let\s+\w+\s*=|guard\s+let/],
      io: '用 readLine() 逐行读（FileHandle.standardInput 一次读完也行），print 输出。',
      tips: ['import Foundation 一行就够', '入口直接写顶层代码，不要写 class / struct 壳', '不要写注释'],
      inRe: /readLine|FileHandle\.standardInput/, outRe: /print\s*\(/
    },
    {
      key: 'php', name: 'PHP', fence: 'php', family: 'php',
      match: /^(php|php[0-9])(?![a-z])/i,
      probe: [/<\?php/, /\$\w+\s*=/, /echo\s/, /fgets\s*\(|trim\s*\(/, /explode\s*\(/],
      io: '用 trim(fgets(STDIN)) 读行，explode/str_split 切分；echo 输出（不要带 HTML 和提示语）。',
      tips: ['文件必须以 <?php 开头，不要写 ?> 结尾', '只用内置函数，不要 require 任何文件', '不要写注释，通常 10 到 25 行'],
      inRe: /STDIN|fgets|file_get_contents\s*\(\s*["']php:\/\/stdin/, outRe: /echo\b|print\b|printf\s*\(/
    },
    {
      key: 'ruby', name: 'Ruby', fence: 'ruby', family: 'ruby',
      match: /^ruby(?![a-z])/i,
      probe: [/gets\b/, /puts\s/, /STDIN\./, /\.each\s+do/, /def\s+\w+/],
      io: '用 gets / STDIN.read 读入，split 切分；puts / print 输出。',
      tips: ['不要写 class、不要写模块', '只用标准库，不要 gem', '不要写注释，通常 5 到 15 行'],
      inRe: /gets\b|STDIN|ARGF/, outRe: /puts\b|print\b|p\s+\w/
    },
    {
      key: 'perl', name: 'Perl', fence: 'perl', family: 'perl',
      match: /^perl(?![a-z])/i,
      probe: [/use\s+strict/, /<\s*STDIN\s*>/, /chomp\s*\(/, /print\s+/, /\$\w+\s*=/],
      io: '用 while (my $line = <STDIN>) { chomp $line; ... } 读，split 切分；print 输出。',
      tips: ['第一行 use strict; 就够，不要 use 额外模块', '不要写 sub，除非题目要函数', '不要写注释，通常 10 到 25 行'],
      inRe: /<STDIN>|STDIN|<>/, outRe: /print\b|printf\s*\(/
    },
    {
      key: 'lua', name: 'Lua', fence: 'lua', family: 'lua',
      match: /^lua(?![a-z])/i,
      probe: [/io\.read/, /local\s+\w+\s*=/, /print\s*\(/, /string\.(split|gmatch)/],
      io: '用 io.read("a") 一次读完再按行/空白切（io.read("*l") 逐行），print 输出。',
      tips: ['只写局部变量（local），不要用全局', '不要写 module、class 模拟', '不要写注释，通常 10 到 25 行'],
      inRe: /io\.read/, outRe: /print\s*\(|io\.write/
    },
    {
      key: 'bash', name: 'Bash', fence: 'bash', family: 'shell',
      match: /^(bash|sh|shell|zsh|ksh)(?![a-z])/i,
      probe: [/^#!\//, /\bread\s+-\w/, /\becho\b/, /\[\[?\s/, /\bfi\b|\bdone\b/],
      io: '用 while read -r line; do ... done 读，read -ra arr <<< "$line" 切分；echo 输出（printf 可控制格式）。',
      tips: ['第一行 #!/bin/bash 可以省略，判题机通常直接 bash 运行', '不要用 awk/sed 等外部命令也可以，但别依赖文件路径', '不要写函数，通常 5 到 20 行'],
      inRe: /read\s|\$\(cat\)|<\s*\/dev\/stdin/, outRe: /echo\b|printf\b/
    },
    {
      key: 'r', name: 'R', fence: 'r', family: 'r',
      match: /^r(?![a-z+#])/i,
      probe: [/scan\s*\(/, /readLines\s*\(/, /cat\s*\(/, /function\s*\(/, /<-\s*/],
      io: '用 scan(file("stdin"), what = "") 或 readLines("stdin") 读入，cat / writeLines 输出（注意别打出 [1] 这类向量标记）。',
      tips: ['用 cat(..., sep="\\n") 输出，不要用 print（会带引号和序号）', '不要加载额外包，只用 base R', '不要写注释'],
      inRe: /scan\s*\(|readLines|file\s*\(\s*["']stdin/, outRe: /cat\s*\(|writeLines|sprintf/
    },
    {
      key: 'julia', name: 'Julia', fence: 'julia', family: 'julia',
      match: /^julia(?![a-z])/i,
      probe: [/println\s*\(/, /readline\s*\(\)/, /read\s*\(\s*stdin/, /function\s+\w+/],
      io: '用 readline() 逐行读，或 read(stdin, String) 一次读完，split 切分；println 输出。',
      tips: ['不要写 module、不要用 Pkg 装包', '函数能省就省，直接脚本式写逻辑', '不要写注释，通常 10 到 25 行'],
      inRe: /readline|read\s*\(\s*stdin|eachline/, outRe: /println|print\s*\(/
    },
    {
      key: 'haskell', name: 'Haskell', fence: 'haskell', family: 'haskell',
      match: /^haskell(?![a-z])/i,
      probe: [/^main\s*=/m, /interact\b/, /getLine\b/, /putStrLn/, /where\s/],
      io: '用 interact / getContents + lines + words 处理整个输入，putStrLn / putStr 输出。',
      tips: ['用 main = interact $ ... 一条链解决，别写 do 里的一堆动作', '不要引第三方包，只用 Prelude + Data.List', '不要写注释，通常 5 到 15 行'],
      inRe: /getLine|getContents|interact|readLn/, outRe: /putStr|print\b|interact/
    },
    {
      key: 'ocaml', name: 'OCaml', fence: 'ocaml', family: 'ml',
      match: /^ocaml(?![a-z])/i,
      probe: [/let\s+\(\)\s*=/, /read_line\s*\(\)/, /Printf\.printf/, /Scanf\./, /let\s+rec\b/],
      io: '用 read_line () 逐行读或 In_channel.input_all stdin 一次读完，String.split_on_char 切分；Printf.printf 输出。',
      tips: ['入口写 let () = ...，不要写 module', '不要用 opam 包，只用 Stdlib', '不要写注释，通常 10 到 25 行'],
      inRe: /read_line|input_all|Scanf/, outRe: /Printf\.printf|print_endline|print_string/
    },
    {
      key: 'fsharp', name: 'F#', fence: 'fsharp', family: 'dotnet',
      match: /^(f#|fsharp)(?![a-z])/i,
      probe: [/\[<EntryPoint>\]/, /Console\.ReadLine/, /printfn/, /let\s+\w+\s*=/],
      io: '用 Console.ReadLine() 读行，Split 切分；printfn 输出。',
      tips: ['入口用 [<EntryPoint>] let main argv = ...', '不要引 NuGet 包，只用 System + FSharp.Core', '不要写注释'],
      inRe: /Console\.ReadLine|Console\.In/, outRe: /printfn|printf\b|Console\.Write/
    },
    {
      key: 'vbnet', name: 'Visual Basic', fence: 'vbnet', family: 'vbnet',
      match: /^(visual\s*basic|vb\.?net|vb)(?![a-z])/i,
      probe: [/Module\s+\w+/, /Sub\s+Main/, /Console\.(ReadLine|WriteLine)/, /Dim\s+\w+/],
      io: '用 Console.ReadLine() 读行再 Split，Console.WriteLine 输出。',
      tips: ['写 Module Program + Sub Main()，不要写 Class', '只 Imports System', '不要写注释，行数越少越好'],
      inRe: /Console\.ReadLine|Console\.In/, outRe: /Console\.Write/
    },
    {
      key: 'pascal', name: 'Pascal', fence: 'pascal', family: 'pascal',
      match: /^(pascal|delphi|free\s*pascal|fpc)(?![a-z])/i,
      probe: [/^program\s+\w+/im, /\bbegin\b/, /\bend\./, /readln\s*\(|read\s*\(/, /writeln\s*\(/],
      io: '用 readln / read 按题意读，writeln / write 输出；注意字符串用单引号。',
      tips: ['program 名字随便写，最后一行必须是 end.', '变量集中在 var 段声明，数组上界按题目开够', '不要写注释，通常 15 到 30 行'],
      inRe: /\breadln?\s*\(/, outRe: /\bwriteln?\s*\(/
    },
    {
      key: 'fortran', name: 'Fortran', fence: 'fortran', family: 'fortran',
      match: /^(fortran|f90|f95|gfortran)(?![a-z])/i,
      probe: [/^program\s+\w+/im, /implicit\s+none/i, /\bread\s*\(\s*\*/, /\bwrite\s*\(\s*\*/, /end\s+program/i],
      io: '用 read(*, *) 读入（read(*, "(A)") 读整行字符串），write(*, *) 输出。',
      tips: ['program 里先 implicit none，变量在开头声明', '数组按题目上界 +5 开', '不要写注释，最后一行 end program'],
      inRe: /\bread\s*\(\s*\*/, outRe: /\bwrite\s*\(\s*\*|\bprint\s*\*/
    },
    {
      key: 'matlab', name: 'MATLAB', fence: 'matlab', family: 'matlab',
      match: /^(matlab|octave)(?![a-z])/i,
      probe: [/^\s*function\b/m, /fgetl\s*\(\s*stdin/, /input\s*\(\s*''/, /disp\s*\(|fprintf\s*\(/, /end\s*$/m],
      io: '用 fgetl(stdin) 逐行读或 input("", "s") 读字符串（input 不做表达式求值要加 "s"），fprintf/disp 输出。',
      tips: ['写脚本，不要写 function 包一层（除非题目要求）', '输出用 fprintf("%d\\n", x) 控制格式，别让 disp 带多余空行', '不要写注释，行数越少越好'],
      inRe: /fgetl|input\s*\(|fscanf|stdin/, outRe: /fprintf|disp\(|printf/
    },
    {
      key: 'dart', name: 'Dart', fence: 'dart', family: 'dart',
      match: /^dart(?![a-z])/i,
      probe: [/import\s+'dart:io'/, /stdin\.readLineSync/, /print\s*\(/, /void\s+main\s*\(/],
      io: '用 stdin.readLineSync() 逐行读（或 stdin.transform(utf8.decoder).join() 一次读完），print 输出。',
      tips: ['import "dart:io"; 一行，void main() 入口', '不要用 Flutter / 第三方包', '不要写注释，通常 10 到 25 行'],
      inRe: /stdin|readLineSync/, outRe: /print\s*\(|stdout/
    },
    {
      key: 'zig', name: 'Zig', fence: 'zig', family: 'zig',
      match: /^zig(?![a-z])/i,
      probe: [/pub\s+fn\s+main/, /std\.io/, /std\.debug\.print/, /const\s+std\s*=/],
      io: '用 std.io.getStdIn().reader().readAllAlloc 或 readUntilDelimiterOrEofAlloc 读入，std.debug.print / stdout 输出。',
      tips: ['入口 pub fn main() !void，只 const std = @import("std");', '不要写 allocator 清理之外的错误链，简单题直接 try', '不要写注释，通常 15 到 30 行'],
      inRe: /getStdIn|stdin|readUntilDelimiter|readAll/, outRe: /std\.debug\.print|getStdOut|print\s*\(/
    },
    {
      key: 'nim', name: 'Nim', fence: 'nim', family: 'nim',
      match: /^nim(?![a-z])/i,
      probe: [/import\s+std\//, /readLine\s*\(\s*stdin/, /echo\s/, /proc\s+\w+/, /var\s+\w+\s*=/],
      io: '用 readLine(stdin) 逐行读或 stdin.readAll 一次读完，splitWhitespace 切分；echo 输出。',
      tips: ['只 import std/strutils 这类标准模块', '不要写 type/object/泛型，能脚本化就脚本化', '不要写注释，通常 10 到 25 行'],
      inRe: /readLine|readAll|stdin/, outRe: /echo\b|stdout\.write/
    },
    {
      key: 'crystal', name: 'Crystal', fence: 'crystal', family: 'crystal',
      match: /^crystal(?![a-z])/i,
      probe: [/STDIN\.gets/, /puts\s/, /def\s+\w+/, /\.split\s*\(/],
      io: '用 STDIN.gets / STDIN.gets_to_end 读入，split 切分；puts / print 输出。',
      tips: ['脚本式写，不要写 class / module', '只用标准库，不要 shard', '不要写注释，通常 10 到 25 行'],
      inRe: /STDIN\.gets|gets\b/, outRe: /puts\b|print\b/
    },
    {
      key: 'clojure', name: 'Clojure', fence: 'clojure', family: 'lisp',
      match: /^clojure(?![a-z])/i,
      probe: [/\(defn\s+-?main/, /\(read-line\)/, /\(println/, /\(let\s*\[/],
      io: '用 (read-line) 逐行读，clojure.string/split 切分，(println) 输出。',
      tips: ['入口写 (defn -main [] ...) 或顶层直接执行', '不要引第三方库，只用 clojure.core + clojure.string', '不要写注释，通常 8 到 20 行'],
      inRe: /read-line|slurp\s+\*in\*/, outRe: /println|print\b/
    },
    {
      key: 'scheme', name: 'Scheme', fence: 'scheme', family: 'lisp',
      match: /^(scheme|racket|guile)(?![a-z])/i,
      probe: [/\(define\s*\(/, /\(read-line\)/, /\(display/, /\(let\s*\(/],
      io: '用 (read-line) 逐行读或 (read) 逐个读，(display) / (newline) 输出。',
      tips: ['直接顶层调用，不需要 main 过程', '只用 R5RS 标准过程', '不要写注释，通常 8 到 20 行'],
      inRe: /read-line|\(read\)/, outRe: /display|write\b/
    },
    {
      key: 'lisp', name: 'Common Lisp', fence: 'lisp', family: 'lisp',
      match: /^(common\s*lisp|clisp|sbcl|lisp)(?![a-z])/i,
      probe: [/\(defun\s+\w+/, /read-line/, /format\s+t/, /\(let\s*\(/],
      io: '用 (read-line) 逐行读，(format t "~a~%" x) 输出。',
      tips: ['顶层直接调用函数，不需要 asdf 系统定义', '不用第三方库，只用 CL 标准函数', '不要写注释，通常 8 到 20 行'],
      inRe: /read-line|read\b/, outRe: /format\s+t|princ|write-line/
    },
    {
      key: 'erlang', name: 'Erlang', fence: 'erlang', family: 'erlang',
      match: /^erlang(?![a-z])/i,
      probe: [/^-module\(/m, /io:get_line/, /io:format/, /^main\s*\(/m],
      io: '用 io:get_line("") 逐行读，string:split / string:tokens 切分，io:format("~s~n", [...]) 输出。',
      tips: ['写 escript 风格：main(_) -> ... 入口，不加 -module', '不要用第三方应用', '不要写注释，通常 10 到 25 行'],
      inRe: /io:get_line|io:read/, outRe: /io:format|io:put_chars/
    },
    {
      key: 'elixir', name: 'Elixir', fence: 'elixir', family: 'elixir',
      match: /^elixir(?![a-z])/i,
      probe: [/IO\.gets/, /IO\.puts/, /defmodule\s+\w+/, /Enum\./],
      io: '用 IO.gets("") 逐行读或 IO.read(:stdio, :all) 一次读完，String.split 切分；IO.puts 输出。',
      tips: ['不需要 defmodule，顶层脚本直接写逻辑', '不要引第三方包，只用标准库', '不要写注释，通常 8 到 20 行'],
      inRe: /IO\.(gets|read|stream)/, outRe: /IO\.(puts|write)/
    },
    {
      key: 'prolog', name: 'Prolog', fence: 'prolog', family: 'prolog',
      match: /^prolog(?![a-z])/i,
      probe: [/:-/, /read\s*\(/, /write\s*\(|writeln\s*\(/, /assertz|retract/],
      io: '用 read(X) 逐个读项，write / writeln 输出；注意 Prolog 的输入要以句点结尾。',
      tips: ['用 main :- ... 一条规则驱动，最后 halt.', '不要用第三方库', '不要写注释，通常 8 到 20 行'],
      inRe: /read\s*\(|read_term/, outRe: /write\s*\(|writeln\s*\(/
    },
    {
      key: 'cobol', name: 'COBOL', fence: 'cobol', family: 'cobol',
      match: /^cobol(?![a-z])/i,
      probe: [/IDENTIFICATION\s+DIVISION/i, /PROGRAM-ID/i, /ACCEPT\s+\w+/, /DISPLAY\s+/i, /STOP\s+RUN/i],
      io: '用 ACCEPT 读一行到变量，DISPLAY 输出；数值要按 PIC 定义好。',
      tips: ['固定格式：AREA A 从第 8 列开始，代码区从第 12 列开始', '只保留 IDENTIFICATION / DATA / PROCEDURE 三个 DIVISION', '不要写注释，最后 STOP RUN'],
      inRe: /ACCEPT\s+/i, outRe: /DISPLAY\s+/i
    },
    {
      key: 'asm', name: 'Assembly', fence: 'asm', family: 'asm',
      match: /^(assembly|asm|nasm|masm|gas|x86(_64)?|riscv)(?![a-z])/i,
      probe: [/section\s+\.text/i, /global\s+_?start/, /\bsyscall\b/, /\bmov\s+/, /;\s*$/m],
      io: 'x86-64 上走 syscall：read(0, buf, n) 读入、write(1, buf, n) 输出；有 libc 环境也可以调 scanf/printf。',
      tips: ['section .text + global _start，只保留必要段', '缓冲区在 .bss 里按题目上界开够', '不要写注释，能少一条指令就少一条'],
      inRe: /\bsyscall\b|call\s+(scanf|printf|read)/, outRe: /\bsyscall\b|call\s+(printf|puts|write)/
    },
    {
      key: 'sql', name: 'SQL', fence: 'sql', family: 'sql',
      match: /^(sql|mysql|postgres(ql)?|sqlite|oracle|tsql)(?![a-z])/i,
      probe: [/select\s+[\s\S]+\bfrom\b/i, /\bwhere\b/i, /\bjoin\b/i, /\bgroup\s+by\b/i, /\border\s+by\b/i],
      io: '按题意只写一条查询语句（或题目要求的 DDL/DML），不要带任何客户端命令和多余分号块。',
      tips: ['只输出 SQL 本身，不要解释', '列名/别名严格按题目要求，大小写按样例', '需要排序时显式写 ORDER BY'],
      inRe: /\bselect\b/i, outRe: /\bselect\b/i
    },
    {
      key: 'd', name: 'D', fence: 'd', family: 'd',
      match: /^(dlang|d|gdc|ldc)(?![a-z])/i,
      probe: [/^import\s+std\./m, /void\s+main\s*\(\)/, /writeln\s*\(/, /readln\b/],
      io: '用 readln 逐行读，split 切分，writeln 输出。',
      tips: ['import std.stdio; 一行，void main() 入口', '不要用第三方 dub 包', '不要写注释，通常 10 到 25 行'],
      inRe: /readln|stdin/, outRe: /writeln|write\b/
    }
  ];

  /* 认不出来时用的「自动」占位 */
  const AUTO = {
    key: 'auto', name: '自动', fence: '', family: 'auto', match: null, probe: [], io: '', tips: []
  };

  const BY_KEY = {};
  const BY_ALIAS = {};
  for (const L of LANGS) {
    BY_KEY[L.key] = L;
    BY_ALIAS[L.key] = L;
    BY_ALIAS[L.fence.toLowerCase()] = BY_ALIAS[L.fence.toLowerCase()] || L;
  }

  function get(key) {
    if (!key) return null;
    if (key === 'auto') return AUTO;
    return BY_KEY[key] || null;
  }

  /* 语言名 / 下拉文字 → 语言条目。
     匹配顺序就是 LANGS 的顺序，所以 c++、c#、objective-c 不会被 c 抢走。 */
  function matchLang(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return null;

    for (const L of LANGS) {
      if (L.match && L.match.test(t)) return L;
    }

    /* "Python (python3)" 这类：括号里才是真正的判题语言，先看括号内容，
       再看去掉括号的名字 —— 反过来会把 python3 认成 python。 */
    const inner = (t.match(/[（(]([^)）]+)[)）]/) || [])[1];
    if (inner && inner.trim()) {
      for (const L of LANGS) {
        if (L.match && L.match.test(inner.trim())) return L;
      }
    }

    const bare = t.replace(/[（(][^)）]*[)）]/g, '').trim();
    if (bare && bare !== t) {
      for (const L of LANGS) {
        if (L.match && L.match.test(bare)) return L;
      }
    }
    return null;
  }

  /* 编辑器里已有代码 → 语言。用于下拉框认不出来时的兜底。 */
  function detectFromCode(code) {
    const s = String(code || '');
    if (s.trim().length < 12) return null;

    let best = null;
    let bestScore = 0;
    for (const L of LANGS) {
      const hits = L.probe.filter((re) => re.test(s)).length;
      const score = hits * 10 + hits / L.probe.length;
      if (hits >= 2 && score > bestScore) { best = L; bestScore = score; }
    }
    if (best) return best;

    /* 只命中一条也是最强的那个就认它（很短的代码片段常这样）。 */
    let one = null;
    let oneHits = 0;
    for (const L of LANGS) {
      const hits = L.probe.filter((re) => re.test(s)).length;
      if (hits === 1 && L.probe.length <= 4) {
        const score = 1 / L.probe.length;
        if (score > oneHits) { one = L; oneHits = score; }
      }
    }
    return one;
  }

  /* 生成代码里有没有读入 / 输出（按语言给正则，认不出来就宽泛匹配） */
  function inOut(code, langKey) {
    const s = String(code || '');
    const L = get(langKey);
    const genericIn = /\b(input|scanf|cin|getline|getchar|readln|readline|gets|fgets|readfile|stdin|console\.read|fmt\.scan|scanner|bufferedreader|io\.read|read_line|readline|accept|read\s*\()/i;
    const genericOut = /\b(print|printf|cout|puts|echo|console\.log|console\.write|writeln|fmt\.print|putstr|display|write\s*\()/i;
    return {
      hasIn: L && L.inRe ? L.inRe.test(s) : genericIn.test(s),
      hasOut: L && L.outRe ? L.outRe.test(s) : genericOut.test(s)
    };
  }

  /* 代码风格的两套可选提示词；用户在面板「提示词修改」里可以改，改完按当前选中的风格生效 */
  const STYLE_PROMPTS = {
    normal: '代码保持简洁，但按正常结构分行缩进：每条语句单独一行，函数、循环、条件体正常换行，不要把多条语句挤在同一行，单个物理行不要超过 100 个字符（横向滚动既难检查也难改）。',
    compact: '代码要短 —— 这段代码之后要一个字一个字敲进编辑器：能合并的行就合并，不要为了「好看」拆行。'
  };

  /* 通用收尾要求：所有语言都成立 */
  const GEN_TIPS = [
    STYLE_PROMPTS.normal,
    '不写注释，不留调试输出，不写题目没要求的函数 / 类 / 接口 / 异常处理。',
    '题目要求「定义函数 / 编写函数 / 实现函数」时，必须连函数定义头一起写全（按这门语言的定义写法，函数名、参数、返回内容都照题目说的来）—— 只写函数体等于没写。',
    '只用这门语言的标准库（标准头文件），不要任何第三方依赖。',
    '输出格式逐字符对齐样例：每行该换行就换行，行末不要多空格，不要输出任何提示文字。',
    '输出里不要出现题解、思路、复杂度分析之类的话 —— 第一行就是代码，最后一行也是代码。',
    '不要针对样例数据写死答案；判题会换数据，样例能过不等于测试点能过。'
  ];

  /* 从题面里抠出样例块（输入 / 输出）。抠不到就返回空串，调用方自己跳过。 */
  function extractSample(text, kind) {
    const src = String(text || '');
    const re = kind === 'in'
      ? /(输入样例|样例输入|输入示例|示例输入|样例输入格式|input sample)/i
      : /(输出样例|样例输出|输出示例|示例输出|output sample)/i;
    const m = re.exec(src);
    if (!m) return '';

    let seg = src.slice(m.index + m[0].length, m.index + m[0].length + 600);
    seg = seg.replace(/^\s*[:：]\s*/, '');
    const out = [];
    for (const line of seg.split('\n')) {
      const t = line.replace(/\s+$/, '');
      const s = t.trim();
      if (!s) { if (out.length) break; else continue; }
      if (/^(输入格式|输出格式|输入样例|输出样例|样例输入|样例输出|输入示例|输出示例|限制|数据范围|提示|注意)/.test(s)) break;
      out.push(t);
      if (out.length >= 12) break;
    }
    return out.join('\n');
  }

  function loc(text) {
    return { inSample: extractSample(text, 'in'), outSample: extractSample(text, 'out') };
  }

  /* 提交前的静态自检：只挑高置信度的问题提示，不阻断。
     目标是把「样例过了但判题非零」「格式错误」这两类挡在提交之前。 */
  function lintCode(code, langKey, problemText) {
    const s = String(code || '');
    const L = get(langKey);
    const out = [];
    if (!s.trim()) return out;

    const lines = s.split('\n').filter((x) => x.trim());
    const firstLine = lines[0] || '';
    const indentOf = (x) => (/^[ \t]*/.exec(x) || [''])[0].length;

    /* 0) 结构完整性：首行就带缩进，说明 def / if / for 这类块头被删掉了
          （PTA 上表现是 IndentationError → 非零返回） */
    if (/^[ \t]+\S/.test(firstLine)) {
      out.push({
        level: 'severe',
        text: '代码第一行就带缩进 —— 函数定义头（def / if / for 那一行）很可能丢了，直接提交会缩进错误'
      });
    }
    if (L && String(L.family).startsWith('python') && lines.length > 1) {
      /* 第 2 行比第 1 行更深，但第 1 行不是块头 → 被删掉了块头的那一行 */
      if (indentOf(lines[1]) > indentOf(lines[0]) && !/[:{(\[]\s*$/.test(lines[0])) {
        out.push({
          level: 'severe',
          text: '第 2 行比第 1 行缩进更深，可第 1 行不是 def / if / for 这类块头 —— 函数定义头大概率被删了'
        });
      }
      const hasDef = /^\s*(?:async\s+)?def\s+\w+/m.test(s);
      if (!hasDef && /^return\b/m.test(s)) {
        out.push({ level: 'severe', text: '顶层出现 return，但整段没有 def —— 函数定义头丢了' });
      }
    }
    /* 题目要求「定义函数」但代码里一个函数都没有 */
    if (/定义.{0,6}函数|编写.{0,6}函数|实现.{0,6}函数|请编写函数/.test(String(problemText || '')) && L) {
      const isPy = String(L.family).startsWith('python');
      const hasDef = isPy
        ? /^\s*(?:async\s+)?def\s+\w+/m.test(s)
        : /^\s*(?!(?:return|if|for|while|switch|else|print|printf|cout|cin|scanf)\b)[A-Za-z_][\w:<>,\[\]\s*&]*\s+[A-Za-z_]\w*\s*\([^;]*\)\s*\{?\s*$/m.test(s);
      if (!hasDef) {
        out.push({ level: 'severe', text: '题目要求定义函数，但代码里没有函数定义 —— 判题会找不到函数' });
      }
    }

    /* 1) 输出提示语：题目几乎都要求只输出答案 */
    if (/(?:print|printf|puts|cout|console\.log|echo|writeln|println)\s*[(!]?\s*["'`][^"'`]{0,40}(请输入|输入|结果是|结果为|答案|样例|please|enter)/i.test(s)) {
      out.push({ level: 'warn', text: '输出里像是有提示文字（「请输入」这类），判题一般要求只输出答案' });
    }

    /* 2) 第三方库：PTA 判题机只装标准库 */
    if (/^\s*(?:import|from|using|require|#include)\s+(numpy|pandas|scipy|requests|matplotlib|torch|tensorflow|boost|seaborn|sklearn)/im.test(s)) {
      out.push({ level: 'warn', text: '用了第三方库，PTA 判题机通常没有装（只能标准库）' });
    }

    /* 3) Python 新语法：PTA 上常见的是 3.6 / 3.8 */
    if (L && String(L.family).startsWith('python')) {
      if (/\b(?:list|dict|tuple|set)\[/.test(s)) {
        out.push({ level: 'warn', text: '用了 list[int] 这类 3.9+ 的内建泛型，PTA 的 Python 可能是 3.6/3.8' });
      }
      if (/^\s*match\s+[^\n]*:\s*$/m.test(s)) {
        out.push({ level: 'warn', text: '用了 match 语句（3.10+），PTA 上大概率跑不了' });
      }
      if (/:=/.test(s)) {
        out.push({ level: 'warn', text: '用了海象运算符 :=（3.8+），老判题机会报语法错' });
      }
      if (/print\s*\([^)]*,\s*end\s*=\s*['"]{2}\s*\)/.test(s)) {
        out.push({ level: 'info', text: 'print 用了 end=""，确认题目确实不要求每行换行' });
      }
    }

    /* 4) 样例硬编码：把样例输出写死在 print 里 */
    const smp = loc(problemText);
    if (smp.outSample) {
      for (const line of smp.outSample.split('\n')) {
        const t = line.trim();
        if (t.length < 4) continue;
        const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp('(?:print|puts|echo|console\\.log|printf|cout)\\s*\\(?\\s*["\'`]' + esc + '["\'`]');
        if (re.test(s)) {
          out.push({ level: 'warn', text: '代码里直接写了样例输出「' + t.slice(0, 16) + '」，判题换数据就会错' });
          break;
        }
      }
    }

    /* 5) 读入次数明显不够：只在样例输入是多行时才提示 */
    if (smp.inSample && L && String(L.family).startsWith('python')) {
      const inLines = smp.inSample.split('\n').map((x) => x.trim()).filter(Boolean).length;
      const reads = (s.match(/\binput\s*\(/g) || []).length;
      const bulk = /sys\.stdin|stdin\.read|read\(\)/.test(s);
      if (inLines >= 2 && reads === 1 && !bulk) {
        out.push({ level: 'info', text: '样例输入是 ' + inLines + ' 行，但代码只读了一次 input()，确认读够' });
      }
    }

    return out;
  }

  function buildMessages(problemText, title, lang, opts) {
    const L = (lang && lang.key) ? lang : (get(lang) || AUTO);
    const auto = L.key === 'auto';
    const name = auto ? '（未指定语言）' : L.name;
    const stylePrompt = (opts && typeof opts.stylePrompt === 'string' && opts.stylePrompt.trim())
      ? opts.stylePrompt.trim()
      : STYLE_PROMPTS.normal;
    const genTips = [stylePrompt].concat(GEN_TIPS.slice(1));

    const sys = [
      auto
        ? '你是正在参加编程竞赛的选手，现在要做 PTA 平台上的一道编程题。页面上没识别出判题语言。'
        : `你是正在参加编程竞赛的选手，现在要做 PTA 平台上的一道 ${name} 编程题。`,
      '你的任务是给出可以直接提交、并且能通过全部测试点的完整代码。',
      '',
      '硬性要求：',
      auto
        ? '1. 只输出代码本身：第一行就是代码，最后一行也是代码。不要解释，不要 ``` 代码块标记，不要「以下是代码」之类的开场白。语言按下面第 2 条选。'
        : `1. 只输出 ${name} 代码本身：第一行就是代码，最后一行也是代码。不要解释，不要 \`\`\` 代码块标记，不要「以下是代码」之类的开场白。`,
      auto
        ? '2. 用这道题最常见、判题环境最稳的语言：默认 C++（#include <bits/stdc++.h>、int main、cin/cout）；题目明确要求 Python 就写 Python 3。'
        : `2. ${L.io}`,
      '3. 输出必须和题目要求的格式逐字符一致 —— 空格数量、换行位置、大小写、标点都不能错。',
      '4. 绝对不要输出任何提示语，比如「请输入」「结果是」。题目要求「不输出其他提示文字」时这条最要紧。',
      auto
        ? '5. 只用该语言的标准库，不要用第三方库。'
        : `5. 只用 ${name} 的标准库/标准头文件，不要用第三方库。`,
      '6. 注意边界：空输入、单个元素、极值、0、负数、重复元素。',
      '7. 题目里如果写了「使用循环」「不能用公式」这类约束，必须遵守，判题器可能会检查源码。',
      '8. 变量名用正常英文，不要用拼音。',
      '',
      ((L.tips && L.tips.length) ? L.tips.concat(genTips) : genTips).map((x) => '· ' + x).join('\n')
    ].join('\n');

    const user = [
      '题目名称：' + (title || '（未识别）'),
      '',
      '题目内容：',
      problemText,
      '',
      auto
        ? '请给出完整、可直接提交的代码。记住：不写注释、不留调试代码。'
        : `请给出完整、可直接提交的 ${name} 代码。记住：不写注释、不留调试代码。`
    ].join('\n');

    return [
      { role: 'system', content: sys },
      { role: 'user', content: user }
    ];
  }

  /* 模型经常忍不住加 markdown 围栏或开场白，这里统一扒掉 */
  function cleanCode(s, langKey) {
    let t = String(s || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();

    /* 围栏：优先取带语言标签的第一段；没有闭合标签就只剥开头那一行 */
    const fenced = t.match(/```[a-zA-Z0-9+#._-]*[ \t]*\n([\s\S]*?)```/);
    if (fenced) {
      t = fenced[1];
    } else {
      t = t.replace(/^```[a-zA-Z0-9+#._-]*[ \t]*\n?/, '').replace(/```[ \t]*$/, '');
    }

    /* 剥开头的自然语言行。判据只有两条：
         1) 中文行且几乎不含代码标点（或明显是「以下是代码」这种话术）；
         2) 英文客套句（Here is / Sure / Below ...）。
       代码行（#include <stdio.h>、public class Main {、def f():、if x:）一律不动 ——
       冒号结尾的 Python 块头（def/if/for/while/class）是最容易被误删的一类。 */
    const CODE_HEAD = /^(?:#!|#include|#define|#import|#pragma|@|def\b|class\b|async\s+def\b|if\b|elif\b|else\b|for\b|while\b|try\b|except\b|finally\b|with\b|match\b|case\b|lambda\b|return\b|yield\b|import\b|from\b|pass\b|break\b|continue\b|global\b|nonlocal\b|assert\b|del\b|raise\b|public\b|private\b|protected\b|static\b|final\b|abstract\b|interface\b|enum\b|struct\b|typedef\b|namespace\b|template\b|using\b|func\b|fn\b|impl\b|pub\b|package\b|module\b|program\b|procedure\b|begin\b|end\b|select\b|insert\b|update\b|delete\b|create\b|var\b|const\b|let\b|sub\b|function\b|echo\b|print\b|printf\b|cout\b|console\.|puts\b|read\b|scanf\b|cin\b|system\.out|fmt\.)\s*/i;

    const isTalk = (line) => {
      const x = line.trim();
      if (!x) return true;
      if (CODE_HEAD.test(x)) return false;                       // 明确是代码，绝不删
      if (/[\u4e00-\u9fa5]/.test(x)) {
        const heavy = /[;{}=<>()[\]]/.test(x);
        return !heavy || /^(以下|下面|这是|这里是|好的|当然|代码|说明|解释|注意|实现|思路|给你)/.test(x);
      }
      if (/^(here|sure|certainly|below|the following|this is|okay|ok|note|explanation|output|the code|above)\b/i.test(x)) return true;
      /* 英文冒号结尾当话术：只在短、且不像函数调用/赋值时 */
      if (/[:：]\s*$/.test(x) && x.length <= 40 && !/[;{}[\]=(]/.test(x)) return true;
      return false;
    };
    const lines = t.split('\n');
    const isComment = (x) => /^\s*(?:\/\/|#|\/\*|\*|--|<!--)/.test(x);
    let cut = 0;
    while (cut < lines.length && cut < 12 && isTalk(lines[cut])) cut++;
    let end = lines.length;
    while (end > cut + 1 && isTalk(lines[end - 1]) && !isComment(lines[end - 1])) end--;
    t = lines.slice(cut, end).join('\n');

    t = t.replace(/^\s*```[a-zA-Z0-9+#._-]*\s*$/gm, '').replace(/\n{4,}/g, '\n\n\n').trim();
    return t ? t + '\n' : '';
  }

  /* 这一坨像不像完整代码。指定语言时以该语言的特征为准 ——
     指定了 Python 却拿回一段 C++，就该报警，而不是靠「任意语言对得上」蒙混过去。 */
  function looksLikeCode(code, langKey) {
    const s = String(code || '').trim();
    if (s.length < 20) return false;

    const L = get(langKey);
    if (L && L.key !== 'auto' && L.probe && L.probe.length) {
      const hits = L.probe.filter((re) => re.test(s)).length;
      if (hits >= 1) return true;
      /* 一条特征都没有：很短的内容不下结论，长内容基本可以确定不是这门语言 */
      return s.length < 60 && !/[\u4e00-\u9fa5]{4}/.test(s);
    }

    for (const X of LANGS) {
      const need = Math.min(2, X.probe.length);
      if (X.probe.filter((re) => re.test(s)).length >= need) return true;
    }

    /* 结构兜底：多行 + 标点密度 */
    const lines = s.split('\n');
    const punct = (s.match(/[{};()=<>[\]]/g) || []).length;
    return lines.length >= 3 && punct >= 8;
  }

  const api = {
    LANGS,
    AUTO,
    GEN_TIPS,
    STYLE_PROMPTS,
    get,
    matchLang,
    detectFromCode,
    inOut,
    buildMessages,
    cleanCode,
    looksLikeCode,
    lintCode,
    extractSample,
    samples: loc,
    /* 面板下拉用：自动 + 全部语言（按名字排序） */
    pickerOptions() {
      const opts = [{ value: 'auto', label: '自动识别' }];
      LANGS.slice()
        .sort((a, b) => a.name.localeCompare(b.name))
        .forEach((L) => opts.push({ value: L.key, label: L.name }));
      return opts;
    }
  };

  root.PTA_LANG = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
