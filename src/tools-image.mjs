/**
 * 语言模型会话里的「生图」工具：把活交给模型面板里标成「生图」的那条模型。
 *
 * 解决两件事：
 *   ① 语言模型会话里主人说「画一张…」/「把这张图改成…」时，语言模型自己调它，
 *      生成结果以图片卡片即时发到聊天里（跟 send_file 一条路：stashFileNow + pushEvent）；
 *   ② 改图能拿到参考图：主人刚发来的图 / 这个会话最近一张（getLastImage），
 *      两者在 server 只维护一个 session._lastImage。
 *
 * 注意：这里不能反过来 import server.mjs（会成环），喂图/记最近图从 media-state.mjs 走。
 */
import { statSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
import { generateImage, editImage, imageEndpoint } from './gen-image.mjs';
import { getLastImage, setLastImage, looksLikeEditPrompt } from './media-state.mjs';
import { stash, publicEntry, fileKindOf } from './outbox.mjs';
import { stashFileNow, ctxNow } from './tools.mjs';

async function resolveReference(raw, sid) {
  let p = String(raw || '').trim();
  if (!p) return '';
  if (/^(last|last_image|上一张|上一张图|最近|最近一张|最近那张)$/i.test(p)) {
    return getLastImage(sid);
  }
  if (!isAbsolute(p)) {
    try {
      const ws = await import('./workspace.mjs');
      if (typeof ws.workspaceFor === 'function') p = resolve(ws.workspaceFor(sid) || process.cwd(), p);
      else p = resolve(process.cwd(), p);
    } catch { p = resolve(process.cwd(), p); }
  }
  return p;
}

export const imageGenTool = {
  name: 'generate_image',
  description:
    '调用已配好的生图模型画图或改图，并把结果直接发给主人（聊天里立刻出现图片卡片）。'
    + '主人说「画一张…」「帮我生成一张图」「把这张图改成…」「给图换个背景/风格」时就调用它，不要自己假装画图。'
    + 'prompt 写清楚要画/要改什么（把主人要的画面、风格、细节写进去）。'
    + '画一张全新的图不要传 reference；要改/参考已有图时：'
    + 'reference 传 "last" 表示用这个会话最近一张图（主人刚发来的图片也算在这张里），'
    + '也可以传主人消息里给出的图片绝对路径。'
    + '要多张参考图一起用时传 references（图片绝对路径数组，按顺序），提示词里可用「第一张图/第二张图」指代顺序。'
    + '成功后会直接把图片发给主人，你只需简短说一声，不用再 send_file。',
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: '要画什么 / 要改成什么样，写清楚画面、风格和细节' },
      reference: { type: 'string', description: '可选。改图时填 "last"（这个会话最近一张图）或图片的绝对路径；画新图留空' },
      references: { type: 'array', items: { type: 'string' }, description: '可选。多张参考图一起用时传图片绝对路径数组（按顺序，最多 16 张）；和 reference 二选一，references 优先' },
    },
    required: ['prompt'],
  },
  async run(args = {}, ctx = {}) {
    const prompt = String(args.prompt || '').trim();
    if (!prompt) return 'ERROR：要画什么？prompt 是空的';
    /* 工具拿到的 ctx 常常是空壳，真通道在 ctxNow() 里（跟 send_file 一致） */
    const _c = (() => { try { return ctxNow() || {}; } catch { return {}; } })();
    const sid = String((ctx && ctx.sessionId) || _c.sessionId || '');
    const ep = imageEndpoint();
    if (!ep) {
      return 'ERROR：还没配生图模型：先在右上角「模型」面板里加一条，类型选「生图」，填好接口地址、模型名和 API Key 再试。';
    }
    const last = getLastImage(sid);
    let refRaw = String(args.reference ?? args.image ?? '').trim();
    let autoRef = false;
    if (!refRaw && last && looksLikeEditPrompt(prompt)) { refRaw = 'last'; autoRef = true; }
    let ref = '';
    if (refRaw) {
      ref = await resolveReference(refRaw, sid);
      if (!ref) {
        return 'ERROR：这个会话还没有最近一张图，没法按 reference 取；画新图就别传 reference。';
      }
      if (fileKindOf(ref) !== 'image') {
        return 'ERROR：参考文件不是图片：' + ref;
      }
    }

    /* 【1.1.81 多图参考】references 数组优先于单张 reference；上限 16（gen-image 内还有一道同口径截断） */
    let refs = [];
    {
      const rawArr = Array.isArray(args.references) ? args.references : [];
      const cand = rawArr.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 16);
      for (const rawP of cand) {
        const rp = await resolveReference(rawP, sid);
        if (!rp) continue;
        if (fileKindOf(rp) !== 'image') return 'ERROR：参考文件不是图片：' + rp;
        refs.push(rp);
      }
      if (refs.length) ref = refs.join(', ');
    }

    let res;
    try {
      res = refs.length
        ? await editImage({ prompt, images: refs, ep, prefix: 'gen', signal: ctx?.signal || _c.signal || null })
        : ref
        ? await editImage({ prompt, images: [ref], ep, prefix: 'gen', signal: ctx?.signal || _c.signal || null })
        : await generateImage({ prompt, ep, prefix: 'gen', signal: ctx?.signal || _c.signal || null });
    } catch (e) {
      res = { ok: false, error: String((e && e.message) || e) };
    }
    if (!res || !res.ok) {
      return 'ERROR：生图失败：' + String((res && res.error) || '没生成出来');
    }

    /* 记住最近一张图（下一轮改图/换背景直接用这张） */
    setLastImage(sid, res.path);

    /* 发给主人：跟 send_file 同一条路（stashFileNow 即时挂到本轮回复并写盘，pushEvent 即时上屏） */
    try {
      const st = statSync(res.path);
      const entry = {
        path: res.path,
        name: basename(res.path),
        size: Number(res.bytes) || st.size,
        mtime: st.mtimeMs,
        kind: 'image',
        mime: 'image/png',
        key: '',
      };
      try { entry.key = stash(entry); } catch {}
      const pub = publicEntry(entry);
      const box = Array.isArray(ctx.outbox) ? ctx.outbox : (Array.isArray(_c.outbox) ? _c.outbox : null);
      if (box && !box.some((x) => x && x.key && x.key === pub.key)) box.push(pub);
      try { stashFileNow(pub); } catch {}
      const push = typeof _c.pushEvent === 'function' ? _c.pushEvent : (typeof ctx.pushEvent === 'function' ? ctx.pushEvent : null);
      try { if (push) push({ type: 'sentfile', file: pub, note: '画好了' }); } catch {}
    } catch { /* 推送失败不影响把结果告诉模型；至少路径在文字里 */ }

    const how = refs.length > 1
      ? ('参考了 ' + refs.length + ' 张参考图（按顺序传的）')
      : ref
      ? (autoRef ? '参考了会话最近一张图' : '参考图：' + basename(ref))
      : '新画的一张';
    return '画好了，图片已经直接发给主人（聊天里会看到图片卡片，不用再 send_file 一遍）。\n'
      + (how ? '（' + how + '）\n' : '')
      + '图片路径：' + res.path;
  },
};
