# 工作流：文案诊断 / 优化

> 评估现有文案质量，输出诊断报告 + 优化版文案。

## Step 1 读原文

从 `user_query` 取待诊断文案（用户直接粘贴，或 `sources/` 里的文本）。若用户给了优化方向（如"更年轻""更短"），记下。

## Step 2 评估并写报告

Read `<expert_root>/references/writing.md`（策略参考）和 `<expert_root>/references/compliance.md`（广告法红线）。

按 AIDA 达成度 + 五维度（吸引力 / 信息传达 / 情感共鸣 / 行动驱动 / 品牌一致）评估，输出：

```
## 文案诊断报告
### 综合评分：X/10
### AIDA 达成度
- A/I/D/A 逐项 ✅/❌ + 分析
### 问题清单（按严重程度排序）
### 广告法合规检查（逐项扫 compliance.md 违禁词，✅/❌ + 命中词，命中即 🔴 致命）
### 优化版文案（≥2 个方向，每个含策略说明）
```

报告写进 `<work_dir>/stage2/report.md`。

## Step 3 优化版转 HTML

把"优化版文案"里**用户选定的方向**（或默认推荐方向）按 `compose.md` Step 2–3 出图、写正文并构建。

> 诊断报告 `report.md` 作为交付说明的附件一并交付，不单独转 docx。
