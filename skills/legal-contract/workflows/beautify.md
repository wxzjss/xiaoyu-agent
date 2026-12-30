# 已有合同美化

只换版式，不改内容：条款文字、编号、金额、附件照原文输出，不增删条款、不改写表述、不补【待填】以外的内容。
首部当事人信息与签署栏改由脚本按 `meta.json` 重排（内容取自原文），属于版式重排，不算改内容。

## Step 1 提取正文

1. 输入是 `content_doc_path` 指向的 `.docx` / `.doc` 时，转成 HTML（stdout 末行是 HTML 路径）：

   ```bash
   python3 <plugin_root>/skills/format-extract-engine/run.py "<content_doc_path>" \
     --output-dir <work_dir>/stage2/intermediate/
   ```

   提取失败时有 `created_content` 就按 `layout.md` §2 自己写 `body.html`（文字照抄），转 Step 2 第 3 步；否则如实报错并终止。

2. 清洗成语义正文：

   ```bash
   python3 <expert_root>/scripts/extract_body.py --html <上一步 HTML 路径> --dir <work_dir>
   ```

   stdout 的 `outline` 是全部标题和疑似标题（`p?`），`front` 是第一个条款之前的块，`tail` 是最后 12 块，每行开头 `[n]` 是块编号。

## Step 2 定结构

1. Read `<base_root>/references/input-contract.md` §1、`<expert_root>/references/writing.md` §1、
   `<expert_root>/references/layout.md` §1–§2，判定合同类型；原文是英文时 `lang: en`（再读 `layout.md` §5）。
2. 只看 `outline`、`front`、`tail` 决定：
   - 要删的块：原封面、原标题、合同编号 / 签订地点、当事人信息（写进 `meta.json`）、原目录残留、
     「以下无正文」/ IN WITNESS WHEREOF、原签署栏（脚本重新生成，避免重复）；
     **鉴于条款（"根据……经协商一致，达成如下协议" / WHEREAS … NOW, THEREFORE）不删**，留在正文里；
   - 要改的标签：漏成段落的"第X条""第X章"（英文 "1. Title" / "Clause 1" / "PART 1"）改 `h2` / `h1`；附件标题改 `h1`；误判的 `p?` 不动。
     条款是"第X条 标题"后紧跟正文写在同一段的，不改标签，保持原样。

   有要删或要改的块时，带参数重跑一次（编号不变）：

   ```bash
   python3 <expert_root>/scripts/extract_body.py --html <同上> --dir <work_dir> --drop 0-9,52-55 --retag 12=h2,40=h1
   ```

3. 写 `<work_dir>/stage2/meta.json`（`layout.md` §1）：从原文首部（及原封面）取合同名称、编号、签订地点与日期、
   项目名称、有效期限、各方称谓与身份说明、名称、证照号码、法定代表人、住所、联系方式，原文有的其他首部字段（开户行、账号等）写进 `fields`；
   取不到的留空（脚本补【待填】），不编造；`"recital": ""`（鉴于条款已在正文里）。
   原文有封面或用户要封面时按默认生成；原文没有封面且用户没要求时，`nda` 以外的类型也写 `"cover": false`，保持原样式结构。
   原封面有 Logo 时让用户提供 Logo 文件，或写 `"logo": "占位"`。

## Step 3 构建

```bash
python3 <expert_root>/scripts/build.py --dir <work_dir> --beautify [--margin 上,右,下,左] [--body-size 12] [--line-height 1.5]
```

`--beautify` 下不重新编号，条款检查与 CT 规则只报 warnings（「原文问题」），不拦截。
`ok` 为 `false`（门禁的结构问题）时按 `problems` 只改标签与 `meta.json`、不改原文，重跑一次；
仍为 `false` 时带着继续，剩余 `problems` 写进交付说明。

## 交付补充项

- 说明只调整了版式、未改动条款内容；
- 「原文问题」逐条列出（缺必备条款、大小写不一致、或裁或诉等），建议另做合同审查（本专家的审查工作流）；
- 首部待填项清单。
