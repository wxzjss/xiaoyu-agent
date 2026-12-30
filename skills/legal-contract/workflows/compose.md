# 合同起草

适用于从零起草、基于资料起草（条款清单、报价单、谈判纪要、旧版合同作参考）、保留原文补全。三者步骤相同，只是取材不同。

## Step 1 规划

不落盘，只在思考中完成。

1. Read `<base_root>/references/input-contract.md`。§1 总是适用；由 `expand_writing` 转入时按 §2 取材；
   `expand_existing`（在用户的合同草稿上补全）还要按 §3：原有条款文字原样保留，只补缺的条款与【待填】处。
2. Read `<expert_root>/references/writing.md`，定下：
   - 合同类型 `type`（§1）与立场 `stance`（§3）；
   - 语言：用户要英文合同、或资料 / 参考合同是英文时 `lang: en`，按 §8 写；否则中文；
   - 条款清单：按 §4 的推荐顺序列出每一条的标题，必备条款一条不少；用户给的商业条件逐项落到具体条款；
   - 每条要写到的要素（§5）；需要表格的条款（Read `tables.md`）；需要附件的内容（清单、技术要求、SLA）；
   - 事实缺口：哪些当事人信息、金额、日期要留【待填】（§7）；哪些商业条件按惯例取中立值。
3. Read `<expert_root>/references/compliance.md` §3，确认本类型涉及的强制性规定（劳动合同的试用期、违约金、
   竞业限制、争议解决；租赁期限；定金比例；免责条款），规划时就避开。

## Step 2 写 meta.json

按 `<expert_root>/references/layout.md` §1 写 `<work_dir>/stage2/meta.json`：

- `type`、`title` 必写；`labor` 写 `term_months`；英文合同写 `lang: "en"` 和 `currency`；
- `parties` 按用户给的信息写，不知道的字段**留空**（脚本补【待填】/ [●]），不编造；自然人当事人写 `"kind": "person"`；
- 合同编号、签订地点 / 日期、项目名称 `project`、有效期限 `term` 用户没给就不写（封面留空线手填）；
- 封面：默认 `nda` 无、其他有，用户明确要 / 不要时写 `cover`；用户要 Logo 时写 `logo`（给了文件写绝对路径，没给写 `"占位"`），不生成 Logo；
- 鉴于条款一般用默认，用户交代了合作背景时写进 `purpose` 或 `recital`。

## Step 3 写正文并构建

1. Read `<expert_root>/references/layout.md` §2（英文合同再读 §5），一次写好 `<work_dir>/stage2/body.html`：
   - 每条一个 `<h2>`（不写"第X条" / "1."），被别的条款引用的 `<h2>` 加 `id`，引用处写 `<span data-ref="…"></span>`；
   - 英文合同每款一个 `<p class="sub">`（不写 1.1），被引用的款也可以加 `id`；
   - 金额写 `<span data-amount="…"></span>`；金额不知道时写【待填】/ [●]，不用 `data-amount`；
   - 附件写 `<h1 class="annex">`，放在最后；
   - 封面、标题、当事人、「（以下无正文）」/ IN WITNESS WHEREOF、签署栏**不写**，脚本生成。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> [--margin 上,右,下,左] [--body-size 12] [--line-height 1.5]
   ```

   后三个参数只在用户提了对应格式要求时传（`layout.md` §4）。
3. 看 stdout：
   - `ok` 为 `true` → 进入 Step 4；
   - `ok` 为 `false` → 按 `problems` 改 `body.html` / `meta.json`，重跑一次；仍为 `false` 时带着继续，剩余 `problems` 写进交付说明；
     CT-01（缺必备条款）补写该条款，不要靠改标题蒙混关键词；
   - `warnings` 里的 CT-20 以后（表述规范）能改就顺手改，不必为它重跑第二次；
   - 有 `error` → 按提示改 `meta.json` 后重跑。

## 交付补充项

- 合同类型、立场、条款数与附件数；
- 【待填】清单：首部待填项 + 正文待填项（warnings 里的「首部待填」「[CT-27]」）；封面留空项（warnings 里的「封面留空」，签约时手填）；
- 用了 Logo 占位图时：在 Word 里右键图片 →「更改图片」换成公司 Logo；
- 按惯例取值的商业条件（付款比例、违约金比例与上限、验收期限、争议解决方式），请用户确认；
- 签署前建议由法务或执业律师审核。
