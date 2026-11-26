#!/usr/bin/env node
/**
 * check-boot-profile-window —— 启动期 CPU 剖析的**窗口必须盖得住真卡顿**。
 *
 * 为什么需要这条门禁
 * ------------------
 * 2026-11-25 查「未响应」收尾时，我用 `.state/boot-cpu.cpuprofile` 找热点，
 * 打开一看排第一的是 `(idle)` 21008ms —— 火焰图说「它一直在闲着」，
 * 而同一份 diag.log 里写着「事件循环卡了 10379ms」。两边互相打脸。
 *
 * 真因不是没有热点，是**剖析窗口太短，压根没采到卡顿那一段**：
 *   - 剖析：启动后只采 25 秒就 stop；
 *   - 卡顿：翻全量 diag.log，大卡顿全落在启动第 34–46 秒。
 * 于是花了整整一轮去怀疑剖析器自己在序列化时卡（实测 stop 3ms、stringify 0ms，
 * 冤枉的），才回头发现窗口根本没覆盖。
 *
 * 这类「监控工具本身量程不够 → 数据齐全但结论反着」的坑很容易复发：
 * 有人嫌剖析吃性能、或者嫌 cpuprofile 文件大，顺手把秒数改小，
 * 表面上一切正常，实际上又变回「采了个寂寞」。
 *
 * 所以钉三条：
 *   ① 剖析窗口 ≥ boot-lag 探针的观测期（60 秒）—— 两者同寿，才谈得上「对得上」；
 *   ② 窗口 ≥ 已知最晚一次卡顿位置（46443ms）再留余量；
 *   ③ 找得到窗口代码本身（防整段被删）。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);
const t = makeChecker('ui / 启动剖析窗口');

const SERVER = join(ROOT, 'src', 'server.mjs');
if (!existsSync(SERVER)) {
  t.ok('找得到 src/server.mjs', false);
  t.done();
  process.exit(0);
}
const src = readFileSync(SERVER, 'utf8');

/* ── ① 窗口代码还在 ─────────────────────────────────── */
const startIdx = src.indexOf("post('Profiler.start')");
t.ok('剖析器 start 那一行还在', startIdx > 0);

/* 从 start 往后取 1200 字，够覆盖 stop 之前的 setTimeout 那段 */
const tail = startIdx > 0 ? src.slice(startIdx, startIdx + 1200) : '';
const m = tail.match(/setTimeout\(\s*r\s*,\s*(\d+)\s*\)/);
t.ok('找得到「采多久」的那个 setTimeout', Boolean(m), m ? '实为 ' + m[1] + 'ms' : '没匹配到');
const win = m ? Number(m[1]) : 0;

/* ── ② 必须跟 boot-lag 探针同寿 ─────────────────────── */
/* 探针：`if (now - _t0 > 60000) clearInterval(_lagTimer);` */
const probe = src.match(/now\s*-\s*_t0\s*>\s*(\d+)\s*\)\s*clearInterval\(_lagTimer\)/);
t.ok('找得到 boot-lag 探针的观测期', Boolean(probe), probe ? '实为 ' + probe[1] + 'ms' : '没匹配到');
const probeMs = probe ? Number(probe[1]) : 0;

if (win && probeMs) {
  t.ok(
    '剖析窗口 ≥ 探针观测期（不然探针喊疼、火焰图看不见）',
    win >= probeMs,
    '剖析 ' + win + 'ms vs 探针 ' + probeMs + 'ms',
  );
}

/* ── ③ 必须盖住历史上最晚一次卡顿 ───────────────────── */
/* 实测取值（2026-11-25 全量 diag.log）：
 *   2325/970 · 46443/15955 · 1340/497 · 34006/3643 · 947/697
 *   1879/327 · 3199/812 · 40928/9916 · 2267/741 · 36744/6188
 *   1845/801 · 41013/10379
 * 最晚 46443ms。窗口至少得超过它 + 一点余量，否则又是「漏采」。 */
const LATEST_KNOWN_LAG_AT = 46443;
if (win) {
  t.ok(
    '剖析窗口盖住已知最晚一次卡顿（' + LATEST_KNOWN_LAG_AT + 'ms）',
    win > LATEST_KNOWN_LAG_AT,
    '剖析 ' + win + 'ms vs 最晚卡顿 ' + LATEST_KNOWN_LAG_AT + 'ms',
  );
}

/* ── ④ 注释里留着取证结论，防止有人「优化」回去 ────── */
t.ok(
  '代码里留着「25 秒窗口够不着」的取证注释',
  /25\s*秒.*够不着|够不着.*25\s*秒|24\s*秒.*idle|idle/.test(src.slice(Math.max(0, startIdx - 2000), startIdx + 800)),
);

t.done();