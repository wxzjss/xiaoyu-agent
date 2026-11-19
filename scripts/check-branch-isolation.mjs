/**
 * 【2026-11-19 新增·分支不许动原会话】
 *
 * 历史血案（server.mjs 的注释里留着）：`/api/sessions/branch` 原来对
 * `src.messages` 直接调 `repairHistory` —— 而那就是**内存里活着的那份**。
 * 结果：
 *   · 分支一次，原会话末尾就被删掉一条消息；
 *   · 更糟的是它连完整的 assistant 一起吃掉，连带 `_out` 里的语音文件也没了；
 *   · 之后随便一次 saveSession 就把残缺状态写回磁盘 —— **永久丢**。
 *
 * 现在改成「深拷贝一份去修，原会话一个字节都不碰」。但这条规矩没有任何东西守着，
 * 下次谁图省事写回 `repairHistory(msgs)`，事故会原样复发。
 *
 * 这条检查钉四个不变量（都是源码级，不需要起实例）：
 *   ① 拿去修的是**拷贝**，不是原数组；
 *   ② 绝不对 src.messages / msgs 直接调 repairHistory；
 *   ③ at 越界有兜底（不传、传坏、超范围都退回「整段复制」）；
 *   ④ 分支点之后的回退点（文件快照）不许带过去 —— 那个 at 在新会话里指向别处。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url)).replace(/[\\/]scripts$/, '');
const src = readFileSync(join(ROOT, 'src', 'server.mjs'), 'utf8');

/** 只截分支那一段，免得被文件里别处的同名调用骗过去 */
const start = src.indexOf("url.pathname === '/api/sessions/branch'");
const end = src.indexOf('setLastSessionId(newId)', start);
const seg = start >= 0 && end > start ? src.slice(start, end) : '';

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  [ok]', name, detail); }
  else { fail++; console.log('  [!!]', name, detail); }
};

ok('能把分支那一段抠出来', seg.length > 500, seg ? seg.length + ' 字符' : '没找到，接口改名了？');

/* ① 深拷贝 */
ok('① 复制用了深拷贝（不是共享同一批消息对象）',
  /JSON\.parse\(JSON\.stringify\(/.test(seg), '找到深拷贝');

/* ② 修复只作用在拷贝上 */
ok('② 修复的是拷贝（repairHistory(copied)）',
  /repairHistory\(\s*copied\s*\)/.test(seg));
ok('② 绝不对原会话调修复（那是「分支一次少一条」的根因）',
  !/repairHistory\(\s*(?:src\.messages|msgs)\s*\)/.test(seg),
  /repairHistory\(\s*(?:src\.messages|msgs)\s*\)/.test(seg) ? '又对原数组动手了' : '没有');

/* ③ at 越界兜底 */
ok('③ at 不是数字时退回整段复制',
  /Number\.isFinite\(Number\(at\)\)/.test(seg) && /msgs\.length - 1/.test(seg));
ok('③ at 超出范围时也退回（不 throw、不切出空会话）',
  /end\s*<\s*0\s*\|\|\s*end\s*>=\s*msgs\.length/.test(seg));

/* ④ 回退点只保留分支点之前的 */
ok('④ 分支点之后的回退点被丢掉（新会话里那个 at 指向别处）',
  /Number\(r\??\.at\)\s*<=\s*end/.test(seg));

console.log('\n分支不许动原会话：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
