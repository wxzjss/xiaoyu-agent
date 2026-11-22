/**
 * read-track.mjs 的自测。跑法：node src/read-track.test.mjs
 *
 * 为什么单独立一个文件而不是塞进 v1/test：read-track 是 src/ 这一层的模块
 * （桌面/服务端共用），不依赖 v1 的任何东西，测试也该跟着它放在同一层。
 *
 * 只走对外 API —— recentFiles 之类内部函数不经测试脚本调用，
 * 这样测试不会因为内部重构而假失败，也不会反向锁死实现细节。
 */
import { noteFileRead, restoreHint, forgetSession, _clearAll, _dump, _limits } from './read-track.mjs';

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + '  ← ' + detail); }
};

_clearAll();

// 1. 没记过 → 空提示，不该凭空多一段
check('没记过 → 空串', restoreHint('s1') === '', '得到 [' + restoreHint('s1') + ']');

// 2. 记一个
noteFileRead('s1', 'src/a.mjs', 120);
const h1 = restoreHint('s1');
check('记一个 → 含路径', h1.includes('src/a.mjs'), h1);
check('记一个 → 含行数提示', h1.includes('120'), h1);
check('记一个 → 不给内容', !h1.includes('function') && h1.length < 400, '长度 ' + h1.length);

// 3. 同一文件再看一次不新增条目
noteFileRead('s1', 'src/a.mjs', 200);
check('重复看 → 不新增条目', _dump('s1').length === 1, '条目数 ' + _dump('s1').length);
check('重复看 → 行数更新', _dump('s1')[0].lines === 200, JSON.stringify(_dump('s1')));

// 4. 环形封顶
_clearAll();
for (let i = 1; i <= 12; i++) noteFileRead('s1', 'f' + i + '.mjs', i);
check('环形封顶 → 最多 8 条', _dump('s1').length === 8, '实际 ' + _dump('s1').length);
check('环形封顶 → 留最新的', _dump('s1')[7].path === 'f12.mjs', JSON.stringify(_dump('s1').map(e => e.path)));
check('环形封顶 → 挤掉最旧的', !_dump('s1').some(e => e.path === 'f1.mjs'), 'f1 还在');

// 5. 回灌最多 5 份
check('回灌 → 最多 5 份', (restoreHint('s1').match(/^- /gm) || []).length === 5,
  '实际 ' + (restoreHint('s1').match(/^- /gm) || []).length);

// 6. 会话隔离
_clearAll();
noteFileRead('s1', 'only-s1.mjs', 1);
check('会话隔离 → s2 看不到 s1', restoreHint('s2') === '', '得到 ' + restoreHint('s2'));

// 7. 空 sessionId 不记
noteFileRead('', 'x.mjs', 1);
noteFileRead(null, 'y.mjs', 1);
check('空 sessionId 不记', restoreHint('') === '', '');

// 8. 删会话清本子
noteFileRead('s3', 'z.mjs', 1);
forgetSession('s3');
check('删会话 → 本子撕了', restoreHint('s3') === '', '');

// 9. 非法路径不记
noteFileRead('s4', '', 1);
noteFileRead('s4', 123, 1);
noteFileRead('s4', null, 1);
check('非法路径不记', restoreHint('s4') === '', '');

// 10. 总字数封顶
_clearAll();
for (let i = 1; i <= 8; i++) noteFileRead('s1', 'very/long/path/' + 'X'.repeat(2000) + i + '.mjs', 1);
const hh = restoreHint('s1');
check('总字数封顶 → 不超 10000+头部说明', hh.length < _limits.RESTORE_TOTAL + 300, '长度 ' + hh.length);
check('总字数封顶 → 至少给了 1 份', hh.includes('- '), '一份都没给');

console.log('\n结果：' + pass + ' 过 / ' + fail + ' 败');
if (fail > 0) process.exit(1);
