#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_ui841 —— 手机技能包种子 + 双端 priority 展示（2027-01-01）。"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SB = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/self/SkillBook.java"
SK = ROOT / "src/skills.mjs"
ASSETS = ROOT / "mobile/app/src/main/assets/skills"

_pass = 0
_fail = 0


def ok(cond, name, extra=""):
    global _pass, _fail
    if cond:
        _pass += 1; print("  [ok] " + name)
    else:
        _fail += 1; print("  [!!] " + name + ((" —— " + str(extra)[:160]) if extra else ""))


sb = SB.read_text(encoding="utf-8")
sk = SK.read_text(encoding="utf-8")
n = len(list(ASSETS.glob("*/SKILL.md"))) if ASSETS.is_dir() else 0

# 2027-01-01 删 40 份 WorkBuddy 专属技能后 269；阈值留冗余 250，守的是「技能包确实打进 assets」
ok(n >= 250, "S1 assets/skills 打进手机技能包（应 ≥250 份）", n)
ok(ASSETS.joinpath("ppt-master-pro/SKILL.md").is_file() and "priority:" in ASSETS.joinpath("ppt-master-pro/SKILL.md").read_text(encoding="utf-8"),
   "S2 优先档技能带 priority 标注进包")
ok("ensureSeeded" in sb and 'c.getAssets().list("skills")' in sb, "S3 SkillBook.ensureSeeded 从 assets 种进私有目录")
ok("if (f.isFile()) continue;" in sb, "S4 已有（含用户改过）不覆盖")
ok('meta.optString("priority"' in sb and "rank(String pr)" in sb and "〔" in sb, "S5 手机索引读 priority 并按档排序、带〔标注〕")
ok("priority: String(meta.priority" in sk and "〔' + s.priority + '〕" in sk, "S6 桌面索引读 priority 并带〔标注〕、优先排前")
ok("all.slice().sort((a, b) => _prRank(a.priority)" in sk, "S7 桌面索引优先档排最前")
print("── check_ui841：" + str(_pass) + " 过 / " + str(_fail) + " 挂 ──")
sys.exit(1 if _fail else 0)
