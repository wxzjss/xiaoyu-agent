# 定期报告 · 版式规范

> 版式维度：**标准化**。页边距、字体字号、标题层级、表格边框全部固化在 `<expert_root>/source/head.html`，
> 封面与法定声明块、目录、标题编号、表格 class、横向节由 `scripts/build.py` 生成。
> **模型只写 `meta.json` 与语义正文 `body.html`，不写 `<style>`、不写顶层 `<section>`、不写封面。**

## 1. `meta.json` 字段

写到 `<work_dir>/stage2/meta.json`。枚举值写错时 `build.py` 直接报 `error` 并退出 2。

| 字段 | 必填 | 取值 | 说明 |
|--|--|--|--|
| `kind` | ✅ | `full` / `summary` / `mdna` | 见 `writing.md` §2 |
| `report_period` | — | `年度`（默认）/ `半年度` / `第一季度` / `第三季度` | 见 `writing.md` §1 |
| `company_full_name` | ✅ | 公司法定全称 | 缺则脚本填【待填：公司全称】 |
| `company_abbr` | ✅ | 公司简称 | 封面"公司简称："行 |
| `stock_code` | ✅ | 股票代码 | 封面"公司代码："行 |
| `report_year` | ✅ | 如 `2025` | 只写年份数字，不带"年" |
| `disclosure_date` | ✅ | 如 `2026-04-28` | 封面末行 |
| `audit_opinion` | ✅ | `standard` / `emphasis` / `qualified` / `adverse` / `disclaimer` / `unaudited` | 见下表 |
| `audit_firm` | ✅ | 会计师事务所全称（含"特殊普通合伙"等组织形式） | `unaudited` 时可留空 |
| `profit_plan` | — | 利润分配预案原文 | 缺则脚本填【待填：利润分配预案】 |
| `major_risks` | ✅ | 字符串数组，至少一条 | 重大风险提示，取自正文风险章节的风险名 |
| `data_source` | — | `provided`（默认，数据取自材料）/ `user_stated`（用户口述、无材料佐证） | `user_stated` 时脚本加数据说明 |
| `toc` | — | 布尔；默认 `full` / `summary` 为 `true`，`mdna` 为 `false` | 是否生成目录 |

`audit_opinion` 取值与脚本行为：

| 取值 | 中文 | 脚本行为 |
|--|--|--|
| `standard` | 标准无保留意见 | 生成审计意见说明 |
| `emphasis` | 带强调事项段的无保留意见 | 生成审计意见说明 |
| `qualified` | 保留意见 | 另生成**非标意见特别提示** |
| `adverse` | 否定意见 | 另生成非标意见特别提示 |
| `disclaimer` | 无法表示意见 | 另生成非标意见特别提示 |
| `unaudited` | 未经审计 | 生成"本报告期财务报告未经会计师事务所审计" |

拿不到审计意见类型时**不要猜 `standard`**：年报必须审计，查不到就按材料里的审计报告原文判；
半年报 / 季报没有审计报告时填 `unaudited`。

## 2. 谁写什么

| 部分 | 谁生成 | 模型要注意 |
|--|--|--|
| 封面（公司代码 / 简称 / 红色标题 / 披露日期） | `build.py` 按 `meta` | 正文里**不要再写**文档标题，会重影 |
| 董事会声明页（真实准确完整承诺、审计意见、非标提示、利润分配、前瞻性声明、重大风险提示） | `build.py` 写死法定文本 | 正文里不写这些，美化时按 `workflows/beautify.md` Step 2 删掉原文自带的 |
| 非披露稿声明（`.internal-notice`） | `build.py`（仅非 `--beautify`） | 不写、不删 |
| 目录（`nav.doc-toc` + 锚点 id） | `build.py` 按正文 `h1` / `h2` | 正文里不写"目录"二字的标题 |
| 节与标题编号（`第一节　` / `一、` / `（一）` / `1、`） | `build.py` | 标题只写**文字部分**，脚本会剥掉已有编号再重编（`--beautify` 下保留原编号） |
| 表格 `class`、数字列右对齐、`thead` / `tbody` 补全 | `build.py` | 表格只写 `<table><tr><th>/<td>`，不写 class |
| 顶层 `<section>` 分节、页码重起、横向节 | `build.py` | 正文里写了 `<section>` 会被拆除并报 warning |
| 页脚页码、`@page`、全部 CSS | `source/head.html` | 正文里写了 `<style>` 会被忽略并报 warning |
| 叙述正文、表格内容、`meta.json` | **模型** | — |

## 3. 标题层级（五级）

| 层级 | 载体 | 脚本生成的编号（`full` / `summary`） | 编号（`mdna`） |
|--|--|--|--|
| 一级 | `<h1>` | `第一节　` | `一、` |
| 二级 | `<h2>` | `一、` | `（一）` |
| 三级 | `<h3>` | `（一）` | `1、` |
| 四级 | `<h4>` | `1、` | `(1). ` |
| 五级 | `<p class="para-title">` | 自己写 `(1). ` | 自己写 `(1). ` |

- **不要用 `<h5>` / `<h6>`**：转换引擎未实测这两级，写了 `build.py` 报 problem。第五级用
  `<p class="para-title">`——它不进目录，年报第五级本来也不需要目录收录。
- 目录只收 `h1` / `h2`（脚本给它们挂 `id="section-N"`）。
- 标题只写文字，编号交给脚本（非 `--beautify`）：写 `<h1>释义</h1>`，脚本输出 `第一节　释义`。
  标题里自带编号时脚本会先剥掉再重编，不会出现"第一节　第一节 释义"。

## 4. 横向财务节（宽表）

合并资产负债表、合并利润表这类列数多的财务报表需要横向排版。**模型不写 `<section>`**，
用 `<div data-landscape="1">` 包裹即可，脚本会把它提升为横向顶层节，并自动把后续内容切回纵向节：

```html
<div data-landscape="1">
  <p class="table-title">合并利润表</p>
  <p class="unit-note">单位：元　币种：人民币</p>
  <table>
    <tr><th>项目</th><th>本期金额</th><th>上期金额</th></tr>
    <tr><td>一、营业总收入</td><td>168,838,000.00</td><td>170,899,000.00</td></tr>
  </table>
</div>
```

- 横向块内**只放** `<p class="table-title">` / `<p class="unit-note">` / `<table>` / `<p class="doc-note">`，
  **不要嵌 `<div>`**（切分会错位，脚本报 problem）。
- 横向块内的表格由脚本打 `.fin-table`（字号更小），纵向正文里的表格打 `.annual-table`。
- 一个横向块 = 一个横向节。连续多张宽表放同一个块里，不要一张表一个块（会多出很多分节符）。
- 列数 ≤ 4 的表不要用横向块，纵向排得下。

## 5. 装饰组件：一律不用

年报是监管文件，风格极度克制。**禁用** `callout` / `data-card` / `divider` / `section-marker`
（`build.py` 报 problem）。表达需求的替代：

| 想表达 | 用什么 |
|--|--|
| 重要提示 | 法定声明页（脚本生成），正文不另加提示框 |
| 关键指标 | `.annual-table` 表格 |
| 章节分隔 | 标题的字号与间距（`head.html` 已设），不画分隔线 |
| 数据强调 | 正文加粗 `<strong>`，不加底色、不加边框 |

同理不放插图、不用彩色标题、不生成封面图、不生成 Logo——封面是纯文字 + 红色标题。

## 6. 允许的版式覆盖

只接受三类参数，其余版式不可改：

```bash
python3 <expert_root>/scripts/build.py --dir <work_dir> [--beautify] \
  [--margin 2.07,2.25,2.55,3.15] [--body-size 10.5] [--line-height 1.5]
```

| 参数 | 范围 | 默认 | 说明 |
|--|--|--|--|
| `--margin` | 上,右,下,左（cm），每边 0–8 | `2.07,2.25,2.55,3.15` | 同时改默认页与封面页，并重算版心宽度 |
| `--body-size` | 9–14pt | `10.5pt` | 同时改正文与二级标题字号 |
| `--line-height` | 1.0–3.0 | `1.5` | 正文行距 |

用户给了参考版式 docx（`ref_doc_path`）时，**只从中取页边距与正文字号**，版式骨架仍用年报骨架——
披露格式的标题层次与表格样式不随参考文档改。
