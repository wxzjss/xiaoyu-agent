// 【1.1.75 门禁】手机版三件套守门（电脑版同款移植）
//   ① ToolLoop 重复守卫：单本账 rgCalls + 三规则（同参近似/同指纹/失败near）+ rgNoteResult 记账
//      + 被拦合成 BLOCKED 结果 + 被拦不记账；旧只读催动手保留且不被三规则替换掉
//   ② 话少开关：K_TALKLESS 存、startTurn 拼 TALKLESS_RULE、设置页开关同排自动朗读
//   ③ 压缩修复：条数+字符双触发、主人原话 300 整句、小鱼长回复头尾拼接、不足keep压一半
import { readFileSync } from 'node:fs';

const RD = (p) => readFileSync(p, 'utf8');
const loop = RD('mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/ToolLoop.java');
const act = RD('mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

console.log('== ① ToolLoop 三规则（1.1.111 主人令双端整拆，反向守不复活） ==');
/* 【1.1.111 改口径·主人令】原话：正常工作被 repeat-guard 三规则连环拦单次、转述成「操作额度用光」，
 * 双端整道拆除（commit df07602，ToolLoop.java 头注释同述）。旧断言钉的是 1.1.75 已拆机制，
 * 现改为反向守「三规则不得复活」，同时守住仍保留的只读催动手与写类真成功判据。 */
ok('三规则账本 rgCalls 已拆不复活', !loop.includes('rgCalls') && !loop.includes('RgCall'));
ok('三规则常量 RG_SAME_* 已拆不复活', !loop.includes('RG_SAME_KEY_LIMIT') && !loop.includes('RG_SAME_FP_STREAK') && !loop.includes('RG_TRAJ_MAX'));
ok('同参近似拦截判据已拆不复活', !loop.includes('期间没有任何状态变更') && !loop.includes('sameKey >='));
ok('写类反复写拦截文案已拆不复活', !loop.includes('同一目标、同一内容反复写'));
ok('同指纹 traj 拦截已拆不复活', !loop.includes('RG_SAME_FP_STREAK') && !loop.includes('c.stateSeq != rgStateSeq'));
ok('失败近似度拦截文案已拆不复活', !loop.includes('与上次参数相似度') && !loop.includes('别再磨了'));
const loopNoComment = loop.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
ok('rgNoteResult / rgCheckBefore 记账拦截口已拆不复活', !loopNoComment.includes('rgNoteResult') && !loopNoComment.includes('rgCheckBefore'));
ok('合成 BLOCKED 拦截结果已拆不复活', !loopNoComment.includes('Tool call blocked by PreToolUse hook') && !loopNoComment.includes('rgBlock'));
ok('拦截链不插在 execute 之前', loopNoComment.indexOf('String result = execute(name, rawArgs);') > 0
  && !/rgBlock|rgCheckBefore/.test(loopNoComment));
ok('只读催动手保留（READ_ONLY_NUDGE_ROUNDS=5，只提醒不拦工具）', loop.includes('READ_ONLY_NUDGE_ROUNDS = 5') && loop.includes('只在读文件/查资料')
  && !loop.includes('ZERO_PROGRESS_ROUNDS'));
ok('写类集合含 write/move/delete/run_command', loop.includes('"write_file"') && loop.includes('"move_file"')
  && loop.includes('"delete_file"') && loop.includes('"run_command"'));
ok('不再用指纹 sha256 判重复', !loop.includes('MessageDigest.getInstance("SHA-256")'));

console.log('== ② 话少模式 ==');
ok('K_TALKLESS 键在', act.includes('private static final String K_TALKLESS = "talkLess";'));
ok('TALKLESS_RULE 在（少播报只报结果）', act.includes('【话少模式】') && act.includes('做完只汇报结果'));
ok('startTurn 开关拼（默认关+contains防重复）',
  act.includes('if (sp.getBoolean(K_TALKLESS, false) && !sys.contains("【话少模式】"))'));
ok('设置页开关在（和自动朗读同函数）', act.includes('"话少模式（干活少播报、只报结果）"')
  && act.includes('putBoolean(K_TALKLESS, checked)'));

console.log('== ③ 压缩修复 ==');
ok('字符量第二触发常量在', act.includes('COMPACT_CHARS_LIMIT = 12000'));
ok('双触发判据在', act.includes('boolean byCount = uncompressed > COMPACT_LIMIT;') && act.includes('boolean byChars = false;'));
ok('不足keep改压一半在', act.includes('cut = s.digestCount + Math.max(1, uncompressed / 2);'));
ok('主人原话300整句在', act.includes('DIGEST_USER_CHARS = 300') && act.includes('isUser ? "主人：" : "小鱼："'));
ok('小鱼长回复头尾拼接在', act.includes('…（中略）…') && act.includes('t.substring(t.length() - half)'));
ok('老判据未删（COMPACT_KEEP/trimDigest）', act.includes('COMPACT_KEEP = 24') && act.includes('private static String trimDigest('));

console.log('== ③b 1.1.76 压缩压傻修复 ==');
/* 【1.1.76】主人报：老会话坏、新会话好——压缩只压正文、工具记录全丢，
 * digest 只剩开场白，她醒来从头重新探路。修：parts 工具记录折进 digest。 */
ok('digestToolLines 在（parts 工具记录折进 digest）', act.includes('private static String digestToolLines(JSONObject m)')
  && act.includes('m.optJSONArray("parts")') && act.includes('DIGEST_TOOL_MAX_PER_MSG = 8'));
ok('工具记录每条头尾保留（结果 ≤240）', act.includes('DIGEST_TOOL_CHARS = 240')
  && act.includes('result.substring(result.length() - half)'));
ok('压缩循环里正文为空也连工具行一起压', act.includes('if (t.isEmpty() && toolLines.isEmpty()) continue;')
  && act.includes('String toolLines = digestToolLines(m);'));
/* trimDigest 改保头保尾：旧版从最前面裁，最早那条任务交代先丢 */
ok('trimDigest 保头保尾裁中间', act.includes('DIGEST_HEAD_CHARS = 2500')
  && act.includes('中间旧记录已省略'));
ok('小鱼条目放宽到 240 字', act.includes('DIGEST_ITEM_CHARS = 240'));
/* 【1.1.78 改手动】自动注入已删：翻已压缩原文只能由模型调 retrieve_old 工具，
 * 旧「短输入不注入」断言随之退休；标题话术挪到工具返回里（查到的片段同样别重复探路）。 */
ok('每轮自动检索注入已删', !act.includes('从更早对话里按本轮关键词找回的相关片段（仅供回顾'));
ok('retrieve_old 签名带 want 条数', act.includes('private String retrieveOld(Session s, String query, int want)'));
ok('手动检索标题注明别重复探路', act.includes('仅供回顾，不要重复执行里面的探路动作'));
ok('retrieve_old 工具已挂注册表', act.includes('return "retrieve_old";') && act.includes('ToolRegistry.num("最多返回几条'));
ok('自动<6字短输入门槛已退休（手动后query是模型选的词）', !act.includes('length() < 6'));
ok('系统说明含手动检索用法', act.includes('retrieveCap') && act.includes('翻更早对话的原文（手动检索）'));

console.log('== ③d 1.1.78 世界状态差分（手机版同法） ==');
/* 手机版每轮从存档重建请求、system 不落盘：差分落点 = 实况块（易变节）从焊在
 * system[0] 末尾改到队尾独立消息，稳定节逐字节不动吃前缀缓存；_ws 只活单轮请求。 */
ok('实况块不再焊 system[0] 末尾', !act.includes('sysMsg.put("content", systemContext'));
ok('易变节队尾追加 ctxlive', act.includes('【ctxlive·最新】下面这节取代同名上一节'));
ok('稳定节哈希记账在（wsHash+wsStableHash）', act.includes('private static String wsHash(String text)')
  && act.includes('target.wsStableHash = stableHash'));
ok('压缩推进置 wsDirty（下一轮强制刷新）', act.includes('s.wsDirty = true'));
ok('_ws 节不进 digest/统计/历史回放', act.includes('if (m.has("wsId")) return "";')
  && act.includes('if (m.has("wsId")) continue;'));
ok('检索片段放宽 600 头尾保留', act.includes('RETRIEVE_SNIPPET_CHARS = 600')
  && act.includes('t.substring(t.length() - (RETRIEVE_SNIPPET_CHARS - half))'));


console.log('== ③c 1.1.76 流式大气泡中间态 ==');
/* completeTurn 预渲染以前把含 [[气泡]] 的全文塞进单个气泡，分帧重画挡住时冻在屏上 */
ok('收尾预渲染只放第一段（splitSegments 切段）', act.includes('java.util.List<String> _segs = splitSegments(_visReply);')
  && act.includes('turn.bubble.setText(ChatMd.render(_firstSeg));'));
ok('含标记全文不再直接 setText 进单个气泡', !act.includes('turn.bubble.setText(ChatMd.render(_visReply));'));

console.log('== ④ 1.1.76 打转侧边修复（不加新闸） ==');
ok('写类真成功才计进展（WRITE_TOOLS + !rgIsFailure 门控）', loop.includes('if (WRITE_TOOLS.contains(name) && !rgIsFailure(result)) progressed = true;'));
ok('进展不再看正文字数（>18 旧判据已删）', !/text\.trim\(\)\.length\(\) > 18/.test(loop));
ok('进展清零催动手计数（!progressed 才累计 readOnlyRounds）', loop.includes('if (progressed) readOnlyRounds = 0;')
  || /progressed\)[\s\S]{0,120}readOnlyRounds\+\+/.test(loop));
/* 【1.1.76 订正】不新增「转满 N 圈自动停」闸：12-26 的旧闸是空转之后才加的补救，
 * 1.1.47 删闸的决定（干活也被误刹）不翻案。防空转只靠三规则拦单次——这里反向守住新闸别回来。 */
ok('不新增零推进自动停闸（无 ZERO_PROGRESS_ROUNDS/zeroNote）', !loop.includes('ZERO_PROGRESS_ROUNDS')
  && !loop.includes('zeroNote') && !loop.includes('zeroProgressRounds'));
ok('结果截断改头尾保留', loop.includes('int headLen = TOOL_RESULT_LIMIT / 2 - 100;')
  && loop.includes('int tailLen = TOOL_RESULT_LIMIT / 2 - 100;')
  && loop.includes('[尾巴开始]'));
ok('旧只留头截断已删', !/result\.substring\(0, TOOL_RESULT_LIMIT\)/.test(loop));

console.log('== ③e 1.1.80 长会话窗口化渲染（对标电脑版 windowStart） ==');
/* 手机版消息区是 ScrollView+LinearLayout 无虚拟列表：旧分帧只是把整列同步建 View
 * 切成每帧 8 条，总量不变仍卡。桌面 LogView 是窗口化（histWin/windowStart + OLDER_STEP，
 * 初进只挂最近一段、滚到顶自动补、keepFromBottom 还原视口）。本组守手机版同构做法：
 * ① 首屏只画最近窗、顶部按钮、分帧等待期加载行；② 点按钮往上补一窗（prepend+代次守卫+离底锚点）；
 * ③ settlePendingTail 接线到分帧收尾（以前没人调用）；④ jumpTarget 命中条赋值（以前没人赋值）。 */
ok('窗口常量在（首窗60/补窗60）', act.includes('RENDER_WINDOW = 60') && act.includes('RENDER_OLDER_STEP = 60'));
ok('windowStartFor 纯函数在（短会话不窗口化）', act.includes('private static int windowStartFor(int total, int jumpTo)')
  && act.includes('if (total <= RENDER_WINDOW) return 0;'));
ok('render 只从窗口起点分帧画（不再从0整列）', act.includes('final int winStart = windowStartFor(msgs.length(), jumpTo);')
  && act.includes('renderChunk(gen, msgs, winStart, Math.min(winStart + RENDER_CHUNK, msgs.length()), jumpTo, hitQuery);')
  && act.includes('for (int i = winStart; i < msgs.length(); i++) renderOneMessage(i, jumpTo, hitQuery);'));
ok('顶部按钮行在（点它往上补）', act.includes('private void ensureOlderRow()')
  && act.includes('"↑ 再往前看更早的"') && act.includes('b.setOnClickListener(v -> loadOlderChunk());'));
ok('加载行在（转圈+正在打开会话）', act.includes('private void ensureLoadingRow()')
  && act.includes('new android.widget.ProgressBar(this)') && act.includes('"正在打开会话…"'));
/* 1.1.94 主人要求：>RENDER_CHUNK_MIN 分帧即藏列（list.setAlpha(0f)）并显示加载行，定位完再露面 */
ok('分帧等待期藏列并显示加载行（1.1.94）', (() => {
  const i = act.indexOf('if (msgs.length() > RENDER_CHUNK_MIN)');
  const b = i >= 0 ? act.slice(i, i + 400) : '';
  return b.includes('renderChunkPending = true;') && b.includes('list.setAlpha(0f);') && b.includes('ensureLoadingRow();') && b.indexOf('ensureLoadingRow();') < b.indexOf('renderChunk(gen,');
})());
ok('往上补一窗：代次守卫+离底锚点', act.includes('private void loadOlderChunk()')
  && act.includes('if (gen != renderGen || activeSession == null || msgs != activeSession.messages) return;')
  && act.includes('list.getHeight() - scroll.getHeight() - scroll.getScrollY()'));
ok('prepend 实现 renderOneMessageAt 在', act.includes('private void renderOneMessageAt(int i, int at)'));
ok('补齐摘按钮、没到顶挂回顶部', act.includes('if (renderedStart > 0) {') && act.includes('ensureOlderRow();'));
ok('settlePendingTail 接线到分帧收尾', /renderChunkPending = false;[\s\S]{0,1200}settlePendingTail\(\);/.test(act));
ok('jumpTarget 命中条赋值在', act.includes('if (i == jumpTo && bubble != null && jumpTarget == null)'));
ok('整列重画清窗口记账', act.includes('olderRow = null;') && act.includes('loadingRow = null;')
  && act.includes('renderedStart = 0;'));

console.log('== ③f 1.1.82 收尾两份小气泡（completeTurn 强制整列重画） ==');
/* 根因：completeTurn 结尾调普通 render()，renderedCount 若恰等于 msgs.length()-1 就命中
 * appendOnly 只补画末条，流式那套气泡不删、落盘那套再画一份 → 屏幕两份小气泡。
 * 本组守：① renderForceFull 入口+铅封字段在；② appendOnly 第一道闸是 !renderForceFull；
 * ③ completeTurn 校正 renderedCount=-1 并调 renderForceFull()（同函数内顺序）；④ 收尾兜底摘流式行。 */
ok('renderForceFull 入口在（置位/复位成对）', act.includes('private void renderForceFull() {')
  && act.includes('renderForceFull = true;') && act.includes('renderForceFull = false;'));
ok('铅封字段在', act.includes('private boolean renderForceFull = false;'));
ok('appendOnly 第一道闸是铅封', act.includes('boolean appendOnly = !renderForceFull && jumpTo < 0'));
{
  const ctStart = act.indexOf('private void completeTurn(');
  const ctEnd = act.indexOf('private void attachSpeakButton(');
  const ct = ctStart >= 0 && ctEnd > ctStart ? act.slice(ctStart, ctEnd) : '';
  ok('completeTurn 函数体取到', ct.length > 500);
  ok('收尾先校正 renderedCount=-1 再调 renderForceFull()', (() => {
    const a = ct.indexOf('renderedCount = -1;');
    const b = ct.indexOf('renderForceFull();');
    return a >= 0 && b > a && ct.indexOf('render();', a) < 0;
  })());
  ok('收尾兜底摘残流式行', ct.includes('turn.rowViews') && ct.includes('list.removeView(rv)'));
}

console.log('== ③g 1.1.83 历史带图回放 + 图文同气泡 + 生图落盘幂等 ==');
/* 本组守三件事：
 * ① 历史膨胀口 inflateHistoryMessage 在（读盘/编 data URL/拼 contentOf/读不到退 null），
 *    且回放循环 amplified 优先于 forModel 两条老口径；
 * ② 图回同气泡：renderMessageBubbles/renderPartsMessage 不再 addImageBubble，图经参数进第一气泡；
 * ③ 生图落盘幂等：Turn.replyAppended 字段在、appendAssistantReply 入口拦已落过、put 后置真。 */
ok('inflateHistoryMessage 在（读盘+编URL+拼数组）',
  act.includes('private JSONObject inflateHistoryMessage(JSONObject kept, Object keptContent)')
  && act.includes('imageFile(name)') && act.includes('readAllBytes(f)')
  && act.includes('Base64.encodeToString(raw, Base64.NO_WRAP)')
  && act.includes('contentOf(withPaths, urls)') && act.includes('【主人随这条消息一起发来的图片】'));
ok('膨胀口读不到退 null（至少两处）', (() => {
  const i = act.indexOf('private JSONObject inflateHistoryMessage(');
  const j = act.indexOf('private void openPlusSheet(');
  const b = i >= 0 && j > i ? act.slice(i, j) : '';
  return (b.match(/return null;/g) || []).length >= 2;
})());
ok('回放 amplified 优先于 forModel',
  act.includes('JSONObject inflated = inflateHistoryMessage(kept, keptContent);')
  && act.includes('if (inflated != null)') && act.includes('requestMessages.put(inflated);')
  && act.includes('forModel(keptContent)'));
/* 【1.1.98 主人明令改口径】「图片与文本不要显示在同一个气泡里」——推翻 1.1.83 的图文同气泡；
 * 【1.1.100】再改按段落位（parts.images 画在产出段正文之后，_placedImgs 记账，未认领的末尾兜底不丢不重）。
 * 门禁改为正向守 1.1.98/1.1.100 现行契约：文字气泡不带图、图片独立 addImageBubble、去重不丢。 */
ok('renderMessageBubbles 图文分气泡（1.1.98）：图独立 addImageBubble、文字气泡不带图', (() => {
  const i = act.indexOf('private TextView renderMessageBubbles(');
  const j = act.indexOf('private TextView renderPartsMessage(');
  const b = i >= 0 && j > i ? act.slice(i, j) : '';
  return b.includes('addImageBubble(f.getAbsolutePath(), role)')
    && b.includes('addBubble(role, segs.get(s), msgIndex, hit, null)')
    && !b.includes('addBubble(role, segs.get(s), msgIndex, hit, segImages)');
})());
ok('renderPartsMessage 按段落位+_placedImgs 去重兜底（1.1.100）', (() => {
  const i = act.indexOf('private TextView renderPartsMessage(');
  const j = act.indexOf('private void addImageBubble(');
  const b = i >= 0 && j > i ? act.slice(i, j) : '';
  return b.includes('part.optJSONArray("images")') && b.includes('_placedImgs.add(nm)')
    && b.includes('if (_placedImgs.contains(name)) continue;') && b.includes('addImageBubble(f.getAbsolutePath(), role)');
})());
ok('Turn.replyAppended 字段在', act.includes('boolean replyAppended = false;'));
ok('appendAssistantReply 入口拦已落过', act.includes('if (turn != null && turn.replyAppended) return;'));
ok('appendAssistantReply 落盘后置真', act.includes('turn.replyAppended = true;'));
console.log(`\n结果: ${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);
