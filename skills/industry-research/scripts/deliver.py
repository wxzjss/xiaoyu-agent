#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""行业研究报告 Stage 3 转换交付：formatted.html → .docx，有原文脚注时补回脚注，封面背景铺满整页（不压暗）。

从 base/scripts/deliver.py 复制而来，差别只在封面：本专家封面是浅色背景 + 深色文字，
用同目录的 cover_bg.py（不压暗）处理带 data-cover-light 的封面图；公共版的 cover_bg（压暗 10%）
和 header_logo 都不走。
convert_doc.py（失败自动重跑一次）→ insert_notes.py（有 sources 时）→ cover_bg.py（含 data-cover-light 时）。
转出 docx 后不做任何校验。成功后由调用方 present_files(output_docx_path)。

用法：python3 deliver.py --dir <work_dir> --output <output_docx_path> [--sources <sources_dir>]
stdout：{"success": bool, "output_docx_path": "...", "warnings": [...], "error": "..."}
退出码：0 成功；1 失败（不得 present）
"""
import argparse
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cover_bg  # noqa: E402  本专家的不压暗版本

PLUGIN = os.path.normpath(os.path.join(HERE, "..", "..", ".."))
CONVERT = os.path.join(PLUGIN, "skills", "html-to-doc", "scripts", "convert_doc.py")
NOTES = os.path.join(PLUGIN, "scripts", "wb", "local", "expand", "insert_notes.py")


def _run(cmd):
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
    for line in reversed((proc.stdout or "").strip().splitlines()):
        try:
            return proc.returncode, json.loads(line)
        except ValueError:
            continue
    try:
        return proc.returncode, json.loads(proc.stdout)
    except ValueError:
        return proc.returncode, {"error": (proc.stderr or proc.stdout or "").strip()[-400:]}


def _issues(res):
    out = []
    for key in ("preflight", "verify"):
        sub = res.get(key)
        if isinstance(sub, dict):
            out += [str(x) for x in sub.get("issues") or []]
    return out


def _has_notes(sources):
    path = os.path.join(sources, "source_notes.json")
    if not os.path.isfile(path):
        return False
    with open(path, encoding="utf-8") as f:
        notes = json.load(f)  # {"fn-1": {kind, text}, ...}
    return bool(notes)


def main():
    ap = argparse.ArgumentParser(description="行业研究报告转换交付")
    ap.add_argument("--dir", required=True)
    ap.add_argument("--output", required=True)
    ap.add_argument("--sources", default="")
    args = ap.parse_args()

    html = os.path.join(os.path.abspath(args.dir), "stage2", "formatted.html")
    output = os.path.abspath(args.output)
    result = {"success": False, "output_docx_path": output, "warnings": []}
    if not os.path.isfile(html):
        result["error"] = "找不到 %s，先运行 build.py" % html
        print(json.dumps(result, ensure_ascii=False))
        return 1

    # 显式把工作目录作为图片信任根：sources/images、stage2/figures 等配图都在其下
    cmd = [sys.executable, CONVERT, "--html", html, "--output", output,
           "--require-page-furniture", "--no-verify",
           "--trust-root", os.path.abspath(args.dir)]
    rc, res = _run(cmd)
    if rc != 0 or not res.get("success"):
        rc, res = _run(cmd)  # 每次新建文档，重跑安全
    result["warnings"] += _issues(res)
    if rc != 0 or not res.get("success"):
        result["error"] = "转换失败（已重试一次）：%s；请检查文档服务连接" % (res.get("error") or "exit %d" % rc)
        print(json.dumps(result, ensure_ascii=False))
        return 1

    sources = os.path.abspath(args.sources) if args.sources else ""
    if sources and _has_notes(sources):
        rc, res = _run([sys.executable, NOTES, "--docx", output, "--no-verify",
                        "--source-blocks", os.path.join(sources, "source_blocks.json"),
                        "--source-notes", os.path.join(sources, "source_notes.json")])
        if rc != 0 or not res.get("success"):
            # docx 已转好，补脚注出错不影响交付
            result["warnings"].append("原文脚注补回出错：%s" % (res.get("error") or "exit %d" % rc))
        result["warnings"] += ["原文脚注未补回：%s" % e for e in res.get("errors") or []]

    with open(html, encoding="utf-8") as f:
        html_text = f.read()
    if "data-cover-light" in html_text:
        err = cover_bg.apply(output)
        if err:
            # docx 已转好，封面图保持普通插图
            result["warnings"].append("封面背景图未铺满整页：%s" % err)

    result["success"] = True
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
