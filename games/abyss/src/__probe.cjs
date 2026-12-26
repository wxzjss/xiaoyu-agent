const fs = require('fs');
const s = fs.readFileSync(__dirname + '/30-audio.js', 'utf8');
const L = s.split(/\r?\n/);
const keys = ['A.init =', 'A.sfx =', 'A.music =', 'A.setVolume =', 'A.setMusicVolume =',
  'A.setSfxVolume =', 'ready', 'function ensure', 'function session', 'AudioContext',
  'console.log', 'window.'];
for (const k of keys) {
  const hits = [];
  L.forEach((l, i) => { if (l.indexOf(k) >= 0) hits.push((i + 1) + ': ' + l.trim().slice(0, 78)); });
  console.log('== ' + k + '  (' + hits.length + ')');
  console.log(hits.length ? hits.join('\n') : '(none)');
}
console.log('总行数 ' + L.length + '，字节 ' + Buffer.byteLength(s));
const cases = (s.match(/case '[a-z_]+'/g) || []).map(x => x.slice(6, -1));
console.log('sfx 分支 ' + cases.length + ' 个：' + cases.join(' '));
