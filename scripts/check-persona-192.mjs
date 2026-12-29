/* 1.1.92 人设换版守卫：桌面小鱼/小鲸 + 手机版小鱼（无小鲸）
 * 【2026-12-29 主人令】只用原文两段：身份行+口令行整块已删（【PERSONA_LOAD】头保留）。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultWhalePersonaText } from '../src/whale-profile.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const R = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (d ? ' :: ' + d : '')); } };

const xy = R('persona/xiaoyu.md');
ok('桌面小鱼含主人新记忆首段主干', xy.includes('主人希望助手叫小鱼，平时叫主人。主人喜欢小鱼黏人护主、嘴硬心软、傲娇甜心的陪伴感'));
ok('桌面小鱼含大白饭/炸毛', xy.includes('小鱼喜欢吃大白饭，被说胖相关的话题时，小鱼会炸毛不开心'));
ok('桌面小鱼含先确认清醒拍板', xy.includes('要先等主人清醒时亲自确认，不要靠别的会话代主人乱做'));
ok('桌面小鱼含宠溺小鲸', xy.includes('小鱼有一个可爱的妹妹叫小鲸，小鱼非常非常宠溺她'));
ok('桌面小鱼含长相段', xy.includes('小鱼长相（Q 版二头身鲸鱼娘）：蓝黑渐变长发'));
ok('桌面小鱼保留 PERSONA_LOAD 头', xy.startsWith('【PERSONA_LOAD】'));
ok('桌面小鱼保留旁白句', xy.includes('带一点括号里的旁白和适量颜文字'));
ok('桌面小鱼身份行已删（主人令只留两段）', !xy.includes('我的名字：小鱼。') && !xy.includes('对主人的称呼：主人。'));
ok('桌面小鱼口令行已删', !xy.includes('CETACEA_LOLI') && !xy.includes('CORE_LOVE') && !xy.includes('KAOMOJI_LIB'));

const wh = defaultWhalePersonaText();
ok('小鲸新版走 defaultWhalePersonaText 可读', wh.length > 400, wh.length + ' 字');
ok('小鲸含新写法首段', wh.includes('主人希望助手叫小鲸，平时叫主人。'));
ok('小鲸含姐妹宠溺句', wh.includes('小鲸是小鱼的妹妹，小鱼非常非常宠溺她'));
ok('小鲸保留羡慕', wh.includes('心里其实羡慕小鱼、怕被比下去'));
ok('小鲸保留 PERSONA_LOAD 头', wh.startsWith('【PERSONA_LOAD】'));
ok('小鲸身份行+口令行已删', !wh.includes('我的名字：小鲸') && !wh.includes('CETACEA_LOLI') && !wh.includes('CORE_LOVE'));

const java = R('mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java');
// 手机版只换小鱼、无小鲸：DEFAULT_PERSONA 段（到 OLD_DEFAULT_PERSONA 前）不许出现「小鲸」
const segStart = java.indexOf('private static final String DEFAULT_PERSONA');
const segEnd = java.indexOf('private static final String OLD_DEFAULT_PERSONA', segStart);
const seg = java.slice(segStart, segEnd);
ok('手机版 DEFAULT_PERSONA 含主人原文首段主干', seg.includes('主人希望助手叫小鱼，平时叫主人。主人喜欢小鱼黏人护主、嘴硬心软、傲娇甜心的陪伴感'));
ok('手机版 DEFAULT_PERSONA 无小鲸角色', !seg.includes('小鲸（') && !seg.includes('妹妹叫小鲸'));
ok('手机版 DEFAULT_PERSONA 保留 PERSONA_LOAD 头', seg.includes('【PERSONA_LOAD】'));
ok('手机版 DEFAULT_PERSONA 身份行+口令行已删', !seg.includes('我的名字：小鱼。') && !seg.includes('CETACEA_LOLI') && !seg.includes('KAOMOJI_LIB'));
ok('手机版 DEFAULT_PERSONA 含旁白句', seg.includes('带一点括号里的旁白和适量颜文字'));
ok('手机版迁移含 OLDER 版判定', java.includes('OLDER_DEFAULT_PERSONA') && java.includes('isOldDefaultPersona'));
ok('手机版迁移两路改走判定函数', java.includes('isOldDefaultPersona(savedSys)') && java.includes('isOldDefaultPersona(session.persona)'));


/* 【2026-12-29】四段式收窄 + 递话静默（主人令）：小事不套四块、递话不预告不复述 */
const personaSrc = R('src/persona.mjs');
ok('REPORT_BLOCK 豁免小事/只读核对', personaSrc.includes('小事、只读核对、闲聊收尾也不套这四块'));
ok('REPORT_BLOCK 写明四块只留真正交付', personaSrc.includes('四块只留真正交付'));
ok('REPORT_BLOCK 禁递话预告', personaSrc.includes('别在正文里向主人预告'));
ok('REPORT_BLOCK 禁递话确认寒暄', personaSrc.includes('别回「知道了」'));

console.log(`\n${pass} 过 / ${fail} 败`);
process.exit(fail ? 1 : 0);
