#!/usr/bin/env node
/**
 * 【1.1.79·三处内容维护：过期/错误自己删或改（主人要求）】
 *
 * 主人原话：「只让她记得如果发现这三处有过期的或者错误的需要删或改」。
 * 三处 = 技能本（data/skills 看手艺）、知识卡（.state/knowledge 知识库）、
 *        手路库（.state/knowledge.json 翻手路）。
 *
 * 守的是「规矩存在 + 删改工具齐全 + 白名单登记」：
 *   ① persona 常驻块【三处内容要维护】在 buildSystemPrompt 里（无条件 push）。
 *   ② 工具齐：save_skill/delete_skill、knowledge_delete 已注册（改本来就有 save/know_add 覆盖）。
 *   ③ features 白名单登记了 save_skill/delete_skill/knowledge_delete（不登记=关着）。
 *   ④ skills.mjs saveSkill/deleteSkill 在且只写用户目录（出厂版不碰）。
 *   ⑤ TOOL_NICE 中文名补齐（界面不露英文）。
 */
import { readFileSync } from 'node:fs';

const RD = (p) => readFileSync(p, 'utf8');
const persona = RD('src/persona.mjs');
const tools = RD('src/tools.mjs');
const features = RD('src/features.mjs');
const skills = RD('src/skills.mjs');
const index = RD('public/index.html');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

ok('常驻维护块在', persona.includes('【三处内容要维护 · 过期/错误自己删或改】'));
ok('维护块无条件 push（在 parts.push 里）', /parts\.push\('【三处内容要维护/.test(persona));
ok('维护块点了删改工具名', persona.includes('save_skill 写/改、delete_skill 删') && persona.includes('knowledge_browse/read/save/delete') && persona.includes('know_search/know_add/know_delete'));
ok('save_skill 工具在', tools.includes("name: 'save_skill'"));
ok('delete_skill 工具在', tools.includes("name: 'delete_skill'"));
ok('knowledge_delete 工具在', tools.includes("name: 'knowledge_delete'"));
ok('features 登记 save/delete_skill', features.includes("'save_skill', 'delete_skill'"));
ok('features 登记 knowledge_delete', features.includes("'knowledge_delete'"));
ok('saveSkill 只写用户目录', skills.includes("join(config.dataDir, 'skills', dirName)"));
ok('deleteSkill 只删用户目录且不碰出厂', skills.includes("join(config.dataDir, 'skills', dirName)") && skills.includes("可能是随包出厂版"));
ok('TOOL_NICE 中文名齐', index.includes("save_skill: '写手艺'") && index.includes("delete_skill: '删手艺'") && index.includes("knowledge_delete: '删知识卡'"));

console.log(`\n结果: ${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);
