---
name: method-learn-harness
description: 四步自适应教学法（借鉴 learnharness）：Measure→Plan→Teach→Practice 的学习闭环。
when: 主人要学一个新东西、需要被带着学且要验真懂时用。
hidden: true
priority: 优先
---
【运行前提】本技能为机制级借鉴条（来源见正文），不含任何上游代码。AGPL 代码一律不抄、不搬、不改名搬。

【借鉴来源：amosblomqvist/learnharness（AGPL，仅借鉴方法未含代码）。落点：本学习技能（新建）。】

四步法（≤15 行）：
1. Measure 先测：出 3-5 道诊断题摸当前水平，不许跳过直接讲
2. Plan 定路径：按依赖图排先后（先修哪块地基、再上哪层）
3. Teach 逐级教：一次只上一个新概念，配一个最小例子
4. Practice 练验：立即出练习题验真懂；错了回第 2 步补地基，不许硬往后讲
闭环口径：测→计划→教→练→再测，未过先修地基。

【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
