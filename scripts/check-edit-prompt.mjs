// 【1.1.89 门禁】双端「纯文字改上一张图」判据行为哨兵
// 主人令:没发图、只说文字要求「根据之前的图改」,也要能改(双端)。
// 守的是桌面端 src/media-state.mjs 的 looksLikeEditPrompt 真实行为:
//   ① 指代/承接/对比调整类句子 → true(走最近图作参考);
//   ② 强「画新」表达(重新画一张新的/从头画/不要参考上一张) → false(优先否决);
//   ③ 纯画新句(画一只鲸鱼) → false,不被套上上一张。
// 手机端 Java 版同口径由 check_ui145 守字面。
import { looksLikeEditPrompt } from '../src/media-state.mjs';

const cases = [
  // —— 应判「改图」(纯文字点名改上一张) ——
  ['把上一张的背景换成海边', true],
  ['刚才那张再亮一点', true],
  ['让它更清楚一点', true],
  ['这张图里的鲸鱼大一点', true],
  ['继续改刚才那张', true],
  ['接着把原图调柔和些', true],
  ['顺便去掉右下角的水印', true],
  ['把它再改一下,裙子换成蓝色的', true],
  ['update this image to be brighter', true],
  // —— 强「画新」优先否决 ——
  ['重新画一张新的鲸鱼', false],
  ['从头画一只猫', false],
  ['不要参考上一张,画一张全新的海岛', false],
  ['别参考这张,自由发挥画个夜空', false],
  ['brand new image of a forest', false],
  // —— 纯画新,不该套上一张 ——
  ['画一只鲸鱼', false],
  ['画一条在海里游泳的鲸鱼', false],
  ['帮我画一张海岛日落', false],
  ['', false],
];

let pass = 0, fail = 0;
for (const [text, want] of cases) {
  const got = looksLikeEditPrompt(text);
  const ok = got === want;
  if (ok) { pass++; console.log(`  ok    ${JSON.stringify(text)} -> ${got}`); }
  else { fail++; console.log(`FAIL  ${JSON.stringify(text)} -> ${got} (期望 ${want})`); }
}
console.log(`\n结果: ${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);
