# 会议纪要起草

适用于从零起草、基于资料整理（会议录音转写、速记稿、聊天记录、议程 + 要点笔记）、保留原文补全。

## Step 1 规划

不落盘，只在思考中完成。

1. Read `<base_root>/references/input-contract.md`。§1 总是适用；由 `expand_writing` 转入时按 §2 取材；
   `expand_existing`（在用户的纪要草稿上补全）还要按 §3：原有段落原样保留，只补缺的议题与【待填】处。
2. Read `<expert_root>/references/writing.md`，定下：
   - 会议类型 `kind`（§1）：有拍板事项按 `decision`，评审验收按 `review`，周月例会按 `routine`，
     启动立项按 `kickoff`，跨部门协调按 `coordination`；判不准按 `decision`；
   - 议题清单：按会上实际讨论顺序列出，每个议题想清"谁提出了什么 → 分歧 → 处理结果"（§2）；
   - 决议与待办：哪些是会上拍板的判断（进 `resolutions`），哪些是会后要执行的动作（进 `actions`）（§3）；
   - 事实缺口：人名、部门、日期、金额、责任人哪些要留【待填】（§4）。
3. 规划时就避开反模式（§6）：不抹分歧、不写无责任人的待办、不用"原则同意"。

## Step 2 写 meta.json

按 `<expert_root>/references/layout.md` §1 写 `<work_dir>/stage2/meta.json`：

```json
{"kind": "decision", "meeting_name": "订单中心重构项目第三次专题会",
 "minutes_no": "2026年第12期", "date": "2026-11-12", "time": "14:00—16:00",
 "location": "总部 A 座 12 层会议室", "host": "张伟", "recorder": "李娜",
 "attendees": [{"name": "张伟", "dept": "技术中心", "title": "总经理", "mode": "现场"},
               {"name": "陈静", "dept": "运维部", "title": "经理", "mode": "视频"}],
 "resolutions": [{"content": "同意按双写方案推进订单库拆分，灰度先切 10% 流量",
                  "owner": "张伟", "deadline": "2026-12-15"}],
 "actions": [{"item": "输出双写方案详细设计与回滚预案", "owner": "陈静",
              "deadline": "2026-11-20", "status": "进行中"}]}
```

- `kind`、`meeting_name` 必写；
- 会议时间 / 地点 / 主持人 / 记录人、出席人、决议、待办按材料写，**取不到的留空**（脚本补【待填】），
  人名与日期不编造；
- `kind` 对应的必备块不能空：`decision` / `coordination` 要 `resolutions`，`routine` / `kickoff` 要 `actions`，
  `review` 两者都要；
- 待办的 `deadline` 写具体日期或可判定时点，不写"尽快"。

## Step 3 写议题讨论并构建

1. Read `<expert_root>/references/layout.md` §2，一次写好 `<work_dir>/stage2/body.html`：
   - **只写议题讨论**：每个议题一个 `<h2>`，标题里不写"议题一""一、"（脚本编号）；
   - 每个议题写清讨论要点（谁提出了什么 + 数据依据）、分歧、处理结果；
   - 议题内要分小节用 `<h3>`；对比类信息用 `<table>`（`<thead>` + `<tbody>`）；
   - **不写**文档标题、会议信息表、出席人表、章节编号、决议表、待办表、签署区、`<h1>`、`<style>`；
   - `writing_mode=expand_existing` 时：原文块只写 `<div data-src-block="b-NNNN"></div>` 占位
     （锚点见 `source_view.md`），不展开原文；新增内容写在占位块之间或末尾。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> [--margin 上,右,下,左] [--body-size 12] [--line-height 1.6]
   ```

   后三个参数只在用户提了对应格式要求时传（`layout.md` §4）。
3. 看 stdout：
   - `ok` 为 `true` → 按 `writing.md` §7 过一遍自查，再进入 Step 4；
   - `ok` 为 `false` → 按 `problems` 改 `body.html` / `meta.json`，重跑一次；仍为 `false` 时带着继续，
     剩余 `problems` 写进交付说明；缺议题、缺必备块、正文里写了结构化区块都在这里拦；
   - `warnings`（议题密度、期限不具体、语体）能改就顺手改，不必为它重跑第二次；
   - 有 `error` → 按提示改 `meta.json` 后重跑。

## 交付补充项

- 会议类型的判定依据；
- 议题数、出席人数、决议条数、待办条数（stdout 的 `agendas` / `attendees` / `resolutions` / `actions`）；
- 【待填】/【待核】清单：会议信息与名单待填项 + 议题讨论待填项；
- 会上未形成结论的事项（如有），提示需另行会议或请示；
- 未采纳的格式要求（`layout.md` §4）；
- 一句"签署区需打印后由记录人、审核人、批准人签字确认"。
