# 文学稿件生成

由 `expand_writing` 转入（带 `sources/`）时也走本文件，差异集中在文末「基于资料写作」一节，先读那一节再开始 Step 1。

## Step 1 规划

不落盘，只在思考中完成。

1. Read `<base_root>/references/input-contract.md`（§1 总适用；转入时按 §2 / §3 取材），
   再 Read 本专家 `references/writing.md` §1 判体裁（`form`）与形式（诗体 / 词牌 / 篇幅）。
2. 定三件事：**写什么**（一句话）、**线索或意象**（贯穿全文的那一个）、**收在哪里**（结尾的具体画面）。
   三件事定不下来先别写——文学稿没有线索就会变成辞藻堆叠。
3. **找样张**：有联网能力时搜 2–3 份同类优秀作品（不只是文字，也看出版物版式：诗集内页、文学期刊散文页），
   借结构、节奏与版式，不借词句；没有联网时按 `references/layout.md` §1 自查。
4. 列提纲：诗歌列节与核心意象；散文列段落线索；评论列判断 + 文本证据。
5. 定版式与配图：诗 / 散文的版心、行距、缩进差异（`layout.md` §3）；封面用文字封面还是意境图
   （`figures.md` §2）。

## Step 2 写 meta.json

`<work_dir>/stage2/meta.json`：

```json
{"form": "prose", "title": "老屋的门", "author": "张伟"}
```

`form` 取 `poem_modern` / `poem_classic` / `prose` / `essay` / `critique` / `speech`；`title` 必写；
`author` 用户给了才写。

## Step 3 写整页并构建

1. Read `<base_root>/references/html-delivery.md` §6 与 `<plugin_root>/agents/references/html_rules.md`，
   一次写好 `<work_dir>/stage2/page.html`：
   - 完整页面（`<!DOCTYPE html>` + `<head><style>` 含 `:root` 与 `@page` + `<body>`）；
   - 封面 →（题记，可选）→ 正文首节 `data-page-restart="1"`；封面标题用 `<p>` 大字号；
   - 诗歌：每行一个 `<p class="verse">`（`text-indent: 0`、行距 1.8–2.0、左对齐），节间用 `margin` 空行；
   - 散文：首行缩进两字、两端对齐、行距 1.7–1.8、版心 12–13cm；
   - 全篇装饰不超过两处（`layout.md` §4），不用 emoji、艺术字、渐变。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> [--sources <sources 目录>]
   ```

   由 `expand_writing` 转入时必须带 `--sources`（见下节）。

3. 看 stdout：
   - `ok` 为 `true` → Step 4；
   - `problems`（诗行缩进 / 缺封面 / 原文占位或覆盖不全）按提示改，重跑一次；
   - `warnings`（装饰过多、引文待核）能改就改，不必二次重跑。

## 交付补充项

体裁与形式选择（如"七绝"或"古风"）、线索 / 意象说明、格律处理说明（古体）、
需要作者确认的引文与典故出处、未采纳的格式要求（如竖排）。

## 基于资料写作（由 `expand_writing` 转入）

取材纪律以 `<base_root>/references/input-contract.md` §2 为准，本节只写文学稿的差异：

| 环节 | 做法 |
|--|--|
| 线索与意象 | 先从 `materials_digest.md` 里挑出 Step 1.2 的"那一个"线索 / 意象，资料里的其余素材只取为它服务的细节；资料是素材，不是要逐条写进去的清单 |
| 引文 | 评论引用的作品原句、散文里引用的他人文句，只取自资料里带出处的可引用原句，逐字照录并标作者与篇名；资料里没有原句的不凭记忆补，写不准标【待核】 |
| 事实与细节 | 人物、年代、地名、事件经过只取自资料或 `web_search` 结果（`<base_root>/references/input-contract.md` §2）；资料没写的细节可以写感受，不虚构事实 |
| 配图 | 图量仍按 `references/figures.md` §1（默认 0 张）；资料自带的图（`images_done.json` 里 `ok=true` 的）只在与线索直接对应时用，图注标出处 |
| 保留原文（`writing_mode=expand_existing`） | 按 `<base_root>/references/input-contract.md` §3 只写 `<div data-src-block="b-NNNN"></div>` 占位，每块恰好一个、顺序不变；续写、扩写的段落或诗节插在原文块之间或末尾，语气、人称、意象与原文一致，不另起一条线索。诗歌只在节与节之间或末尾加新节，不拆原文的诗行 |
| 构建与转换 | Step 3 的 build、Step 4 的 deliver 都带 `--sources <sources 目录>`：build 先回填占位再检查，成稿后核对原文一块不少；漏写或多写占位都是 problem |

交付时另说明：用了哪些资料、`skipped_materials` 里跳过的资料、哪些引文 / 事实靠 `web_search` 补证、
`expand_existing` 时新增了哪几段 / 哪几节。
