/**
 * QQ 小鱼面板（原 public/index.html 内联脚本 16011–16703 行，2026-12-25 按区域拆出）。
 *
 * 加载方式：经典脚本（不是 module），在 index.html 内联 <script> 之后加载 ——
 * 经典脚本的顶层 let/const/function 共享同一个全局词法环境，内联脚本里的
 * openQqDlg() 等调用照样找得到；反过来这边用到的 qqEl($)、toast() 也照旧。
 * 别改成 type="module"（会得独立作用域，全局符号全断）。
 */

// ==================== QQ 小鱼（2026-11-01） ====================
/**
 * 主人：「参考 QQAgent 连接 QQ 的方式…给小鱼Agent 增加类似的功能【QQ小鱼】
 * （可以选择哪个会话或创建新的会话连接QQ）」。
 *
 * 这一块只管面板：填凭据、认主、把 QQ 挂到哪个会话。
 * 消息怎么进来怎么出去全在服务端的 src/qq-bridge.mjs —— 它把 QQ 上那句话
 * 当成一次「主人发消息」走同一条路，所以她在这台电脑上什么脾气，在 QQ 上就什么脾气。
 */

/** 最后一次拉到的状态，保存/刷新时都用它，省得每次都等一遍网络。 */
let qqState = null;
/** 认主口令：只在打开面板时问一次，不刷新就一直是这一串。 */

/** 会话清单（第三格那个下拉框要用）。 */
let qqSessions = [];
/** 最近一次拿到的白名单（认主人时顺手把它也带一份，省一次网络）。 */
let qqGateCache = { ownerQq: '', allowQq: [], allowGroup: [], strict: true };
/** 「自己注册的号」（OneBot）那一格的配置。打开面板时读一次。 */
let oneBotConf = {};

function qqEl(id) { return document.getElementById(id); }
function qqSetHint(text, bad) {
  const el = qqEl('qqFootHint');
  if (!el) return;
  el.textContent = String(text || '');
  el.style.color = bad ? '#e87a7a' : '';
}

async function qqApi(path, body) {
  const opt = body === undefined ? { method: 'GET' }
    : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    };
  const r = await fetch(path, opt).then((x) => x.json()).catch(() => null);
  return r;
}

/** 把状态画到面板上。整块重画，简单，也不会漏字段。 */
function renderQqPanel(st) {
  if (!st) return;
  qqState = st;
  const bot = st.bot || {};

  // 第一格：凭据
  const idEl = qqEl('qqAppId');
  const secEl = qqEl('qqAppSecret');
  if (idEl && document.activeElement !== idEl) idEl.value = String(bot.appId || '');
  if (secEl) {
    secEl.placeholder = bot.hasSecret
      ? `已经存过（尾号 ${bot.secretTail || '****'}）；要换就整串重填`
      : '只存在这台机器上，不回显';
    if (document.activeElement !== secEl) secEl.value = '';
  }
  const tail = qqEl('qqSecretTail');
  if (tail) tail.textContent = bot.hasSecret ? `已存（尾号 ${bot.secretTail || '****'}）` : '';
  const auto = qqEl('qqAutoStart');
  if (auto) auto.checked = bot.autoStart !== false;

  const stateEl = qqEl('qqState');
  const toggle = qqEl('qqToggle');
  if (stateEl && toggle) {
    stateEl.className = 'qqState';
    if (st.running) {
      stateEl.textContent = st.me && st.me.username ? `已连上：${st.me.username}` : '已连上';
      stateEl.classList.add('on');
      toggle.textContent = '断开';
    } else if (!bot.configured) {
      stateEl.textContent = '还没填凭据';
      toggle.textContent = '连上';
      toggle.disabled = true;
    } else if (st.sdk === false) {
      stateEl.textContent = '这台机器没装 QQ 的连接库';
      stateEl.classList.add('bad');
      toggle.textContent = '连上';
      toggle.disabled = true;
    } else {
      stateEl.textContent = '没连';
      toggle.textContent = '连上';
      toggle.disabled = false;
    }
  }
  const hint = qqEl('qqHint');
  if (hint) {
    if (st.sdk === false) {
      /* 【2026-11-10】这里原来写死「在 D:\小鱼Agent 里跑一次 npm i …」——
       * 那是作者本机的目录名，跟着源码发布出去别人照着做根本找不到。
       * 改成「程序所在目录」，谁装在哪都对。 */
      hint.textContent = '没找到 @tencent-connect/qqbot-nodejs。'
        + '在程序所在的目录（package.json 那一层）跑一次 npm i @tencent-connect/qqbot-nodejs 就有了。';
    } else if (st.lastError) {
      hint.textContent = '上次出错：' + st.lastError;
    } else {
      hint.textContent = '凭据去 QQ 开放平台（q.qq.com）建一个机器人拿，沙箱/正式都能用。';
    }
  }

  // 第二格：主人号 + 白名单（2026-11-03 起不再有口令，只认手填的号）
  const gate = (st.gate && typeof st.gate === 'object') ? st.gate : {};
  const ownerEl = qqEl('qqOwnerQq');
  // 只看「没在打字」的框 —— 否则每两秒刷新一次，主人正在输的号会被抹掉
  if (ownerEl && document.activeElement !== ownerEl) ownerEl.value = String(gate.ownerQq || '');
  const allowQqEl = qqEl('qqAllowQq');
  if (allowQqEl && document.activeElement !== allowQqEl) {
    allowQqEl.value = Array.isArray(gate.allowQq) ? gate.allowQq.join('\n') : '';
  }
  const allowGroupEl = qqEl('qqAllowGroup');
  if (allowGroupEl && document.activeElement !== allowGroupEl) {
    allowGroupEl.value = Array.isArray(gate.allowGroup) ? gate.allowGroup.join('\n') : '';
  }
  const strictEl = qqEl('qqGateStrict');
  if (strictEl) strictEl.checked = gate.strict !== false;
  const gateHint = qqEl('qqGateHint');
  if (gateHint) {
    const nQq = Array.isArray(gate.allowQq) ? gate.allowQq.length : 0;
    const nGrp = Array.isArray(gate.allowGroup) ? gate.allowGroup.length : 0;
    if (gate.strict === false) {
      gateHint.textContent = '「只理白名单」现在是**关着**的 —— 谁私聊她她都会回（群聊仍然要 @ 她）。';
    } else if (!gate.ownerQq && !nQq && !nGrp) {
      gateHint.textContent = '还没填白名单 —— 现在谁都私聊不了她（门是关着的）。先把你自己的号填上。';
    } else {
      gateHint.textContent = `现在放行：私聊 ${nQq} 个号、群 ${nGrp} 个`
        + (gate.ownerQq ? `，你本人 ${gate.ownerQq}` : '')
        + '。名单之外的一概不回。';
    }
  }
  // 白名单里的号先给「认成主人」按钮记一份，省得再查一次
  qqGateCache = gate;

  const peers = Array.isArray(st.peers) ? st.peers : [];
  const box = qqEl('qqPeers');
  if (box) {
    box.innerHTML = '';
    if (!peers.length) {
      box.innerHTML = '<div class="qqHint">还没有人在 QQ 上找过她。</div>';
    }
    for (const p of peers) {
      const row = document.createElement('div');
      row.className = 'qqPeer';
      const who = document.createElement('span');
      who.className = 'who';
      /* 【2026-11-13 合并·mac 侧】群单独成类：名字写成「群聊 · 6958d4…b656」，
       * 和人一眼分开 —— 群名取的是「最后在群里说话的人」，以前混在人堆里看着像同一个人。 */
      who.textContent = p.kind === 'group'
        ? '群聊 · ' + (p.short || (p.id || '').slice(0, 6))
        : (p.name || p.short || p.openidShort || '（没留名字）');
      const tag = document.createElement('span');
      tag.className = 'tag' + (p.role === 'owner' ? ' owner' : '') + (p.kind === 'group' ? ' group' : '');
      tag.textContent = p.role === 'owner' ? '主人' : (p.kind === 'group' ? '群' : '客人');
      const grow = document.createElement('span');
      grow.className = 'grow';
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = p.lastAt ? new Date(p.lastAt).toLocaleString('zh-CN', { hour12: false }) : '';
      row.append(who, tag, grow, when);
      // 「认成主人」那颗按钮在 2026-11-03 就撤了 —— 认主只认面板上填的那个号，
      // 在这里点一下把别人设成主人才是漏子。
      // 【2026-11-13 合并·mac 侧】白名单/群放行改成**当场存盘**：
      // 原来只填进输入框还要手点「保存白名单」，而面板 2 秒轮询会把输入框盖回去 ——
      // 主人点了按钮、字被冲掉，等于没放行。现在点一下直接 POST gate，坏了当场说。
      if (p.kind === 'group') {
        if (!p.groupAllowed) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ghost';
          btn.textContent = '放行这个群';
          btn.onclick = async () => {
            btn.disabled = true;
            const el = qqEl('qqAllowGroup');
            if (!el) return;
            const have = String(el.value || '').split(/[\s,，、;；]+/).filter(Boolean);
            if (have.includes(String(p.id))) { qqSetHint('这个群已经在放行名单里了'); btn.disabled = false; return; }
            have.push(String(p.id));
            el.value = have.join('\n');
            if (await saveQqGate()) {
              qqSetHint('已放行群聊 ' + (p.short || p.id) + '（当场存盘）');
              try { refreshQqPanel?.(); } catch {}
            }
            btn.disabled = false;
          };
          row.append(btn);
        }
      } else if (p.role !== 'owner') {
        if (p.whitelisted) {
          const done = document.createElement('span');
          done.className = 'tag';
          done.textContent = '已在白名单';
          row.append(done);
        } else if (p.qq || p.id) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ghost';
          btn.textContent = '加进白名单';
          btn.onclick = async () => {
            btn.disabled = true;
            const el = qqEl('qqAllowQq');
            if (!el) return;
            const ident = String(p.qq || p.id);
            const have = String(el.value || '').split(/[\s,，、;；]+/).filter(Boolean);
            if (have.includes(ident)) { qqSetHint('已经在白名单里了'); btn.disabled = false; return; }
            have.push(ident);
            el.value = have.join('\n');
            if (await saveQqGate()) {
              qqSetHint('已放行 ' + (p.name || ident) + '（当场存盘）');
              try { refreshQqPanel?.(); } catch {}
            }
            btn.disabled = false;
          };
          row.append(btn);
        }
      }
      box.append(row);
    }
  }

  // 第三格：挂会话
  const modeEl = qqEl('qqBindMode');
  const bind = st.bind || {};
  if (modeEl && document.activeElement !== modeEl) modeEl.value = bind.mode === 'per-user' ? 'per-user' : 'shared';
  const selEl = qqEl('qqBindSession');
  if (selEl) {
    const want = String(bind.sessionId || '');
    if (!selEl.options.length) qqFillSessionOptions();
    let hit = false;
    for (const o of selEl.options) if (o.value === want) hit = true;
    if (!hit && want) {
      const o = document.createElement('option');
      o.value = want;
      o.textContent = `${want}（这个会话不在当前列表里）`;
      selEl.append(o);
    }
    if (want) selEl.value = want;
  }
  qqSyncBindUi();
}

/**
 * 【2026-11-01】「挂到」那一栏只在「都进同一个会话」时才有意义。
 * 选了「每人一个会话」还让人去挑一个会话，本身就自相矛盾 ——
 * 所以那时候把下拉框和「新建会话」变灰，并把说明改成说人话的。
 */
function qqSyncBindUi() {
  const modeEl = qqEl('qqBindMode');
  const selEl = qqEl('qqBindSession');
  const newEl = qqEl('qqBindNew');
  const bindHint = qqEl('qqBindHint');
  const perUser = String((modeEl || {}).value || 'shared') === 'per-user';
  if (selEl) {
    selEl.disabled = perUser;
    selEl.title = perUser ? '每人一个会话：不用挑，来了新人她自己开一个' : '';
  }
  if (newEl) newEl.disabled = perUser;
  if (bindHint) {
    bindHint.textContent = perUser
      ? '每人一个会话：不用挑「挂到」——QQ 上谁来找她，她就给谁开一个「QQ · 谁」；群里各开一个「QQ群 · 群名」。'
      : (String((selEl || {}).value || '')
        ? 'QQ 上说的话都进这一个会话，你在电脑上接着说也行 —— 同一段记忆。'
        : '还没挂会话。选一个上面「挂到」那栏，再点保存。');
  }
}

/** 第三格的下拉框：把这个机器上的会话列出来（最近改过的排前面）。 */
async function qqFillSessionOptions() {
  const selEl = qqEl('qqBindSession');
  if (!selEl) return;
  if (!qqSessions.length) {
    const r = await qqApi('/api/sessions');
    qqSessions = (r && Array.isArray(r.sessions)) ? r.sessions : [];
  }
  const keep = selEl.value;
  selEl.innerHTML = '';
  const ph = document.createElement('option');
  ph.value = '';
  ph.textContent = '（不挂）';
  selEl.append(ph);
  for (const s of qqSessions.slice(0, 80)) {
    const o = document.createElement('option');
    o.value = String(s.id);
    const n = String(s.title || '').trim() || '没名字的会话';
    const t = s.updatedAt ? new Date(s.updatedAt).toLocaleDateString('zh-CN') : '';
    o.textContent = t ? `${n}（${t}）` : n;
    selEl.append(o);
  }
  if (keep) selEl.value = keep;
}

/** 重新拉一遍状态并重画。 */
async function refreshQqPanel() {
  const st = await qqApi('/api/qq/status');
  if (!st || st.error) { qqSetHint('读不到状态：' + ((st && st.error) || '网络错误'), true); return; }
  renderQqPanel(st);
  let prep = null;
  try { prep = await qqApi('/api/qq/onebot/protocol'); } catch { prep = null; }
  paintOneBot(st.onebot, prep);
  paintQrcode().catch(() => {});
}

/**
 * 登录二维码 —— 面板上直接看、直接扫。
 *
 * 为什么不每次都把图塞回来：轮询两秒一次，图一张几十 KB，
 * 所以先用 ?inline=0 只看时间戳变没变，变了才回来取一趟图。
 */
let qrPaintSeq = 0;
let qrLastMtime = 0;
let qrLastOnline = null;
async function paintQrcode(force) {
  const box = qqEl('obQrBox');
  if (!box) return;
  const seq = ++qrPaintSeq;
  let info = null;
  try { info = await qqApi('/api/qq/onebot/qrcode?inline=0'); } catch { info = null; }
  if (seq !== qrPaintSeq) return;
  const shot = qqEl('obQrShot');
  const hint = qqEl('obQrHint');
  if (!info || info.error) {
    if (hint) hint.textContent = '读不到二维码：' + ((info && info.error) || '网络错误');
    return;
  }
  if (hint) hint.textContent = info.hint || '';
  const qr = info.qr || {};
  const stale = !qr.ok || (qr.ageMs != null && qr.ageMs > (info.staleMs || 180000));
  box.classList.toggle('on', !!qr.ok && !info.online);
  box.classList.toggle('stale', !!qr.ok && stale && !info.online);
  if (info.online) {
    if (shot) shot.innerHTML = '<span class="qqQrDone">已经登上了</span>';
    qrLastMtime = qr.mtime || 0;
    return;
  }
  if (!qr.ok) {
    if (shot) shot.innerHTML = '<span class="qqQrEmpty">还没拿到二维码</span>';
    qrLastMtime = 0;
    return;
  }
  // 图换了（或者头一次画、或者要求强制重画）才回头取一次 base64
  if (shot && (force || qr.mtime !== qrLastMtime || !shot.querySelector('img'))) {
    qrLastMtime = qr.mtime;
    try {
      const full = await qqApi('/api/qq/onebot/qrcode');
      if (seq !== qrPaintSeq) return;
      if (full && full.qr && full.qr.base64) {
        shot.innerHTML = `<img alt="登录二维码" src="data:image/png;base64,${full.qr.base64}">`;
      }
    } catch {}
  }
  qrLastOnline = info.online;
}

/** 二维码这一块只在弹窗开着、且这条道开着的时候轮询，别在后台空转。 */
let qrTimer = null;
function startQrPoll() {
  if (qrTimer) return;
  qrTimer = setInterval(() => {
    const dlg = document.getElementById('qqDlg');
    if (!dlg || dlg.hidden) { stopQrPoll(); return; }
    paintQrcode().catch(() => {});
  }, 3000);
}
function stopQrPoll() {
  if (qrTimer) { clearInterval(qrTimer); qrTimer = null; }
}

/**
 * 「自己注册的号」那一格（1.5）。
 *
 * 状态从 /api/qq/status 的 onebot 里来，配置从 /api/qq/onebot 读一次。
 * 为什么配置不跟状态一起来：那条接口要在别的地方也能单独调（比如自检），
 * 塞进 status 只会让两边的形状都得改。
 */
async function paintOneBot(obStatus, obPrepare) {
  const conf = oneBotConf || {};
  const en = qqEl('obEnabled');
  if (en && document.activeElement !== en) en.checked = conf.enabled === true;
  const mode = qqEl('obMode');
  if (mode && document.activeElement !== mode) mode.value = conf.mode === 'reverse' ? 'reverse' : 'forward';
  const url = qqEl('obUrl');
  if (url && document.activeElement !== url) url.value = String(conf.url || '');
  const tok = qqEl('obToken');
  if (tok) {
    tok.placeholder = conf.hasToken ? '已经存过；要换就整串重填' : '协议端设了 token 才填，没有就空着';
    if (document.activeElement !== tok) tok.value = '';
  }
  const auto = qqEl('obAutoStart');
  if (auto) auto.checked = conf.autoStart === true;
  const st = obStatus || {};
  const stateEl = qqEl('obState');
  const btn = qqEl('obToggle');
  if (stateEl && btn) {
    stateEl.className = 'qqState';
    if (st.phase === 'online') {
      stateEl.textContent = st.nickname ? `已连上：${st.nickname}` : '已连上';
      stateEl.classList.add('on');
      btn.textContent = '断开';
    } else if (st.phase === 'connecting' || st.phase === 'starting') {
      stateEl.textContent = st.mode === 'reverse' ? '等协议端拨进来…' : '正在连…';
      btn.textContent = '断开';
    } else if (st.phase === 'error') {
      stateEl.textContent = '没连上';
      stateEl.classList.add('bad');
      btn.textContent = '连上';
    } else {
      stateEl.textContent = conf.enabled ? '没连' : '没开';
      btn.textContent = '连上';
    }
  }
  const hint = qqEl('obHint');
  if (hint) {
    if (st.error) hint.textContent = '上次没连上：' + st.error;
    else if (st.phase === 'online') {
      hint.textContent = '连上了 —— 现在戳一戳、表情包、引用、群管理这些她都能做。';
    } else if (st.phase === 'connecting' && st.mode === 'reverse') {
      hint.textContent = `在 ${st.url} 等协议端拨进来（NapCat 里填这个反向地址）。`;
    } else {
      const pr0 = obPrepare || {};
      /* 【2026-11-10 文案审查】原来这里写「按 3/6/12/24/30 秒重拨」——
       * 那串具体退避序列在代码里根本不存在（重连是协议端 SDK 自己管的，
       * 见 src/qq-bridge.mjs:190「连接断了，SDK 自己在重连……」）。
       * 编一组精确数字让主人产生「我可以算得出多久恢复」的错觉，比不说更糟。 */
      const autoTip = conf.autoStart ? '（开了「开机就连」，断了它会自己重连接上，协议端进程没了也会替你拉起来）' : '';
      hint.textContent = '点「准备协议端」→ 自动装好并拉起（会弹 UAC，点「是」），屏幕上会开一个 QQ 窗口，'
        + '用手机 QQ 扫那个码登录。WebSocket 会自动开在 ws://127.0.0.1:3001，回来点「连上」就全通了。' + autoTip
        + (pr0.installed ? '' : '（这台机器上还没装协议端）');
    }
  }
  // 「准备协议端」按钮的状态：装没装、跑没跑
  const prepBtn = qqEl('obPrepare');
  const prepHint = qqEl('obPrepareHint');
  if (prepBtn) {
    const pr = obPrepare || {};
    if (pr.running) {
      prepBtn.textContent = '协议端在跑';
      prepBtn.disabled = true;
    } else if (pr.installed) {
      prepBtn.textContent = '启动协议端';
      prepBtn.disabled = pr.busy;
    } else {
      prepBtn.textContent = pr.busy ? '准备中…' : '准备协议端';
      prepBtn.disabled = pr.busy;
    }
  }
  if (prepHint) {
    const pr = obPrepare || {};
    if (pr.message) prepHint.textContent = pr.message;
    else if (pr.running) prepHint.textContent = '协议端已经在跑。去那个 QQ 窗口扫码（如果还没扫），WebUI 在 http://127.0.0.1:6099/webui';
    else if (pr.installed) prepHint.textContent = '已经装好了（' + (pr.dir || '') + '）。点「启动协议端」就会弹 QQ 窗口。';
    else prepHint.textContent = '';
  }
}

/** 读一次 OneBot 配置（打开面板时调）。 */
async function loadOneBotConf() {
  const r = await qqApi('/api/qq/onebot');
  oneBotConf = (r && r.conf) ? r.conf : {};
  return oneBotConf;
}

/** 打开面板（功能页那个按钮、以及保存后重开都走这里）。 */
async function openQqDlg() {
  const dlg = qqEl('qqDlg');
  if (!dlg) return;
  if (typeof closeOtherDialogs === 'function') closeOtherDialogs('qqDlg');
  // 2026-11-03：认主口令那一套撤了，打开面板不再去要口令，只读配置和名单
  qqSessions = [];
  await loadOneBotConf();
  await refreshQqPanel();
  if (!dlg.open) dlg.showModal();
  startQrPoll();
  paintQrcode().catch(() => {});
}

/** 第一格 + 第二格后半：凭据和白名单一起存。 */
async function saveQqCreds() {
  const appId = String((qqEl('qqAppId') || {}).value || '').trim();
  const appSecret = String((qqEl('qqAppSecret') || {}).value || '').trim();
  const autoStart = Boolean((qqEl('qqAutoStart') || {}).checked);
  const patch = { appId, autoStart };
  // 空着就是「不改」—— 否则每点一次保存就把已经存好的密钥清掉了
  if (appSecret) patch.appSecret = appSecret;
  const r = await qqApi('/api/qq/bot', patch);
  if (!r || r.error) { qqSetHint('存不上：' + ((r && r.error) || '网络错误'), true); return false; }
  const secEl = qqEl('qqAppSecret');
  if (secEl) secEl.value = '';
  // 白名单（2026-11-03）：跟凭据一起存，别让主人按两次保存
  const g = await saveQqGate();
  if (!g) return false;
  return true;
}

/** 白名单单独存（面板上的「保存白名单」也走它）。 */
async function saveQqGate() {
  /* 【2026-11-13 合并·mac 侧】主人号不再只留数字：官方机器人那条道主人这格
   * 填的是 openid（一长串字母数字），原来的 [^0-9] 过滤会把它削成空串。
   * 只去掉分隔符；「群 id 不能当主人」这道闸在后端（normPeerId/qqAllowed）守着。 */
  const ownerQq = String((qqEl('qqOwnerQq') || {}).value || '').replace(/[\s,，、;；]+/g, '');
  const allowQq = String((qqEl('qqAllowQq') || {}).value || '');
  const allowGroup = String((qqEl('qqAllowGroup') || {}).value || '');
  const strict = Boolean((qqEl('qqGateStrict') || {}).checked);
  const r = await qqApi('/api/qq/gate', { ownerQq, allowQq, allowGroup, strict });
  if (!r || r.error) {
    qqSetHint('白名单没存上：' + ((r && r.error) || '网络错误'), true);
    return false;
  }
  return true;
}

/**
 * 第三格「保存」：把挂哪个会话、各聊各的写下去。
 *
 * 【2026-11-01 主人】「设置每人一个会话，想保存却要求挂到一个会话，
 *  但挂到一个会话那还是每人一个会话吗」
 * —— 原来这函数不管哪种模式都要求挑一个会话，per-user 也被拦住了，
 *    于是「每人一个」这个选项根本存不下去。现在只有「都进同一个」才要挑。
 */
async function saveQqBind() {
  const modeEl = qqEl('qqBindMode');
  const selEl = qqEl('qqBindSession');
  const sessionId = String((selEl || {}).value || '');
  const mode = String((modeEl || {}).value || 'shared');
  if (mode === 'shared' && !sessionId) {
    qqSetHint('「都进同一个会话」得先挑一个会话（或者点「新建一个会话」）；想各聊各的就把上面改成「每人一个会话」，那样不用挑。');
    return false;
  }
  const r = await qqApi('/api/qq/bind', { sessionId: mode === 'per-user' ? '' : sessionId, mode });
  if (!r || r.error) { qqSetHint('挂不上：' + ((r && r.error) || '网络错误'), true); return false; }
  return true;
}

{
  const wire = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  wire('qqClose', () => {
    const d = document.getElementById('qqDlg');
    stopQrPoll();
    if (d && d.open) { try { d.close(); } catch { /* 忽略 */ } }
  });
  wire('qqGateSave', async () => {
    if (!(await saveQqGate())) return;
    qqSetHint('白名单存好了');
    await refreshQqPanel();
  });
  /* 【2026-11-14 主人钦点】QQ 面板【返回】：关掉这层，回到【插件】页。
   * 直接调顶栏那颗按钮的点击处理（它会现拉数据 + showModal），别只 close 了事。 */
  wire('qqBackToFeat', () => {
    const d = document.getElementById('qqDlg');
    stopQrPoll();
    if (d && d.open) { try { d.close(); } catch { /* 忽略 */ } }
    try {
      const b = document.getElementById('openFeatures');
      if (b) b.click();
      else { const f = document.getElementById('featuresDlg'); if (f && !f.open) f.showModal(); }
    } catch (e) { /* 打不开就留在页面上，不抛错 */ }
  });
  wire('qqToggle', async () => {    const running = Boolean(qqState && qqState.running);
    if (!running) {
      if (!(await saveQqCreds())) return;
      qqSetHint('正在连 QQ…');
      const r = await qqApi('/api/qq/start', {});
      if (!r || r.error) { qqSetHint('连不上：' + ((r && r.error) || '网络错误'), true); await refreshQqPanel(); return; }
      qqSetHint('连上了');
    } else {
      const r = await qqApi('/api/qq/stop', {});
      if (!r || r.error) { qqSetHint('断不开：' + ((r && r.error) || '网络错误'), true); return; }
      qqSetHint('断开了');
    }
    await refreshQqPanel();
  });
  wire('obToggle', async () => {
    const st = (qqState && qqState.onebot) || {};
    const running = st.phase === 'online' || st.phase === 'connecting' || st.phase === 'starting';
    const patch = {
      enabled: Boolean((qqEl('obEnabled') || {}).checked),
      mode: String((qqEl('obMode') || {}).value || 'forward'),
      url: String((qqEl('obUrl') || {}).value || '').trim(),
      ownerQq: String((qqEl('qqOwnerQq') || {}).value || '').replace(/[^0-9]/g, ''),
      autoStart: Boolean((qqEl('obAutoStart') || {}).checked),
    };
    const tok = String((qqEl('obToken') || {}).value || '').trim();
    // 空着就是「不改」—— 跟 AppSecret 一个口径，免得每存一次就把 token 抹掉
    if (tok) patch.token = tok;
    if (!running) patch.enabled = true;
    const saved = await qqApi('/api/qq/onebot', patch);
    if (!saved || saved.error) { qqSetHint('这条道没存上：' + ((saved && saved.error) || '网络错误'), true); return; }
    oneBotConf = saved.conf || oneBotConf;
    if (!running) {
      if (!oneBotConf.enabled) { qqSetHint('先勾上「走这条道」'); return; }
      qqSetHint('正在连自己注册的号…');
      const r = await qqApi('/api/qq/onebot/start', {});
      if (!r || r.error || r.phase === 'error') {
        qqSetHint('连不上：' + ((r && r.error) || '网络错误'), true);
        await refreshQqPanel();
        return;
      }
      qqSetHint('连上了');
    } else {
      const r = await qqApi('/api/qq/onebot/stop', {});
      if (!r || r.error) { qqSetHint('断不开：' + ((r && r.error) || '网络错误'), true); return; }
      qqSetHint('断开了');
    }
    await refreshQqPanel();
  });

  // 「准备协议端」：没装就装（走镜像下载），装了就拉起（会弹 UAC + QQ 扫码）
  wire('obPrepare', async () => {
    const hintEl = qqEl('obPrepareHint');
    const say = (t, bad) => {
      if (!hintEl) return;
      hintEl.textContent = t;
      hintEl.style.color = bad ? 'var(--danger, #d33)' : '';
    };
    const prepBtn = qqEl('obPrepare');
    if (prepBtn) prepBtn.disabled = true;
    try {
      const cur = await qqApi('/api/qq/onebot/protocol');
      if (!cur || cur.error) { say('读不到协议端状态：' + ((cur && cur.error) || '网络错误'), true); return; }
      if (!cur.installed) {
        /* 【2026-11-10 文案审查】原来写「大概 34MB」—— 这个数代码里从来没校验过，
       * 写死一个具体数字等于承诺一个我们不知道的量。改成「几十 MB」这种诚实区间。 */
        say('正在准备协议端（第一次要下载，几十 MB，走国内镜像）…');
        const r = await qqApi('/api/qq/onebot/protocol/deploy', {});
        if (!r || r.error) { say('装失败了：' + ((r && r.error) || '网络错误'), true); return; }
        say('装好了。现在启动它 —— 会弹一个 UAC 窗口，请点「是」。');
      }
      const s = await qqApi('/api/qq/onebot/protocol/start', {});
      if (!s || s.error) { say('拉不起来：' + ((s && s.error) || '网络错误'), true); return; }
      say('已经放出去了。二维码就在下面这一格里，用手机 QQ 直接扫；登进去之后回来点「连上」。');
    } finally {
      await refreshQqPanel();
    }
  });

  // 「换一张」：把协议端重开一遍，它自己会去要一张新码。
  // 为什么不调 NapCat 的刷新接口：那套要 HMAC 签的凭证，外面签不出来（详见 src/qq-qrcode.mjs）。
  wire('obQrRefresh', async () => {
    const btn = qqEl('obQrRefresh');
    const hintEl = qqEl('obQrHint');
    if (btn) btn.disabled = true;
    if (hintEl) hintEl.textContent = '正在让协议端换一张码…（大概十几秒）';
    try {
      const r = await qqApi('/api/qq/onebot/protocol/qr-refresh', {});
      if (!r || r.error) {
        if (hintEl) hintEl.textContent = '换不了：' + ((r && r.error) || '网络错误');
        return;
      }
      qrLastMtime = 0;
      // 给它十几秒重新扫码窗口，这期间每 2 秒看一次
      let tries = 0;
      const tick = async () => {
        tries += 1;
        await paintQrcode(true);
        if (tries < 8) setTimeout(tick, 2000);
      };
      setTimeout(tick, 2000);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  wire('qqSave', async () => {
    if (!(await saveQqCreds())) return;
    if (!(await saveQqBind())) return;
    const modeEl = qqEl('qqBindMode');
    if (modeEl) {
      await qqApi('/api/qq/bind', {
        sessionId: String((qqEl('qqBindSession') || {}).value || ''),
        mode: String(modeEl.value || 'shared'),
      });
    }
    await refreshQqPanel();
    qqSetHint('存好了');
  });
  // 切「各聊各的」时立刻把「挂到」那一栏的可用状态换过来（2026-11-01）
  {
    const modeEl = qqEl('qqBindMode');
    if (modeEl) modeEl.onchange = () => qqSyncBindUi();
  }
  wire('qqBindNew', async () => {
    const name = await askName({
      title: '新会话叫什么', value: 'QQ 小鱼', placeholder: '随便起个名字', maxLength: 40,
    });
    if (name === null) return;    const r = await qqApi('/api/sessions/new', {
      title: name.trim() || 'QQ 小鱼', opening: false,
    });
    const id = r && r.session && r.session.id ? String(r.session.id) : '';
    if (!id) { qqSetHint('建不了：' + ((r && r.error) || '网络错误'), true); return; }
    qqSessions = [];
    await qqFillSessionOptions();
    const selEl = qqEl('qqBindSession');
    if (selEl) selEl.value = id;
    qqSetHint('建好了，点保存挂上去');
  });
}
// ==================== QQ 小鱼 结束 ====================
