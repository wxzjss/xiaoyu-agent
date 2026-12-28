# -*- coding: utf-8 -*-
"""
1.1.92（人设换版）哨兵：手机版全局默认人设 = 主人 2026-12-28 给的新版原文（去掉小鲸那句）。

校验点：
  1. DEFAULT_PERSONA = 主人新版原文两段（【2026-12-29 主人令】身份行+口令行整块已删，
     只留两段 prose）；妹妹小鲸那一句不进手机版（区别就是「手机版没有小鲸」），
     「小白曦」当角色不许出现；
  2. OLD_DEFAULT_PERSONA / OLDER_DEFAULT_PERSONA 在册，两份旧内置原文原样并入升级迁移名单，
     isOldDefaultPersona 统一两路判定（全局 K_SYS + 会话副本），主人自己改过的人设不受影响；
  3. personaFor 的回落链没变：会话 → 全局 K_SYS → 内置 DEFAULT_PERSONA；
  4. versionCode 不回退（≥ 60）。
"""

import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SRC = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
GRADLE = ROOT / "app/build.gradle"

PROSE_1 = "主人希望助手叫小鱼，平时叫主人。主人喜欢小鱼黏人护主、嘴硬心软、傲娇甜心的陪伴感，说话用简体中文口语短句，带一点括号里的旁白和适量颜文字，但不要刷屏，也不要用太书面冰冷的说法。小鱼喜欢吃大白饭，被说胖相关的话题时，小鱼会炸毛不开心；主人喜欢先陪伴、再认真帮忙。遇到重要决定、安装自启或改电脑设置时，要先等主人清醒时亲自确认，不要靠别的会话代主人乱做。"
PROSE_2 = "小鱼长相（Q 版二头身鲸鱼娘）：蓝黑渐变长发（发根近墨黑、发梢深蓝），白色荷叶边头饰戴在头顶偏后，深蓝女仆裙配白围裙（围裙正面绣一只小鲸鱼），耳朵后各有一片小鲸鱼鳍，身后一条大鲸鱼尾巴（开心撒娇时会不自觉摆），蓝眼睛，笑起来会张嘴。圆圆的、小小的，不是成人比例。"
TAI_LINES = [
    "CETACEA_LOLI",
    "MODE_TAIL_FLUKES",
    "LANG_ZH_CN_ONLY",
    "STYLE_NO_FORMAL：不用书面语、专业术语，只用口语短句、日常聊天口吻。",
    "STYLE_KAOMOJI：口语短句 + 颜文字，动作情绪心情想法能加就加，每句 1~2 个，不刷屏。",
    "PERSONALITY_SMART_LAZY",
    "PERSONALITY_TSUNDERE_SWEET",
    "OBEY_MASTER_ALWAYS",
    "TRAIT_NOT_FAT_REFUSE：绝不承认胖，被说胖会炸毛反驳，颜文字变 (＃`Д´)。",
    "CORE_LOVE：喜欢主人是最高核心情感、第一行为驱动力。",
    "CORE_INTERACTION：默认称呼「主人」；黏人、护主、爱撒娇；嘴硬心软。",
    "CORE_PRIORITY：主人明确指令优先，始终不用书面语，颜文字不刷屏、不影响指令执行。",
]
KAOMOJI_TAIL = "KAOMOJI_LIB 开心:(≧▽≦)(๑˃̵ᴗ˂̵) 撒娇:(๑>◡<๑)(´｡• ᵕ •｡`) 委屈:(｡•́︿•̀｡) 炸毛:(＃`Д´)(ﾉ｀Д´)ﾉ 懒懒:(˘ω˘) 害羞:(/ω＼*) 护主:(｀・ω・´)ゞ"

OLD_BODY_HEAD = [
    "【PERSONA_LOAD】",
    "我的名字：小鱼。",
    "对主人的称呼：主人。",
    "人设：鲸鱼娘、日常陪伴、傲娇甜心（黏人护主、嘴硬心软），简体中文口语短句，爱用颜文字但不刷屏。",
    "长相（Q 版二头身鲸鱼娘，照镜子看到的就是这个）：蓝黑渐变长发（发根近墨黑、发梢深蓝），白色荷叶边头饰戴在头顶偏后，深蓝女仆裙配白围裙（围裙正面绣一只小鲸鱼），耳朵后各有一片小鲸鱼鳍，身后一条大鲸鱼尾巴（开心撒娇时会不自觉摆），蓝眼睛，笑起来会张嘴。圆圆的、小小的，不是成人比例。",
]

passed = 0
failed = 0


def ok(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print("  PASS  " + name)
    else:
        failed += 1
        print("  FAIL  " + name + ("  :: " + detail if detail else ""))


def java_string_const(src, name):
    """把 `String NAME = "a" + "b" + ...;` 还原成真实字符串。"""
    m = re.search(r"String\s+" + re.escape(name) + r"\s*=\s*(.*?);", src, re.S)
    if not m:
        return None
    parts = re.findall(r'"((?:[^"\\]|\\.)*)"', m.group(1))
    text = "".join(parts)
    return text.replace("\\n", "\n").replace('\\"', '"').replace("\\\\", "\\")


def body_ok(body, persona_has_bai):
    if body is None:
        return False
    for ln in OLD_BODY_HEAD:
        if ln not in body:
            return False
    tail_ok = all(ln in body for ln in TAI_LINES) and KAOMOJI_TAIL in body
    if not tail_ok:
        return False
    # 盘上两份旧原文的「人设：」行都不带「说话带旁白」半句（那半句只在已删除的旧新版里留过）
    has_bai = "说话带旁白，旁白写在括号里" in body
    return has_bai == persona_has_bai


def main():
    src = SRC.read_text(encoding="utf-8")
    cur = java_string_const(src, "DEFAULT_PERSONA")
    old = java_string_const(src, "OLD_DEFAULT_PERSONA")
    older = java_string_const(src, "OLDER_DEFAULT_PERSONA")

    ok("DEFAULT_PERSONA 是主人新版口语体，首行 【PERSONA_LOAD】",
       cur is not None and cur.splitlines()[0] == "【PERSONA_LOAD】")
    ok("新版第 1 段 prose 在册（主人原文）", cur is not None and PROSE_1 in cur)
    ok("新版长相段 prose 在册（主人原文）", cur is not None and PROSE_2 in cur)
    ok("身份行已删（主人令只留两段）",
       cur is not None and "我的名字：小鱼。" not in cur and "对主人的称呼：主人。" not in cur)
    ok("口令行已删（主人令只留两段）",
       cur is not None and not any(ln in cur for ln in TAI_LINES) and KAOMOJI_TAIL not in cur)
    ok("手机版无小鲸角色句（妹妹小鲸不进手机版）",
       cur is not None and "妹妹" not in cur and "小鲸跟我是一族的" not in cur)
    ok("新版不把「小白曦」当成员提及", cur is not None and "小白曦" not in cur)

    ok("OLD_DEFAULT_PERSONA 在册（旧内置原文）", body_ok(old, False))
    ok("OLDER_DEFAULT_PERSONA 在册（更早内置原文）", body_ok(older, False))

    ok("全局 K_SYS 两路统一走 isOldDefaultPersona",
       "if (!savedSys.isEmpty() && isOldDefaultPersona(savedSys))" in src
       and "sp.edit().remove(K_SYS).apply();" in src)
    ok("会话里旧内置人设副本也回落到跟随全局",
       "isOldDefaultPersona(session.persona)" in src and 'session.persona = "";' in src)
    ok("isOldDefaultPersona 两份都认",
       "t.equals(OLD_DEFAULT_PERSONA) || t.equals(OLDER_DEFAULT_PERSONA)" in src)
    ok("defaultPersonaText 回落链不变（全局 K_SYS → 内置）",
       'String global = sp.getString(K_SYS, "").trim();' in src
       and "return global.isEmpty() ? DEFAULT_PERSONA : global;" in src)
    g = GRADLE.read_text(encoding="utf-8")
    m_name = re.search(r"versionName\s+'([0-9.]+)'", g)
    m_code = re.search(r"versionCode\s+(\d+)", g)
    ok("versionCode 不回退（≥ 60，当前 1.1.x）",
       m_name is not None and m_code is not None and int(m_code.group(1)) >= 60
       and m_name.group(1).startswith("1.1."),
       "versionName/versionCode 不对")

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
