# 合同版式（标准化）

> 本维度是**标准化模式**：样式固化在 `source/head.html`（英文合同 `source/head-en.html`），封面、首部、编号、
> 签署栏、附件分页由 `build.py` 生成。模型只写 `meta.json` 和语义正文 `body.html`，不写 CSS，不读 `html_rules.md`。

## 1. meta.json

写到 `<work_dir>/stage2/meta.json`。

| 字段 | 必填 | 说明 |
|--|--|--|
| `type` | 是 | `tech` / `sale` / `lease` / `service` / `nda` / `framework` / `labor` / `general`（`writing.md` §1） |
| `lang` | 否 | `zh`（默认）/ `en`。用户要英文合同、或原合同是英文时写 `en`（§5）；中英对照合同不支持，按主语言写 |
| `title` | 是 | 合同名称，如"订单管理系统技术开发合同" / "Software Development Agreement" |
| `contract_no` | 否 | 合同编号；没有就不写，不编（中文封面留空线手填） |
| `sign_place` / `sign_date` | 否 | 签订地点 / 日期；写了才在首部显示，封面按类型显示（没有值留空线） |
| `project` | 否 | 项目名称，显示在封面；`tech` / `service` 没写也留空线 |
| `term` | 否 | 有效期限（如"2027年1月1日至2027年12月31日"），显示在封面；`tech` / `service` 没写也留空线 |
| `cover` | 否 | 是否生成封面；不写时 `nda` 无封面、其他类型有封面；用户说"不要封面"写 `false`、保密协议要封面写 `true` |
| `logo` | 否 | 封面左上角 Logo：用户给了 Logo 图片写绝对路径（PNG / JPG）；用户要 Logo 但没给文件写 `"占位"`（放占位图，交付后自己换）。**不生成 Logo**；没提 Logo 不写 |
| `currency` | 否 | 仅 `en`：金额币种代码，`RMB`（默认）/ `USD` / `EUR` / `HKD` 等；个别金额币种不同时在 span 上写 `data-currency` |
| `parties` | 否 | 当事人数组，至少两方；不写时按类型生成两方空白当事人（字段全部【待填】/ [●]） |
| `purpose` | 否 | 鉴于条款里的"就××事宜"，不写取合同名称去掉"合同 / 协议"；英文合同写英文短语（"the development of …"），不写用通用 NOW, THEREFORE 句 |
| `recital` | 否 | 鉴于条款全文；不写按类型生成默认文本；写 `""` 不出鉴于条款（美化时原文的鉴于条款留在正文里） |
| `stance` | 否 | `中立`（默认）/ `甲方` / `乙方`，只影响写法（`writing.md` §3），脚本不检查 |
| `term_months` | 否 | 仅 `labor`：合同期限月数（无固定期限写 0），用于核对试用期上限 |

`parties` 每项：

| 字段 | 说明 |
|--|--|
| `role` | 称谓：甲方 / 乙方 / 丙方；英文 Party A / Party B / Party C（必填，不重复） |
| `role_label` | 身份说明，显示为"甲方（委托方）" / `Party A (the "Client")`；不写按类型默认（`writing.md` §1、§8），写 `""` 不显示 |
| `kind` | `org` 单位 / `person` 自然人；不写按类型默认（`labor` 的乙方默认 `person`） |
| `name` | 名称或姓名 |
| `credit_code` / `legal_rep` / `address` / `phone` | 单位的统一社会信用代码（英文 Registration No.）、法定代表人、住所、联系电话——缺了脚本补【待填】 |
| `id_no` / `address` / `phone` | 自然人的居民身份证号码（英文 ID / Passport No.）、住址、联系电话——缺了脚本补【待填】 |
| `contact` / `email` | 联系人、电子邮箱，写了才显示 |
| `fields` | 其他首部字段，如 `[["开户行", "…"], ["账号", "…"]]`；值留空脚本补【待填】 |

不知道的值**留空**，不编造（`writing.md` §7）。封面上的空项是留给签约时手填的横线，不算缺陷。

## 2. body.html 写法

只写合同条款，从第一条写到最后一条，附件放在最后。

```html
<h2 id="c-scope">项目内容</h2>
<p>甲方委托乙方开发《订单管理系统 V1.0》，功能清单详见附件一。</p>
<h2>合同价款与支付</h2>
<p>本合同总价款为<span data-amount="300000"></span>，含 6% 增值税。分两期支付：</p>
<table>
  <tr><th>付款节点</th><th>比例</th><th>金额（元）</th></tr>
  <tr><td>合同生效后 5 个工作日内</td><td>30%</td><td>90,000.00</td></tr>
</table>
<h2>违约责任</h2>
<p>乙方未按<span data-ref="c-scope"></span>交付的，……</p>
<h1 class="annex">功能清单</h1>
<p>……</p>
```

| 写法 | 含义 | 脚本处理 |
|--|--|--|
| `<h2>标题</h2>` | 一条 | 编成"第X条　标题"，全文连续编号；不要自己写"第X条" |
| `<h1>标题</h1>` | 一章（超过 15 条才分章） | 编成"第X章　标题"；条号跨章连续 |
| `<h2 id="c-xx">` + `<span data-ref="c-xx"></span>` | 条款互引 | 替换成"第X条"；id 找不到报 problem |
| `<span data-amount="300000"></span>` | 金额（元，阿拉伯数字，可带两位小数） | 替换成"人民币叁拾万元整（¥300,000.00）" |
| `<p>` | 款、项 | 首行缩进两字；项的序号（一）（二）/ 1. 2. 由模型写在段首 |
| `<table>` | 付款节点、交付清单、价格明细等 | 加全框线、表头底纹，首行全是 `<th>` 时作表头 |
| `<h1 class="annex">标题</h1>` | 附件开始 | 编成"附件一：标题"，每个附件另起一页 |

**不写**（脚本生成）：封面、合同标题、合同编号、当事人信息、鉴于条款（除非美化时保留原文）、
「（以下无正文）」、签署栏、页码、`<style>`。body.html 里写了「以下无正文」或签署栏表格，起草时报 problem。

**美化**（`--beautify`）：原文条款标题已带"第X条"时保留不动，脚本只检查编号是否连续；
附件按"附件X"开头的 `h1` / `h2` 识别。原文有封面时把封面块删掉、信息写进 `meta.json`，封面由脚本重排。

## 3. 版式（固化，不改）

| 元素 | 规格 |
|--|--|
| 纸张 / 页边距 | A4；上下 2.54cm、左右 3.17cm |
| 封面 | 独占一页、无页脚：左上 Logo（`meta.logo`，可选）→ 右上"合同编号：" → 黑体 26pt 合同名称居中 → 下方字段表（右对齐标签 + 下划线填写栏，宋体 15pt） |
| 合同标题 | 黑体 18pt（小二）加粗居中 |
| 合同编号等 | 宋体 12pt 右对齐 |
| 当事人信息 | 宋体 12pt；称谓行加粗顶格，字段行缩进两字 |
| 章标题 | 黑体 14pt（四号）加粗居中 |
| 条标题 | 黑体 12pt（小四）加粗顶格 |
| 正文 | 宋体 12pt（小四），1.5 倍行距，首行缩进两字，两端对齐 |
| 表格 | 宋体 10.5pt（五号），全框线 0.5pt，表头浅灰底纹加粗 |
| 签署栏 | 两方并排（表格无框线），三方以上换行；2 倍行距 |
| 附件 | 每个附件另起一页，标题黑体 14pt 居中 |
| 页脚 | 无封面：居中"第 X 页 共 Y 页"；有封面：正文从第 1 页起算，居中"第 X 页"（总页数域会把封面算进去，故不出"共 Y 页"）；不加页眉 |

封面字段（脚本按类型取，有值就显示、表中"必显"的没值也留空线）：

| 类型 | 封面字段（当事人一行一方，标签同首部称谓） | 必显 |
|--|--|--|
| `tech` / `service` | 项目名称、各方、签订日期、签订地点、有效期限 | 项目名称、签订日期、签订地点、有效期限 |
| `sale` / `framework` / `general` | 各方、签订日期、签订地点（写了 `project` / `term` 也显示） | 签订日期、签订地点 |
| `lease` / `labor` | 各方、签订日期 | 签订日期 |
| `nda` | 默认无封面；`cover: true` 时同 `lease` | 签订日期 |

封面**不写**示范文本的"GF-××××"文本编号和"××部 / 局制定"——那是发布机关的标识，自拟合同写上等于冒用。

黑白版式，不用彩色、不配图（用户提供的附件图和封面 Logo 除外）。

## 4. 用户的格式要求（白名单）

以下四项可调：

| 用户说 | 处理 |
|--|--|
| 页边距 | `--margin 上,右,下,左`（cm），封面同步 |
| 正文字号（如"五号字""小四"） | `--body-size 10.5`（9–16pt；条标题同步） |
| 行距（如"单倍行距""1.5 倍"） | `--line-height 1`（1.0–3.0） |
| 加 Logo / 要不要封面 | `meta.logo` / `meta.cover`（§1） |

其他要求（换字体、加页眉、彩色标题、改签署栏样式、正文页眉 Logo）不支持：照常按固化版式生成，
交付说明里写"合同使用内置标准版式，××未调整"。用户附了参考版式 docx 时，只取页边距和正文字号。

## 5. 英文合同（`lang: en`）

版式固化在 `source/head-en.html`：A4、四边 2.54cm；Times New Roman 12pt、1.3 倍行距、两端对齐、不缩进、段后 6pt；
标题 16pt 加粗大写；页脚"Page X"（无封面时"Page X of Y"）。

| 部分 | 脚本生成 |
|--|--|
| 封面 | 合同名称大写居中 → between（三方以上 among）→ 各方名称大写 + `(the "Client")` → and → … → 字段表（Project / Date / Place of Signing / Term，规则同 §3） |
| 首部 | 标题 → Contract No.（有才写）→ `This … Agreement (this "Agreement") is entered into on <sign_date> in <sign_place> by and between:` → 各方信息块 `Party A (the "Client"): …`（Registration No. / Legal Representative / Registered Address / Tel）→ WHEREAS / NOW, THEREFORE 句 |
| 编号 | `<h1>` → `PART 1 GENERAL PROVISIONS`；`<h2>` → `1. Title`；`<p class="sub">` → `1.1`、`1.2`（按所在条自动编）；项 (a)(b) 由模型写在段首 |
| 互引 | `data-ref` 指向 `<h2 id>` → `Clause 5`；指向 `<p class="sub" id>` → `Clause 5.2` |
| 金额 | `data-amount="1250000.5"` → `USD 1,250,000.50 (US Dollars One Million Two Hundred Fifty Thousand and Fifty Cents Only)`，币种取 `meta.currency` |
| 附件 | `<h1 class="annex">` → `Schedule 1: Title`，另起一页 |
| 结尾 | `IN WITNESS WHEREOF, the Parties have executed this Agreement on the date(s) set out below.` + 签署栏（Authorised Signature / Name / Title / Date / Company Seal） |
| 待填 | 缺值写 `[●]`（中文合同是【待填】） |

`labor` 用 "Contract"（this Contract），其他类型用 "Agreement"。body.html 里不写 IN WITNESS WHEREOF 和签署栏。
