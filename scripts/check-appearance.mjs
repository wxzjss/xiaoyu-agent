/**
 * 【2026-11-13 合并 mac 侧·外观中心】钉死接线三件：
 *   服务端 plugins.mjs 路由、前端 appearance.js 模块与入口按钮、
 *   主题变量骨架（8 个分层变量）与壁纸层共存规则。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (name, cond) => {
  if (cond) { pass++; console.log('  ✔', name); }
  else { fail++; console.log('  ✘', name); }
};

const server = readFileSync(join(ROOT, 'src', 'server.mjs'), 'utf8');
const html = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
let plugins = '', appearance = '';
try { plugins = readFileSync(join(ROOT, 'src', 'plugins.mjs'), 'utf8'); } catch {}
try { appearance = readFileSync(join(ROOT, 'public', 'ui', 'appearance.js'), 'utf8'); } catch {}

/* ── 服务端 ── */
ok('plugins.mjs 存在且导出八件', /export function pluginsView/.test(plugins)
  && /export function togglePlugin/.test(plugins)
  && /export function getAppearance/.test(plugins)
  && /export function setAppearance/.test(plugins)
  && /export async function importPlugins/.test(plugins)
  && /export function createPluginFromCode/.test(plugins));
ok('server.mjs import plugins.mjs 八件', /pluginsView,\s*\n\s*togglePlugin/.test(server) && /getAppearance,\s*\n\s*setAppearance,?\s*\n?\} from '\.\/plugins\.mjs'/.test(server));
ok('插件固定路径排在 <id> 之前（import/open-dir 先认）',
  server.indexOf('/api/plugins/import') < server.indexOf('url.pathname.match(/^\\/api\\/plugins\\/([^/]+)'));
ok('plugin-assets 静态路由在（js 给 text/javascript）',
  server.includes('plugin-assets') && /text\/javascript; charset=utf-8/.test(server));
ok('POST /api/appearance 在', /POST' && url\.pathname === '\/api\/appearance'/.test(server));

/* ── 前端 ── */
ok('顶栏有「外观」入口按钮', /<button id="openAppearance" title="外观：主题、壁纸、插件">外观<\/button>/.test(html));
ok('引入 /ui/appearance.js 模块', /<script type="module" src="\/ui\/appearance\.js"><\/script>/.test(html));
ok('appearance.js 在（自建面板，含 THEMES/WALLPAPERS）', appearance.length > 30000 && /export const THEMES/.test(appearance) && /WALLPAPERS/.test(appearance));

/* ── 主题变量骨架 + 壁纸共存 ── */
for (const v of ['--panel-2', '--raise', '--hover:', '--scroll:', '--scroll-hover', '--bg-rgb', '--panel-rgb', '--hover-rgb']) {
  ok(`:root 有主题骨架变量 ${v.replace(':', '')}`, new RegExp(v.replace(':', '') + ':').test(html));
}
ok('壁纸层 #xyWall 在 DOM + CSS', /<div id="xyWall"><\/div>/.test(html) && /#xyWall \{/.test(html));
ok('选壁纸藏视频（body.wall #bgVideo）', /body\.wall #bgVideo \{ display: none !important; \}/.test(html));
ok('wall 透底走 rgb 分量（换主题不分裂）', /--panel: rgba\(var\(--panel-rgb\)/.test(html));

/* ── 2026-12-24：右下角功能项搬进【外观→背景】 ──
 * 【要防的危害】
 *   ① 预设数值被改回去了/两地各写一份对不上（右下角小面板和外观弹窗必须是同一套）
 *   ② 原色 preset 的蒙版 95% 被服务端 clamp 成 80%（存了但没生效，静默）
 *   ③ 外观里那个「背景」页只是个标签，点了没内容/没接线 */
{
  const skin = (() => { try { return readFileSync(join(ROOT, 'src', 'skin.mjs'), 'utf8'); } catch { return ''; } })();
  const m = html.match(/const SKIN_PRESETS = \{([\s\S]*?)\n\};/);
  const body = m ? m[1] : '';
  const num = (name, key) => {
    const r = body.match(new RegExp(name + '\\s*:\\s*\\{[^}]*' + key + '\\s*:\\s*([.\\d]+)'));
    return r ? Math.round(Number(r[1]) * 100) : NaN;
  };
  const want = {
    native: { surface: 95, veil: 95, musicVolume: 0 },
    balanced: { surface: 45, veil: 20, musicVolume: 15 },
    clear: { surface: 0, veil: 0, musicVolume: 15 },
    default: { surface: 20, veil: 14, musicVolume: 15 },
  };
  ok('SKIN_PRESETS 在 index.html 里有一份', body.length > 0);
  for (const [k, v] of Object.entries(want)) {
    for (const f of ['surface', 'veil', 'musicVolume']) {
      ok(`预设 ${k}.${f} = ${v[f]}`, num(k, f) === v[f]);
    }
  }
  ok('右下角小面板的预设按钮走 applySkinPreset（不再自己写一份数值）',
    /skinPanelEl\.addEventListener\('click'[\s\S]{0,400}?applySkinPreset\(b\.dataset\.pre\)/.test(html)
    && !/const presets = \{ native:\s*\{ surface:\.85/.test(html));
  ok('applySkinPreset 三样一起写 + 存盘', /function applySkinPreset[\s\S]{0,1400}?'\/api\/skin'[\s\S]{0,400}?musicVolume:\s*p\.musicVolume/.test(html));
  ok('skin.mjs 的 veil 上限放开了（>= 0.95，原色才不会被夹成 0.8）',
    /clampNum\(raw\.veil, 0, ([.\d]+), DEFAULTS\.veil\)/.exec(skin)?.[1] >= 0.95
    && /clampNum\(p\.veil, 0, ([.\d]+), cur\.veil\)/.exec(skin)?.[1] >= 0.95);
  ok('外观弹窗有「背景」标签页', /<button data-tab="skin" type="button">背景<\/button>/.test(appearance));
  ok('背景页渲染 renderSkinTab（滑块 + 四套预设）',
    /function renderSkinTab\(\)/.test(appearance) && /data-skinpre=/.test(appearance)
    && /data-skin="\$\{key\}"/.test(appearance) && /row\('surface'/.test(appearance) && /row\('veil'/.test(appearance) && /row\('music'/.test(appearance));
  ok('背景页读的是主脚本那份值（window.__xySkin），不自己另存',
    /window\.__xySkin\.state/.test(appearance) && /window\.__xySkin\.set/.test(appearance) && /window\.__xySkin\.preset/.test(appearance));
  ok('renderBody 认得 skin 这个 tab', /state\.tab === 'skin' \? renderSkinTab\(\)/.test(appearance));
  ok('背景页订阅了主脚本的值变化（右下角小面板改动时滑块跟着回填）',
    /function syncSkinInputs/.test(appearance) && /window\.__xySkin\.on\(/.test(appearance));
  ok('背景页已挂到事件上（预设点击 / 滑块 input+change）',
    /ev\.target\.closest\('\.apSkinPre'\)/.test(appearance)
    && /dlg\.addEventListener\('input'/.test(appearance) && /dlg\.addEventListener\('change'/.test(appearance));
  ok('左上角模型菜单不再有「默认（跟右上角一致）」这一项', !/默认（跟右上角一致）/.test(html.replace(/\/\*[\s\S]*?\*\//g, '')));
  ok('模型菜单也不再有回默认的 back 按钮（只剩模型自身那一列）', !/back\.onclick = \(\) => setSessionCfg\(\{ modelId: '' \}\)/.test(html));
}

console.log(`\n外观中心接线：${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);
