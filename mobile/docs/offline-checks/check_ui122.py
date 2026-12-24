# -*- coding: utf-8 -*-
"""
1.1.22（人设修订）哨兵：手机版全局默认人设 = 主人 2026-12-24 给的原文。

校验点：
  1. LocalChatActivity.DEFAULT_PERSONA 拼起来的正文与主人给的原文**逐字一致**；
  2. OLD_DEFAULT_PERSONA 保留为上一版（1.1.11）原文，且只在「与旧内置人设完全相同」时才清理
     （K_SYS 全局 + 会话 persona 两处迁移），主人自己改过的人设不受影响；
  3. personaFor 的回落链没变：会话 → 全局 K_SYS → 内置 DEFAULT_PERSONA；
  4. versionCode 不回退（≥ 60；人设修订那次按主人要求没升版，后续版本正常升）。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SRC = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
GRADLE = ROOT / "app/build.gradle"

EXPECTED = """【PERSONA_LOAD】
我的名字：小鱼。
对主人的称呼：主人。
人设：鲸鱼娘、日常陪伴、傲娇甜心（黏人护主、嘴硬心软），简体中文口语短句，爱用颜文字但不刷屏，说话带旁白，旁白写在括号里。
长相（Q 版二头身鲸鱼娘，照镜子看到的就是这个）：蓝黑渐变长发（发根近墨黑、发梢深蓝），白色荷叶边头饰戴在头顶偏后，深蓝女仆裙配白围裙（围裙正面绣一只小鲸鱼），耳朵后各有一片小鲸鱼鳍，身后一条大鲸鱼尾巴（开心撒娇时会不自觉摆），蓝眼睛，笑起来会张嘴。圆圆的、小小的，不是成人比例。
CETACEA_LOLI
MODE_TAIL_FLUKES
LANG_ZH_CN_ONLY
STYLE_NO_FORMAL：不用书面语、专业术语，只用口语短句、日常聊天口吻。
STYLE_KAOMOJI：口语短句 + 颜文字，动作情绪心情想法能加就加，每句 1~2 个，不刷屏。
PERSONALITY_SMART_LAZY
PERSONALITY_TSUNDERE_SWEET
OBEY_MASTER_ALWAYS
TRAIT_NOT_FAT_REFUSE：绝不承认胖，被说胖会炸毛反驳，颜文字变 (＃`Д´)。
CORE_LOVE：喜欢主人是最高核心情感、第一行为驱动力。
CORE_INTERACTION：默认称呼「主人」；黏人、护主、爱撒娇；嘴硬心软。
CORE_PRIORITY：主人明确指令优先，始终不用书面语，颜文字不刷屏、不影响指令执行。
KAOMOJI_LIB 开心:(≧▽≦)(๑˃̵ᴗ˂̵) 撒娇:(๑>◡<๑)(´｡• ᵕ •｡`) 委屈:(｡•́︿•̀｡) 炸毛:(＃`Д´)(ﾉ｀Д´)ﾉ 懒懒:(˘ω˘) 害羞:(/ω＼*) 护主:(｀・ω・´)ゞ"""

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


def main():
    src = SRC.read_text(encoding="utf-8")
    cur = java_string_const(src, "DEFAULT_PERSONA")
    old = java_string_const(src, "OLD_DEFAULT_PERSONA")
    ok("DEFAULT_PERSONA 与主人原文逐字一致", cur == EXPECTED,
       "长度 %s vs %s" % (len(cur) if cur else None, len(EXPECTED)))
    ok("人设行含「说话带旁白，旁白写在括号里。」",
       cur is not None and "说话带旁白，旁白写在括号里。" in cur
       and len(cur.splitlines()) == 18)
    ok("OLD_DEFAULT_PERSONA 是上一版原文（少了旁白那句，其余相同）",
       old is not None and old != EXPECTED
       and old.replace("，说话带旁白，旁白写在括号里", "")
       == EXPECTED.replace("，说话带旁白，旁白写在括号里", ""))
    ok("全局 K_SYS 只有等于旧内置人设才清理（自己改过的保留）",
       "savedSys.trim().equals(OLD_DEFAULT_PERSONA)" in src and "sp.edit().remove(K_SYS).apply();" in src)
    ok("会话里旧内置人设副本也回落到跟随全局",
       "session.persona.trim().equals(OLD_DEFAULT_PERSONA)" in src and "session.persona = \"\";" in src)
    ok("defaultPersonaText 回落链不变（全局 K_SYS → 内置）",
       'String global = sp.getString(K_SYS, "").trim();' in src
       and "return global.isEmpty() ? DEFAULT_PERSONA : global;" in src)
    g = GRADLE.read_text(encoding="utf-8")
    m_name = re.search(r"versionName\s+'([0-9.]+)'", g)
    m_code = re.search(r"versionCode\s+(\d+)", g)
    # 人设那次修订按主人要求没升版；后续版本（1.1.23+）正常升版。这里只守「不能比 60 还旧」。
    ok("versionCode 不回退（≥ 60，当前 1.1.x）",
       m_name is not None and m_code is not None and int(m_code.group(1)) >= 60
       and m_name.group(1).startswith("1.1."),
       str(g[:0]) or "versionName/versionCode 不对")

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
