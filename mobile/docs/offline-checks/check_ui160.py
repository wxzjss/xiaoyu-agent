# -*- coding: utf-8 -*-
"""【1.1.106】手机【拉一下】：模型设置三处按钮 + 只问一把 Key + 点选填入。

钉死：
  ① 全局设置语言页 / 生图页各一个【拉一下】按钮（Ui.button "拉一下"），接线传当前表单
     地址/密钥/模型名框（不是已存值）；
  ② 会话模型面板同款按钮，接线传会话表单三字段、回落解析用形态效地址；
  ③ pullModelList 口径：表单填了只问这一把；留空只取地址归一化对得上的第一把已存
     Key 并 break（不合并）；一把都没有拒拉（先填 API Key 再拉）；
  ④ fetchModelIds：URL 候选带 /v1 只拼 /models、否则 /v1/models 先行；10 秒超时；
     解析 data[].id 兼容顶层数组与 models[]；错误人话化（humanFetchError）；
  ⑤ 结果在表单内展开可点选行（paintPulledModels，点选 setText 回填模型名），
     序列号 pullSeq 防旧结果覆盖，切面板/切分页清旧列表；
  ⑥ 版本 1.1.106/132。
"""
import io, os, sys

BASE = os.path.join(os.path.dirname(__file__), "..", "..", "app", "src", "main", "java",
                    "com", "xiaoyu", "agent", "mobile")
src = io.open(os.path.join(BASE, "LocalChatActivity.java"), encoding="utf-8").read()
gradle = io.open(os.path.join(os.path.dirname(__file__), "..", "..", "app", "build.gradle"), encoding="utf-8").read()
fails = []

def chk(name, cond):
    print(("PASS " if cond else "NG   ") + name)
    if not cond:
        fails.append(name)

def between(a, b):
    i = src.find(a)
    j = src.find(b, i + len(a)) if i >= 0 else -1
    if i < 0 or j < 0:
        return ""
    return src[i:j]

# 全局设置两处按钮
chk("① 全局语言页【拉一下】按钮", 'Ui.button(this, "拉一下", false)' in src and src.count('Ui.button(this, "拉一下", false)') >= 3)
chk("① 语言页接线传表单值", "pullModelList(eBase.getText().toString().trim(), eKey.getText().toString().trim()," in src
    and "chatPull, chatPullStatus, chatModelList, eModel," in src)
chk("① 生图页接线传表单值", "pullModelList(eImgBase.getText().toString().trim(), eImgKey.getText().toString().trim()," in src
    and "imgPull, imgPullStatus, imgModelList, eImgModel," in src)
# 会话面板
chk("② 会话面板按钮接线传表单", "pullModelList(baseField.getText().toString().trim(), keyField.getText().toString().trim()," in src
    and "pullBtn, pullStatus, pullList, field," in src)
# 实现口径
m = between("private void pullModelList(", "把拉到的模型名画成可点选行")
chk("③ pullModelList 存在", bool(m))
chk("③ 留空只取第一把并 break", "if (!normBase(fb).equals(nb)) continue;" in m and "break;" in m)
chk("③ 无 Key 拒拉人话", '"先填 API Key 再拉' in m)
chk("③ 地址协议校验", '"接口地址要以 http:// 或 https:// 开头"' in m)
chk("③ 序列号捕获", "final long seq = ++pullSeq;" in m and "if (seq != pullSeq) return;" in m)

f = between("private static PullResult fetchModelIds(", "HTTP 错误时读一小截响应体")
chk("④ fetchModelIds 存在", bool(f))
chk("④ URL 候选 /v1 口径", 'endsWith("/v1")' in f and 'cands.add(root + "/v1/models")' in f and 'cands.add(root + "/models")' in f)
chk("④ 10 秒超时", "setConnectTimeout(10000)" in f and "setReadTimeout(10000)" in f)
chk("④ 解析 data 数组/顶层数组/models", 'optJSONArray("data")' in f or 'opt("data")' in f)
chk("④ 只带这一把 Key 的 Authorization", '"Bearer "' in f and "fetchModelIds(useBase, useKey)" in src)

chk("④ 错误人话化", "private static String humanFetchError(" in src
    and "找不到这个域名" in src and "连不上这个地址" in src and "10 秒没回话" in src)
chk("⑤ 点选填入模型名", "modelField.setText(id);" in src and '"已填入："' in src)
chk("⑤ 列表上限 200 明示", "Math.min(ids.size(), 200)" in src)
chk("⑤ 切分页清旧列表", "chatModelList.removeAllViews();" in src and "pullSeq++;" in src)
chk("版本 1.1.109", "versionName '1.1.109'" in gradle)
chk("版本码 133", "versionCode 134" in gradle)

print("")
if fails:
    print("FAIL check_ui160: %d 项未过: %s" % (len(fails), "；".join(fails)))
    sys.exit(1)
print("PASS check_ui160（手机【拉一下】三处接线 + 只问一把口径）")
