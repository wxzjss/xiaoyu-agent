# 已有纪要美化

只换版式，不改内容：议题文字、决议表述、数据、人名照原文输出，不增删议题、不改写结论、不补责任人。
会议信息表、出席人表、决议表、待办表、签署区改由脚本按 `meta.json` 重排（内容取自原文），属版式重排。

## Step 1 提取正文

1. 输入是 `content_doc_path` 指向的 `.docx` / `.doc` 时，转成 HTML（stdout 末行是 HTML 路径）：

   ```bash
   python3 <plugin_root>/skills/format-extract-engine/run.py "<content_doc_path>" \
     --output-dir <work_dir>/stage2/intermediate/
   ```

   提取失败时有 `created_content` 就按 `layout.md` §2 自己写 `body.html`（文字照抄），转 Step 2 第 3 步；
   否则如实报错并终止。

2. 清洗成语义正文：

   ```bash
   python3 <base_root>/scripts/extract_body.py --html <上一步 HTML 路径> --dir <work_dir>
   ```

   stdout 的 `outline` 是标题与疑似标题（`p?`），`front` 是首部块，`tail` 是最后 12 块，`[n]` 是块编号。

## Step 2 定结构

1. Read `<base_root>/references/input-contract.md` §1、`<expert_root>/references/writing.md` §1、
   `<expert_root>/references/layout.md` §1–§2，判定会议类型。
2. 只看 `outline`、`front`、`tail` 决定：
   - 要删的块：文档标题、纪要编号、会议基本信息（会议名称 / 时间 / 地点 / 主持人 / 记录人逐行）、
     出席与缺席人员名单、决议事项表、待办事项表、签署区、原页眉页脚残留
     （这些内容全部转写进 `meta.json`，由脚本重新生成，不删会重影）；
   - 要改的标签：漏成段落的议题标题改 `h1`，议题内小节改 `h2`
     （脚本会把 h1–h3 整体降一级到纪要的 h2–h3，**此处按 h1 / h2 填**）；误判的 `p?` 不动。

   有要删或要改的块时，带参数重跑一次（编号不变）：

   ```bash
   python3 <base_root>/scripts/extract_body.py --html <同上> --dir <work_dir> --drop 0-9,52-60 --retag 12=h1,19=h1
   ```

3. 写 `<work_dir>/stage2/meta.json`（`layout.md` §1）：从原文的信息区、名单、决议表、待办表取
   会议名称、时间、地点、主持人、记录人、出席与缺席人员、决议条目、待办条目；
   原文没有的留空（脚本补【待填】），**不替原文补责任人和期限**。

## Step 3 构建

```bash
python3 <expert_root>/scripts/build.py --dir <work_dir> --beautify [--margin 上,右,下,左] [--body-size 12] [--line-height 1.6]
```

`--beautify` 下不重编议题号（原文的"议题一""一、"原样保留），缺决议 / 待办只报 warning 不拦；
`ok` 为 `false`（门禁的结构问题）时只改标签与 `meta.json`、不改原文，重跑一次；
仍为 `false` 时带着继续，剩余 `problems` 写进交付说明。

## 交付补充项

- 说明只调整了版式、未改动议题与决议内容；
- 原文问题逐条列出（待办缺责任人或期限、决议写"原则同意"、只有结论没有讨论要点、缺席人未记录），
  建议另行修订；
- 会议信息与名单的待填项清单；
- 一句"签署区需打印后由记录人、审核人、批准人签字确认"。
