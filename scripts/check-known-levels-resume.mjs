/**
 * 【1.1.91】思考档位已知模型表 + 续跑只叫醒不复读 行为哨兵。
 *
 * 两件事，纯行为断言（不查源码字面）：
 *   ① src/thinking.mjs：knownModelLevels / normalizedModelId / sessionLevelsFor /
 *      fieldsForLevel / normalizeLevel / EFFORT_ORDER_PUBLIC
 *   ② src/server.mjs 两条续跑拼装：resumeInterruptedTurn 的 history.push 与
 *      after-restart 叫醒语——断言关键复读串已消失、关键新事实保留。
 *      server.mjs 是巨型文件且 import 时会起服务，这里用源码段落提取（同
 *      既有哨兵套路：截函数体后断言字面在/不在），不执行它。
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra ? ' :: ' + extra : '')); }
}

/* ─────────────── ① 思考档位（真行为） ─────────────── */
const T = await import(pathToFileURL(join(root, 'src', 'thinking.mjs')).href);

/* normalizeLevel：minimal 是真档位，老值不折算 */
check('normalizeLevel minimal 原样', T.normalizeLevel('minimal') === 'minimal');
check('normalizeLevel xhigh 原样（不再折 max）', T.normalizeLevel('xhigh') === 'xhigh');
check('normalizeLevel medium 原样（不再折 high）', T.normalizeLevel('medium') === 'medium');
check('normalizeLevel on→auto', T.normalizeLevel('on') === 'auto');
check('normalizeLevel 乱值→默认档', T.normalizeLevel('xyz') === T.DEFAULT_LEVEL);

/* EFFORT_ORDER 入梯：minimal 在最轻端 */
check('EFFORT_ORDER_PUBLIC 首位 minimal', T.EFFORT_ORDER_PUBLIC[0] === 'minimal');
check('EFFORT_ORDER_PUBLIC 含 xhigh/max 且有序',
  T.EFFORT_ORDER_PUBLIC.join(',') === 'minimal,low,medium,high,xhigh,max');

/* LEVELS 菜单含 minimal（极简） */
check('LEVELS 含 minimal/极简', T.LEVELS.some((l) => l.id === 'minimal' && l.name === '极简'));

/* knownModelLevels：Meta 家族 */
const muse11 = T.knownModelLevels({ model: 'muse-ember-1.1' });
check('muse-ember-1.1 → minimal..max 六档', JSON.stringify(muse11) ===
  JSON.stringify(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']), JSON.stringify(muse11));
check('muse-ember-1.1 不含 off', !muse11.includes('off'));
/* vendor 前缀与大小写归一 */
check('归一：Meta/MUSE-EMBER-1.1 也命中', JSON.stringify(T.knownModelLevels({ model: 'Meta/MUSE-EMBER-1.1' })) === JSON.stringify(muse11));
check('normalizedModelId 去前缀小写', T.normalizedModelId({ model: 'openai/GPT-5' }) === 'gpt-5');

const spark12 = T.knownModelLevels({ model: 'muse-spark-1.2' });
check('muse-spark-1.2 只到 xhigh（无 max）', spark12 && !spark12.includes('max') && spark12.includes('xhigh'));
const wonder = T.knownModelLevels({ model: 'muse-wonder-1.0' });
check('muse-wonder-1.0 含 max', wonder && wonder.includes('max'));

/* knownModelLevels：OpenAI 家族（官方页逐个复核，2026-12-29）
 * gpt-5.4 本名/mini/nano 官方页都是 none/low/medium/high/xhigh，无 minimal 有 off。 */
const g54 = T.knownModelLevels({ model: 'gpt-5.4' });
check('gpt-5.4 → off/low/medium/high/xhigh（无 minimal，有 off）', JSON.stringify(g54) ===
  JSON.stringify(['off', 'low', 'medium', 'high', 'xhigh']), JSON.stringify(g54));
const g54x = T.knownModelLevels({ model: 'gpt-5.4-2026-01' });
check('gpt-5.4-*（带后缀）同样无 minimal 有 off', g54x && !g54x.includes('minimal') && g54x.includes('off'));
/* gpt-5.5 本名官方页 none/low/medium/high/xhigh——无 minimal（旧表给 minimal 是错的）。 */
const g55 = T.knownModelLevels({ model: 'gpt-5.5' });
check('gpt-5.5 → off/low/medium/high/xhigh（无 minimal/max）', JSON.stringify(g55) ===
  JSON.stringify(['off', 'low', 'medium', 'high', 'xhigh']), JSON.stringify(g55));
const o4 = T.knownModelLevels({ model: 'o4-mini' });
check('o4-mini → low/medium/high 三档', JSON.stringify(o4) === JSON.stringify(['low', 'medium', 'high']), JSON.stringify(o4));
const o3 = T.knownModelLevels({ model: 'o3-mini' });
check('o3-mini → low/medium/high', JSON.stringify(o3) === JSON.stringify(['low', 'medium', 'high']));

/* 【1.1.92 补·主人追问「表外模型还露假档位」】gpt-5.6/Claude/gpt-6.3 四条新表 + 收窄回归 */
const g56 = T.knownModelLevels({ model: 'gpt-5.6-sol' });
check('gpt-5.6-sol → off/low/medium/high/xhigh/max（无 minimal）', JSON.stringify(g56) ===
  JSON.stringify(['off', 'low', 'medium', 'high', 'xhigh', 'max']), JSON.stringify(g56));
check('gpt-5.6-sol 不含 minimal', g56 && !g56.includes('minimal'));
const g56a = T.knownModelLevels({ model: 'gpt-5.6' });
check('gpt-5.6 别名同表', JSON.stringify(g56a) === JSON.stringify(g56), JSON.stringify(g56a));
const g63 = T.knownModelLevels({ model: 'gpt-6.3-astra' });
check('gpt-6.3-astra → low/medium/high/xhigh（无 minimal/max/off）', JSON.stringify(g63) ===
  JSON.stringify(['low', 'medium', 'high', 'xhigh']), JSON.stringify(g63));
const cop = T.knownModelLevels({ model: 'claude-opus-5-5' });
check('claude-opus-5-5 → low/medium/high/xhigh/max（无 off，关思考官方返400）', JSON.stringify(cop) ===
  JSON.stringify(['low', 'medium', 'high', 'xhigh', 'max']), JSON.stringify(cop));
check('gpt-55 不再被宽前缀误命中（known=null）', T.knownModelLevels({ model: 'gpt-55' }) === null);
check('gpt-5x 不再被宽前缀误命中（known=null）', T.knownModelLevels({ model: 'gpt-5x' }) === null);
/* 【2026-12-29 主人要求严检·逐官方页复核后】gpt-5.1/5.2/5 本名 + pro 分家 + gpt-6.1-sol + 收窄回归 */
check('gpt-5.1 → off/low/medium/high（只到 high）', JSON.stringify(T.knownModelLevels({ model: 'gpt-5.1' })) ===
  JSON.stringify(['off', 'low', 'medium', 'high']), JSON.stringify(T.knownModelLevels({ model: 'gpt-5.1' })));
check('gpt-5.2 → off/low/medium/high/xhigh', JSON.stringify(T.knownModelLevels({ model: 'gpt-5.2' })) ===
  JSON.stringify(['off', 'low', 'medium', 'high', 'xhigh']));
check('gpt-5 本名 → minimal/low/medium/high（只到 high）', JSON.stringify(T.knownModelLevels({ model: 'gpt-5' })) ===
  JSON.stringify(['minimal', 'low', 'medium', 'high']));
check('gpt-5-2025-08-07 日期快照同本名表', JSON.stringify(T.knownModelLevels({ model: 'gpt-5-2025-08-07' })) ===
  JSON.stringify(['minimal', 'low', 'medium', 'high']));
check('gpt-5-mini 未单页复核 → null 落保底（不盖本名表）', T.knownModelLevels({ model: 'gpt-5-mini' }) === null);
check('gpt-5.3 未单页复核 → null 落保底', T.knownModelLevels({ model: 'gpt-5.3' }) === null);
check('gpt-5.4-pro → medium/high/xhigh（pro 分家、无 off）', JSON.stringify(T.knownModelLevels({ model: 'gpt-5.4-pro' })) ===
  JSON.stringify(['medium', 'high', 'xhigh']));
check('gpt-5.5-pro → medium/high/xhigh（pro 分家、无 off）', JSON.stringify(T.knownModelLevels({ model: 'gpt-5.5-pro' })) ===
  JSON.stringify(['medium', 'high', 'xhigh']));
check('gpt-6.1-sol → low/medium/high/xhigh/max（无 off/minimal）', JSON.stringify(T.knownModelLevels({ model: 'gpt-6.1-sol' })) ===
  JSON.stringify(['low', 'medium', 'high', 'xhigh', 'max']));
check('claude-opus-5.5 点号名同表', JSON.stringify(T.knownModelLevels({ model: 'claude-opus-5.5' })) ===
  JSON.stringify(['low', 'medium', 'high', 'xhigh', 'max']));
check('claude-opus-5（5.0 条件式关思考）→ null 落保底（不硬盖无 off 表）', T.knownModelLevels({ model: 'claude-opus-5' }) === null);
/* 未知模型 openai 方言回落：保守集，不含 minimal/max（1.1.92 收窄，不再全档） */
const unk = idsOfSafe(T, { model: 'some-unknown-model', baseURL: 'https://relay.example/v1' });
function idsOfSafe(T2, ep) { return T2.sessionLevelsFor(ep).map((l) => l.id); }
check('未知模型 openai 回落保守集（无 minimal/max）', !unk.includes('minimal') && !unk.includes('max')
  && unk.includes('off') && unk.includes('xhigh'), unk.join(','));

/* 未知模型 → null（回落老口径） */
check('未知模型 known=null', T.knownModelLevels({ model: 'deepseek-v4-flash' }) === null);
check('空模型 known=null', T.knownModelLevels({ model: '' }) === null);

/* sessionLevelsFor：优先级 自配/探测 > 已知表 > 保底 */
const idsOf = (ep) => T.sessionLevelsFor(ep).map((l) => l.id);
const museLv = idsOf({ model: 'muse-ember-1.1', baseURL: 'https://us-1.nikoapi.xyz/v1' });
check('sessionLevelsFor muse-ember-1.1：藏关、含极简/max', museLv[0] === 'auto' && !museLv.includes('off')
  && museLv.includes('minimal') && museLv.includes('max'), museLv.join(','));
/* 探测/自配结果盖过已知表：configured 给什么就列什么 */
const probed = idsOf({ model: 'muse-ember-1.1', baseURL: 'https://x/v1', thinkingLevels: ['off', 'low'] });
check('sessionLevelsFor 自配盖过已知表（只列自配）', JSON.stringify(probed) === JSON.stringify(['auto', 'off', 'low']), probed.join(','));
/* 官方 deepseek 仍只给关（不受 known 表影响——它不在表里） */
const ds = idsOf({ model: 'deepseek-flash', baseURL: 'https://api.deepseek.com/v1' });
check('官方 deepseek 只给 off', JSON.stringify(ds) === JSON.stringify(['auto', 'off']), ds.join(','));

/* fieldsForLevel：方言翻译不把 minimal 弄丢 */
const fa = T.fieldsForLevel('minimal', { baseURL: 'https://us-1.nikoapi.xyz/v1', model: 'muse-ember-1.1' });
check('openai 方言 minimal→reasoning_effort:minimal', fa.fields.reasoning_effort === 'minimal' && fa.mode === 'effort', JSON.stringify(fa));
const fd = T.fieldsForLevel('minimal', { baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-flash' });
check('deepseek 方言 minimal→thinking enabled（开关语义）', fd.fields.thinking && fd.fields.thinking.type === 'enabled' && !('reasoning_effort' in fd.fields), JSON.stringify(fd));
const fq = T.fieldsForLevel('minimal', { baseURL: 'https://dashscope.aliyuncs.com/v1', model: 'qwen3' });
check('qwen 方言 minimal→enable_thinking:true', fq.fields.enable_thinking === true, JSON.stringify(fq));
const fz = T.fieldsForLevel('minimal', { baseURL: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm' });
check('zai 方言 minimal→thinking enabled', fz.fields.thinking && fz.fields.thinking.type === 'enabled', JSON.stringify(fz));
/* 铁律：off 永远带 disabled（minimal 入梯不许破这条） */
const foff = T.fieldsForLevel('off', { baseURL: 'https://us-1.nikoapi.xyz/v1', model: 'muse-ember-1.1' });
check('off 恒带 thinking:disabled', foff.fields.thinking && foff.fields.thinking.type === 'disabled', JSON.stringify(foff));

/* ─────────────── ② 续跑两条拼装（源码段落断言） ─────────────── */
const srv = readFileSync(join(root, 'src', 'server.mjs'), 'utf8');
function sliceBetween(text, startMarker, endMarker) {
  const a = text.indexOf(startMarker);
  if (a < 0) return '';
  const b = text.indexOf(endMarker, a);
  return text.slice(a, b > a ? b : a + 4000);
}
/* 自动续跑：从 resumeInterruptedTurn 函数头到 history.push 结束那段 */
const autoSeg = sliceBetween(srv, 'async function resumeInterruptedTurn', 'const wire = history.slice()');
check('自动续跑段落可定位', autoSeg.length > 500, 'len=' + autoSeg.length);
/* 复读已删：认实际拼装代码（注释里的字面提及不算，注释写的是「不要这样拼」）。
 * 判据取能拼进正文的写法本身：'${_mineLabel}' 模板、lastTurnThink( 调用、
 * 「清单上还没做完的这几步」是拼装时的完整行首语。 */
for (const bad of ['${_mineLabel}', 'lastTurnThink(sessionId)', '清单上还没做完的这几步', "_mineAtBreak ? `\\n${_mineLabel}"]) {
  check('自动续跑不再复读：' + bad, !autoSeg.includes(bad));
}
/* 新事实保留：悬空工具点名 + 清单步数 + 全打勾明说 */
check('自动续跑保留悬空工具点名', autoSeg.includes('重启那一刻这几个工具已经开始跑'));
check('自动续跑保留清单步数行', autoSeg.includes('清单还剩') && autoSeg.includes('步没打勾'));
check('自动续跑保留全打勾明说', autoSeg.includes('清单已全部打勾做完'));

/* 重启叫醒：after-restart 段（_resumeMsg 拼装） */
const wakeSeg = sliceBetween(srv, "let _resumeMsg = '重启了'", '直接跑那一轮，不投「重启了」');
check('叫醒段落可定位', wakeSeg.length > 800, 'len=' + wakeSeg.length);
/* 同理认拼装写法：'_lines.push(' 是老路的入口（新路一律不许出现），
 * '上一段我说到的最后一句：' 带冒号的拼装行首语只在正文拼装里出现。 */
for (const bad of ['_lines.push(', '上一段我说到的最后一句：', '断的那一刻我正说到：', '主人最后说的是（背景'] ) {
  check('叫醒语不再复读：' + bad, !wakeSeg.includes(bad));
}
check('叫醒语不再拼「断点在这儿：」整行', !wakeSeg.includes("'重启了。断点在这儿：\\n'"));
check('叫醒语保留中断原因一句', wakeSeg.includes('中断原因：'));
check('叫醒语保留清单步数', wakeSeg.includes('步没打勾'));
check('叫醒语保留全打勾明说', wakeSeg.includes('清单已全部打勾做完'));

/* 草稿回灌段落级去重 */
const draftSeg = sliceBetween(srv, 'function restoreDraftHalfTurn', 'async function resumeInterruptedTurn');
check('草稿回灌段落可定位', draftSeg.length > 500, 'len=' + draftSeg.length);
check('草稿回灌有段落级去重（_histParas）', draftSeg.includes('_histParas'));
check('草稿回灌全段已提交→删草稿不补', draftSeg.includes('全段都已提交过'));

console.log(`\n${pass} 过 / ${fail} 败`);
process.exit(fail ? 1 : 0);
