#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""能力自检：本机有什么工具、当前工程是什么、缺什么会挡住哪一步。

零第三方依赖。只做探测，不安装、不修改任何文件。

用法:
    python3 preflight.py [工程目录] [--json out.json] [--versions]
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

# (能力名, 影响面, 候选命令, 缺失时的退路)
CAPABILITIES = [
    ("代码阅读与修改", "全部任务", [], "无需外部工具，始终可用"),
    ("版本控制与回滚", "改错可撤回", ["git"], "无 git 时先做文件备份，再改"),
    ("Node 构建", "前端 / Node 服务", ["npm", "pnpm", "yarn", "bun"], "退到静态检查，标注未构建"),
    ("Java 构建", "Spring / Android", ["mvn", "gradle"], "退到编译单文件或代码审查"),
    ("Rust 构建", "Rust 项目", ["cargo"], "退到 cargo check 不可用则仅代码级审查"),
    ("Go 构建", "Go 服务", ["go"], "退到 go vet 不可用则仅代码级审查"),
    ("Python 运行", "脚本 / 数据", ["python3", "python"], "退到静态检查与逐行核对"),
    ("容器", "依赖隔离 / 复现环境", ["docker", "podman"], "退到本机环境复现，注明环境差异"),
    ("鸿蒙工具链", "ArkTS 构建 / 真机", ["hvigorw", "ohpm", "hdc"], "仅做代码级修改与编译错误分析，不声称真机验证"),
    ("微信开发者工具", "小程序预览 / 上传", ["cli"], "只改代码，让用户在工具内预览；上传前要用户确认"),
    ("浏览器自动化", "页面交互验证", ["playwright", "chromium", "google-chrome"], "让用户提供控制台报错；不可用截图代替交互验证"),
    ("网络与换源", "依赖下载", ["curl", "wget"], "无网络工具时让用户预先装好依赖"),
]

MANIFESTS = {
    "package.json": "Node / 前端",
    "pnpm-lock.yaml": "pnpm 锁文件",
    "package-lock.json": "npm 锁文件",
    "yarn.lock": "Yarn 锁文件",
    "bun.lockb": "Bun 锁文件",
    "tsconfig.json": "TypeScript",
    "vite.config.ts": "Vite",
    "next.config.js": "Next.js",
    "nuxt.config.ts": "Nuxt",
    "pom.xml": "Maven / Java",
    "build.gradle": "Gradle / Java",
    "build.gradle.kts": "Gradle Kotlin",
    "go.mod": "Go",
    "Cargo.toml": "Rust",
    "requirements.txt": "Python 依赖",
    "pyproject.toml": "Python 项目",
    "oh-package.json5": "鸿蒙工程",
    "build-profile.json5": "鸿蒙构建配置",
    "project.config.json": "小程序工程",
    "app.json": "小程序 / 移动端",
    "Dockerfile": "容器构建",
    "docker-compose.yml": "Compose 编排",
}

WECHAT_CLI_PATHS = [
    "/Applications/wechatwebdevtools.app/Contents/MacOS/cli",
    os.path.expanduser("~/Applications/wechatwebdevtools.app/Contents/MacOS/cli"),
    r"C:\Program Files (x86)\Tencent\微信web开发者工具\cli.bat",
]


def find_wechat_cli():
    for p in WECHAT_CLI_PATHS:
        if os.path.isfile(p):
            return p
    return shutil.which("wechat-devtools")


def version_of(cmd):
    try:
        r = subprocess.run([cmd, "--version"], capture_output=True, text=True, timeout=5)
        return (r.stdout or r.stderr).strip().splitlines()[0][:40] if (r.stdout or r.stderr) else ""
    except Exception:
        return ""


def scan_project(root: Path):
    hits, depth_limit = [], 4
    for p in root.rglob("*"):
        if len(p.relative_to(root).parts) > depth_limit:
            continue
        if p.is_file() and p.name in MANIFESTS:
            if any(seg in ("node_modules", ".git", "dist", "build") for seg in p.parts):
                continue
            hits.append({"file": str(p.relative_to(root)), "kind": MANIFESTS[p.name]})
        if len(hits) >= 40:
            break
    return sorted(hits, key=lambda x: x["file"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("project", nargs="?", default=".")
    ap.add_argument("--json")
    ap.add_argument("--versions", action="store_true")
    a = ap.parse_args()

    root = Path(a.project).expanduser().resolve()
    rows, available, missing = [], [], []

    for name, impact, cands, fallback in CAPABILITIES:
        if not cands:
            rows.append({"capability": name, "status": "内置", "tool": "-",
                         "impact": impact, "fallback": fallback})
            available.append(name)
            continue
        found = None
        if name == "微信开发者工具":
            found = find_wechat_cli()
        else:
            for c in cands:
                w = shutil.which(c)
                if w:
                    found = w
                    break
        if found:
            ver = version_of(os.path.basename(found)) if a.versions else ""
            rows.append({"capability": name, "status": "可用", "tool": found + (f" ({ver})" if ver else ""),
                         "impact": impact, "fallback": "-"})
            available.append(name)
        else:
            rows.append({"capability": name, "status": "缺失", "tool": "-",
                         "impact": impact, "fallback": fallback})
            missing.append({"capability": name, "fallback": fallback})

    proj = scan_project(root) if root.is_dir() else []

    print(f"# 能力自检 · {root}\n")
    print("## 一、能力矩阵\n")
    print("| 能力 | 状态 | 工具 | 缺失时的影响与退路 |")
    print("|---|---|---|---|")
    for r in rows:
        mark = "✅" if r["status"] in ("可用", "内置") else "⛔"
        note = r["fallback"] if r["status"] == "缺失" else "—"
        print(f"| {r['capability']} | {mark} {r['status']} | `{r['tool']}` | {note} |")

    print("\n## 二、工程线索\n")
    if proj:
        print("| 文件 | 类型 |")
        print("|---|---|")
        for h in proj:
            print(f"| `{h['file']}` | {h['kind']} |")
    else:
        print("未在 4 层目录内发现常见工程清单文件。手动确认工作目录是否正确。")

    print("\n## 三、结论\n")
    if missing:
        print(f"缺失 {len(missing)} 项。按下列顺序处理，**不要跳过**：\n")
        for i, m in enumerate(missing, 1):
            print(f"{i}. **{m['capability']}** → {m['fallback']}")
        print("\n> 缺工具不等于不能用，但缺了就不许声称已验证。")
    else:
        print("本机工具齐备，可直接进入构建与运行验证。")

    if a.json:
        Path(a.json).write_text(json.dumps({
            "root": str(root), "available": available, "missing": missing,
            "capabilities": rows, "project_clues": proj,
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"\n[JSON 已写入 {a.json}]")
    return 0


if __name__ == "__main__":
    sys.exit(main())
