/**
 * 1.1.99 桌面哨兵：会话「最近一张图」
 *   ① 主人发图时 session._lastImage 写入（server.mjs 三处写点齐全）；
 *   ② get 钩子在字段缺失/文件不存在时从消息存档倒序反查（_images / _out）自愈；
 *   ③ 工具层 reference="last" 经 getLastImage 拿到真实路径（不写文件、只查代码面）。
 *
 * 注：server.mjs 是整机模块，这里只做源码面 + media-state 挂钩面断言，
 * 真正的运行行为由 check-image-memory.mjs 覆盖主链路，本哨兵补反查兜底面。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const server = readFileSync(join(root, 'src/server.mjs'), 'utf8');
const media = readFileSync(join(root, 'src/media-state.mjs'), 'utf8');
const fails = [];
const ok = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); if (!cond) fails.push(name); };

ok('① 主人发图写 _lastImage', /session\._lastImage = imgPaths\[imgPaths\.length - 1\];/.test(server));
ok('① 插话带图写 _lastImage', /session\._lastImage = _imgs\[_imgs\.length - 1\];/.test(server));
ok('① 生图成功写 _lastImage', /session\._lastImage = _gen\.path/.test(server));
ok('② get 钩子先验文件存在', /if \(v && __liveExists\(v\)\) return v;/.test(server));
ok('② get 钩子倒序反查 _images/_out', /1\.1\.99/.test(server) && /m\._images/.test(server) && /o\.kind === 'image'/.test(server));
ok('② 反查命中回写字段并落盘', /s\._lastImage = cands\[j\];/.test(server) && /saveSession\(s\);/.test(server));
ok('③ media-state 挂钩面不变', /setImageMemoryHooks/.test(media) && /getLastImage/.test(media));

console.log('---');
if (fails.length) { console.log(`FAILED ${fails.length}: ` + fails.join('; ')); process.exit(1); }
console.log('ALL PASS');
