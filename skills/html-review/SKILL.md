---
name: html-review
description: HTML 质量门禁 skill。对 doc-typeset 输出的 HTML 跑确定性检测脚本（6 维度：design-token 合规性、结构完整性、排版合…
hidden: true
source: workbuddy-merge
---

# html-review Skill

检测项全为确定性规则，**直接运行脚本、解析其 JSON 输出即为 `HtmlReviewReport`**，无需读 `references/`、无 LLM 推理往返。

```bash
python3 scripts/review_html.py --html <html_path> --genre <genre>
# 用户要求页眉页脚 / 页码 / 封面时必须加（SI-09 门禁：HTML 缺 CSS @page 即不通过）
python3 scripts/review_html.py --html <html_path> --genre <genre> --require-page-furniture
# 或从 stdin 读取
cat <html_path> | python3 scripts/review_html.py --stdin --genre <genre>
```

stdout 为完整报告 JSON（含 `passed` / `score` / `dimensions` / `actionable_feedback`）。

旧基础入口chart_colors=false时命令加`--chart-colors false`，仅关闭缺色板提醒；其他语义提醒保留。新完整入口默认检查统一文体色板。

| 退出码 | 含义 | 处理 |
|---|---|---|
| `0` | 通过 | 直接输出该 HTML |
| `1` | 不通过 | 按action/fix修正一次并复检；图表table码或复检仍非法的新图按下节降普通表格，其它问题仍不通过则报错，不再次模型修正 |
| `2` | 运行错误（输入缺失 / 为空） | 视为 `review_skill_failed`，由 doc-formatter 输出当前最佳 HTML（见 doc-formatter §7） |

安全性维度为一票否决：任意触发即 `passed=false`，不受 score 影响。

> `references/` 是脚本各检测项的规则来源与说明，**仅在维护脚本时对照**，运行时不加载。

## 原生数据图表门禁

报告增加native_charts维度，与agents/references/chart_html.md一致。稳定CHART_E_*按scripts/chart_diag_codes.json给出action和fix：retry只修正一次并复检，table直接改普通表格；旧CHART_TABLE_FALLBACK兼容table。复检仍非法运行`python3 <skill_root>/scripts/fallback_chart_tables.py --html <当前HTML> --out <降表HTML> --after-retry`，仅降对应新图，保留figcaption/table/原值并追加“数据以表格形式呈现”，再作确定性检查。普通表格不触发native_charts失败；CHART_W_*只进入actionable_feedback，不影响passed。原图ref非法或重复仍是CHART_PRESERVATION_ERROR，必须停止，不能降表绕过。manifest由转换宿主验证，不放入HTML；不接受ECharts/script数值图。
