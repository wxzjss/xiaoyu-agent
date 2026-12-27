# 逐条 append 落盘格式迁移设计

登记：#488（承接 #295 摸清落盘时机 / #297 实现逐条实时落盘；#478-丁2 的设计交付）
状态：**仅设计，未施工。** 本文所有行号以提交 `b65e399`（1.1.63）为准。
范围：只解决「会话怎么落盘」这一件事。不动提示词、不动压缩判据、不动工具协议。

---

## 1. 现状与要解决的问题

### 1.1 今天的落盘形态（实证）

| 环节 | 现实现 | 出处 |
|---|---|---|
| 文件 | `.state/sessions/<id>.json` 一份整文件，payload 一锅烩：`v / _idv / id / title / createdAt / updatedAt / messages / rewinds / edits(≤200) / titleBy? / _lastImage? / _deletedKeys? / mode?` | `sessions-core.mjs:672-713` |
| 写 | `writeFileAtomic`：写 `.tmp-<name>-<pid>-<随机>` → fsync → rename 覆盖（EPERM/EBUSY 重试 6 次，合计约半秒，再不行退回直接写目标）；每次全量 `JSON.stringify(payload)` | `sessions-core.mjs:75-120,924` |
| 调用面 | `saveSession(` 在 `server.mjs` 约 71 处 + `qq-server.mjs` 4 处，**全部是整份会话保存**，没有 append 原语 | grep 实测 |
| 读 | 同步 `loadSession` / 异步 `loadSessionAsync` 共用 `shapeSession`；列表另有 `listSessions`（全量读）与 `listSessionsAsync`（读 raw 投影 + mtime:size 缓存）；`server.mjs` 热缓存靠 `sessionPath` stat 的 mtime 判新鲜 | `sessions-core.mjs:376-435,1123-1258`；`server.mjs:686` |
| 合流 | 写盘前先读回磁盘那份，内存打底、磁盘独有按 `messageKey/messageIdentity/_deletedKeys/时间戳` 接回末尾；内存指纹变了整轮重试最多 3 次——**写盘 O(2n) 是为了防覆盖事故** | `sessions-core.mjs:714-923` |

### 1.2 必须正视的事实：整份写不是「懒」，是被事故逼出来的

合流那 ~210 行不是谁闲得没事，它逐条对应真实丢话事故：

- 旧版只认「角色+正文」指纹 → content 为 null 的 assistant 被反复追加，上游 502（`sessions-core.mjs:749-760`）。
- 压缩白做：老消息被合流接回，838 条又变 2058 条（`:810-827`）。
- 清空被合流接回：擦干净的会话盘上又长回来（`:828-840`）。
- 删掉的回来三次：删除指纹 `_deletedKeys` 随盘（`:842-862`）。
- 旧副本覆盖新话：压缩过的会话重启后中间一段消失（`:867-905`）。
- 同 tool_call_id 两份：瘦身指针版与原文版指纹不同被接回（`:776-795`；落盘侧 `dropDupToolResults` 同天再兜一层）。

**推论：迁移的难点不在「写文件」，在「把合流那 210 行的保证换个地方兑现」。** 任何「messages 改成 append 就完事」的方案，都会在第一个插话/删除/压缩场景上把这些事故原样复活。第 5 节逐条对账。

### 1.3 两个已存在的 append 先例（可直接借骨骼，别新造）

1. **harness journal 旁路**（`src/harness/journal.mjs`）：`.state/journals/<sid>.jsonl`，`appendJournal` 同步 append + 写前滚动检查；每条带 sessionId 幂等键（不含时间戳）、8MB 滚动最多 3 份、模块级去重环容量 200、**绝不抛异常**。它证明了这套骨骼在本仓跑得稳，但它只记事件摘要、不带消息全文，是旁路不是正本。
2. **turn-draft 草稿**（`src/turn-draft.mjs`）：进行中那一轮边收字边写 `.state/drafts/<sid>.json`（1.5 秒节流 + 至少新增 40 字），正常结束删草稿；异常后打开会话时发现草稿就补成正式消息。它解决的是「流式半截话」的丢弃面，与本设计正交、继续保留（见 5.7）。

另外 #478-丁1（1.1.60）已给每条消息盖稳定 `_id`（`newMsgId`，同毫秒连发不撞，并有 `_idv:1` 标记），其注释里已明说「后续 JSONL append 定位靠它」。**本设计的前提条件已经具备，这是现在能做这件事的原因。**

---

## 2. 目标形态总览

保留 `<id>.json` 这个名字当「每会话一文件」的入口，但内容分家：

```
.state/sessions/
  <id>.meta.json        ← 元信息（见 3.1），原子写，体积小（几 KB）
  <id>.msgs.jsonl       ← 消息流（见 3.2），逐行 append，崩溃只丢尾行
  <id>.json             ← 迁移期：旧格式原样不动（见 6）；切换后不再写
.ztrash/                ← 现有 .trash 不变
```

判据（按本仓「守语义不守字面」规矩）：

- **元信息** = 低频改、需要原子可见的小字段：标题、时间戳、rewinds、edits、mode、_lastImage、_deletedKeys 是否还要存在（见 5.3，结论：删除 op 出现后它可以退休）。
- **消息流** = 只追加的操作日志；当前历史 = 从头重放所有 op 的结果。改/删/压缩都不真删文件里的字节，而是追加一条 op（或在 checkpoint 时物化，见 3.3）。
- **任何时刻磁盘上慢一拍也行、错乱不行**：append 是串行追加，没有「谁的整份更晚」的仲裁问题（见 5.1）。

### 2.1 版本号策略（先想清楚，别学 #478-丁1 的绕法）

现行 `SCHEMA_VERSION = 2`（`sessions-core.mjs:629`），`readSchemaVersion` 把 `v>2` 判成「更新版本程序写的」只读降级。#478-丁1 曾因这个判读不敢升 3，另造了 `_idv` 旁路字段。

本设计建议：

- 新形态不用 `v` 数字升格，而是用**显式 `kind` 标记**：meta 文件头写 `"kind":"xy-session-meta","fmt":1`；msgs 首行写 `{"op":"fmt","fmt":1,...}`。
- `SCHEMA_VERSION` 保持 2 不动（老程序读旧 `<id>.json` 时行为不变）；新 loader 按「有没有 `<id>.meta.json`」认新形态、不认字段猜。理由：#478-丁1 的注释自己说了，升 `v` 会断平滑升级口（`sessions-core.mjs:676-680`）——1.1.60 已经为此付过一次绕行学费，别再踩。
- 降级安全见第 7 节。

---

## 3. 两种文件的精确形状

### 3.1 `<id>.meta.json`（元信息，整份原子写）

字段与现 payload 的非消息部分**逐字对应**（shapeSession 已定义好读取侧形状，不新造词汇）：

```json
{
  "kind": "xy-session-meta",
  "fmt": 1,
  "v": 2,
  "id": "sxxxxxxxxxxxxxxxx",
  "title": "鲸落修复鱼",
  "titleBy": "user",
  "createdAt": 1766...,
  "updatedAt": 1766...,
  "rewinds": [ ... 现 rewinds 原样 ... ],
  "edits": [ ... 现 edits 原样，仍只留尾 200 ... ],
  "mode": { "word": "xxx", "since": 1766... },
  "_lastImage": "path",
  "_applied": 12345
}
```

- `_applied` = 已物化进本 meta 的 msgs 行号水位（checkpoint 记账，见 3.3）；运行时读会话时用它决定「meta 里的 rewinds/edits 是否已含到第几行 op」。
- 写：继续走 `writeFileAtomic`（现成、含 EPERM 重试）。meta 很小，全量原子写无压力。
- `titleBy / _lastImage / mode` 维持现规矩：没记过就不写字段（`sessions-core.mjs:696-698,713`），shapeSession 侧已有兜底。

### 3.2 `<id>.msgs.jsonl`（消息流，只追加）

首行是格式行，之后每行一条 op。**每条 op 必带 `seq`（行号，从 1 起、进程内单调、落盘可恢复）与 `ts`**。

```jsonl
{"op":"fmt","fmt":1,"id":"sxxxx","base":"<id>.json 的 sha256 前16 或 none","ts":...}
{"op":"add","seq":2,"ts":...,"m":{ ...整条消息原样，含 _id/_turn/at... }}
{"op":"add","seq":3,"ts":...,"m":{ ...tool 结果... }}
{"op":"del","seq":4,"ts":...,"ids":["m...","m..."]}
{"op":"patch","seq":5,"ts":...,"id":"m...","patch":{...要替换的字段...}}
{"op":"compact","seq":6,"ts":...,"summaryId":"m...","foldedIds":[...],"seg":"seg-xxx"}
{"op":"wipe","seq":7,"ts":...}
{"op":"put","seq":8,"ts":...,"m":{...整条替换后的消息...}}
```

op 语义（重放规则，全是纯函数，可单测）：

| op | 语义 |
|---|---|
| `fmt` | 首行。`base` = 迁移时旧 `<id>.json` 的指纹（见 6.2），用于对账「这份 jsonl 是从哪份旧盘长出来的」。 |
| `add` | 末尾追加一条整消息。`m._id` 必填（落盘前盖章保证，`stampMissingMsgIds` 现行路径不动）。 |
| `del` | 按 `_id` 删。删不存在的 id = 无操作（重放幂等）。**替代 `_deletedKeys` 指纹账**（见 5.3）。 |
| `patch` | 就地改一条已存在消息的指定字段。用途见 5.5（瘦身指针、摘要正文补位、文件卡摘除等）。patch 只许改「展示/瘦身类」字段，不许改 role/content 语义正文——正文变更一律走 `put` 留痕。 |
| `put` | 整条替换（按 `_id`）。用于模型回写造成的正文级变化（罕见但存在：合流补摘要正文、系统提示刷新）。 |
| `compact` | 声明「ids 这些条已折进 seg（folded 存档见 `folded.mjs`），摘要条是 `<summaryId>`」。重放时：把 ids 从当前列表摘掉、在摘要条位置保留摘要条。**摘要条本身以 `add` 先行写入**，compact 只做摘除声明。 |
| `wipe` | 清空当前（现 `_wipe` 的落盘形态）。重放时丢弃此前全部 add、只留 wipe 之后的内容。对应「清空」接口语义（`sessions-core.mjs:840`）。 |

**重放算法**（读会话时）：从 `fmt` 起逐行 apply；坏行（半截 JSON）跳过并记日志，**绝不因一行坏掉整会话读不出来**——这正是 append 相对整份写的核心收益（整份写断电是「整份半截」，append 断电是「尾行半截」）。

### 3.3 checkpoint（物化）与「append-only 文件会不会无限长」

纯 append 有一个真问题：删了 500 条，文件里那 500 条还躺着；压缩几轮后，文件体积 = 全部历史 op 之和。对策是 checkpoint：

- **何时**：`msgs` 行数里的「死 op」（被 del/compact/wipe 摘掉的 add）占比过半且文件 > 阈值（建议 2MB 起步）时，在轮末空闲点做一次（不进对话热路径，照 `slimmedAtStepEnd` 每轮至多一次的护栏思路）。
- **怎么做**（Crash-safe 三步，顺序不可颠倒）：
  1. 把当前重放结果写成新 `<id>.json`（走 `writeFileAtomic`）+ 同步 meta（`_applied` 记到当前 seq）；
  2. 两份都落盘成功后，把 msgs 截断重写为：`fmt` 行（`base` 换成新 json 的指纹）+ 从 checkpoint 时刻起的新 op；
  3. 截断用「写 tmp + rename」不是原地 truncate（原地截一半崩了，jsonl 比 json 还难抢救）。
- 崩在第 1 步：旧 jsonl 完好，new json 是孤儿，下次启动忽略（meta 的 `_applied` 还停在旧值）。
- 崩在第 2 步中途：json + meta 已是新水位，jsonl 还是旧的整份 → 读时按 `_applied` 与 `fmt.base` 对账：base 对不上 = 这份 jsonl 是旧世代的，直接按「json 为准、jsonl 从 checkpoint 后重新开始」处理（见 5.4 的世代标记）。
- 世代标记：`fmt` 行带 `gen`（世代号，checkpoint 时 +1），meta 里记 `gen`。读时世代不一致以 meta 为准。

没做 checkpoint 之前迁移期不需要它（见第 6 节阶段一），但设计上先钉死，避免阶段二返工。

### 3.4 seq 与 fsync 策略

- `seq` = 文件行号（不另存计数器文件）。进程启动读会话时，seq = 现有行数；进程内 `appendMsgOp` 递增。seq 只要求**进程内单调 + 重放可对账**，不做跨进程协商（同进程写是现行现实，见 5.1）；两进程同开一会话是既有未决问题，不在本设计范围扩大。
- fsync：append 走 `openSync(file,'a')` 句柄常驻 + `writeSync`；每轮收尾 `fsyncSync` 一次（轮内多条 add 攒一批）。这与现行「整份写带 fsync」等价的持久度，且热路径只有 writeSync 无 stringify 全量。
- Windows 目录项持久化：rename 覆盖 meta 时目录项由 OS 保证（与现行一致）；append 句柄常驻期间文件被外部删除 = 既有行为（句柄写进被删文件），重启自愈，不特殊处理。

---

## 4. 读写 API 形状（施工时的接线点，先钉接口）

`sessions-core.mjs` 对外导出面尽量不动签名，只在内部换实现；新增 2 个导出：

```
// 内部实现替换（签名全不变）：
//   saveSession(session, _attempt)   →  meta 写 + 尾部 diff 落 op（见 5.2）
//   loadSession / loadSessionAsync   →  meta + jsonl 重放
//   listSessions / listSessionsAsync →  投影读（见 5.6）
//   deleteSession                    →  meta+jsonl 一起进 .trash（见 5.6）
//   sessionPath(id)                  →  迁移期仍返 <id>.json（给 server stat 判断用）；
//                                        切换后语义 = 「最近一次写动过的文件」，见 5.6
//
// 新增导出（施工时落）：
//   appendMsgOp(id, op)              →  往 <id>.msgs.jsonl 追加一条 op（同步、带 fsync）
//   readMsgs(id)                     →  重放出 messages 数组（内部用；门禁可直测）
```

调用点（71+4 处 `saveSession`）**一处不改**。这是本设计的第一约束：server.mjs 是 18k 行的现网代码，迁移不许要求它配合。

---

## 5. 逐条对账：现行合流保证在新形态下由谁兑现

> 本节是设计的核心。没有这一节，迁移就是把事故复活清单重写一遍。

### 5.1 「谁覆盖谁」问题（合流存在的总原因）

现行：两个内存副本（插话轮、续跑轮、看门狗接回）各拿整份写盘，靠合流按指纹仲裁谁的东西没丢。

新形态：**不存在整份覆盖**。写的动作从「替换整份」变成「追加自己产生的新条」。两个副本各自 append 的都是自己新产生的消息（按 `_id` 唯一），物理上无法互相覆盖。合流里争的那三样（插话句、压缩后新消息、脏副本接回）在 append 语义下天然消解：

- 插话句：append 进去了，谁再写都不会把它抹掉（以前要靠合流接回）。
- 脏旧副本：它手里的 messages 若比磁盘旧，它 append 的是「它以为的尾部增量」；按 5.2 的差分规则，磁盘上已有同 `_id` 的条它什么都不写——旧副本的危害从「整份覆盖」降级为「顶多多写几条它独有的、真实产生过的消息」。
- 唯一真正的仲裁点：meta（title/updatedAt）是整份写的，两个副本写 meta 仍可能互相覆盖——但 meta 字段都是「最后写者赢」可接受的字段（改名走 `renameSession` 是 load-改-存整链，两边同时改名本就是竞态尾巴），且 updatedAt 取 max 防倒退（loaa 时 meta.updatedAt < jsonl 末行 ts 时取后者）。

**结论：210 行合流的绝大部分，在 append 语义下不是「要移植」，是「不存在了」。** 剩下需要显式兑现的是 5.2–5.5 四条。

### 5.2 尾部差分（替代合流的主力机制）

`saveSession` 现行语义：把内存整份序列化。append 形态下改为：

```
saveSession(session):
  1. 清理三件套照旧先跑（dropRepeatedTurns / dropDupToolResults / stampMissingMsgIds /
     dropStaleFileCards / 「重启了」_sysNote 修——全部是内存数组手术，与落盘形态无关）
  2. 读盘上当前条的 _id 水位集（进程内缓存：id -> 已落盘 _id 集合 + 末尾 seq；
     冷启动时由重放填充）
  3. 差分：
     · 内存尾部超出水位的新 _id 条 → 逐条 add
     · 内存里 _id 在盘上存在但内容变了（深比较 role/content/tool_call_id 等关键字段）→ put
     · 内存缺了盘上有的 _id（被删/被压缩折走）→ 盘上有删除登记（_deletedKeys）或摘要存在
       时才发 del/compact；否则不动（那是"内存副本旧"的信号，不是删除意图）
  4. meta 照旧整份原子写（updatedAt 取 max）
```

第 3 步最后一条是关键：**「内存没有」默认不等于「删了」**。现行合流靠 `_deletedKeys` + `_wipe` 两个显式信号区分「真删」与「旧副本」，append 形态下把同样的信号翻译成显式 op：只有调用方登记过的删除才发 del；没有登记的缺席一律不理。这与 5.3 结论一致：**显式 op 替代指纹猜测**，是本设计对 210 行合流最重要的一处简化。

- `_deletedKeys`（指纹数组）：迁移期保留双写（meta 里照旧记），新形态下读侧用 del **条的 _id**，指纹账只在回滚旧版本时兜底（见第 7 节）。彻底退役它需要先确认没有别的进程在读——本设计不在第一期退役。
- `_wipe`：翻译为 `wipe` op（见 3.2），`saveSession` 尾部 `delete session._wipe` 的现行行为（`sessions-core.mjs:926`）保留在 shim 层。

### 5.3 删除（删消息 / 清空）

| 场景 | 现行 | 新形态 |
|---|---|---|
| 主人单删一条 | server 登记 `_deletedKeys` 指纹，合流时不接回 | 发 `del`（按 `_id`）+ meta 里同步登记指纹（双轨一版） |
| 清空当前 | `_wipe=true` 整份替换 | 发 `wipe` op |
| 压缩折叠 | 老消息从数组移走，靠合流「不接回」防复活 | 发 `compact` op（ids + seg 引用），老消息字节留在文件里、重放时摘掉 |

`del/wipe/compact` 都是 append，崩溃只数尾行：删一半崩了，最坏是删的没删成（消息还在），不会是「删了别的」。这与现行整份写「要么全删要么不删」相比是语义弱化，但弱化方向安全（多留 — 删，下次存盘补发 out），且 `/api/sessions/edit` 等删除路径都还有 `saveSession` 兜底收口。

### 5.4 压缩（folded 存档的归属）

现行：压缩把老消息折成摘要条 + `folded.mjs` 把原文存 `.state/folded/<sid>/seg-*.txt`（`folded_list/folded_read` 可翻回）。新形态下：

- 摘要条先 `add` 进 jsonl，再发 `compact{ids, seg}` 声明折叠范围（`seg` = folded 的 seg 名，原文不在 msgs 里重复存）。
- 重放：遇 compact，把 ids 从当前列表摘除；摘要条已经在列表里了，位置以摘要条的 `_id` 为准（compact 只摘不移位）。
- **压缩后新消息被旧副本盖回**的事故（`:867-905`）：新形态下压缩是 append 进去的事实，旧副本的差分（5.2）发现「盘上那批 _id 我没有」→ 按 5.2 第 3 步：盘上版本带摘要（compact op 在）→ 视为已折叠、不补写。判据从「时间戳比大小」换成「op 在不在」，更硬。

### 5.5 patch 的合法用途清单（防 patch 变成后门）

现行落盘前会就地改已有消息的地方共四类，append 形态下全部翻译为 patch（或 none）：

1. `dropRepeatedTurns / dropDupToolResults / dropStaleFileCards`：删内存数组元素 → 盘上对应条发 `del`（或 patch 摘 `_out`，后者按现语义只摘字段不用删整条）。
2. 「重启了」那条补 `_sysNote=true`（`sessions-core.mjs:654-663`）：一条消息加个标记 → `patch{_sysNote:true}`。这是 patch 最典型的正当用途。
3. 合流补摘要正文（`:734-748`）：内存空摘要被磁盘好摘要补正文——append 形态下这个场景不存在（摘要条写入时即定稿，被 slim 瘦身改写的是 tool 结果指针版，见下）。
4. `slimHistory` 把旧 tool 结果正文换成 `[已瘦身…]` 指针：内存就地改写 → `patch{content:"[已瘦身…]"}`。**注意**：现行流程里瘦身只改内存视图、盘上仍是原文，重启后读回来再瘦一遍——append 形态下 patch 落盘后盘上就是指针版，读时还原原文要靠 folded/journal？不：瘦身指针版是**故意丢原文**的（原文在 folded seg 里可翻），落盤指针是正确语义且比现行省一次重算。这一条行为变化要在施工时单独验门禁（`check-slim-dead-pointer`）。

### 5.6 列表 / 指纹 / 删除 / 导出 / 备份的连带状态

| 面 | 现行 | 新形态处置 |
|---|---|---|
| `/api/sessions` 列表 | `listSessionsAsync` 读 raw 投影 + mtime:size 缓存（`:1156-1258`） | 投影改读 meta（title/时间戳）+ jsonl 尾行采样（count/preview 需扫尾部若干条，`previewOfRaw` 逻辑不变，只是数据源换）。缓存键仍 mtime+size 双文件。**列表正确性（与打开会话一致）是硬约束，迁移期双路对照验**（见 6.3）。 |
| `sessionPath` stat | server 热缓存靠它判新鲜（`server.mjs:686`） | 迁移期不变（返 `<id>.json`）；切换后返 meta 路径（meta 每次 save 都写、mtime 必变，判据等价）。或改返 jsonl 路径——二选一在施工时定，都行，写在门禁里钉死。 |
| `sessionsFingerprint()` | 扫 `*.json` 按 name:mtime:size 拼指纹（`server.mjs:3124-...`） | 不依赖扩展名过滤时序：`.meta.json` 天然以 `.json` 结尾被扫到、`.msgs.jsonl` 不被扫——**切换后指纹会漏掉纯 append 的变化**（只 append 不写 meta 的轮次指纹不变，前端列表不刷新）。修法：saveSession 每次写 meta 时 updatedAt 必进 meta（已是现行行为），指纹扫 meta 即可覆盖；施工时改过滤条件并跑 `check-sessions-rev` 一类门禁验。 |
| `deleteSession` | 正文进 `.trash` + 派生物按前缀扫（`:1260-1344`） | meta + msgs 两个文件一起搬；派生物前缀匹配天然命中（`<id>.meta.json` 以 `<id>.` 打头）——但要新增显式搬 msgs（前缀扫会搬走，正好），施工时确认勿重复搬/漏搬。 |
| 导出 `exportSession` | `loadSession` 后组装（`:1375-1391`） | 不动（走 loadSession，重放结果同形）。 |
| 备份 `backup.mjs` | 拷 `.state/sessions` 目录树一并备份（`backup.mjs:32` 含 `'sessions'`） | 目录拷仍成立，无需改；恢复 = 目录拷回。 |
| `_pins.json` 等同目录杂文件 | 同目录并存 | 新形态同样并存，指纹/列表跳过逻辑不受影响（下划线开头）。 |

### 5.7 与 turn-draft 草稿的分工（别重叠）

- draft 补的是**还没成条**的半截回复（流式中途文本），形态是「会话尾巴的一条伪消息」。
- jsonl add 补的是**已成条**的消息。
- 两者接力点：轮结束时草稿删、正式消息 add 落盘（与现行「草稿在 saved 后删」时序一致）。草稿机制不动。
- #297「逐条实时落盘」的**流式半截面**继续由 draft 负责；#297 的**已成条消息面**由本设计负责。#295/#297 至此分工收口，施工时把两边的收口时序写进同一门禁。

---

## 6. 迁移路径（四期，每期可独立回滚）

### 阶段一：双写影子期（1 个版本起步）

- 现行 `<id>.json` 照旧全量原子写（现路径，一字节不改）。
- 同期，`saveSession` 尾部按 5.2 差分把同一批增量 append 进 `<id>.msgs.jsonl`（首次创建时写 `fmt` 行，`base` = 当次 json 的指纹）。
- 读路径**不变**（仍读 json）。
- 目的：用真实流量验差分规则与 jsonl 重放，**零读风险**。影子期建议至少覆盖真实使用一周或 500 轮以上（以轮次计，门禁里不设自动切换）。
- 门禁（新）：`check-append-shadow`——每轮末在隔离夹具里比对「json 重放」与「jsonl 重放」逐条相等（含 _id 集、role 序、tool_call 配对）；不一致即红。（本仓门禁惯例：`scripts/check-*.mjs` + 隔离 `MINI_AGENT_DATA` + 相对路径 cwd。）

### 阶段二：读切换期

- `loadSession/listSessionsAsync` 改读 meta+jsonl 重放；`<id>.json` 仍每轮全量写（当回滚镜像）。
- 读时对账：meta.`_applied` 与 jsonl 行数不一致、或 `fmt.base` 与 json 指纹不一致 → 记日志并**退回读 json**（读侧自愈，不抛错给界面）。
- 门禁：阶段一门禁继续跑 + 新增「坏尾行自愈」（截断 jsonl 最后一行 → 仍能读出全部完整条）与「json 与 jsonl 不一致时退回 json」两条。

### 阶段三：停写旧 json

- `saveSession` 不再写 `<id>.json`（仅 meta + jsonl）。旧 json 留作档案，不删（回滚靠它 + 3.3 的 checkpoint 机制再生）。
- 触发条件：阶段二稳定一个完整版本（建议 1.1.64 读切换 → 1.1.65 停写，中间留给真实会话跑量）。
- 门禁：全量会话契约门禁适配（见 7 节注）。

### 阶段四：清尾巴

- `_deletedKeys` 指纹账退役（del op 已替代）；确认无回滚需求后回收旧 json（进 `.trash` 不是真删）与迁移期临时字段。
- checkpoint 机制（3.3）在此期前落地——停写旧 json 之后，jsonl 是唯一正本，体积治理必须就位。

### 6.1 每一期的回滚点

| 期 | 回滚动作 | 数据损失面 |
|---|---|---|
| 一 | 删 `<id>.msgs.jsonl` 影子（或加开关关影子写） | 无（正本始终是 json） |
| 二 | 读路径切回 json（开关） | 无（json 仍每轮写） |
| 三 | 开关恢复写 json + 按 jsonl 重放结果回灌一次 json | jsonl 停写期之后以 json 为准增量可能需合并（5.1 语义：jsonl 的增量条按 _id 追加进 json 尾部即可，不丢） |
| 四 | checkpoint 的 json 就是回滚正本 | 无新面 |

### 6.2 迁移对账口径（「没丢消息」怎么验）

- 逐会话：json 重放条数 == jsonl 重放条数，且 `_id` 集合相等、role 序相等、每对 tool_call_id 配对数相等。
- 全仓：跑真实会话契约（见 7 节）。
- 任何对不上 = 停在当期，不许跳期。

---

## 7. 降级与兼容（旧程序读新盘）

- **旧程序（1.1.63 及之前）读新形态会话**：它认 `<id>.json`。阶段三之后 `<id>.json` 停写，会话在旧程序里显示为旧水位（停写时刻的快照）——不是损坏，是**停在过去**。主人若降级使用，期间的新消息在 jsonl 里、旧程序看不见，升级回来不丢（jsonl 还在）。这一条要在发版说明里写明，不藏。
- **新程序读旧盘**：无 meta 时走现行 json 路径（阶段一只发生在新程序写盘之后，读侧天然兼容）。
- **契约门禁注**：`scripts/check-real-sessions-contract.mjs` 直读真实会话文件、且读的是 `d.turns` 字段（现行 payload 里根本没有 `turns`——门禁 sorts 后取 turns 恒为空数组走跳过分支，是既有漂移，迁移时顺带把门禁数据源切到 `loadSession` 重放结果，**不要**为它在新格式里伪造 `turns` 字段）。
- **手机版**：手机版有自己的存储（`ToolLoop.java` 等），不在本设计范围；两边格式互不读写，无联动。

---

## 8. 不做清单（明确划界，防止施工扩散）

1. 不改任何提示词、工具协议、压缩判据（`slimHistory` 的判老/降档一字不动，只在 5.5 第 4 条核对 patch 落盘后的等价性）。
2. 不碰 folded 原文存档（`folded.mjs`）——compact op 只引用 seg 名。
3. 不改 turn-draft 草稿机制。
4. 不解决跨进程同开一会话（既有问题，本设计不扩大也不假装解决）。
5. 不做消息级加密/压缩/分片（单会话 jsonl 预期上限由 checkpoint 治理，不预支复杂度）。
6. 不动导出包格式（`EXPORT_KIND/version` 照旧）与备份目录结构。

---

## 9. 施工前置与验收门禁清单（阶段一施工时一并落）

| 门禁 | 验什么 | 期 |
|---|---|---|
| `check-append-shadow` | 隔离夹具：双写后 json 重放 == jsonl 重放（_id 集/序/配对） | 一 |
| `check-append-crash-tail` | 截断 jsonl 尾行（半行 JSON）→ 读会话不丢完整条、不抛 | 二 |
| `check-append-delete` | del/wipe/compact 重放语义 + 「内存缺席 ≠ 删除」（5.2 第 3 步） | 一 |
| `check-append-fingerprint` | 纯 append 轮次后 `sessionsFingerprint` 变化、列表刷新（5.6） | 二 |
| `check-append-real` | 真实会话目录只读比对（脱胎 check-real-sessions-contract，修 `turns` 漂移） | 二 |
| 既有门禁复跑 | `check-repeat-guard / check-slim-dead-pointer / check-sessions-rev / check-session-forget / check-switch-session* / check-workspace-session / check-identifiers` 迁移期每期全跑 | 一~四 |

施工纪律（本仓既有教训，迁移期同样适用）：

- 注入验证三段齐（堵判据→变红→cp 恢复→复绿）；注入靶点钉**门语句/行为**，不钉词在不在。
- 门禁首跑若输出全是裸行（如 `[ok] true/false`），先修门禁再谈结论。
- 单跑门禁必须仓库根 cwd + 隔离 `MINI_AGENT_DATA`（`check-futile-guard` 等既有 cwd 依赖，错 cwd 假红）。

---

## 10. 待主人拍板的三处（设计已给推荐，施工前确认）

1. **阶段三触发线**：推荐「读切换稳定满 1 个版本」而非按天数——请确认或给别的线。
2. **checkpoint 阈值**：推荐「死 op 占比 >50% 且文件 >2MB」起测，主人机器上会话体积分布施工时以真实目录实测再定死，不先拍脑袋写常量。
3. **降级提示**：阶段三发版说明里直说「旧版本打开会停在旧水位、新话不丢、升级回来还在」——请确认这个口径能接受；若不能，阶段三改为「新旧双写 json 长期保留」（体积代价：每轮多一份全量写，等于没解决 O(n) 写放大，只解决了崩溃面）。

---

## 11. 一句话结论

`_id` 已就位（#478-丁1）、journal 已证明 append 骨骼在本仓可行、210 行合流的保证可逐条翻译成显式 op（5.1–5.5 对账完毕）——**现在是做这件事的时机；四期迁移、每期可回滚、读侧自愈兜底，阶段一零读风险先验。** 施工单独立项，不与别的批次同版（#488 原登记口径维持）。
