# -*- coding: utf-8 -*-
"""
时间 / 天气 / 位置（生活小工具）的静态哨兵（2026-12-23 1.1.10 加）。

来历：三个工具原先是小鱼自写的 Python 脚本（tools.py：get_time / get_weather / get_location），
主人要求整合进安装包，并指出位置只能看到大概 —— 想要精确位置，需要位置权限时要有弹窗。

断言：
  A. 手机端 LifeTools：get_time / get_weather / get_location 三个工具都在且有 define
  B. get_time 读系统时钟 + 时区（离线可用），可传 tz 且不认识的时区要报错
  C. get_weather 走 wttr.in 中文，city 留空=按 IP 自动认城市
  D. get_location：精确权限（FINE+COARSE）检查；没权限回调弹窗；有权限 LocationManager
     last known + 等一次实时定位 + Geocoder 反查地址 + WGS-84 说明；拿不到退回 IP 城市级并注明误差
  E. 清单声明 ACCESS_FINE_LOCATION + ACCESS_COARSE_LOCATION
  F. 弹窗接线：askLocationAccess（AlertDialog + requestPermissions + REQ_LOCATION_PERM）、
     权限回调、注册时传 this::askLocationAccess
  G. 系统提示 & ToolLoop 摘要
  H. 电脑端：src/tools-life.mjs 三个工具、features.mjs 登记 life、tools.mjs 挂 lifeTools
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parent.parent / "app/src/main"
ROOT_JAVA = APP / "java/com/xiaoyu/agent/mobile"
LIFE = ROOT_JAVA / "life/LifeTools.java"
SRC = ROOT_JAVA / "LocalChatActivity.java"
LOOP = ROOT_JAVA / "net/ToolLoop.java"
MANIFEST = APP / "AndroidManifest.xml"
DESKTOP = HERE.parent.parent.parent  # 仓库根
DESK_LIFE = DESKTOP / "src/tools-life.mjs"
DESK_FEATURES = DESKTOP / "src/features.mjs"
DESK_TOOLS = DESKTOP / "src/tools.mjs"


def strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"//[^\n]*", "", text)
    return text


def body_of(text: str, name: str) -> str:
    pattern = (r"(?m)^[ \t]*(?:(?:public|private|protected|static|final|synchronized"
               r"|abstract|native)\s+)*(?:void|boolean|int|long|float|double|String|Location|Bitmap|byte\[\]|double\[\]|[A-Z][\w.<>\[\],?]*)[ \t]+"
               + re.escape(name) + r"[ \t]*\(")
    m = re.search(pattern, text)
    if not m:
        raise SystemExit("源码里找不到方法定义 " + name)
    i = m.end() - 1
    depth = 0
    while i < len(text):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                break
        i += 1
    j = text.find("{", i)
    if j < 0:
        raise SystemExit("方法 " + name + " 没有函数体")
    depth = 0
    k = j
    while k < len(text):
        if text[k] == "{":
            depth += 1
        elif text[k] == "}":
            depth -= 1
            if depth == 0:
                return text[j + 1:k]
        k += 1
    raise SystemExit("方法 " + name + " 的大括号不配平")


life_raw = LIFE.read_text(encoding="utf-8")
life = strip_comments(life_raw)
src_raw = SRC.read_text(encoding="utf-8")
src = strip_comments(src_raw)
loop = strip_comments(LOOP.read_text(encoding="utf-8"))
manifest = MANIFEST.read_text(encoding="utf-8")
d_life = DESK_LIFE.read_text(encoding="utf-8")
d_features = DESK_FEATURES.read_text(encoding="utf-8")
d_tools = DESK_TOOLS.read_text(encoding="utf-8")
results = []


def check(tag, cond, ok_msg, bad_msg):
    results.append(bool(cond))
    print(("OK   " if cond else "FAIL ") + tag + " " + (ok_msg if cond else bad_msg))


# A. 三工具齐全
for tool in ["get_time", "get_weather", "get_location"]:
    check("A:" + tool,
          re.search(r'name\(\)\s*\{\s*return\s*"' + tool + r'"', life) and ('define("' + tool + '"') in life,
          "手机端工具 " + tool + " 在且已定义", "手机端工具 " + tool + " 缺失")

# B. get_time
tm = body_of(life_raw, "time")
check("B1", "TimeZone.getDefault" in tm and "SimpleDateFormat" in tm and "new Date()" in tm,
      "get_time 读系统时钟+时区（离线可用）", "get_time 没用系统时钟/时区")
check("B2", "认不出这个时区" in tm and "TimeZone.getTimeZone" in tm,
      "传错时区会明确报错（不默默给 GMT）", "get_time 没校验 tz 参数")

# C. get_weather
we = body_of(life_raw, "weather")
check("C1", "wttr.in" in we and "lang=zh" in we and "URLEncoder.encode(c" in we,
      "get_weather 走 wttr.in 中文并编码城市名", "get_weather 没走 wttr.in/中文")
check("C2", 'c.isEmpty() ? ""' in we and "自动判断城市" in we,
      "city 留空 = 按 IP 自动认城市", "get_weather 没处理空 city")

# D. get_location
loc = body_of(life_raw, "location")
check("D1", "ACCESS_FINE_LOCATION" in loc and "ACCESS_COARSE_LOCATION" in loc and "askLocation" in loc,
      "get_location 先查精确/粗略位置权限，没权限回调弹窗", "get_location 没做权限检查/回调")
check("D2", "再调一次 get_location" in loc,
      "没权限时明确告诉模型「授权后再调一次」", "没权限提示不完整")
check("D3", "getLastKnownLocation" in loc and "waitForFix" in loc and "isProviderEnabled" in loc,
      "有权限：last known + 必要时等一次实时定位", "get_location 没取定位")
check("D4", "Geocoder" in loc and "getFromLocation" in loc and "WGS-84" in loc,
      "反查地址 + 说明 WGS-84 坐标系", "get_location 缺反查地址或坐标系说明")
check("D5", "ipLocation()" in loc and "几十公里" in life_raw and "城市级" in life_raw,
      "定不到时退回 IP 城市级并注明误差", "get_location 没 IP 兜底或没标注估算")
wf = body_of(life_raw, "waitForFix")
check("D6", "CountDownLatch" in wf and "requestLocationUpdates" in wf and "removeUpdates" in wf
      and "latch.await(8, TimeUnit.SECONDS)" in wf,
      "实时定位最多等 8 秒，之后一定 removeUpdates", "waitForFix 没超时/没移除监听")
ip = body_of(life_raw, "ipLocation")
check("D7", "ip-api.com" in ip and "lang=zh-CN" in ip,
      "IP 兜底走 ip-api.com 中文", "ipLocation 没走 ip-api")

# E. 清单权限
check("E1", 'android.permission.ACCESS_FINE_LOCATION' in manifest
      and 'android.permission.ACCESS_COARSE_LOCATION' in manifest,
      "清单声明精确+粗略位置权限", "清单缺位置权限")

# F. 弹窗接线
ask = body_of(src_raw, "askLocationAccess")
check("F1", "AlertDialog" in ask and "requestPermissions" in ask and "REQ_LOCATION_PERM" in ask
      and "ACCESS_FINE_LOCATION" in ask,
      "askLocationAccess：先说明再弹系统授权（FINE+COARSE）", "askLocationAccess 实现不全")
check("F2", "REQ_LOCATION_PERM" in body_of(src_raw, "onRequestPermissionsResult"),
      "权限回调接住 REQ_LOCATION_PERM", "权限回调没接 REQ_LOCATION_PERM")
check("F3", "LifeTools.tools(this, this::askLocationAccess)" in src,
      "注册生活工具时传入位置授权回调", "注册 LifeTools 没传 askLocationAccess")
check("F4", "REQ_LOCATION_PERM = 4315" in src,
      "位置权限请求码独立（4315）", "REQ_LOCATION_PERM 没定义或冲突")

# G. 提示与摘要
check("G1", "生活小工具" in src and "get_location" in src and "get_weather" in src,
      "系统提示写明三个生活工具与位置权限行为", "系统提示没写生活小工具")
check("G2", "看主人在哪" in loop and "查天气" in loop and "看现在几点" in loop,
      "ToolLoop 过程行有生活工具中文摘要", "ToolLoop 摘要缺生活工具")

# H. 电脑端
for tool in ["get_time", "get_weather", "get_location"]:
    check("H:" + tool, ("name: '" + tool + "'") in d_life,
          "电脑端 tools-life.mjs 有 " + tool, "电脑端缺 " + tool)
check("H2", "id: 'life'" in d_features and "'get_time', 'get_weather', 'get_location'" in d_features,
      "features.mjs 登记 life 功能（三个工具）", "features.mjs 没登记 life")
check("H3", "import { lifeTools } from './tools-life.mjs'" in d_tools and "...lifeTools," in d_tools,
      "tools.mjs 已挂 lifeTools", "tools.mjs 没挂 lifeTools")
check("H4", "wttr.in" in d_life and "ip-api.com" in d_life and "Intl.DateTimeFormat" in d_life,
      "电脑端同样 wttr.in 天气 / ip-api 位置 / Intl 时间", "电脑端实现缺项")
check("H5", "手机版会弹窗请求位置权限" in d_life or "手机版会弹窗" in d_life,
      "电脑端明确说明米级位置要去手机端（电脑只有 IP 城市级）", "电脑端没提示精度边界")

failed = results.count(False)
print("结果: %d 过 / %d 败" % (len(results) - failed, failed))
sys.exit(1 if failed else 0)
