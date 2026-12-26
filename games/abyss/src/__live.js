/* 真实浏览器实测：纯 JS，不含尖括号 */
var out = [];
function ok(n, c, x) { out.push((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? ' :: ' + x : '')); }
function fin() {
  var fails = out.filter(function (l) { return l.indexOf('FAIL') === 0; }).length;
  out.push('');
  out.push('FAIL_TOTAL=' + fails + '/' + out.length);
  window.__RESULT = out.join('\n');
  document.title = 'done ' + fails;
}
function run() {
  var A = window.G && window.G.AUDIO;
  ok('window.G.AUDIO 在', !!A);
  ok('ready 字段在', A && ('ready' in A), A && A.ready);
  ['init', 'sfx', 'music', 'setVolume', 'setMusicVolume', 'setSfxVolume'].forEach(function (m) {
    ok('方法 ' + m, typeof A[m] === 'function');
  });
  // 还没 init 就先调一圈，必须不抛错
  try {
    var pre = A.sfx('shoot');
    A.music(2);
    A.setVolume(0.6);
    ok('未 init 调用不抛错', pre === true || pre === false, 'sfx -> ' + pre);
  } catch (e) { ok('未 init 调用不抛错', false, e.message); }

  // 用户手势
  window.dispatchEvent(new PointerEvent('pointerdown'));
  setTimeout(function () {
    try {
      A.init();
      ok('init 后 ready', A.ready === true);
      var st = A.state();
      ok('AudioContext 自动 resume 成 running', st.ctx === 'running', st.ctx);
      var names = ['boss', 'chest', 'death', 'evolve', 'explode', 'gem', 'heal', 'hurt',
        'levelup', 'pickup', 'ui', 'ui_bad', 'shoot', 'hit', 'slash', 'enemy_die',
        'boss_slam', 'boss_fan', 'kill', 'dodge', 'freeze'];
      var bad = [];
      names.forEach(function (n) { if (A.sfx(n) !== true) bad.push(n); });
      ok('21 个音效真实播放无异常', bad.length === 0, bad.join(',') || '全通');
      ok('未知名字静默返回 false', A.sfx('____no_such____') === false);
      A.music(1); var t1 = A.state().track;
      A.music(2); var t2 = A.state().track;
      A.music(3); var t3 = A.state().track;
      A.music(0); var t0 = A.state().track;
      ok('music 1/2/3/0 分段切换', t1 === 1 && t2 === 2 && t3 === 3 && t0 === 0, [t1, t2, t3, t0].join(','));
      A.setVolume(0.7); A.setMusicVolume(0.45); A.setSfxVolume(0.7);
      var s2 = A.state();
      ok('三条音量链独立生效',
        s2.master === 0.7 && s2.music === 0.45 && s2.sfx === 0.7, JSON.stringify(s2));
      A.setVolume(5); A.setVolume(-3);
      ok('音量越界被夹到 0..1', A.state().master === 0, 'master=' + A.state().master);
      A.init(); A.init(); A.init();
      ok('重复 init 幂等', A.ready === true && A.state().track === 0);
      // 让音乐真跑 1.2 秒，看排程有没有活下来
      A.music(2);
      setTimeout(function () {
        ok('音乐跑 1.2s 后 ctx 仍 running', A.state().ctx === 'running');
        ok('音乐排程节点还在', A.state().track === 2, 'track=' + A.state().track);
        A.music(0);
        fin();
      }, 1200);
    } catch (e) {
      ok('全链路无异常', false, (e && e.stack) || e);
      fin();
    }
  }, 300);
}
window.addEventListener('load', function () { setTimeout(run, 150); });
