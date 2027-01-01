---
name: brief-compose
description: 短文创作（用户提到简短 / 简单 / 精简 / 短文 / 简报等即走，不判定字数；未提到时目标字数少于 2000 字才走；可带资料，支持参考资料写作与保留原文…
hidden: true
source: workbuddy-merge
---

# brief-compose Skill

**何时走**：创作动词（写/起草/撰写/生成/重写/扩写/续写/参考资料写一篇/整理/汇总）+ 非编辑意图 + 通过下方「短文判定」。两个入口：

- **从零创作**：`tdoc-orchestrator` Stage 0 ⑤ → §2 先检查本 skill 全部排除项及模式限制，再判断短文；未被排除的短文优先于普通体裁专家；
- **基于资料写短文**：`expand_writing` 读完资料后按其 §2.4 转入，带上 `writing_mode`、`target_word_count`（仅第二步命中时）、`output_docx_path`、`sources/` 目录与跳过的资料清单。三种模式都可能进来：
  - `research_compose`：资料只作参考，写一篇新短文；
  - `organize`：只根据资料内容整理，不加资料外的观点或调研；统计、去重、对账数字按 `expand_writing` §2.5 第 2 步用脚本算出；
  - `expand_existing`：在主文档基础上扩写，**原文文字一个不丢**，见「保留原文」。

> **⛔ 工作流锁定**：一旦判定任务属于本 skill，**无视**其他 skill 与子 Agent，**严格按本文从头到尾执行**；无需再读其他skill。

---

## 短文判定（全插件唯一定义，其他文件只引用）

按下面两步判断，命中任一步且未被排除项否决，就走本工作流；否则走常规链路（有资料走 `expand_writing`，无资料交 `tdoc-orchestrator` §2 的体裁专家）。

**判定由入口方在转入前一次完成，结果是终局**：无资料时由 `tdoc-orchestrator` §2 创作分流，有资料时由 `expand_writing` §2.4 分流；两处完整执行本 skill 的全部排除项和短文规则，不另设冲突的体裁优先级。进入本工作流后不再复判，也不转回常规链路。

### 第一步：关键词（命中即走，不判定字数）

用户 prompt（含用户确认的澄清结果）出现简短 / 简单 / 精简 / 简要 / 简报 / 简版 / 短文 / 短篇 / 一页纸 / 简单写写 / 几段话 等简短表述，**直接走本工作流**，不论用户给的字数多少、资料多少，不做字数判定。

这些词须是在描述**内容**，描述版式的不算（如 `user_query` 里的「简洁排版」、“排版简单点”）。

### 第二步：字数（仅第一步未命中时）

确定目标字数 `target_word_count`，**少于 2000 字**即走本工作流：

- 用户给了明确字数 → 以用户为准；
- 用户没给字数、但有资料 → 模型读完全部资料（含主文档）后，结合用户诉求裁定；保留原文（`expand_existing`）时，目标字数包含保留的原文；
- 用户没给字数、也没有资料 → 按用户诉求裁定。

### 排除项（一票否决，优先于以上条件）

即使命中第一步或第二步，下列情况也走常规链路：

1. **用户明确要求本工作流做不了的内容**：目录、参考文献、脚注、配图（页码、页眉和封面本工作流支持，见「HTML → docx 转换约束」第 6 条，不在排除之列）。这里只看用户**新提出**的要求；保留原文时，主文档**自带**的脚注、页眉页脚会按「保留原文」原样保留，不算排除项。
2. **用户明确要求联网调研**（如“调研后写”“查一下最新数据再写”）。
3. **强格式文体**（有固定骨架 / 法定要素 / 脚本门禁的版式要求，不论长短都由对应专家承接，入口见 `tdoc-orchestrator` §2 与 `expand_writing` §2.4）：
   - 学术论文（毕业论文 / 学位论文 / 期刊论文 / 课程论文 / 开题报告 / 文献综述等）→ `<plugin_root>/experts/paper/SKILL.md`；
   - 证券研究报告（个股深度 / 首次覆盖 / 个股点评 / 行业深度 / 行业周报·月报 / 数据点评，或明确要投资评级、目标价）→ `<plugin_root>/experts/securities-research/SKILL.md`；不带评级的行业研究 / 产业报告 → `<plugin_root>/experts/industry-research/SKILL.md`；商业计划书 / 路演材料 / 咨询交付物不是研报，不在此列；
   - 合同 / 协议，或合同审查意见书（技术开发、买卖采购、租赁、委托服务、保密协议、合作框架、劳动合同等）→ `<plugin_root>/experts/legal-contract/SKILL.md`；借条、收据、请假条等单据不是合同，不在此列；
   - 党政机关法定公文（通知 / 通报 / 通告 / 公告 / 决定 / 意见 / 报告 / 请示 / 批复 / 函 等 15 个法定文种，或要红头 / 发文字号 / 主送机关 / 公文格式）→ `<plugin_root>/experts/government-doc/SKILL.md`；单段的口头通知、群发短信、物业通知等不是法定公文，仍在本 skill；
   - 上市公司定期报告（年报 / 年度报告 / 半年报 / 一季报 / 三季报 / 年报摘要 / 管理层讨论与分析）→ `<plugin_root>/experts/annual-report/SKILL.md`；该专家只做美化与据材料整理，**无资料的「写一份年报」也要交给它拒绝**，不要在本 skill 里凭空写。

**其余体裁不进排除项**：营销文案、工作汇报、技术文章、科普、文学作品、会议纪要、商业报告、项目方案、邮件、演讲稿、白皮书、制度说明等没有特别排版要求的文体，短文一律由本 skill 承接，版式按「HTML 生成」自行排版，不因体裁转给专家。

---

## 原则

1. **强制流程（速览）**（完整命令见文末「强制流程」）：
   - ① 撰稿 + 生成 HTML
   - ② 调用 html-to-doc 插入
   - ③ `present_files`
2. **中间产物不展示**：`.html` 不得 `present_files`、不得在回复里贴 HTML 正文；只有最终 `.docx` 可展示。
3. **失败如实报错**：HTML 无 `<body>` → 终止并提示；用户明确要求新建空白文档时允许转换；其他创作请求若 body 无可渲染正文，必须重新生成 HTML。**禁止**静默降级到其他编排链路。
4. **最终交付**：`.docx` 生成后**必须立即** `present_files` 打开预览，无例外。
5. **输出路径**：工作流开始时确定 `output_docx_path`（见「输出路径」），用于 html-to-doc 与 `present_files`。
6. **资料不重读、数字不编造**（仅基于资料写短文时）：资料已由 `expand_writing` 读取，只使用其 `sources/` 产物；正文数字只取自 `materials_digest.md`，缺数字时用 `summarize_data.py`（`value` / `agg` / `distinct` / `reconcile`）查询原数据文件，不估算。
7. **保留原文 = 原文文字一个不丢**（仅 `expand_existing`）：AI 不重新输出原文，原文块由脚本原样回填；文字覆盖门禁不通过即硬失败，不交付。详见「保留原文」。

---

## 输出路径（`output_docx_path`）

从 `expand_writing` 转入时，直接使用其传入的 `output_docx_path`（已做防覆盖校验），不再调用下面的脚本。从零创作时：

```bash
python3 <plugin_root>/scripts/wb/local/resolve_output_docx_path.py \
  --workspace <workspace> \
  [--user-path "<路径>"] [--filename "<主题>.docx"]
```

**不传 `--request-id`**（brief-compose 不走 pipeline 隔离目录）。默认落盘 `<workspace>/output/<文件名>.docx`。

### 中间 HTML 路径（`output_html_path`）

**中间 HTML 固定写到 workspace 下**，禁止落在用户 `--user-path` 目录（Documents / 桌面等真实目录），避免污染用户目录。

派生规则（**与 `--user-path` 是否传入无关，统一适用**）：

```
output_html_path = <workspace>/output/brief-compose/<stem>.html
```

其中 `<stem>` = `output_docx_path` 文件名去掉 `.docx` 后缀。

| `output_docx_path` | `output_html_path` |
|--------------------|--------------------|
| `/Users/x/Documents/通知.docx` | `<workspace>/output/brief-compose/通知.html` |
| `<workspace>/output/通知.docx` | `<workspace>/output/brief-compose/通知.html` |

> **理由**：当 `--user-path` 指向用户真实目录时，docx 是用户期望的最终交付物；HTML 仅是 docx 转换的中间产物，不应出现在用户目录。`workspace/output/brief-compose/` 是 workspace 内部目录，随使用周期清理即可。

## 使用资料（仅基于资料写短文时）

资料已由 `expand_writing` Stage 1 读完，**不再重读原文件**（查数字见原则 6）。下文 `<sources>` 即其传入的 `sources/` 目录：

- 写作素材读 `<sources>/materials_digest.md`（每份资料的要点、关键数据与可引用原句，均带出处）；需要细节时再读同目录的 `<名>.view.md` / `<名>.data.md`；
- 以资料为素材重新组织表达，不大段照搬原文；有 `target_word_count` 时按它控制篇幅，挑选最相关的素材；
- 上游跳过的资料（解析失败、扫描件等）在交付时说明。

## 保留原文（仅 `expand_existing`）

主文档已由 `expand_writing` §2.3 切块，`<sources>` 下有 `source_blocks.json`（有序原文块）、`source_view.md`（AI 阅读面，每块带 `<!-- src:b-NNNN -->` 锚点）、`source_notes.json`（脚注 / 尾注）、`source_header_footer.json`（页眉页脚）。AI 只读 `source_view.md`。下文 `<expand>` = `<plugin_root>/scripts/wb/local/expand`。

**1. 写 HTML 时原文只放占位**

- 新增内容正常写 HTML；每个原文块**只写占位** `<div data-src-block="b-NNNN"></div>`，不展开、不改写原文；
- 每个原文块恰好一个占位，**不得删除、重复、调换原文块顺序**；原文块之间可以插入新内容，末尾可以新增段落；
- 原文有页眉页脚时，按 `source_header_footer.json` 写进 `<style>` 的 `@page` 规则（见「HTML → docx 转换约束」第 6 条）；
- 原文脚注不输出正文和 HTML 占位，条目归属记录在 `source_blocks.json` 的 `notes` 字段（转换后由脚本按原文块补）。

先把这一版写到 `<workspace>/output/brief-compose/<stem>.draft.html`。

**2. 回填原文 + 覆盖门禁**

```bash
python3 <expand>/inject_source_blocks.py --html <stem>.draft.html \
    --source-blocks <sources>/source_blocks.json --out <output_html_path>
python3 <expand>/check_source_kept.py --html <output_html_path> \
    --source-blocks <sources>/source_blocks.json \
    --source-header-footer <sources>/source_header_footer.json
```

- `inject_source_blocks.py` 报 `missing_placeholders` / `unused_blocks`（漏写、多写或写错占位）→ 修正 draft 后重跑一次；仍不通过 → 如实报错，不交付；
- `check_source_kept.py` 不通过 → **硬失败**，列出缺失的原文块，不进入转换。

**3. 转换与脚注**

- 原文有页眉页脚时，`convert_doc.py` **不得**带 `--no-preflight`，必须带 `--require-page-furniture`；
- `source_notes.json` 非空时，转换成功后、`present_files` 之前补脚注（只改本次生成的 `output_docx_path`）：

  ```bash
  python3 <expand>/insert_notes.py --docx <output_docx_path> \
      --source-blocks <sources>/source_blocks.json --source-notes <sources>/source_notes.json
  ```

  失败 → 硬失败，不 `present_files`。

**已知限制**（交付时据实说明）：公式以 LaTeX 源文本内联保留；组合图形里的图片取不到；批注不保留。

## HTML 生成

按用户创作指令撰写正文，输出**完整 HTML 文件**（`<!DOCTYPE html>`、`<head>` 含 `charset`、内嵌 `<style>` 均可，UTF-8、无 BOM）。篇幅以约定字数为目标：动笔前按它给各部分分配字数再写，写完不统计字数，不因字数偏差返工或重新生成；用户没给字数时按该文体的常规篇幅写，不往长写。

**最低要求**：必须有 `<body>` 且含实际正文；用户明确要求新建空白文档时例外。其他创作请求若生成后 body 无可渲染正文，必须重新生成 HTML，禁止转换或交付空 docx。

**其余版式**（标题层级、段落样式、是否用表格分栏等）由模型自行决定，无固定骨架。

### 字体与字号建议

字号请用 **`pt`（磅）**，**不要用 `px`**。`html-to-doc` 按 pt 写入 Word；常见误用 `13px` 在 Word 里约 **9.5pt**，正文偏小。

| 层级 | 建议字号 | 建议字体 |
|------|----------|----------|
| 正文 `p` / `li` / `td` | **12pt**（默认） | 宋体 / SimSun |
| 一级标题 `h1` | 18–22pt | 黑体 / SimHei |
| 二级标题 `h2` | 14–16pt | 黑体 / SimHei |
| 三级标题 `h3` | 12–14pt | 黑体 / SimHei |
| 辅助说明、落款 | 10–10.5pt | 宋体 / SimSun |

- 用户未指定字号时，正文**默认 12pt**，不要小于 **10.5pt**。
- 因转换器**块级 CSS 不继承**（见下节），`font-size` / `font-family` 须写在各 `p`、`h1`、`h2`、`li`、`td` 等块级元素上，不要只写在 `body` 上。

```

---

## HTML → docx 转换约束（仅引擎硬限制）

以下规则来自 `html-to-doc` 转换器能力边界；**违反会导致 docx 排版错乱或信息丢失**，其余 HTML/CSS 写法不受限。

### 1. 禁止 Grid / 定义列表

- **禁** `display:grid` / `grid-template-*` → 多列对齐改用 `<table>`
- **禁** `<dl>/<dt>/<dd>` → 键值对改用两列 `<table>`

### 2. 块级 CSS 不继承

转换器**不做**块级样式继承。父元素上的 `text-align` / `font-family` / `color` / `font-size` **不会**下发到子 `<p>` / `<h1>` 等；需要生效的样式请写在各块级元素自身上。

### 3. `<hr>` 装饰线

`<hr>` 在 docx 中只能变成**满版下边框**，无法保留居中短线/定宽装饰线；不要用 `<hr>` 做标题区装饰分隔。

### 4. 左边框段落

带 `border-left` 的块，文字开头加 `&nbsp;&nbsp;`（Word 左边框无可靠间距）。

### 5. 多段落底纹块

整块底纹 + 多段落富文本 → 用裸单列 `<table><tr><td>…</td></tr></table>`，不要用多个 `<div>` 拼底纹。

### 6. 分节 / 页眉页脚（仅需要时）

- 需要分页结构：顶层 `<section role="...">`（无 section 则单节）
- 需要页码/页眉：`<style>` 内 `@page` 子集（`counter(page)` / `counter(pages)`；不支持 `string-set` 章名页眉）
- **不支持** `@page :first`、`@page { size }` 等扩展语法（忽略 + warning）
- 需要封面时用户须明确要求；配合 `@page cover { … content: none }` + `section[role="cover"] { page: cover; }`

### 7. 可选扩展标签（用了才需遵守其契约）

| 标签 / 属性 | 说明 |
|-------------|------|
| `<div data-component="callout\|divider\|section-marker\|data-card">` | 装饰组件 |
| `<span data-docx-field="..." data-placeholder="...">` | 转 docx 书签；同 HTML 内唯一，匹配 `^[A-Za-z][A-Za-z0-9_-]{0,63}$` |
| `<meta name="docx-page-size" content="A4">` | 声明页面尺寸（默认 A4） |

---

## HTML → docx 转换（html-to-doc）

短文档同样走 `html-to-doc`，与 S3 主链路同源（同一脚本）。

1. 一键转换（create/open/save 全在脚本内，自包含）：
   `python3 <skill>/scripts/convert_doc.py`
   `  --html <本技能生成的 HTML> --output <output_docx_path> --no-preflight --no-verify`
   （脚本内：create → open → insert → save 直接写交付路径 → verify；`--no-*` 为工作流默认快通道，排查产物问题时去掉）
2. 仅脚本退出码 0、有效 JSON `success=true` 且无 `error` 时，`present_files(<output_docx_path>)` 打开成品预览（唯一一次 present；失败或成功状态不明不得 present）。
- 成功：核对 JSON 与退出码，交付文件在 `output_docx_path`；`validation` 的 `skipped/not_run` 只表示未执行，不声称通过。
- 失败：如实返回 JSON `error/diagnostics` 及源 HTML 路径，不交付失败文件，不通过更换生成链路或新增跳过参数规避已发现的校验失败。

---

## 强制流程

```
① 确定 output_docx_path（§输出路径）并预建父目录

② 撰稿 + 生成 HTML
   · 按用户创作指令撰写正文，自行排版；有资料时按「使用资料」取材
   · 遵守上文「字体与字号建议」与「HTML → docx 转换约束」
   · 写到 `<workspace>/output/brief-compose/<stem>.html`（**固定在 workspace 内**，不要写到 `output_docx_path` 同目录，避免 `--user-path` 指向用户真实目录时污染；具体派生见上节「中间 HTML 路径」）
   · expand_existing：原文块只写占位，先写到 `<stem>.draft.html`，再按「保留原文」第 2 步回填原文并过覆盖门禁，产出 `<stem>.html`；门禁不通过不得进入 ③

③ HTML → DOCX
   · 按上文「HTML → docx 转换」：convert_doc.py（全流程在脚本内）
   · expand_existing：按「保留原文」第 3 步处理页眉页脚参数与脚注

④ 预览
   · 脚本成功后 present_files(<output_docx_path>) 打开成品预览；脚本失败不得 present
```

未 `present_files` 即结束 = 工作流未完成。

---

## 异常处理

| 场景 | 处理 |
|------|------|
| HTML 无 `<body>` | 终止，提示用户 |
| 用户明确要求新建空白文档且 body 无可渲染正文 | 允许转换 |
| 其他创作请求且 body 无可渲染正文 | 重新生成 HTML，禁止交付空 docx |
| html-to-doc 失败 | 返回源 HTML 路径 + 错误，提示手动另存 |
| 原文占位漏写 / 多写 / 写错（`inject_source_blocks.py` 报错） | 修正 draft 后重跑一次；仍失败 → 如实报错，不交付 |
| 原文文字覆盖门禁不通过（`check_source_kept.py`） | 硬失败，列出缺失原文块，不转换、不交付 |
| 脚注回填失败（`insert_notes.py`） | 硬失败，不 `present_files` |
| 用户事后要改内容/样式 | 回本包 `workbuddy-docx` 根入口，使用 `doc-editor` 原位修改；透传已有 `file_id`，不重复打开 |
| 用户事后要全文重新美化 | 未命中本 skill，回到 `tdoc-orchestrator` SKILL.md 走 `beautify_only` |
