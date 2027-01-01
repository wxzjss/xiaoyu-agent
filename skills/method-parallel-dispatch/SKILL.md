---
name: method-parallel-dispatch
description: 并行派活与续跑设计（借鉴 dsh-go 两点）：worktree 并行隔离 + 远程续跑不丢上下文。
when: 派多个子Agent并行改同一仓、或任务需要跨重启续跑时用。
hidden: true
priority: 借鉴
---
【运行前提】本技能为机制级借鉴条（来源见正文），不含任何上游代码。AGPL 代码一律不抄、不搬、不改名搬。

【借鉴来源：ccch1mneyyy/dsh-Go（AGPL，仅借鉴方法未含代码）；另含 stablyai/orca 两点设计借鉴（MIT，整仓不并，仅借鉴方法）。落点：派活技能说明。】

借鉴两点（≤15 行）：
1. worktree 并行：每件活一个独立 worktree/分支改，互不踩文件；合并前逐件核对产物（本仓 spawn_workers + 文件范围锁已具雏形）
2. 通知配对：派活时登记配对 id，进度/完成通知按 id 回配，不靠会话名猜哪件好了
3. 远程续跑（dsh-go）：长任务状态落盘（清单+产物路径），重启/换机后按清单续跑，不从头重做
orca 借鉴两点：worktree 并行（同上第 1 条）；通知配对（同上第 2 条）。整仓不并入。