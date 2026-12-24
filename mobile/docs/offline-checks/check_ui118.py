# -*- coding: utf-8 -*-
"""
1.1.19 哨兵：手机端 DevKit（设备内真编 APK）——静态接线 + 真跑签名器。

真正跑得动的那部分（不用真机也能验）：
  - 用 javac 编译 ApkSigner.java（纯 Java、零 android.* 依赖）
  - 拿一份已对齐的未签名 APK 夹具（fixtures/devkit-demo-unsigned.apk）
  - 调 ApkSigner.signV2 签名，再用 Android SDK 的 apksigner verify 校验
  - 校验通过后还要 zipalign -c 复核对齐没被签名破坏
静态部分（源码哨兵）：DevKit 挂进了注册表、systemContext 讲了能力、
  assets/devkit 四件套在、jniLibs 有 aapt2/zipalign、工具名齐全、配方落盘。

apksigner/zipalign 路径从环境变量 ANDROID_HOME 推（默认 D:/AndroidSdk），
找不到就跳过「真跑」那几项并明确打印 SKIP（不算通过）。
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SRC_DIR = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = SRC_DIR / "LocalChatActivity.java"
DEVKIT = SRC_DIR / "self/DevKit.java"
SIGNER = SRC_DIR / "self/ApkSigner.java"
ASSETS = ROOT / "app/src/main/assets/devkit"
JNI = ROOT / "app/src/main/jniLibs/arm64-v8a"
FIXTURE = HERE / "fixtures/devkit-demo-unsigned.apk"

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


def text(p):
    return p.read_text(encoding="utf-8")


def strip_comments(t):
    t = re.sub(r"/\*.*?\*/", "", t, flags=re.S)
    t = re.sub(r"//[^\n]*", "", t)
    return t


def body_of(src, name):
    m = re.search(r"\b" + re.escape(name) + r"\s*\(", src)
    if not m:
        return ""
    i = src.index("{", m.end()) if "{" in src[m.end():m.end() + 400] else -1
    if i < 0:
        return ""
    depth = 0
    j = i
    while j < len(src):
        if src[j] == "{":
            depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0:
                return src[i:j + 1]
        j += 1
    return src[i:]


def main():
    print("== 一、静态接线 ==")
    act = strip_comments(text(SRC))
    dk = strip_comments(text(DEVKIT))
    sg = strip_comments(text(SIGNER))

    ok("buildRegistry 挂上 DevKit.tools", "DevKit.tools(this)" in act)
    ok("startTurn 有 devCap 能力说明", "devCap" in act and "devkit_build_apk" in act)
    ok("onCreate 播种配方 seedRecipe", "DevKit.seedRecipe(this)" in act)

    ok("DevKit 四个工具名都在", all(n in dk for n in
        ("devkit_status", "devkit_new_project", "devkit_build_apk", "devkit_install_apk")))
    ok("DevKit 用 ProcessBuilder 跑子进程（不走 Runtime.exec）",
       "new ProcessBuilder" in dk and "Runtime.getRuntime" not in dk)
    ok("dalvikvm 跑 jar 且回退 app_process",
       "/system/bin/dalvikvm" in dk and "/system/bin/app_process" in dk)
    ok("aapt2 compile / link 参数齐全",
       '"compile"' in dk and '"link"' in dk and "--manifest" in dk and "--java" in dk)
    ok("ecj 主类正确", "org.eclipse.jdt.internal.compiler.batch.Main" in dk)
    ok("d8 主类正确", "com.android.tools.r8.D8" in dk)
    ok("zipalign 调用带 -f -p 4", re.search(r'"-f",\s*"-p",\s*"4"', dk, re.S) is not None)
    ok("resources.arsc 用 STORED 不压缩", 'ne.setMethod(ZipEntry.STORED)' in dk)
    ok("nativeLibraryDir 取 libaapt2.so/libzipalign.so",
       'getApplicationInfo().nativeLibraryDir' in dk and 'lib" + name + ".so"' in dk)
    ok("构建后清临时目录", "deleteTree(tmp)" in dk)
    ok("工程名/包名白名单", "safeName" in dk and "safePackage" in dk and "safeApkName" in dk)

    ok("ApkSigner 纯 Java（不 import android）",
       "import android" not in sg and "package com.xiaoyu.agent.mobile.self;" in sg)
    ok("ApkSigner 签 v2（0x7109871a / 0x0103 / APK Sig Block 42）",
       "0x7109871a" in sg and "0x0103" in sg and "APK Sig Block 42" in sg)
    ok("ApkSigner 分块摘要 1MB", "1024 * 1024" in sg and "0xa5" in sg and "0x5a" in sg)
    ok("ApkSigner 有 loadPrivateKey/loadCert/signV2",
       "loadPrivateKey" in sg and "loadCert" in sg and "public static void signV2" in sg)

    print("== 二、资产 ==")
    for n in ("android.jar", "ecj.jar", "d8.jar", "debug.key.der", "debug.cert.der"):
        f = ASSETS / n
        ok("assets/devkit/" + n + " 在", f.is_file() and f.stat().st_size > 100)
    for n in ("libaapt2.so", "libzipalign.so"):
        f = JNI / n
        ok("jniLibs/arm64-v8a/" + n + " 在", f.is_file() and f.stat().st_size > 100000)
    if (JNI / "libaapt2.so").is_file():
        head = (JNI / "libaapt2.so").read_bytes()[:20]
        ok("libaapt2.so 是 arm64 ELF（ELF64/183）", head[:4] == b"\x7fELF" and head[4] == 2 and head[18] == 183)
    if (JNI / "libzipalign.so").is_file():
        head = (JNI / "libzipalign.so").read_bytes()[:20]
        ok("libzipalign.so 是 arm64 ELF", head[:4] == b"\x7fELF" and head[18] == 183)
    rec = text(DEVKIT)
    ok("配方技能 ID 为 devkit-build-apk 且写进 SkillBook", 'RECIPE_DIR = "devkit-build-apk"' in rec and "SkillBook.save" in rec)
    manifest = text(ROOT / "app/src/main/AndroidManifest.xml")
    ok("Manifest 里 extractNativeLibs=true（否则 .so 不被解到 nativeLibraryDir，aapt2 exec 不了）",
       'android:extractNativeLibs="true"' in manifest)

    # dex 化的工具 jar：classes.dex 要在，且 ecj 的语法表 .rsc 资源不能丢
    import zipfile
    zj = zipfile.ZipFile(ASSETS / "ecj.jar")
    names = zj.namelist()
    ok("ecj.jar 含 classes.dex（dex 化，供 dalvikvm 跑）", "classes.dex" in names)
    ok("ecj.jar 保留 89 个 .rsc 语法表资源（丢了会 Unknown source file 解析失败）",
       sum(1 for n in names if n.endswith(".rsc")) >= 80, str(sum(1 for n in names if n.endswith(".rsc"))))
    zd = zipfile.ZipFile(ASSETS / "d8.jar")
    dn = zd.namelist()
    ok("d8.jar 含 classes.dex", "classes.dex" in dn)
    ok("d8.jar 保留 new_api_database.ser 资源", any(n.endswith("new_api_database.ser") for n in dn))
    # 用 dexdump 验证 classes.dex 确实是合法 dex
    dexdump = Path(os.environ.get("ANDROID_HOME", "D:/AndroidSdk")) / "build-tools/34.0.0" / ("dexdump.exe" if os.name == "nt" else "dexdump")
    if dexdump.is_file():
        for jar in (ASSETS / "ecj.jar", ASSETS / "d8.jar"):
            with zipfile.ZipFile(jar) as z:
                raw = z.read("classes.dex")
            ok(jar.name + " 的 classes.dex 魔数是 dex（035/037 都算合法）",
               raw[:8] in (b"dex\n035\x00", b"dex\n037\x00"), repr(raw[:8]))
        tmpd = Path(tempfile.mkdtemp(prefix="dkdex"))
        try:
            with zipfile.ZipFile(ASSETS / "ecj.jar") as z:
                (tmpd / "e.dex").write_bytes(z.read("classes.dex"))
            d = subprocess.run([str(dexdump), "-f", str(tmpd / "e.dex")], capture_output=True, text=True)
            ok("dexdump 能读出 ecj 的 classes.dex（确认真的是 dex）",
               d.returncode == 0 and "DEX file header" in ((d.stdout or "") + (d.stderr or "")) and "DEX version" in ((d.stdout or "") + (d.stderr or "")),
               ((d.stdout or "") + (d.stderr or ""))[:200])
        finally:
            shutil.rmtree(tmpd, ignore_errors=True)
    else:
        print("  SKIP  找不到 dexdump，跳过 dex 魔数校验")

    print("== 三、真跑 ApkSigner（javac + apksigner verify） ==")
    java_home = os.environ.get("JAVA_HOME", r"D:/jdk21/jdk-21.0.12.1+1")
    javac = Path(java_home) / "bin/javac.exe" if os.name == "nt" else Path(java_home) / "bin/javac"
    if not javac.is_file():
        javac = Path(java_home) / "bin/javac"
    java = javac.with_name("java.exe" if os.name == "nt" else "java")
    bt = Path(os.environ.get("ANDROID_HOME", "D:/AndroidSdk")) / "build-tools/34.0.0"
    apksigner = bt / ("apksigner.bat" if os.name == "nt" else "apksigner")
    zipalign = bt / ("zipalign.exe" if os.name == "nt" else "zipalign")

    if not (javac.is_file() and java.is_file()):
        ok("能找到 javac/java 以真跑签名器", False, str(javac))
    elif not (apksigner.is_file() and zipalign.is_file()):
        ok("能找到 Android SDK 的 apksigner / zipalign", False, str(bt))
    elif not FIXTURE.is_file():
        ok("夹具 fixtures/devkit-demo-unsigned.apk 在", False, str(FIXTURE))
    else:
        tmp = Path(tempfile.mkdtemp(prefix="dkchk"))
        try:
            test_src = tmp / "TestSign.java"
            test_src.write_text(
                "import com.xiaoyu.agent.mobile.self.ApkSigner;\n"
                "import java.io.File;\n"
                "import java.security.PrivateKey;\n"
                "import java.security.cert.X509Certificate;\n"
                "public class TestSign {\n"
                "  public static void main(String[] a) throws Exception {\n"
                "    PrivateKey k = ApkSigner.loadPrivateKey(new File(a[0]));\n"
                "    X509Certificate c = ApkSigner.loadCert(new File(a[1]));\n"
                "    ApkSigner.signV2(new File(a[2]), new File(a[3]), k, c, 24);\n"
                "  }\n"
                "}\n", encoding="utf-8")
            cls = tmp / "cls"
            cls.mkdir()
            r = subprocess.run([str(javac), "-encoding", "UTF-8", "-d", str(cls),
                                str(SIGNER), str(test_src)],
                               capture_output=True, text=True)
            ok("ApkSigner.java 用 javac 编译通过", r.returncode == 0, (r.stderr or "")[-400:])
            if r.returncode == 0:
                signed = tmp / "signed.apk"
                r2 = subprocess.run([str(java), "-cp", str(cls), "TestSign",
                                     str(ASSETS / "debug.key.der"),
                                     str(ASSETS / "debug.cert.der"),
                                     str(FIXTURE), str(signed)],
                                    capture_output=True, text=True)
                ok("签名器真跑退出码 0 且产出文件", r2.returncode == 0 and signed.is_file(),
                   (r2.stderr or "")[-400:])
                if signed.is_file():
                    v = subprocess.run([str(apksigner), "verify", "--verbose", "--min-sdk-version", "24",
                                        str(signed)], capture_output=True, text=True)
                    out = (v.stdout or "") + (v.stderr or "")
                    ok("apksigner verify 通过（Verifies）", v.returncode == 0 and "Verifies" in out, out[-500:])
                    ok("验证用的是 v2 方案", "APK Signature Scheme v2): true" in out, out[-500:])
                    c1 = subprocess.run([str(apksigner), "verify", "--print-certs", str(signed)],
                                        capture_output=True, text=True)
                    ok("签名证书是内置自签调试证书（CN=Xiaoyu DevKit Debug）",
                       "CN=Xiaoyu DevKit Debug" in ((c1.stdout or "") + (c1.stderr or "")))
                    z = subprocess.run([str(zipalign), "-c", "-p", "4", str(signed)],
                                       capture_output=True, text=True)
                    ok("签名后 zipalign -c -p 4 对齐仍成立", z.returncode == 0, (z.stdout or "")[-300:])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
