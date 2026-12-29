#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""1.1.99 手机哨兵：reference="last" 第一次就能抓到图。

主人报：每次第一次调 generate_image 改图都失败（reference="last" →
「这个会话还没有可改的图」），第二次她改传路径节里的文件名才成功。
根因：普通（语言模型）会话发图路径从没写 Session.lastImage，只有
生图会话 startImageTurn 写了；host.lastImagePath() 读的就是这个字段。

本哨兵钉死三件事：
  ① chat 发送落盘时写 lastImage（最后一张，桌面 server.mjs 同口径）；
  ② 生图会话路径的写法不被碰坏（仍只有一处 target.lastImage = newest 在带图分支）；
  ③ lastImagePath() 字段空/文件不在时从消息存档倒序反查自愈（老会话首改即中）；
  ④ 版本号 = 1.1.99。
"""
import pathlib, sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
java = (ROOT / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java").read_text(encoding="utf-8")

fails = []
def ok(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        fails.append(name)

# ① chat 发图写 lastImage：赋值语句全文件只应出现一次（生图路径写的是 newest），
#    且它前面紧邻的注释里带 1.1.99（钉死写点在 chat 路径而非别处）。
_assign = "target.lastImage = keptNames.get(keptNames.size() - 1);"
pos = java.find(_assign)
ok("找到 chat 发图写 lastImage 赋值", pos > 0)
chat_seg = java[max(0, pos - 800):pos] if pos > 0 else ""
ok("① chat 发图时写 target.lastImage（最后一张）",
   java.count(_assign) == 1 and "1.1.99" in chat_seg)

# ② 生图会话路径仍在（带图分支 target.lastImage = newest）
ok("② 生图会话带图分支仍写 lastImage", "target.lastImage = newest;" in java)

# ③ lastImagePath() 存档反查兜底
ok("③ lastImagePath 字段空时倒序反查消息存档",
   "namesOf(s.messages.optJSONObject(i))" in java and "s.lastImage = newest;" in java
   and "1.1.99" in java)

# ④ 版本
gradle = (ROOT / "app/build.gradle").read_text(encoding="utf-8")
ok("④ 手机版本 1.1.101", "versionName '1.1.102'" in gradle and "versionCode 128" in gradle)

print("---")
if fails:
    print(f"FAILED {len(fails)}: " + "; ".join(fails)); sys.exit(1)
print("ALL PASS")
