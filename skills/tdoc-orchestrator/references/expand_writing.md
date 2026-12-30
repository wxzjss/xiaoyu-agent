# 内容扩写 workflow（expand_writing）

> **编排层的独立深度工作流**，与 `brief-compose` 同级：命中即按本文件执行；编排层只读资料、切块并分流，
> 成稿由专家 / brief-compose 完成，仅 `organize` 由编排层自产。**仅本地 workbuddy 通道。** 命中条件见 §1.1，三种写作模式见 §1.2。

---

## 0. 硬约束

1. **只生成新文档，绝不修改用户原文件**：用户文件全程只读，按原路径打开、不复制副本（故不建 `working/`）；
   不对原文件调任何编辑 / save。`insert_notes.py` 只改本次新生成的文件，不受此限。
2. request_id、目录构建、检查点推进见 `references/pipeline-state-protocol.md`。
3. **保留原文 = 原文文字一个不丢**：正文、表格（含合并单元格）、列表、公式、脚注、文本框、
   页眉页脚里的文字都要出现在新文档；能还原的结构必须还原。
4. **AI 不重新输出原文**：原文由脚本按块原样搬运，AI 只写新增内容，用锚点标出原文块位置。
5. **主文档只能是 docx / txt / md**；pdf、csv / xlsx、json 只能作参考资料。
6. **数据类资料里的数字不能编造**：正文引用的数值必须能追溯到源文件具体位置；合计 / 分组统计 / 去重 /
   对账 / 占比等计算由 `summarize_data.py` 完成，不让 AI 心算、不估算。
7. **docx 一律通过 `get_document_content` 快照读取**，禁止直接解压读 `word/*.xml`；AI 也不直接读快照 JSON，
   只读脚本渲染出的阅读面。
8. **本期不管格式**：本路径不做「沿用原文档样式」（要沿用格式的在入口已分流到套版），原文只还原结构，字体字号行距走常规排版流程。
9. **读不到的内容跳过、不中断**：解析失败的资料、扫描件 pdf、§2.3 的已知限制等，跳过后在最终回复里据实说明。

> 📁 脚本锚点：所有扩写脚本在 `<plugin_root>/scripts/wb/local/expand/`（下文简写 `.../expand/`），用 `python3` 调用。

---

## 1. 命中与模式判定（Stage 0）

### 1.1 命中条件

同时满足：① 用户提供了至少一份资料文件；② 要求据资料产出一份新文档，动词包括：
扩写 / 续写 / 补充完善 / 基于资料撰写 / 参考这些写一篇 / 调研后重写，
**基于（根据 / 依据）材料（资料 / 底稿 / 导出数据）生成（编写 / 出）一份 …**，以及
**整理 / 汇总 / 归纳 / 梳理成 / 出一份 … 报告**（整理类）。

判别优先级：**扩写（资料 + 新内容动词）> 编辑 > 美化**。无资料的创作动词不进本 workflow；
"第三章后加一句""润色一下" → 原位编辑，回本包根入口 `workbuddy-docx`，由其分流至 `doc-editor`；不启动资料生成链路。
**在某份已有文档上原位整理 / 摘录**（产物是改过的原文件）仍属编辑；产出一份**新文档**才进本 workflow。

### 1.2 写作模式

| 信号 | 判定 |
|--|--|
| "我的 / 这篇 / 在此基础上 / 初稿 / 扩写这份" 指向某份文档 | `expand_existing`（保留原文），该文件为**主文档** `main_doc_path` |
| **材料驱动产出**（默认，见下「材料驱动默认走 organize」）：基于 / 根据 / 依据提供的材料、资料、底稿、导出数据产出新文档，且无外部数据信号、文体非论文 / 合同 / 法律公文 | `organize`（整理模式，见 §2.5） |
| 整理 / 汇总 / 归纳 / 梳理 / 出一份 … 报告（台账 / 清单等），内容全部来自资料 | `organize` |
| 出现**外部数据信号**（调研 / 调查 / 搜索 / 查一下 / 联网 / 最新行情 / 补充行业数据 / 对标同业等需资料外信息的词），或交付文体为**论文 / 合同 / 法律公文** | `research_compose`（不保留原文） |
| 指向的主文档不符合 §0.5 | 告知主文档支持的格式，询问：A 提供该文档的 docx/txt/md 版本；B 改为不保留原文、该文件作资料 |
| 多份候选无法确定主文档，或无法判断是否保留 | 一轮问清（下） |

**材料驱动默认走 organize**：用户给了材料并要求据此产出文档（典型措辞「基于材料内容，整理一份周报」、
「请根据提供的盘后资料柜……生成一份结构化的复盘报告」），**只要同时满足**下面两条就判 `organize`，
不因文档看着"专业"或要求"结构化 / 分析"而改判 `research_compose`：

1. prompt 里**没有**明显需要资料外信息的词：调研 / 调查 / 搜索 / 检索 / 查一下 / 联网 / 查最新 /
   行业对标 / 补充市场数据 等；
2. 交付文体**不是**论文 / 合同 / 法律公文（这三类有法定结构与外部引用要求，走 `research_compose`）。

> 判据只看 prompt 与文体，**不看材料里数据多少、也不看报告是否要求"结构化"**。
> 周报、复盘报告、台账、清单、归档报告、会议纪要、工作汇报等都适用——它们的结论从材料事实归纳即可。
> "分析原因 / 给出建议 / 展开论述"若能**从材料事实归纳**仍属 `organize`；只有必须引入材料之外的
> 信息或观点时才升级为 `research_compose`。存疑时先按 `organize`（不会凭空编造数字），
> 发现确实缺材料外信息再说明。

```
请确认：
1. 是否在某份文档的基础上扩写（保留其原文）？
   A. 是，基于：[列出可作主文档的候选]
   B. 否，只把这些文件当参考资料，写一篇新文档
```

记为 `writing_mode = expand_existing | research_compose | organize`、`main_doc_path`（仅 expand_existing）。
是否走短文在 Stage 1 末尾判定（§2.4），资料先读完供各条链路共用。

### 1.3 request_id 与目录

建 `output/<request_id>/{sources,stage1,stage2,stage3}`（`chmod -R 777`）。

### 1.4 交付路径

进入 workflow 时就确定 `output_docx_path`，后续只用不改。调 `<plugin_root>/scripts/wb/local/resolve_output_docx_path.py`：

| 情况 | 参数 |
|--|--|
| 用户给了路径 | `--user-path "<路径>"` |
| 没给路径 | `--filename "<主题>.docx" --request-id <request_id>` → 落 `output/<request_id>/stage3/` |

**主题怎么定**（轻量判断，不读全文）：query 里有主题直接用；expand_existing 取主文档首个标题 / 首段，
文件名 `<标题>_扩写.docx`；research_compose / organize 快速浏览各资料标题 / 首段 / 文件名概括。清洗文件名
去 `/\:*?"<>|`、不超 40 字。

**防覆盖校验**（拿到 `output_docx_path` 立即做）：与任一输入文件规范化绝对路径相同 → 拒绝、请用户另给；
路径上已存在非本次输入的文件 → 问是否覆盖。

Stage 0 检查点：`writing_mode`、`main_doc_path`、`output_docx_path`。

---

## 2. Stage 1：读取资料 + 主文档切块（编排层准备动作）→ `sources/`

### 2.1 参考资料（各模式都有）

**文本类**

| 格式 | 读取方式 |
|--|--|
| txt | AI 直接读；中文资料先识别编码（GBK/GB18030）统一转 UTF-8（脚本已内置探测） |
| md | AI 直接读，结构照原样理解 |
| pdf | AI 直接读；扫描件无文字层 → 跳过 |
| docx | 按 §2.2 拉快照 → `build_source_blocks.py --kind material` 渲染成 `sources/<名>.view.md` → AI 读该阅读面（图片提取不在此步，见下「资料配图」） |
| pptx | 由模型自行选择合适的方法读取 |

**资料配图（锦上添花，不得为它花时间和 token）**：

配图只是让"根据资料写"的内容更丰富，**不是交付物的必要组成**。
铁律：**脚本提不出来就不要图片**，正文照常写完交付，不重试、不换工具、不问用户。

先探查出候选，**阅读资料时顺手判定哪些是关键信息图**，再只提那几张。

```
# ① 探查：只扫候选 + 短线索，不落盘任何图片
#    实测 8.4MB / 40 页 pptx 耗时 0.26s、摘要约 190 token
python3 <plugin_root>/scripts/wb/local/expand/extract_embedded_images.py \
    --materials <资料1> <资料2> ... --out-dir sources/ --probe

# ② 按需提取：读完资料后，用摘要里的序号只提选中的几张
python3 <plugin_root>/scripts/wb/local/expand/extract_embedded_images.py \
    --out-dir sources/ --select 3 7 11
```

- **省 token 的硬性做法**（已内置，不要反过来绕开）：
  - 候选上限 16 张，优先保留有内容线索的（`--max-candidates` 可调，但**不要调大**）；
  - 线索截到 36 字（够判断主题即止，它不是图注）；
  - 被阈值滤掉的明细**默认不打印**，只给汇总计数（排查时才加 `--verbose`）。
  - **不要** `cat images_probe.json` —— 完整 JSON 带定位字段，是给脚本读的，不是给你读的；
    你需要的信息 `--probe` 的摘要里已经有了。
- **不占耗时的硬性做法**：探查与读文字资料**并发**，不等它；它不解码图片所以很快。
  提取只提选中的几张。**任何一步慢了或失败了，直接放弃配图继续写稿。**
- **判定依据：结合正文与候选线索**，不需要先看图。判为**关键信息图**的：
  支撑正文结论的数据图表、机制/架构示意图、必须可视化才讲得清的截图。
  判为**不提**的：线索指向推广区块的（如"系列文章推荐"旁的二维码）、
  品牌 logo、章节分隔页的装饰背景图、与本次写作主题无关的图。
  **宁可不配图，也不要凑数配图。**
- **提不出来就算了**，以下情况一律跳过、**不做补救**：
  缺依赖（pymupdf / python-pptx / openpyxl / python-docx 任一缺失 → 该格式跳过，
  **不要 pip install**）、资料加密、无文字层的纯扫描件、解析失败、本来就没有嵌入图。
  **不做整页渲染兜底** —— 整页位图是版面快照，插进文档即重复排版。
- **docx 的图走快照链路**（§2.2 的 `build_source_blocks.py --skip-fetch-images` + `fetch_images.py`），
  它能把图按原文块定位，`expand_existing` 的原文回填依赖它。
  **混合材料时必须先跑完 docx 链路，再跑上面的 `--select`** —— `fetch_images.py` 会**全量覆写**
  `images_done.json` 且不做合并，顺序反了会把嵌入图条目整片抹掉（实测 45 条掉到 1 条，且不报错）。
- **全量提取（`--all`）仅在用户明确要求"把资料里的图都用上"时才用**。
  实测一份 40 页 PPT 全提是 42 张 / 9MB，而写稿实际只会插几张。
- **产物**：`sources/images_probe.json` 候选清单（脚本间传递用），
  `sources/images/` 放已提取的图，`sources/images_manifest.json` + `images_done.json` 登记已提取图。
- **就绪确认**：写稿要用某张图时，先确认 `images_done.json` 里该 `dest` 的 `ok=true`；
  未就绪就跳过该图、不阻塞写稿。生成 HTML 前不必强制等齐——引用本地绝对路径，
  文件就位即可被转换器读取。

写稿时**酌情插入与正文强相关的图**（图表、示意图、截图等能支撑该段结论的），按以下纪律：

- **相关性优先、不凑数**：只插能支撑当段内容的图；装饰性、重复、与结论无关的图不插；
  一段最多一张，宁缺毋滥。清单里 `ok != true` 的图直接跳过。
- **不要逐张 `read_image`** —— 看图是最贵的操作。候选已按线索筛过一轮，默认直接引用。
  只在这两种情况看图：① 线索为空、光凭正文无法确定图在讲什么；
  ② 该图要承担关键结论的佐证，插错代价大。其余情况凭线索决定即可。
- **带第三方水印的图可以插，但必须标明风险**：研报、咨询机构的图常满屏压着出品方水印（尺寸和
  线索都看不出来，只有看图才发现）。所以**资料来自第三方研究机构时**，对要插的图抽看一两张确认
  ——不必逐张看。确认有水印**不等于弃用**：照常引用，但要
  ① 在图注里点明出品方与水印来源（如"图片来源：XX 研究院（原图带该机构水印）"）；
  ② 在交付说明里单列这些图，提示其带第三方水印、仅供内部参考，未获授权不得公开发布、
  印刷或商用。只有两种情况才改为用文字归纳图里的信息：水印遮挡到图的关键数据已看不清，
  或用户已说明文档用途是对外发布 / 印刷 / 商用。
- **图注自己写**：候选线索是判断依据（常是整段正文），**不是图注**，不要直接拿去当图注。
- **就近安插**：图放在它说明的那段文字之后，并给一句图注说明它表达什么。
- **引用方式**：用清单给出的**本地绝对路径**，不复制文件、不改名、不外链。
- 具体 HTML 写法（`<img>` 必须包在 `<p>` 内、绝对路径、图注承载）见
  `<plugin_root>/agents/references/html_rules.md` §8-h。

**数据类**：文件小 AI 直接读；文件大先用 `summarize_data.py digest` 生成 `sources/<名>.data.md`，
AI 读摘要，需要具体数字再用 `summarize_data.py` 的 `value`（取值）/ `agg`（聚合，可 `--group-by` 分组）/
`distinct`（按键去重）/ `reconcile`（两份清单按键对账）查询。`agg` / `distinct` / `reconcile` 的 `--file` /
`--left` / `--right` 可传多个文件（如多个分片），按同一表头合并计算；json 须为对象数组，也支持 jsonl。

| 格式 | 读取 / 摘要 |
|--|--|
| csv / tsv | `summarize_data.py digest`（标准库 + 编码/分隔符探测）：行数、列名、各列类型、空值数、数值列 min/max/mean、前若干行样例 |
| xlsx | `summarize_data.py digest`（借 openpyxl）：每 sheet 一节，同 csv，另标隐藏 sheet；**openpyxl 不可用则跳过该份**（不强塞依赖） |
| json | `summarize_data.py digest`（标准库，不用 `eval`）：键路径树、数组长度、字段与样例值 |
| 其他 / 解析失败 | 跳过 |

数据落实 §0.6 的方式：`materials_digest.md` 引用数值原样抄录 + 注明出处（如 `销量 12,345
（sales.xlsx / 2025Q3 / C12）`、`orders[3].amount`）；需计算的指标用 `summarize_data.py` 算出
并记口径（脚本输出的 `basis` 字段）；后续写稿缺数字时回本阶段补算。

产物 `sources/materials_digest.md`：每份资料一节（来源文件、要点、关键数据、可引用原句带出处）。

### 2.2 docx 快照（主文档、docx 资料共用）

```
python3 .../expand/snapshot_docx.py \
    --file "<docx 原路径>" --out "output/<request_id>/sources/<名>.snapshot.json"
```

脚本按原路径打开：pool 已有该路径实例（通常用户正开着）→ 复用、**读完不关**；pool 没有 →
`open_file` 打开、读完只关自己打开的那个（`close_file` 默认 `force=True` 会强关用户文档）。

### 2.3 主文档切块（仅 expand_existing）

```
# docx 主文档
python3 .../expand/build_source_blocks.py --snapshot <主文档.snapshot.json> \
    --out-dir output/<request_id>/sources --kind main
# txt / md 主文档（不走快照，脚本直接切块）
python3 .../expand/build_source_blocks.py --text-file <主文档> \
    --out-dir output/<request_id>/sources --kind main
```

产物（`sources/`）：

| 文件 | 内容 |
|--|--|
| `source_blocks.json` | 有序原文块：`{id:"b-0001", type:heading/paragraph/table/image, text, html, [notes]}`，html 只带结构不带样式 |
| `source_notes.json` | 脚注 / 尾注：`{"fn-1":{kind,text}}` |
| `source_header_footer.json` | 每节页眉页脚文字 |
| `source_view.md` | AI 阅读面：每块一行锚点 `<!-- src:b-NNNN -->` + 文字预览；表格给摘要、脚注写 `[^fn-1]`。**只供 AI 读，不用来重建原文** |
| `images/` | 按 `image_url` 下载的图片（本地绝对路径）；主文档与 docx 资料共用此目录 |

脚本处理的结构（2026-10-14 实测字段）：正文段落 / 超链接、标题层级（`para.heading_level`）、
表格（`cells[].grid_span`→colspan、`v_merge`→rowspan、续格不输出）、文本框 / 组合框
（`drawing.kind` → 原位单格表格）、脚注尾注（`runs[note_id]` → 顶层 `footnotes/endnotes`，过滤空 text 分隔符）、
图片（`image_url` 下载）、页眉页脚（`header_footer`，含域 `parts[]`）。

**已知限制**：① 公式快照只给 LaTeX 且上下标结构有损，本期以 **LaTeX 源文本内联**保留（文字不丢、
不渲染成公式）；② 组合图形里的图片 `children[kind=picture]` 无 `image_url`，拿不到、跳过；
③ 批注不属于正文，不保留、不计入文字门禁。

### 2.4 体裁分流（各模式都判，判定是终局）

资料读完后按 `SKILL.md` §2「体裁 → 专家」同一张表定去向，交接后本 workflow 结束，**不走回头路**：
专家与 brief-compose 都不再转回本 workflow，也不再转给其他专家。

**交接字段**（交专家与 brief-compose 共用）：用户原始意图、`writing_mode`、`request_id`、`output_docx_path`、
`sources/` 目录路径、本阶段跳过的资料清单；短文第二步命中时另带 `target_word_count`，合同审查另带被审查合同的原始文件路径。资料不重读，执行者直接使用
`sources/` 下的产物；`expand_existing` 的原文保留由执行者按
`<plugin_root>/experts/base/references/input-contract.md` 完成。

**判定顺序**：

1. **先执行模式硬限制**：论文不走 `organize`（§1.2）；营销文案的 `organize` 留在编排层按 §2.5 自产，不进入短文或专家；定期报告不接受 `research_compose`，仍交该专家说明原因并要材料，`expand_existing` 按 `organize` 处理。
2. **短文优先**：完整执行 `<plugin_root>/skills/brief-compose/SKILL.md` 的「短文判定」和全部排除项，不在这里另列缩减版。内容简短关键词命中时不再判字数；否则读完资料后确定 `target_word_count`，少于 2000 字才走短文，`expand_existing` 包含保留原文；不向用户提问字数。
   - 未被排除且命中 → 交 brief-compose，统一生成 HTML；普通体裁信号不覆盖合格短文。
   - 论文、合同、证券／无评级行业研究、定期报告等既有排除，以及用户明确联网调研或新提出目录／参考文献／脚注／配图要求，均按 brief-compose 的原边界走常规链路；主文档自带的脚注、页眉页脚不算新要求。
3. **未进入短文的任务**：命中 §2 体裁专家 → 交该专家；未命中时，`research_compose` / `expand_existing` → `general-writer`，`organize` → 留在编排层按 §2.5 自产。

Stage 1 检查点：`sources/` 产物齐全、分流结果（第二步短文时含 `target_word_count`）。

### 2.5 整理模式自产稿与 HTML（仅 organize，编排层全程自己完成）

`organize` **不加载专家、不经 doc-formatter**：内容全部来自资料，由编排层直接出
`stage1/organized_draft.md` 与 `stage2/formatted-<主题>.html`，完成后进 §3 转 DOCX。

1. **逐个算数**（仅当资料含结构化数据或需要统计口径时）：按报告结构列出所有要算的数（原始条数、
   去重后数、各类合计、清单与索引的差异等），每个数字调用一次 `summarize_data.py`（命令见 §2.1），
   把命令与输出 JSON 的 `result` / `basis` 逐条追加到 `sources/calc_log.md`。
   非结构化资料（邮件正文、备注）里的数量，先按条目逐条列出再计数。
   纯文字材料（如周报素材、会议记录、旁注）无需统计时跳过本步，不建 `calc_log.md`。
2. **写整理稿** → `stage1/organized_draft.md`：
   - 只写资料里有的内容，不加资料外的观点、背景或调研；结论、风险、建议只能从资料中的事实归纳；
   - 所有数字取自 `calc_log.md` 或 `materials_digest.md`；资料缺失的项写"本批次资料未提供"；
   - 章节结构按文体与资料实际情况自行组织；
   - 资料里有强相关配图时按 §2.1「资料配图」酌情插入，用 `![图注](<本地绝对路径>)` 引用。
3. **勾稽自查**（有统计数字时）：摘要数字与各节表格合计一致；分步处理的"输入 − 剔除 = 输出"成立。
   不一致 → 回第 1 步重算，仍不一致时如实写明差异与原因，不改数字凑平。
4. **生成 HTML** → `stage2/formatted-<主题>.html`：以整理稿为内容，自行产出**单个完整 HTML 文件**。
   本模式不经 design-token，CSS 变量值在 `:root` 内自行声明。
5. **过 HTML 质量门禁**（脚本，~40ms、0 次 LLM 往返）：

```
python3 <plugin_root>/skills/html-review/scripts/review_html.py \
    --html <stage2/formatted-<主题>.html> --genre <文体>
# 要求页眉页脚 / 页码 / 封面时追加 --require-page-furniture
```

   - **退出码 0（通过）→ 不读取其 JSON 输出**，直接进 §3（省 token）；
   - 退出码 1（不通过）→ 读 `actionable_feedback`，据其修正 HTML 一次后**复检一次**：
     复检通过进 §3；仍不通过则如实报告剩余 issues，不二次修正、不循环；
   - 退出码 2（脚本异常）→ 不阻塞，带当前 HTML 进 §3，并在最终回复里说明门禁未执行。

> 本步必要性：`html_rules.md` 是写给模型的约束，但裸色值 / 裸字号、`:root` 漏变量、
> genre 法定要素（研报摘要卡 / 风险提示 / 免责声明等）属注意力易漏项，规范提示拦不住；
> 门禁是确定性机器核对，通过时几乎零成本。

> 两份产物的格式标准（整理稿按 `markdown_rules.md`、HTML 按 `html_rules.md`，均在
> `<plugin_root>/agents/references/`）由编排层自己 Read 并执行，含其中的门禁判据；
> 不通过 → 修正后重出，不带病进下一步。

---

## 3. organize 转 DOCX（doc-converter）→ `output_docx_path`

以 doc-converter 执行（见 `<plugin_root>/agents/doc-converter.md` §2），`stage2/formatted-<主题>.html` 作
`html_output_path`，显式传 `output_docx_path`；用户要求页眉页脚 / 页码 / 封面时禁止 `--no-preflight`、
必须带 `--require-page-furniture`。转换成功后由其 `present_files`（唯一一次成品预览）。

---

## 4. 输出目录

各文件的内容说明见对应小节（`sources/` 见 §2.1 / §2.3），此处只给位置与归属模式；交专家后的产物目录以专家文件为准：

```
output/<request_id>/
├── sources/
│   ├── <名>.snapshot.json          # 每份 docx 一个
│   ├── <名>.view.md                # docx 资料阅读面
│   ├── <名>.data.md                # 数据类资料摘要（文件大时）
│   ├── materials_digest.md
│   ├── calc_log.md                 # 仅 organize 且有统计数字时
│   ├── source_blocks.json          # 仅 expand_existing
│   ├── source_notes.json           # 仅 expand_existing
│   ├── source_header_footer.json   # 仅 expand_existing
│   ├── source_view.md              # 仅 expand_existing
│   ├── images_probe.json           # 候选图清单（--probe 产出，含 nearby_text，不含图片）
│   ├── images_manifest.json        # 已提取图登记
│   ├── images_done.json           # 每张图就绪状态（ok=true 才可引用）
│   └── images/                     # 已提取的图（只含判定为关键信息图的那些，见 §2.1）
├── stage1/organized_draft.md       # §2.5（organize）
├── stage2/formatted-<主题>.html    # §2.5（organize）
└── stage3/<主题>.docx              # §3（用户没给路径时）
```
