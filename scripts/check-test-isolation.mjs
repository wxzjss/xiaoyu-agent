/**
 * 【2026-11-09 加】把「自检不许碰主人那份」钉死。
 *
 * 主人当天截图问「为什么用我的会话来测试」：全量回归默认连 8788，
 * 那正是他开着的窗口；CDP 浏览器打开的也是同一个页面。检查在他会话里
 * 发消息、造会话、开关智能体，还留下了三条「你好」和一串小白曦口吻的回复。
 *
 * 光改一次不够 —— 以后有人（包括我）图省事把 BASE 写死、把 sweep 改回
 * 主人目录，这道闸就又没了。所以这里静态钉住几个关键点。
 */
import { makeChecker } from './_harness_util.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const t = makeChecker('自检隔离：不碰主人的实例和会话');
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch { return ''; } };

const iso = read('scripts/_test-instance.mjs');
const runner = read('scripts/run-all-checks.mjs');
const base = read('scripts/_base.mjs');
const tapi = read('_t_api.mjs');

t.ok('有独立的隔离实例模块', iso.length > 1000);
t.ok('临时数据目录不带任何会话', /name === 'sessions'\)\s*continue/.test(iso));
t.ok('隔离实例用独立端口（不是主人那个）', /appPort:\s*(?:87|89)\d\d/.test(iso.replace(/\s+/g, ' ')) || /appPort\s*=\s*(?:87|89)\d\d/.test(iso));
t.ok('浏览器打开的是隔离实例页面', /--remote-debugging-port=/.test(iso) && /\bbase,\r?\n/.test(iso));
t.ok('实例没起来直接抛错，不静默回落', /throw new Error\('隔离实例没起来/.test(iso));
t.ok('调试端口被占就换空闲端口（不碰主人窗口）', /pickFree/.test(iso) && /portFreeProbe/.test(iso));
t.ok('stop() 会删掉临时目录', /rmSync\(dataDir, \{ recursive: true, force: true \}\)/.test(iso));

t.ok('全量回归确实调用了隔离模块', /await startIsolated\(/.test(runner));
t.ok('sweep 只扫隔离目录，不扫主人 data', /const DATA = iso\.dataDir;/.test(runner));
t.ok('所有检查子进程都带隔离 env',
  (runner.match(/env: iso\.env/g) || []).length >= 4);
t.ok('结尾会关实例、删临时数据', /await iso\.stop\(\)/.test(runner));
t.ok('存活检查不再写死 8788', /iso\.base \+ ["']\/api\/health["']/.test(runner));

t.ok('detectBase 有「没 BASE 就抛错」的保险',
  /XY_REQUIRE_ISOLATED === '1' && !process\.env\.BASE/.test(base)
  && /拒绝回落到主人实例/.test(base));
t.ok('接口体检也认 BASE（不再写死 8788）', /process\.env\.BASE/.test(tapi));

/* 【2026-11-09 第二轮发现的坑】好几个检查把主人数据目录写死在源码里，
 * 隔离回归一跑就读错地方（读主人那份 / 读不到）。这条把「不许写死」钉住。 */
const hardCoded = fs.readdirSync(path.join(ROOT, 'scripts'))
  .filter((f) => /^check-.*\.mjs$/.test(f))
  .filter((f) => {
    const body = fs.readFileSync(path.join(ROOT, 'scripts', f), 'utf8');
    return /小鱼Agent\/data\/\.state\/sessions/.test(body)
      || /小鱼Agent\/data\/public\/index\.html/.test(body);
  });
t.ok('检查脚本不再写死主人数据目录', hardCoded.length === 0, hardCoded.join(', '));

/* cpSync(recursive) 在这台机器上会被安全写入垫片静默杀掉整个 node 进程
 * （退出码 127、零输出、catch 接不到）。改用逐文件复制。 */
t.ok('不用会被垫片拦掉的递归复制', !/cpSync\(join\(/.test(iso) && /copyFileSync\(sp, dp\)/.test(iso));

/* 【2026-11-09 主人：删测试会话】查出来垃圾来自 check-reset.mjs：
 * 它直接 writeFileSync 造「下线验收」假会话，末尾却用 HTTP 接口删；
 * 隔离回归里文件写主人目录、接口删临时目录，每跑一轮就多留一个。 */
const reset = read('scripts/check-reset.mjs');
t.ok('check-reset 的数据目录跟着实例走（用 MINI_AGENT_DATA）',
  /const DATA = process\.env\.MINI_AGENT_DATA/.test(reset));

/* 【2026-11-18 加·隔离变量名写错 = 假隔离】
 *
 * 这个坑害过三次，每次症状都一样「全 PASS 但测的是真数据」：
 *   · check-plan-id.mjs 设 `XIAOYU_DATA_DIR`，自称「全程在临时目录里跑」，
 *     实际一直在写主人的 .state/plan —— 攒了 37 个 test-<pid> 孤儿清单，
 *     把 check-plan-session 报红两次。我当时判成「被 kill 掉没走到清理」，
 *     真因是变量名错了，那个清理逻辑从头到尾没机会在正确目录上跑。
 *   · check-peer-mail-ack.mjs 踩过同一个坑（注释里记着），但没堵源头。
 *   · 2026-11-18 我自己写 check-mem-gc.mjs 又抄错一次，28 条守卫 7 条假绿。
 *
 * 真名是 MINI_AGENT_DATA（config.mjs 里读的就是它）。
 * config.mjs 现在也认错名并警告，但**新脚本不该靠这个兜底**，所以这里静态钉住。 */
const WRONG_ENV = /process\.env\.XIAOYU_DATA_DIR\s*=/;
const isoFiles = fs.readdirSync('scripts').filter((f) => f.endsWith('.mjs'));
const offenders = [];
for (const f of isoFiles) {
  let src = '';
  try { src = fs.readFileSync('scripts/' + f, 'utf8'); } catch { continue; }
  /* 只抓「赋值」形态；注释和历史说明里提到这个名字是允许的 */
  if (WRONG_ENV.test(src)) offenders.push(f);
}
t.ok('没有检查脚本用错隔离变量名（XIAOYU_DATA_DIR 是无效的，真名是 MINI_AGENT_DATA）',
  offenders.length === 0,
  offenders.length ? '写错的：' + offenders.join(', ') : '');

t.ok('check-plan-id 用对了隔离变量（它以前写错过，导致孤儿清单）',
  /process\.env\.MINI_AGENT_DATA\s*=\s*dir/.test(read('scripts/check-plan-id.mjs')));

t.ok('config.mjs 对错名有兜底（认得 XIAOYU_DATA_DIR 并警告）',
  /_ALT_DATA\s*=\s*process\.env\.XIAOYU_DATA_DIR/.test(read('src/config.mjs')) &&
  /环境变量名写错了/.test(read('src/config.mjs')));

t.ok('check-reset 有本地兜底清理，接口没删到也不会留孤儿',
  /existsSync\(sessPath\(id\)\)[\s\S]{0,120}unlinkSync\(sessPath\(id\)\)/.test(reset));
/* 按环境变量拼，别写死字面串 —— 上面那条「检查脚本不许写死主人目录」会连自己一起抓 */
const realSess = [process.env.APPDATA || '', '小鱼Agent', 'data', '.state', 'sessions'].join('/');
const junk = [];
try {
  for (const f of fs.readdirSync(realSess)) {
    if (!f.endsWith('.json') || f.includes('.bak')) continue;
    if (f.startsWith('smvchkreset')) { junk.push(f); continue; }
    try {
      const jj = JSON.parse(fs.readFileSync(realSess + '/' + f, 'utf8'));
      if (String(jj.title || '') === '下线验收') junk.push(f);
    } catch {}
  }
} catch {}
t.ok('主人会话目录里没有测试脚本残留的垃圾', junk.length === 0, junk.join(', '));

/* 【2026-11-15 加】隔离实例以前只跳过 sessions，把 qq.json（机器人凭据）、
 * resume.json（主人断点）、admin-mode.json、my-memory.md、github-token.txt
 * 一并复制进临时目录 —— 结果是测试实例连上了主人的 QQ 机器人、
 * 读到主人的断点。实测证据：隔离实例启动日志里出现 "qq : online（官方机器人）"。
 * 这两条把「不许带凭据」钉死，以后谁再放宽白名单都会先红。 */
t.ok('隔离模块有「不许带出去」的敏感名单', /SENSITIVE_RE\s*=\s*\//.test(iso));
const sens = [
  'qq', 'onebot', 'token', 'secret', 'cred', 'passwd', 'password',
  'apikey', 'admin[-_]?mode', 'license', 'account', 'cookie',
  'resume', 'my-memory', 'whale-on', 'deepseek', 'github',
];
const missing = sens.filter((w) => {
  const m = /const SENSITIVE_RE = \/([^\n]*?)\/i;/.exec(iso);
  return !m || !m[1].includes(w);
});
t.ok('敏感名单覆盖凭据/断点/记忆/账号', missing.length === 0, missing.join(', '));
t.ok('复制 .state 时按敏感名单跳过',
  /if \(SENSITIVE_RE\.test\(name\)\) continue;/.test(iso));
t.ok('复制 data 根目录时也按敏感名单跳过',
  (iso.match(/SENSITIVE_RE\.test\(name\)/g) || []).length >= 2);


t.done();
