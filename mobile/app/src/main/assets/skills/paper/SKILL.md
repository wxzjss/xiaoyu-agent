---
name: paper
description: 论文生成、修改与排版：把用户 prompt、Word 模板、Word/PDF/TXT 格式规范编译为统一论文文本格式要求，再对学生稿执行内容修改、角色绑定和 W
hidden: true
source: workbuddy-merge
---

# 论文生成、修改与排版

运行前通过 `scripts/run-paper.sh` 检查 **Python 3.10+** 与 `ai_doc_paper`，并确认宿主本地 editor_sdk 可用。paper 命令统一通过该入口执行，不用系统默认 `python3` 查找包，也不需要手动 `export`。文档中其他用途的 `python3` 仍须使用已确认兼容的解释器，版本过低时替换为兼容解释器的绝对路径。模型直接调用 SDK 与本工作流脚本须使用同一宿主明确配置的 `editor_sdk_port`，鉴权时同时使用 `editor_sdk_token`，不得从用户材料中的 URL 推导服务端点。

本 skill 只有一条数据流水线：

`准备规范 → 修改内容 → 绑定并排版`

模板、规范文本和学生稿是否存在，不改变这三个任务本身。

一次只执行一个任务。开始任务时只读该任务文档及其明确要求当场读取的说明；当前任务结束前禁止提前读取后续任务文档（为省上下文）。上一任务的原始材料、推理过程和临时判断不得带入下一任务，任务之间只靠产物文件（`paper_spec.json`、`input_manifest.json`、学生副本等）传递；会话里只记 `request_id`（见下节）。


## 工作目录与路径锚点

| 变量 | 值 |
|------|-----|
| `$skill_root` | **本 SKILL.md 所在目录的绝对路径**；`references/` 与检查入口 `scripts/run-paper.sh` 挂在它下面，Python 业务脚本位于 `ai_doc_paper` wheel 内（随本 skill 的 `cli/` 分发），本目录不保留 Python 源码。任务一取实际读取的本文件所在目录，并写进句柄文件；后两个任务从文件读回，不自行推导 |
| `$workspace` | 会话上下文注入的 `Workspace Folder` / `Workspace Path` 绝对路径 |
| `$request_id` | 任务一生成，全程复用 |
| `$paper_dir` | `$workspace/output/<request_id>/paper/` 的绝对路径 |
| `$student_copy` | `$paper_dir` 下的学生稿 `.docx`；文件名固定（有学生稿：`<原文件名>_排版后.docx`；无学生稿：`论文.docx`），由任务二写入句柄文件第 3 行 |

每条要跑命令的命令块都在开头把本块用到的变量取齐，不依赖上一条命令留下的 cwd 或变量。命令统一通过 `bash "$skill_root/scripts/run-paper.sh" <子命令>` 使用专用 venv 里的 `ai_doc_paper`，无需复制 wheel 或另行安装；参数用绝对路径，无需 cd。

入口每次先检查 `$AI_DOC_PAPER_PYTHON` 是否可执行、是 Python 3.10+、能导入包，且包版本与 `$skill_root/cli/` 下 wheel 一致；任一不满足就忽略它。不可用时，按 `WORKBUDDY_CONFIG_DIR` → `CODEBUDDY_CONFIG_DIR` → `$HOME/${WORKBUDDY_DATA_FOLDER_NAME:-.workbuddy}` 确定数据目录，仅在 `ai-doc-paper/ready` 存在且已装版本与 `$skill_root/cli/` 下 wheel 版本一致时依次检查 `venv/bin/python3`、`venv/bin/python`、`venv/Scripts/python.exe`。没有就绪环境或 wheel 已升级时，入口自己用 PATH 里第一个 Python 3.10+ 在该数据目录建 `venv`，并离线安装 `$skill_root/cli/` 下的 wheel，成功后写 `ready`；这一步只由入口脚本完成，首次需要几秒，不要手动 `pip install` 或改用系统 Python 直接跑业务脚本。

只检查环境时运行 `bash "$skill_root/scripts/run-paper.sh" --check`，成功时输出选中的解释器路径。正式命令也会自动检查并在同一次调用内使用该解释器，无需依赖前一命令的 `export`。检查失败时停止当前步骤，按错误提示处理（如 PATH 中没有 Python 3.10+，请用户安装）；不要自行安装到系统 Python，也不要在 shell 配置文件中写死解释器。接口用法可通过该入口的 `--help` 或 `<子命令> --help` 查询。

本文与 references 中的命令块都是 bash 语法（含 `$(...)`、`sed -n` 读句柄文件、`/tmp` 路径）。Windows 上它们在宿主提供的 Git Bash 中执行，`run-paper.sh` 会识别 `venv/Scripts/python.exe`。若 Shell 工具实际是 PowerShell / cmd（`bash --version` 执行失败），停止并告诉用户当前环境缺少 Git Bash、暂时无法执行论文排版；不要把命令改写成 PowerShell，也不要绕过入口直接调用 Python。

```bash
request_id="<任务一生成的 request_id>"
paper_dir=$(sed -n '1p' "/tmp/paper_dir_${request_id}.txt")
skill_root=$(sed -n '2p' "/tmp/paper_dir_${request_id}.txt")
bash "$skill_root/scripts/run-paper.sh" paper-spec validate --output-dir "$paper_dir"
```

会话里只需记住 `request_id`。句柄文件 `/tmp/paper_dir_${request_id}.txt` 按行存跨任务锚点（第 1 行 `paper_dir`、第 2 行 `skill_root` 由任务一写入，第 3 行 `student_copy` 由任务二写入），入口命令块一律用 `sed -n '1p' / '2p' / '3p'` 取，不自己推导。所有中间产物和学生副本都写在 `$paper_dir`。

**句柄文件丢失时**才按固定规则重建，不要扫目录猜：`paper_dir` = `$workspace/output/<request_id>/paper`；`skill_root` = 技能列表给出的 SKILL.md 路径去掉末尾 `/SKILL.md`；`student_copy` = 按命名规则从 `input_manifest.json` 的 `student.path` 得到（`<paper_dir>/<原文件名>_排版后.docx`，没有学生稿是 `<paper_dir>/论文.docx`）。取不到 `$workspace` 或 `request_id` 时向用户确认。

## 核心产物

```text
input_manifest.json       用户材料分别是什么
template_brief.txt        模板与规范的紧凑模型阅读文件（含文本框、批注）
paper_spec.json           与学生稿无关的论文完整规范
student_restructure.md    模型修改学生文本与结构的工作面
restructure_check.txt     工作面校验结论
student_fill.md           有 copy 区域时：复制区改字工作面（填占位、删说明框、改表格格内字；含合并单元格的表是 HTML 表）
component_values.json     spec 有 values[] 时必写（任务二，写回前取齐）；实例值（封面题目等），脚本并进 student_roles
student_brief.txt         内容写回后的学生稿模型阅读面
student_content_snapshot.json  任务二写回后脚本拉取的学生稿快照（任务三排版用，模型不读）
student_roles.json        内容写回后重建骨架，排版前填写 role
student_layout.json       学生内容的分节坐标和新页坐标
role_style_map.json       执行后 role 到 Word 样式的映射
<student_copy.docx>       最终论文
apply_brief.txt           排版执行回执
```

`paper_spec.json` 是模板、规范和用户 prompt 编译后的唯一规范源，骨架见 [paper-spec.md](./references/paper-spec.md)。`template_brief.txt` 的字段契约见 [brief-format.md](./references/brief-format.md)，`student_brief.txt` 的字段在任务三文档里讲，任务三才读。

## 任务一：准备论文规范要求

读取 [prepare-spec.md](./references/prepare-spec.md)。

职责：判别用户材料、读取模板与规范、编译 `paper_spec.json`。本任务可以把学生稿路径登记进 `input_manifest.json`，但不得打开、读取学生稿。

结束条件：`paper-spec validate` 输出 `PASS`（exit 0）。后续任务不需要重新读取模板和规范。

## 任务二：修改学生稿内容

读取 [revise-content.md](./references/revise-content.md)。

职责：创建学生副本和 `student_restructure.md` 工作面，只依据 `paper_spec.json` 修改并写回；有 `values[]` 或 copy 区域时另按任务文档取值、填占位。本任务不再读取原始模板、格式规范或 `template_brief.txt`，也不读学生稿的现有格式属性和分节事实。

内部文件（`*.export.bak`、`fill_src.json`）是脚本的对照文件，模型不读不改；`*.authored` 只在写回失败时按任务文档的恢复步骤对照。

结束条件：`paper-content validate` 无 ERROR，`paper-content apply` 写回成功（exit 0；有 copy 区域时 `--fill` 也 exit 0），`student_brief.txt` 与 `student_roles.json` 骨架已重新生成。没有任何正文 / 结构变化、copy 和新页意图时可以不写回，但仍要跑 `paper-content rebuild` 生成 brief 和骨架。

## 任务三：绑定并排版学生稿

读取 [bind-and-render.md](./references/bind-and-render.md)。

职责：按最新学生 brief 填 `student_roles.json` 和 `student_layout.json`，先 `--compile-only` 检查契约，再正式跑 `paper-typeset run`，读取 `apply_brief.txt` 并交付学生副本。本任务不得重新解释原始规范，也不得再修改论文内容。

结束条件：两份 JSON 已填好、`--compile-only` 无报错且 WARN 已处理，`paper-typeset run` exit 0，学生副本已保存并生成 `apply_brief.txt`。

## 规范冻结与返工

任务一通过校验后 `paper_spec.json` 冻结。任务二、任务三已经读取学生稿，
不得再修改 spec 或回到任务一热修，否则学生当前的文字、结构和对象类型会污染论文规范。

| 发现的问题 | 处理 |
|------------|------|
| spec 缺失、解释错误或 role 的样本 / 复制区不可执行 | **不停**：把这一项在本任务内跳过（涉及的学生对象格式保持原样），其余照常做到底，产出一份登记了缺口的成品。`paper_spec.json` 一律不回改，也不得凭学生稿给 spec 新增 role。跳过哪些项、规范侧到底缺了什么依据，必须逐条写进交付说明——只保持原样而不登记，就是把问题藏起来 |
| 可见正文或结构不符合 spec | 在任务二重新导出工作面，改完重新写回并重拉 brief；旧坐标全部作废 |
| 绑定或 layout 填错，内容和 spec 都没问题 | 在任务三改好 `student_roles.json` / `student_layout.json`，先跑 `paper-typeset reset` 让学生副本回到排版前（保留已填的绑定），再重新跑 `paper-typeset run`；不跑 reset 直接重跑会被脚本拒绝 |

只有用户明确新增或更改规范要求时，才能开启独立的新任务一轮次：生成新的 `request_id`、新建 `$paper_dir`，仅依据用户要求和 requirement sources 重新编译一份 spec，学生副本从用户原稿重新复制；不在旧 spec 上热修，也不得把当前学生稿中观察到的内容当作新规范依据。
交付前发现排版后的**内容**要返工时，任务二用 `paper-content export --force-copy` 从原稿重新复制副本再来一遍，不在成品上叠加第二次排版；句柄文件在交付后才删，返工期间一直有效。交付后用户的局部改动见「交付」末段。
每次退回任务二或在任务三跑 `paper-typeset reset` 各算一次返工，累计两次仍不能解决时，交付当前能跑出的最好成品，并把卡住的点、缺的依据一并说明，不要继续猜，也不要退回半成品状态。

## 执行纪律

- 每个任务只读该任务点名的产物。
- 模型不得解压 docx 或读取 OOXML。
- **schema 和硬规则不要通过读 `ai_doc_paper` 的源码获得。** 字段怎么填只看该任务的文档；写完直接跑校验器，ERROR 就是答案——它会逐条打出允许取值和修法。
- 禁止读取 `*_content_snapshot.json`，按 `para_idx` 抽查单个字段也不行。
- 禁止在排版后做二次验收：不转图片、不截图、不重读 snapshot 或 XML、不再跑一遍校验脚本。执行结果只看脚本 exit code 和 `apply_brief.txt`。
- `paragraph_id` / `table_id` / `drawing_id` / live range 只在当前打开的编辑器实例内稳定。关档、换进程或覆盖 `.docx` 后必须重新拉取，不得沿用旧 id。
- 模型调用的顶层脚本只收路径，不收 `file_id`（脚本自己按路径解析）；参数名以各任务文档给出的命令为准，不要按同类脚本的样子推断。

## 交付

排版完成后给出 `$student_copy` 的路径，并如实说明 `apply_brief.txt` 中的成功、跳过和失败项；**跳过的项要单独列出来，并写清规范侧缺了什么依据**，不能只丢一句"部分未处理"。任务二默认只检查不改写的内容问题（字数超限等）在这里一并如实反馈。用户在任务二确认过的删除也要列出：哪些已按确认删除、哪些放在文末需用户自行处理（未套格式）、哪些按用户要求另行处理。

交付时最后固定补一句提示：如果侧边栏里看到的还是修改前的文档，是预览与后台改动没同步，成品已保存在 `$student_copy`，请关闭该文档后重新打开即可。

交付后清掉工作目录句柄：

```bash
# `<request_id>` 处填任务一的实际 uuid，不要依赖 shell 变量
rm -f "/tmp/paper_dir_<request_id>.txt"
```

用户随后提出新增段落、改字等局部调整时，这是对已交付学生副本 `$student_copy` 的原位局部编辑：转 `workbuddy-office-routing`，按它的 route 4（已有 Word 单文件编辑）走；不要当成新的论文排版任务再调用 `paper`（route 3 会命中论文，与「不重跑任务三」冲突）。转交时带上 `$student_copy` 路径和下面的套 role 规则。需要给新段落套某个 role 的格式时，看 `role_style_map.json` 的 `roles.<role>.style_name`（Word 里的样式名，模板原名），按样式套，不用 `format_blob`：

1. 样式迁入：`doc_copy_format_from` 只传 `source_file_id`（已在编辑器打开的模板文档 file_id，模板路径取自 `input_manifest.json`，没打开就先打开）和 `source_style_name`，只把该命名样式及依赖链、编号按名字迁入，不改任何段落；同名样式会被模板定义整体替换。此时不要传 `ranges` / `paragraph_id` / `paragraph_ids` / overlay。
   - `tencent_docx.Document`（route 4 在 tencent-docx 可用时走这条）：`doc.call_tool("doc_copy_format_from", source_file_id="<模板 file_id>", source_style_name="<style_name>")`，不用传 `file_id`。
   - `edsdk.py`：`python3 "$edsdk" call doc_copy_format_from --json '{"file_id":"<学生副本 file_id>","source_file_id":"<模板 file_id>","source_style_name":"<style_name>"}'`。
2. 套到新段：新段写好文字后，`tencent_docx` 用 `new.style = "<style_name>"`，`edsdk.py` 用 `doc_apply_named_style`。

这样只带样式，不带模板直排；新段外观与同 role 原有段落有差异时，交付说明里如实告诉用户。样式名为空（字符 role 的样本没挂样式）的 role 无法按此套用，同样如实说明。
