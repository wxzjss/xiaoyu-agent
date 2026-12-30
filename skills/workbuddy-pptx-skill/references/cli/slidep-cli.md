# slidep CLI

slidep 已安装到 Node 托管环境中，可直接使用。

---

## slidep edit

列出编辑工具（`list`）、查看工具参数（`schema`）或执行工具（`call`）。

```bash
slidep edit list
slidep edit schema read_page_info
slidep edit schema --batch '["read_page_info","save_file"]'
slidep edit call read_page_info '{"file_path":"/abs/deck.pptx","page_index":0}'
slidep edit call --batch '[{"read_page_info":{"file_path":"/abs/deck.pptx","page_index":0}}]'
slidep edit call --file commands.json
```

| 子命令 | 用法 |
|---|---|
| `list` | 无参数，直接列出工具。 |
| `schema` | 传一个工具名，或用 `--batch` 传非空工具名数组。 |
| `call` | 传工具名和 JSON 参数对象。工具没有参数时传 `'{}'`。批量执行可用 `--batch` 或 `--file`。 |

`--batch` 后可直接传 JSON，省略时从标准输入读取。只有 `call` 支持 `--file`。文件内容与 `call --batch` 相同。批量执行时，每条命令用一个 `{工具名: 参数对象}` 表示。同一个工具可以在数组中重复出现。每批最多 200 条，整批参数校验通过后按顺序执行。遇到执行失败默认停止。需要继续执行时，把数组放进 `{"commands":[...],"stop_on_error":false}`。

```bash
printf '%s\n' '["read_page_info","save_file"]' | slidep edit schema --batch
slidep edit call --batch < commands.json
```

`list` 和 `schema` 输出文本。`call` 输出 JSON，单条读取结果在 `data` 中。批量调用按顺序返回 `results`，每项有自己的 `status`，成功读取的内容在该项的 `data` 中。需要指定 Editor SDK 地址时，设置环境变量 `TENCENT_DOCS_LOCAL_MCP`。[编辑手册](../../edit-existing.md)

---

## slidep create

创建空白 PPTX 文件。

```bash
slidep create deck.pptx
```

| 参数 | 默认 | 用途 |
|---|---|---|
| `<file>` | 必填 | 输出 PPTX 路径 |
| `--width <px>` / `--height <px>` | 16:9 | 成对指定画布像素尺寸 |
| `--size <json>` | 16:9 | EMU 尺寸，如 `'{"cx":12192000,"cy":6858000}'`；与 width/height 互斥 |
| `--base-url <url>` / `--timeout <ms>` | 见下方共用参数 | Editor 连接与单次 HTTP 超时 |

成功回执常用字段：`{"ok":true,"file_path":"/abs/deck.pptx","latest_version":1}`。

## slidep page

追加、插入、替换或删除页面。写页内置 lint，只有 `lint.ok === true` 才提交并保存；error、缺资源或必选检查未完成都会阻断写入，warning 不阻断。校验拒绝替换时保留旧页。

```bash
slidep page append deck.pptx --dsl-file slides/01.slide
slidep page insert-before deck.pptx --page-index 2 --dsl-file extra.slide
slidep page replace deck.pptx --page-index 3 --dsl-file revised.slide
slidep page delete deck.pptx --page-indexes 2,5,7
```

| 动作 | generate 脚本方法 | 位置参数（操作前有 N 页，索引从 0 开始） |
|---|---|---|
| `append` | `deck.page.append(input)` | 不接受位置，追加到末尾 |
| `insert-before` | `deck.page.insertBefore(input)` | `--page-index` / `pageIndex`：0..N；N 为末尾空位 |
| `replace` | `deck.page.replace(input)` | `--page-index` / `pageIndex`：0..N-1 |
| `delete` | `deck.page.delete({pageIndexes})` | CLI 逗号列表，JS 整数数组；按操作前页序一次定位，重复去重，非法索引拒绝整次删除 |

append、insert-before、replace 成功返回 `{"ok":true,"pageIndex":2,"slideCount":3}`；delete 返回 `{"ok":true,"slideCount":3}`。`slideCount` 是保存后由 Editor 回读确认的总页数，有非空诊断时才附带 `diagnostics`。失败返回 `{"ok":false,"error":"具体原因"}`，有校验诊断时附带 `diagnostics`。JS page API 使用相同回执。

### 写页与 lint 共用参数

| CLI 参数 | JS 属性 | 默认 | 用途 |
|---|---|---|---|
| `--dsl <jsx>` / `--dsl-file <path>` | `dsl` / `dslFile` | 必填其一 | 内联 JSX 或 UTF-8 页面源文件，互斥 |
| `--visual` | `visual` | false | 布局无 error 后做候选视觉检查；视觉环境不可用或检查未完成时降级为纯布局检查并记录日志，不产生 warning，发现视觉问题仍阻断 |
| `--project-dir <dir>` | `projectDir` | PPTX 所在目录 | DSL 资源根目录与模板来源解析 |
| `--baseline <path>` | `baselineFile` | 按 template-source 自动解析 | 豁免来源页原有且未加重的违规；与来源标记冲突时拒绝 |
| `--theme <path>` | `themeFile` | 沿用文稿主题 | 应用主题 JSON；lint 只影响候选 |
| `--embed-fonts` / `--no-embed-fonts` | `embedFonts` | true | 开关本次字体嵌入，不移除已有嵌入字体 |
| `--font-embedding-mode <mode>` | `fontEmbeddingMode` | subset-common | subset-common：实际用字及常用字预留；subset：仅实际用字；full：完整字体 |
| `--base-url <url>` | `baseUrl` | `$TENCENT_DOCS_LOCAL_SERVER` 或 `http://127.0.0.1:39099` | Editor 连接 |
| `--timeout <ms>` | `timeoutMs` | 120000 | 单次 HTTP 超时，正有限数 |

显式路径相对启动目录，DSL 中的资源路径相对 project-dir。delete 只接受文件、位置与连接参数。基础 lint 和资源检查始终开启。正文页启用 visual，封面、过渡页、结束页省略；普通逐页制作直接调用 page，无需先单独 lint。

可用但无法嵌入的字体自动跳过嵌入，原因只写日志。开启嵌入时，字体网络失败或超时会保留原字体声明并继续；其他缺字体、缺字或缺实际样式仍失败。选择字体及嵌入细则见 [Text 字体规范](../dsl/text.md#字体设置与嵌入)。

## slidep template-reuse

模板复用的执行步骤见 [template-reuse](../../template-reuse.md)。`convert` 产出 Source DSL 模板包，`init` 按模板尺寸建稿，`prepare` 仅读取计划并生成、预检 DSL；写页统一用 `page` / `generate`。

```bash
slidep template-reuse convert template.pptx run
slidep template-reuse init run --out run/季度汇报.pptx
```

| 参数 | 默认值 | 用途 |
| --- | --- | --- |
| `convert <template.pptx> <run-root>` | 必填 | 读取模板，写入 `<run-root>/template` |
| `--base-url <url>` | Editor 环境配置 | convert/init 的服务地址 |
| `--timeout <ms>` | 120000 | convert/init 请求超时，须为正有限数 |
| `convert --with-shots` | false | 仅本地评测截图，普通生成禁止使用 |
| `convert --no-shots` | 默认不截图 | 显式禁用本地截图 |
| `convert --concurrency <n>` / `--long-edge <px>` | 截图实现默认值 | 截图并发和最长边 |
| `init <run-root>` | 必填 | 从 template/manifest.json 读取画布尺寸 |
| `init --out <path>` | `<run-root>/deck.pptx` | 成品路径 |
| `init --force` | false | 已有成品目标时允许重新建稿 |

转换写入的可用页与不可用页信息见模板报告；目录将坏页标为不可选，`prepare` 和写页的 baseline 解析都会拒绝坏来源页。源身份保存在模板 manifest 的 `source` 中。

init 返回 `deck`。后续 page 直接使用成品文件路径，资源根目录仍为模板包。

`catalog`、`outline`、`set-text`、`tidy` 和 `prepare` 操作模板包或 DSL。完整辅助参数运行 `slidep template-reuse --help` 查看。

## slidep lint

只读检查目标文稿上下文中的候选页，写入前即可执行，不提交或保存。接受上方共用参数，不接受动作或位置参数。

```bash
slidep lint deck.pptx --dsl-file slides/02.slide --visual
```

stdout 示例：

```json
{"ok":false,"file":"/abs/deck.pptx","page_index":0,"slide_count":1,"diagnostics":[{"ruleId":"no-overflow","severity":"error","message":"具体问题","slide_index":0}]}
```

有 error 时 `ok:false`，退出码 1；仅 warning 或无诊断时 `ok:true`，退出码 0。`page_index` / `slide_index` 是候选诊断位置，不能用来定位已有页。修复时读取诊断的 ruleId、severity、message；布局检查未完成为 `lint-incomplete`，视觉环境不可用或检查未完成时降级为纯布局检查（原因写应用日志），缺资源为 `resource-load`。有来源页时可附带 `baselined` 与 `baseline`。

lint 独有 `--full-output <path>`：保存完整 JSON，父目录自动创建。stdout 超过 50KB 或 2000 行时，未传该参数会返回失败；传了则输出 `diagnostics_preview` 和 `output_summary`，完整诊断从 `output_summary.full_output_path` 读取。

## slidep generate

已有多页源文件需要批量写入、检查或组合修复时使用。命令只接受一个 Node ESM 脚本路径，待写页列表写在脚本中，不追加到命令行。与编辑用的 [slidep script](#slidep-script) 分开。

```bash
cd "<项目目录>" && slidep generate generate.mjs
```

本例的 `generate.mjs`、`deck.pptx` 和 `slides/` 位于同一项目目录；首页已保存，本批追加第 2-4 页。`dslFile` 的相对路径按每次 API 调用时的工作目录解析；`projectDir` 只指定 DSL 内资源的根目录，不改变 `dslFile` 的解析位置。

```js
export default async ({ slidep, fs }) => {
  const deck = await slidep.open('deck.pptx');
  const names = ['02.slide', '03.slide', '04.slide'];
  for (const name of names) {
    const { pageIndex, slideCount } = await deck.page.append({ dslFile: 'slides/' + name });
    const receipt = JSON.stringify({ source: name, pageIndex, slideCount });
    fs.appendFileSync('write-progress.jsonl', receipt + '\n');
    console.log(receipt);
  }
  return { written: names.length };
};
```

`slidep.open(file, defaults)` 打开已有文件；`slidep.create(file, options)` 创建并绑定空白稿。defaults 接受上方共用参数的资源、校验、字体和连接 JS 属性；create 还接受 `width`/`height` 或 `size`，单位与 CLI 相同。单次调用可覆盖默认值，内容和位置在每次调用中传入。fs 是标准 node:fs，含 promises，支持 Node import。

每次 API 调用复用同一进程，写入按调用顺序执行，每次都应 await。成功写入返回前该页已保存；写失败封锁后续写入并使 generate 失败，catch 不能隐藏写失败，前面已保存的页保留。脚本结束时还会核对已修改文稿的保存结果：回读磁盘。

待写列表只包含本批未写页；候选被拒绝后根据逐页成功回执续跑，不能扫描全部源文件再次 append，也不能只用总页数推算源文件序号。生成节奏与故障处理见 [小批次写入与续跑](../../create-from-scratch.md#小批次写入与续跑)。

**`deck.lint(input)` 返回 `ok:false` 不会自动让 generate 失败或封锁写入。** 参数与 lint CLI 对应，不接受 operation/pageIndex。批量检查要返回整体失败时，汇总结果后显式抛错；例如将上例的写页循环及 return 替换为：

```js
const results = [];
for (const name of names) {
  results.push({ name, ...await deck.lint({ dslFile: 'slides/' + name }) });
}
await fs.promises.writeFile('lint-results.json', JSON.stringify(results, null, 2));
if (results.some(r => !r.ok)) throw new Error('检查失败，诊断见 lint-results.json');
return { checked: results.length };
```

stdout 成功为 `{"ok":true}`，脚本 return 时附带 `value`；这不代表所有独立 lint 都通过。失败为 `ok:false`、`error`，API 失败附带 operation、file 及适用的 dslFile/pageIndex/diagnostics，保存核对失败附带 file，取消附带 `cancelled:true`。成功退出 0，失败退出 1；console 输出到 stderr。

## slidep tools

### slidep tools fonts

查询本地与产品字体目录，不需要 PPTX。默认输出可用推荐字体名，每行一个；已有候选时用 --name 查询任意字体及可用样式。产品目录查询会联网，不下载字体文件。

```bash
slidep tools fonts
slidep tools fonts --name "Arial"
```

所有可用字体都可用于生成，无需检查嵌入状态；无法嵌入时自动跳过。

| 参数 | 默认 | 用途 |
|---|---|---|
| `--name <name>` | 无 | 按家族名或别名搜索全部字库，忽略大小写，优先精确匹配；包含同系列的真实变体 |
| `--raw` | 关闭 | 调试用完整 face 元数据与嵌入决策；配合 --name 时只返回匹配的 faces |
| `--filter <value>` | all | 接受 all 或 embeddable；后者显式筛选嵌入准入，普通生成使用默认值 |
| `-h` / `--help` | 关闭 | 显示帮助；非法参数退出 1 |

默认 stdout 是纯文本字体名列表，不含分类、字重或搭配。查询不完整或有来源错误时，提示写入 stderr。`--name` 和 `--raw` 输出 JSON；--name 的字段如下：

| 输出字段 | 用途 |
|---|---|
| `scope` / `query` | search 表示定向查询，query 是查询词 |
| `fonts` | family 是实际字体名；styles 列出真实样式，使用 Text.style 的 fontWeight/fontStyle 字段；部分字体附带 usage |
| `complete` / `errors` | 查询完整性与来源错误 |

默认列表不代表完整字库，未列出的候选用 --name 查询；查询不完整时不能把未出现的字体判为未安装。字体格式、字符覆盖和实际样式在写入时校验。字体用法见 [Text 字体规范](../dsl/text.md#字体设置与嵌入)。

---

## slidep inspect

将 PPT/PPTX 转成 Markdown，供理解和问答流程使用。解析过程不调用模型、不修改源文件。

```bash
slidep inspect <file> --out <path>
```

| 参数/选项 | 说明 |
|-----------|------|
| `<file>` | 本地 `.ppt` / `.pptx` 文件路径（必填） |
| `--out <path>` | 必填。指定尚不存在的 `.md` 文件，或指定新建/空目录；目录模式默认写入 `slides.md` |
| `--base-url <url>` | editor_sdk base URL（默认 `$TENCENT_DOCS_LOCAL_SERVER` 或 `http://127.0.0.1:39099`） |
| `--timeout <ms>` | HTTP 超时毫秒数（默认 120000） |

行为要点：

- 成功时 stdout 为空；调用方读取 `--out` 指定的 Markdown 文件。
- `### 结构` 只写确定的关系：图表/表格上的标注、带起止引用的连接线、源文件中的“标题 + 正文”组。
- 线、箭头、自由形状、阶段色块等无法可靠解释的结构不写成关系；无法从文件结构确认时按信息不足处理。
- `.md` 目标已存在或输出目录非空时直接报错，不会覆盖或删除已有文件；需要重新生成时换一个 `--out`。

**示例**：

```bash
slidep inspect input.pptx --out ./input-review.md
slidep inspect input.pptx --out ./input-inspect
```

---

## slidep script

对编辑器实例（或隔离磁盘副本）读取结构快照与运行本地编辑脚本（支持 `<script.js>`、`-` 标准输入与 `-e/--code` 内联）。完整流程与 API 速查见 [edit-existing.md](../../edit-existing.md)。

```bash
slidep script snapshot --file-path <path> [--from-disk] [--page-type slide|layout|master] [--pages 0,1,...] [--elements <id1,id2>] [--fields <f1,f2>] [--json | --raw]
slidep script execute <script.js | -> --file-path <path> [--from-disk] [--blob <name>=<path>]... [--save | --output-path <path> | --dry-run] [--raw]
slidep script execute -e '<js>' --file-path <path> [--from-disk] [--blob <name>=<path>]... [--save | --output-path <path> | --dry-run] [--raw]
```

`snapshot` 默认查看普通页。`--pages` 按 `--page-type` 选中的类型从 0 计数，版式按母版顺序排列。`execute` 支持重复传入 `--blob <name>=<path>` 挂载本地文件供 `Blobs.get("<name>")` 读取（`--dry-run` 不上传，用法见 [edit-existing.md](../../edit-existing.md)）。

编辑时传 `--file-path <path>`。从磁盘核对保存结果时传 `--file-path <path> --from-disk`（只读，自动释放副本，与 `--save` / `--output-path` 互斥）。`snapshot` 纯只读无状态，默认输出紧凑结构树，不写本地文件；传 `--fields f1,f2` 默认输出紧凑行文本（加 `--json` 输出归一化投影 JSON，常见无歧义字段别名自动归一）；传 `--elements id1,id2` 输出去噪归一化 JSON。`execute` 默认直接提交变更到编辑器内存并输出紧凑摘要（末行带 `Summary:` 汇总，`no-op` 不提交也不保存）；传 `--save` 提交后保存到原文件并自动从磁盘回读 `diskVerify`；传 `--output-path <新路径>` 基于磁盘原文件另存到新路径并自动回读（不改原文件和已打开的预览，路径须与 `--file-path` 不同，与 `--dry-run` / `--from-disk` 互斥）；传 `--dry-run` 仅只读试运行；需要原始完整 JSON 时传 `--raw`；`--timeout` 默认 `10000` ms，细项参数见 `slidep script --help`。
