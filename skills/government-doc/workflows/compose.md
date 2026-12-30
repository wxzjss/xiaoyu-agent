# 公文起草

适用于从零起草、基于资料起草（会议精神、上级来文、调研材料、条款清单）、保留原文补全。三者步骤相同，只是取材不同。

## Step 1 规划

不落盘，只在思考中完成。

1. Read `<base_root>/references/input-contract.md`。§1 总是适用；由 `expand_writing` 转入时按 §2 取材；
   `expand_existing`（在用户的公文草稿上补全）还要按 §3：原有段落原样保留，只补缺的事项与【待填】处。
2. Read `<expert_root>/references/writing.md`，定下：
   - 文种 `doc_kind`（§1）与行文方向 `direction`：看给谁（上级 / 下级 / 同级 / 公众）、要对方做什么
     （知悉 / 执行 / 批准 / 答复）；判不准按 `通知`（下行文中结构最通用）；
   - 标题：发文机关名称 + 事由 + 文种，以文种结尾（§2）；
   - 事项清单：按"依据 → 事项 → 要求"三段骨架（§3）列出每一层的主旨，一文一事；
   - 事实缺口：发文字号、签发人、机关名称、金额、时限、政策文号哪些要留【待填】/【待核】（§4）。
3. 确认收束语（§1 末列）与语体红线（§5），规划时就避开反模式（§6）。

## Step 2 写 meta.json

按 `<expert_root>/references/layout.md` §1 写 `<work_dir>/stage2/meta.json`：

```json
{"doc_kind": "通知", "title": "××市人民政府办公室关于加强政务数据共享工作的通知",
 "issuer": "××市人民政府办公室", "doc_number": "××府办发〔2026〕12号",
 "recipient": "各区人民政府，市政府各部门", "sign_org": "××市人民政府办公室",
 "sign_date": "2026-11-13", "attachments": ["政务数据共享重点任务分工表"],
 "copy_to": "市委办公室", "print_org": "××市人民政府办公室秘书处", "print_date": "2026-11-14"}
```

- `doc_kind`、`title` 必写；`direction` 不写按文种默认；
- `issuer` / `doc_number` / `signer` / `recipient` / `sign_org` / `sign_date` 按用户给的信息写，
  **不知道的留空**（脚本补【待填】），不自拟文号与人名；
- `notice` 文种（公告 / 通告 / 公报）不写 `recipient`；`请示` 的 `recipient` 只写一个机关；
- 有附件时 `attachments` 写题名数组；需要版记时写 `copy_to` / `print_org` / `print_date`；
- 要标份号、密级、紧急程度时写 `serial_no` / `secrecy` / `urgency`，用户没提就不写。

## Step 3 写正文并构建

1. Read `<expert_root>/references/layout.md` §2，一次写好 `<work_dir>/stage2/body.html`：
   - 只写正文：第一段依据，中间分层写事项，最后一段收束语；
   - 第一层用 `<h2>`、第二层 `<h3>`、第三层 `<h4>`，**标题里不写"一、""（一）""1."**（脚本编号）；
     第四层"（1）"写在 `<p>` 段首；
   - 每一层标题下先写一段正文再进下一层；
   - 数据表用 `<table>` + `<thead>` + `<tbody>`；附件内容写在 `<h1 class="annex">题名</h1>` 之后；
   - **不写**版头、标题、主送机关、附件说明、落款、抄送、印发、`<hr>`、`<style>`（脚本生成）；
   - `writing_mode=expand_existing` 时：原文块只写 `<div data-src-block="b-NNNN"></div>` 占位
     （锚点见 `source_view.md`），不展开原文；新增内容写在占位块之间或末尾。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> [--margin 上,右,下,左] [--body-size 16] [--line-height 1.75]
   ```

   后三个参数只在用户提了对应格式要求时传（`layout.md` §4）。
3. 看 stdout：
   - `ok` 为 `true` → 按 `writing.md` §7 过一遍自查，再进入 Step 4；
   - `ok` 为 `false` → 按 `problems` 改 `body.html` / `meta.json`，重跑一次；仍为 `false` 时带着继续，
     剩余 `problems` 写进交付说明；标题缺文种、请示多主送、正文里写了版头要素都在这里拦；
   - `warnings`（收束语、语体、文号写法、【待填】）能改就顺手改，不必为它重跑第二次；
   - 有 `error` → 按提示改 `meta.json` 后重跑。

## 交付补充项

- 文种与行文方向的判定依据；
- 层次结构（`levels` 字段：第一 / 二 / 三层各几节）与附件数；
- 【待填】/【待核】清单：版头 / 落款待填项（warnings 里的「版头 / 落款待填」）+ 正文待填项；
- 印章提醒：成文日期处的印章需打印后人工加盖；
- 未采纳的格式要求（`layout.md` §4）；
- 一句"发文字号、签发人与机关名称请按本单位实际填写后再行文"。
