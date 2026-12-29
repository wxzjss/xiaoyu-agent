# -*- coding: utf-8 -*-
"""【1.1.105】DevKit 四条取证：EACCES 口径 + 手动跑 Java 拼 rt.jar + run_command 现实 + 贴图边界。

钉死：
  ① DevKit.status：工具链可见性逐文件可读/长度 + 子进程读文件口径（主进程可读≠子进程能读、EACCES）+ 手动兜底 cp 到文件区；
  ② 手动跑 Java 配方：dalvikvm -cp rt.jar:ecj.jar（rt 拼前）+ javax.lang.model.SourceVersion 缺类说明；
  ③ ShellTools.run_command 说明：只有 /system/bin/sh、无 python3/Node/ImageMagick/ffmpeg、拼 rt.jar、EACCES 先 cp；
  ④ 贴图边界：生图重画必漂移、像素级贴图须程序直贴（status + 配方两处）；
  ⑤ 版本 1.1.105/131。
"""
import io, os, sys

BASE = os.path.join(os.path.dirname(__file__), "..", "..", "app", "src", "main", "java",
                   "com", "xiaoyu", "agent", "mobile", "self")
devkit = io.open(os.path.join(BASE, "DevKit.java"), encoding="utf-8").read()
shell = io.open(os.path.join(BASE, "ShellTools.java"), encoding="utf-8").read()
gradle = io.open(os.path.join(os.path.dirname(__file__), "..", "..", "app", "build.gradle"), encoding="utf-8").read()
fails = []

def chk(name, cond):
    print(("PASS " if cond else "NG   ") + name)
    if not cond:
        fails.append(name)

i_s = devkit.find("public static String status(Context c)")
end_s = devkit.find("建工程骨架", i_s)
body_s = devkit[i_s:end_s] if end_s > i_s else ""
chk("① status 工具链可见性逐文件", "工具链可见性" in body_s and "ASSET_FILES" in body_s)
chk("① 子进程口径+主进程可读≠子进程能读", "子进程读文件口径" in body_s and "主进程可读不等于子进程能读" in body_s)
chk("① EACCES 说明", "open failed: EACCES" in body_s)
chk("① 手动兜底 cp 到文件区", "cp 到文件区" in body_s)
chk("② 手动配方 rt 拼在 ecj 前", "/system/bin/dalvikvm -cp $DEVKIT/rt.jar:$DEVKIT/ecj.jar" in body_s)
chk("② SourceVersion 缺类说明", "javax.lang.model.SourceVersion" in body_s and "NoClassDefFoundError" in body_s)
chk("③ 文件区命令现实（无 python 等）", "python3 / Node / ImageMagick / ffmpeg 都不存在" in body_s)
chk("④ 贴图边界（status）", "像素级贴图边界" in body_s and "程序直贴" in body_s and "生图模型重画必漂移" in body_s)
chk("④ 配方贴图边界", "像素级贴图" in devkit and "别指望生图重绘" in devkit)
chk("② 配方手动跑 ecj 拼 rt", "手动跑 ecj" in devkit and "dalvikvm -cp $DEVKIT/rt.jar:$DEVKIT/ecj.jar" in devkit)
chk("① 配方 EACCES 先 cp 文件区", "**EACCES**" in devkit)
chk("③ ShellTools 说明无三件", "没有 python3/Node/ImageMagick/ffmpeg" in shell)
chk("③ ShellTools 拼 rt+EACCES", "手动跑 ecj 要拼 rt.jar" in shell and "先 cp 到文件区再用" in shell)
chk("版本 1.1.105", "versionName '1.1.105'" in gradle)
chk("版本码 131", "versionCode 131" in gradle)

print("")
if fails:
    print("FAIL check_ui159: %d 项未过: %s" % (len(fails), "；".join(fails)))
    sys.exit(1)
print("PASS check_ui159（DevKit 四条取证三层文案落地）")
