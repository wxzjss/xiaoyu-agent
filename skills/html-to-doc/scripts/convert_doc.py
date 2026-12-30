#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""html-to-doc 一键转换：preflight → create → open → insert → save(直接落交付路径) → verify。

全流程自包含：
    调用方只需提供 HTML 与交付路径；脚本 create_doc 建新文档 → open 激活会话
    → insert_html_content → save 直接写到交付路径（产物即位，无中间拷贝）
    → verify 出门校验。成品预览由调用方在脚本返回成功后 present。

用法：
    python3 convert_doc.py --html <S2产物.html> --output <stage3/output.docx>
        [--require-page-furniture]   用户要求页眉页脚/页码/封面时必传
        [--require-toc]              强制目录结构校验（HTML 含目录块时自动启用）

输出：stdout 末行 JSON
    {"success": bool, "docx_path": str|null, "chunks": int|null,
     "preflight": {...}, "verify": {...}, "error": "[stage] msg"|null}
退出码：0 成功 / 1 失败（error 标注失败阶段 preflight / convert / verify）
失败重跑：仅 diagnostics.retryable=true 时原样重跑一次；其他失败先按原始诊断定位。
"""
import argparse
import base64
import json
import os
import re
import subprocess
import sys
import traceback
import tempfile
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
# edsdk.py 全包唯一一份，位于 <plugin_root>/scripts/wb/local/（本文件在 <plugin_root>/skills/html-to-doc/scripts/）
EDSDK_DIR = os.path.normpath(os.path.join(HERE, "..", "..", "..", "scripts", "wb", "local"))
sys.path.insert(0, EDSDK_DIR)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "..", "html-review", "scripts"))
from chart_html import adapt_chart_html, analyze_charts, chart_summary, verify_docx_charts
from chart_capabilities import tool_capabilities
from chart_diagnostics import preservation_next_action
import edsdk  # 复用端口发现（环境变量 editor_sdk_port > EXTRA_PORTS 常驻实例 > 端口扫描）与 RPC 封装

PY = sys.executable

# AIGC 隐标（docProps/custom.xml）——字段 schema 与 WorkBuddy PPT 侧定稿对齐：
# properties.AIGC 的值是 JSON 字符串（JSON.stringify 语义），不能直接传对象。
AIGC_PRODUCER_CODE = "00119111010856365494821B355"


def _set_aigc_hidden_tag(file_id):
    """在 save 前写入 AIGC 隐标（自定义文档属性）。

    - ProduceID 优先取环境变量 CODEBUDDY_CONVERSATION_REQUEST_ID（生成会话可追溯），
      缺失/空白时生成 UUID 兜底；PropagateID 与 ProduceID 同值（与 PPT 侧一致）。
    - 写入失败仅告警、不阻断转换（降级交付，与 PPT 侧语义一致）。
    返回 True/False 供结果上报。
    """
    try:
        produce_id = (os.environ.get("CODEBUDDY_CONVERSATION_REQUEST_ID") or "").strip() \
            or str(uuid.uuid4())
        metadata = {"AIGC": {
            "Label": "1",
            "ContentProducer": AIGC_PRODUCER_CODE,
            "ProduceID": produce_id,
            "ReservedCode1": "",
            "ContentPropagator": AIGC_PRODUCER_CODE,
            "PropagateID": produce_id,
            "ReservedCode2": "",
        }}
        body = edsdk.localapi_post("custom", {
            "file_id": file_id, "action": "set",
            "properties": {"AIGC": json.dumps(metadata, ensure_ascii=False)},
        })
        if not isinstance(body, dict):
            print(f"[warn] AIGC 隐标写入返回结构异常: {str(body)[:200]}",
                  file=sys.stderr, flush=True)
            return False
        # code 类型归一化：缺失/非数字/无法解析一律按失败处理，兼容字符串 "0"
        try:
            code = int(body.get("code"))
        except (TypeError, ValueError):
            code = -1
        if code != 0:
            print(f"[warn] AIGC 隐标写入返回 code={body.get('code')}: "
                  f"{body.get('message')}", file=sys.stderr, flush=True)
            return False
        return True
    except Exception as e:
        print(f"[warn] AIGC 隐标写入失败（不阻断转换）: {e}", file=sys.stderr, flush=True)
        traceback.print_exc(file=sys.stderr)
        return False


def _run_json(cmd):
    """跑子脚本，返回 (退出码, 解析到的JSON或None, stderr摘要)。"""
    r = subprocess.run(cmd, capture_output=True, text=True)
    data = None
    stdout = (r.stdout or "").strip()
    if stdout:
        try:
            data = json.loads(stdout)  # 整体 JSON（verify 为 pretty-print 多行）
        except json.JSONDecodeError:
            for line in reversed(stdout.splitlines()):  # 兜底：末行单行 JSON
                try:
                    data = json.loads(line)
                    break
                except json.JSONDecodeError:
                    continue
    return r.returncode, data, (r.stderr or "")[:300]


def _call(name, args):
    """调 MCP 工具，返回 (result_dict, content_text)。失败抛 RuntimeError。"""
    try:
        result = edsdk._rpc("tools/call", {"name": name, "arguments": args})
    except edsdk.SDKError as error:
        error.diagnostics["tool"] = name
        raise
    if not isinstance(result, dict):
        raise edsdk.SDKError(f"{name} 返回结构异常", error_type="protocol", tool=name)
    text = "\n".join(c.get("text", "") for c in edsdk._content(result, tool=name)
                     if isinstance(c.get("text"), str))
    if not edsdk._succeeded({"result": result}):
        data = edsdk._result_data({"result": result})
        message = data.get("error") or data.get("message") or text or "工具返回失败状态"
        kind = edsdk._error_type(str(message), data.get("code"), data, default="tool")
        raise edsdk.SDKError(f"{name} 失败: {message}", error_type=kind, tool=name,
                             rpc_code=data.get("rpc_code"), rpc_data=data.get("data"))
    return result, text


# MCP 工具返回无独立结构化字段（content 内只有 text），键值解析三级兜底：
# ① 整体 JSON（open_file 等返回 JSON 文本）② "key": value JSON 片段 ③ key=value 文本
_RE_KV_JSON = re.compile(r'"(file_id|file_path)"\s*:\s*"([^"]+)"')
_RE_KV_TEXT = re.compile(r'\b(file_id|file_path)=(\S+?)(?=\s|$|,)')
_RE_NUM_JSON = re.compile(r'"(?:chunks|block_count)"\s*:\s*(\d+)')

# 本地图片准入 MIME（stage / dataURI 兜底共用；!66753 语义下 dataURI 不受限）。
# 与 format-extract-engine/run.py 的 BITMAP_EXTS 口径保持一致（位图 + svg）：
# 提取端计入对账的格式（含 tiff）在这里也必须放行，否则"提取→美化→转换"链路
# 两端漂移。两个 skill 各自一份（复制优先，不跨 skill import），新增格式须两处同步。
_IMG_MIME = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp",
    ".tif": "image/tiff", ".tiff": "image/tiff",
    ".svg": "image/svg+xml",
}
# 按 <img> 标签整体处理：收集与重写同源，单/双引号 src 都识别（(?<![\w-]) 排除
# data-src 等懒加载属性）；没识别到 src 的 <img> 会计数告警，不静默
_RE_IMG_TAG = re.compile(r"<img\b[^>]*>", re.I | re.S)
_RE_SRC_ATTR = re.compile(r"""(?<![\w-])src\s*=\s*(["'])(.*?)\1""", re.I | re.S)
_URI_PREFIXES = ("data:", "http://", "https://")
# 越界图片的可见占位（不留空段：空段落收尾会触发已知的 section 末尾缺陷）
_REJECTED_IMG_MARK = '<span style="color:#999999">[图片未插入]</span>'


def _norm(path) -> str:
    """路径规范化（realpath + normcase + casefold），仅用于包含关系/深度**比较**，
    不用于读取文件（比较结果不回写到真实路径）。

    os.path.normcase 在 POSIX/macOS 恒等、realpath 也不归一大小写，而 macOS 默认文件
    系统大小写不敏感：home/临时目录的大小写变体（/PRIVATE/VAR/.../t）会与 guard
    字符串不相等而绕过过宽判定。故统一 casefold——保守取向：大小写敏感 FS 上仅大小写
    不同的两个目录极罕见，误拒的后果只是退回只信 html 目录。
    非 str / 空 / 含 NUL / 解析失败时抛 ValueError，由调用方按保守策略处理。"""
    if not isinstance(path, str) or not path or "\x00" in path:
        raise ValueError("invalid path")
    return os.path.normcase(os.path.realpath(path)).casefold()


def _is_too_broad_root(path) -> bool:
    """信任根（缺省推断值）过宽判定：宁可误拒不可误放，任何异常按"过宽"处理。

    规则（全部基于同一规范化结果比较，大小写不敏感）：
    1. 路径深度 < 3：文件系统根、/var /usr /tmp /Users /home、盘根、
       C:\\Windows 等系统目录全部落在此条
    2. 是用户主目录或其祖先、系统临时目录或其祖先：覆盖深度够但仍过宽的
       /Users/<me>、/var/folders/<xx> 等
    仅用于"推断"出来的信任根；显式 --trust-root 由调用方负责，不在此重复猜测。
    """
    try:
        p = _norm(path)
        # 深度：用平台规范的 splitdrive 去掉盘符/UNC 前缀，POSIX 下不会把 c: 目录
        # 误当盘符（splitdrive 在 POSIX 恒返回空盘符）
        rest = os.path.splitdrive(p)[1]
        if len([x for x in rest.split(os.sep) if x]) < 3:
            return True
        guards = {_norm(os.path.expanduser("~")), _norm(tempfile.gettempdir())}
    except Exception:  # noqa: BLE001 安全判定函数：expanduser 可能抛 RuntimeError/KeyError 等，任何失败一律保守拒绝
        return True
    for g in guards:
        try:
            if os.path.commonpath([p, g]) == p:  # p 是 g 本身或其祖先
                return True
        except ValueError:  # 跨盘符：与该 guard 确无包含关系，继续
            continue
        except Exception:  # noqa: BLE001 其他异常无法确认无包含关系，保守拒绝
            return True
    return False


def _derive_task_root(html_dir: str, output_path: str):
    """缺省信任根：html 目录与交付 docx 目录的共同祖先（= 本次任务目录树）。

    不依赖 stage2 等目录命名：--html 与 --output 是调用方必传的两个路径，常规
    链路（output/<rid>/stage2/*.html + output/<rid>/stage3/*.docx）自然收敛到
    output/<rid>/；过宽（根/主目录/临时目录）或距 html 目录超过 2 级时不采用，
    退回只信 html 目录。
    """
    try:
        h = os.path.realpath(html_dir)
        o = os.path.realpath(os.path.dirname(os.path.abspath(output_path)))
        anc = os.path.commonpath([h, o])
    except (ValueError, OSError):
        return None
    if _is_too_broad_root(anc):
        return None
    depth = 0 if h == anc else len(os.path.relpath(h, anc).split(os.sep))
    return anc if depth <= 2 else None


def _build_trust_roots(html_dir: str, output_path: str, explicit=None):
    """信任根优先级：显式 --trust-root > 任务根（共同祖先）> html 目录（恒包含）。
    返回 (roots, warnings)；显式根不存在或过宽时忽略并告警。"""
    roots, warnings = [os.path.realpath(html_dir)], []
    for r in explicit or []:
        rr = os.path.realpath(r)
        if not os.path.isdir(rr):
            warnings.append(f"--trust-root 目录不存在，已忽略: {r[:120]}")
        elif _is_too_broad_root(rr):
            warnings.append(f"--trust-root 过宽（根/主目录/临时目录），已忽略: {r[:120]}")
        else:
            roots.append(rr)
    derived = _derive_task_root(html_dir, output_path)
    if derived:
        roots.append(derived)
    return list(dict.fromkeys(roots)), warnings


def _in_roots(path: str, roots) -> bool:
    for root in roots:
        try:
            if os.path.commonpath([path, root]) == root:
                return True
        except ValueError:  # Windows 跨盘符
            continue
    return False


def _resolve_trusted_image_path(src: str, html_dir: str, roots=None):
    """把 src 解析为信任根内的绝对路径（相对路径按 html_dir 解析）。

    S2 产物 HTML 基于不可信源文档生成，图片 src 不可信：输入先做类型/
    空值/NUL 字符校验，路径操作全程捕获 ValueError/OSError，再用 realpath
    展开符号链接、commonpath 确认解析结果落在任一信任根内——杜绝 ../ 逃逸、
    信任根外绝对路径与符号链接跳转。合法返回绝对路径，非法/越界/路径异常
    一律返回 None（由调用方降级处理）。非本地 URI（data:/http(s)）由调用方
    先识别跳过，不进入本函数。
    """
    if not isinstance(src, str) or not src or "\x00" in src:
        return None
    try:
        base = os.path.realpath(html_dir)
        if not base or not os.path.isabs(base):
            return None
        candidate = (os.path.normpath(src) if os.path.isabs(src)
                     else os.path.normpath(os.path.join(base, src)))
        resolved = os.path.realpath(candidate)
    except (ValueError, OSError):  # NUL 路径 / realpath 异常
        return None
    return resolved if _in_roots(resolved, roots or [base]) else None


def _stage_local_images(html_text: str, html_dir: str, file_id: str, trust_roots=None):
    """insert 前把 HTML 里的本地图片 stage 进文档会话并重写 src。

    !66753 起引擎只读信任根（cache/source 会话目录）内的文件：未经处理
    的本地绝对路径图会被引擎占位+告警丢弃（静默丢图）。!66778 提供脚本
    专用端点 /localapi/doc/stage_images（MCP 不可见）：把本机图片拷进
    文档会话 images/ 并返回会话内绝对路径，insert 引用即命中信任根。

    形态分流（逐个 <img>，单/双引号 src 均识别）：
    - dataURI / http(s) URL：原样不动（引擎自身处理）
    - 本地路径（./images/x.png、images/x.png、绝对路径）：解析（realpath
      展开符号链接）后须落在 trust_roots 内（缺省 [html_dir]；调用方通过
      _build_trust_roots 扩展到任务根 / 显式 --trust-root）
      · 越界（../ 逃逸 / 信任根外绝对路径 / 链接跳转）：该图降级——换为
        可见占位、不读不 stage，warning 列明，不中断整份文档
      · 扩展名不再作准入闸门：信任根内、存在的本地图一律纳入 stage，由引擎
        决定能否渲染（emf/wmf 等也一样）
      · 文件缺失（上游提取不全）：抛错拒绝继续（!126 fail-closed 门禁）
      · 合法：批量 stage，src 重写为返回的会话路径
    - stage 不可用：端点不存在（HTTP 404 / Unknown endpoint，如 5.13 引擎未含
      !66778）是发版解耦下的预期状态，静默走兜底、仅 stats.stage_unavailable
      标记；超时/5xx/非法响应等真故障与"返回条目不全"仍记 warning。兜底：整批退化——白名单位图/svg 转 dataURI base64 内联并记 warning
      （发版解耦）；emf/wmf 等无法内联的格式（dataURI 会得到无 media 的空壳
      图位）改写为已通过信任根校验的绝对路径交引擎直读 + warning
    - 无法识别 src 形态的 <img>（无引号 src 等）：计数告警，不静默
    返回 (html, warnings, stats)，stats = {"local","staged","inlined","skipped","stage_unavailable"}。
    """
    roots = list(trust_roots) if trust_roots else [os.path.realpath(html_dir)]
    warnings = []
    collected = {}    # src → 信任根内绝对路径（按绝对路径去重只 stage 一次）
    rejected = []     # 越界 src（保序去重）
    unrecognized = [0]

    # ① 收集：S2 HTML 不可信，src 只允许解析到信任根内
    def _scan(m):
        sm = _RE_SRC_ATTR.search(m.group(0))
        if not sm:
            unrecognized[0] += 1
            return m.group(0)
        src = sm.group(2)
        if not src.strip() or src.strip().lower().startswith(_URI_PREFIXES):
            return m.group(0)
        if src in collected or src in rejected:
            return m.group(0)
        abs_path = _resolve_trusted_image_path(src, html_dir, roots)
        if abs_path is None:
            rejected.append(src)
        else:
            collected[src] = abs_path
        return m.group(0)

    _RE_IMG_TAG.sub(_scan, html_text)
    if unrecognized[0]:
        warnings.append(f"{unrecognized[0]} 个 <img> 未识别 src（无引号/缺失），未做图片预备，"
                        f"可能被引擎丢弃")
    if rejected:
        shown = "; ".join(s[:80] for s in rejected[:3])
        warnings.append(f"{len(rejected)} 张本地图片 src 越出信任根，已替换为占位、不读取"
                        f"（需放行请用 --trust-root 指定产物根）: {shown}")

    # ② 缺失 fail-closed（!126 对账门禁）。扩展名不再作为准入闸门：信任根内、
    # 确实存在的本地图一律纳入 stage，由引擎决定能否渲染；扩展名白名单（_IMG_MIME）
    # 只决定"stage 不可用时能否 dataURI 内联"（见 ④）
    missing = [src for src, path in collected.items() if not os.path.isfile(path)]
    if missing:
        raise RuntimeError(f"本地图片缺失（上游提取不全或路径错误），拒绝继续: {missing[:3]}")

    mapping, staged_map, inlined_paths, unique_paths = {}, {}, set(), []
    stage_unavailable = False  # 引擎无 stage_images 端点（预期的发版解耦状态，非故障）
    if collected:
        # ③ 批量 stage（单文件上限 64MB，批量大文件放宽超时；按绝对路径去重）
        # 提交前复验信任根：收窄收集（①）与提交之间的 TOCTOU 窗口；
        # 引擎侧按最终文件对象/句柄授权（不按传入字符串）属引擎待办
        for src, path in collected.items():
            if not _in_roots(os.path.realpath(path), roots):
                raise RuntimeError(f"本地图片提交 stage 前越出信任根（拒绝继续）: {src[:120]}")
        unique_paths = list(dict.fromkeys(collected.values()))
        resp = edsdk.localapi_post("doc/stage_images",
                                   {"file_id": file_id, "paths": unique_paths},
                                   timeout=120)
        if resp.get("code") == 0:
            for entry in (resp.get("data") or {}).get("staged") or []:
                source, path = entry.get("source"), entry.get("path")
                if isinstance(source, str) and isinstance(path, str):
                    staged_map[source] = path
            if set(staged_map) != set(unique_paths):
                warnings.append(f"stage_images 返回条目不全或路径不匹配（{len(staged_map)}/{len(unique_paths)}），"
                                f"整批退化 dataURI 内联")
                staged_map = {}
        else:
            msg = str(resp.get("message"))
            if re.search(r"HTTP(?: Error)? 404\b", msg) or "Unknown endpoint" in msg:
                # 引擎无该端点（如 5.13 release 分支未含 !66778）：发版解耦下的预期
                # 状态，不是故障——走 dataURI 兜底，不进用户可见 warnings（避免误导）
                stage_unavailable = True
            else:
                # 超时 / 引擎 5xx / 非法响应等真故障：仍如实告警
                warnings.append(f"stage_images 调用失败（{msg[:120]}），"
                                f"本地图片退化 dataURI 内联")

        # ④ 生成 src 重写映射：stage 成功用会话路径，否则 dataURI 兜底。
        # 兜底只内联白名单格式；emf/wmf 等不能内联（实测 dataURI 会得到无 media 的空壳
        # 图位），改为把 src 重写为**已通过信任根校验的绝对路径**交引擎直读（stage 不可用
        # 说明引擎无信任根机制，本地绝对路径可读；有信任根的引擎必有 stage，不会到这里）
        # + 明确 warning——不删图、不留占位，也不放行未校验的原始 src
        direct_path = []
        for src, abs_path in collected.items():
            if staged_map:
                mapping[src] = staged_map[abs_path]
                continue
            mime = _IMG_MIME.get(os.path.splitext(abs_path)[1].lower())
            # 读取/交付前复验信任根 + O_NOFOLLOW 句柄级打开：收窄收集（①）与读取
            # 之间的 TOCTOU 窗口——最终组件为符号链接时 ELOOP 拒绝；父目录
            # 逐级 openat 的完整方案属引擎侧加固（另列待办）
            if not _in_roots(os.path.realpath(abs_path), roots):
                raise RuntimeError(
                    f"本地图片读取前越出信任根（拒绝继续）: {src[:120]}")
            if mime is None:
                mapping[src] = abs_path
                direct_path.append(src)
                continue
            try:
                img_fd = os.open(abs_path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
            except OSError as e:
                raise RuntimeError(f"读取图片失败（丢图拒绝继续）: {abs_path}: {e}")
            with os.fdopen(img_fd, "rb") as img_file:
                data = img_file.read()
            mapping[src] = f"data:{mime};base64," + base64.b64encode(data).decode("ascii")
            inlined_paths.add(abs_path)
        if direct_path:
            shown = "; ".join(s[:80] for s in direct_path[:3])
            warnings.append(f"{len(direct_path)} 张本地图片格式无法 dataURI 内联，已改用已校验绝对路径"
                            f"交引擎直读（引擎不支持该格式时以引擎告警为准）: {shown}")

    # ⑤ 全量重写（同一 src 多处引用一并替换；越界图整标签换占位）
    if mapping or rejected:
        def _rewrite(m):
            tag = m.group(0)
            sm = _RE_SRC_ATTR.search(tag)
            if not sm:
                return tag
            src = sm.group(2)
            if src in rejected:
                return _REJECTED_IMG_MARK
            if src in mapping:
                q = sm.group(1)
                return tag[:sm.start()] + f"src={q}{mapping[src]}{q}" + tag[sm.end():]
            return tag

        html_text = _RE_IMG_TAG.sub(_rewrite, html_text)
    stats = {"local": len(unique_paths), "staged": len(staged_map),
             "inlined": len(inlined_paths), "skipped": len(rejected),
             "stage_unavailable": stage_unavailable}
    return html_text, warnings, stats


def _parse_tool_kv(text: str) -> dict:
    """从工具返回文本提取 file_id / file_path（JSON 优先，等号文本兜底）。"""
    try:
        obj = json.loads(text)
        if isinstance(obj, dict):
            return {k: str(v) for k, v in obj.items()
                    if k in ("file_id", "file_path") and v is not None}
    except json.JSONDecodeError:
        pass
    kv = dict(_RE_KV_JSON.findall(text))
    kv.update(_RE_KV_TEXT.findall(text))
    return kv


def main():
    ap = argparse.ArgumentParser(description="html-to-doc 一键转换（预检→转换→校验）")
    ap.add_argument("--html", required=True, help="S2 产出的单个完整 HTML 文件")
    ap.add_argument("--output", required=True, help="交付 .docx 绝对路径（output_docx_path）")
    ap.add_argument("--no-preflight", action="store_true",
                    help="跳过 preflight 门禁（快通道；工作流默认使用，排查问题时去掉）")
    ap.add_argument("--no-verify", action="store_true",
                    help="跳过 verify 出门校验（快通道；工作流默认使用，排查问题时去掉）")
    ap.add_argument("--require-page-furniture", action="store_true",
                    help="用户要求页眉页脚/页码/封面时必传（透传 preflight_check）")
    ap.add_argument("--require-toc", action="store_true",
                    help="强制目录结构校验；HTML 含目录块时自动启用（透传 verify_output）")
    ap.add_argument("--chart-manifest-id", help="宿主导出返回的私有原图manifest句柄，不接受自编JSON")
    ap.add_argument("--chart-source-file-id", help="与manifest绑定且仍打开的源文档file_id")
    ap.add_argument('--chart-source-chart-count', type=int, help='源导出实际图表实例数，仅作本地核验元数据')
    ap.add_argument("--trust-root", action="append", default=[],
                    help="本地图片可读取的目录（可重复）。缺省取 --html 与 --output 目录的共同祖先"
                         "（常规链路即 output/<request_id>/）；图片在其外时显式传入产物根")
    a = ap.parse_args()
    # 相对路径按「调用方 cwd」规范化为绝对路径：若把相对路径原样传给引擎，
    # 引擎会按其自身工作目录解析（launchd 服务的 cwd），导致 save 落错位置而失败
    # （实测 2026-09-23）。--html 同理规范化，保证子进程（preflight/verify）口径一致。
    a.output = os.path.abspath(a.output)
    a.html = os.path.abspath(a.html)

    result = {"success": False, "docx_path": None, "chunks": None,
              "preflight": None, "verify": None, "charts": None, "aigc_tag": None, "error": None,
              "failed_docx_path": None, "warnings": [], 'charts_summary': [],
              "diagnostics": None, "validation": {"preflight": "not_run", "verify": "not_run"}}

    def fail(stage, err):
        diagnostics = getattr(err, "diagnostics", None)
        result["diagnostics"] = {"stage": stage, "error_type": stage if stage != "convert" else "conversion",
                                 "message": str(err), "retryable": False,
                                 **(diagnostics if isinstance(diagnostics, dict) else {})}
        if stage in result["validation"]:
            result["validation"][stage] = "failed"
        if stage in ('charts', 'verify') and result['docx_path']:
            saved_path = result['docx_path']
            result['docx_path'] = None
            stem, extension = os.path.splitext(saved_path)
            failed_path = stem + '.failed' + extension
            if os.path.exists(failed_path):
                failed_path = stem + '.failed-' + uuid.uuid4().hex[:8] + extension
            try:
                os.replace(saved_path, failed_path)
                result['failed_docx_path'] = failed_path
            except OSError as error:
                result['failed_docx_path'] = saved_path
                result['warnings'].append('失败文件隔离改名失败，不得交付: ' + str(error)[:200])
        if stage == 'convert' and result['diagnostics'].get('tool') == 'save_file' and os.path.isfile(a.output):
            result['failed_docx_path'] = a.output
            result['warnings'].append('保存未确认成功；目标可能是本次产物或既有文件，不移动也不得交付')
        result["error"] = f"[{stage}] {str(err)[:300]}"
        next_action = preservation_next_action(str(err))
        if next_action:
            result['next_action'] = next_action
        print(json.dumps(result, ensure_ascii=False), flush=True)
        sys.exit(1)

    # ① preflight：S2 产物硬门禁（--no-preflight 跳过：快通道）。
    # 页面要素强制预检（代码级，与 doc-converter.md §6 纪律 10 配套）：
    # --require-page-furniture 时忽略 --no-preflight——@page 缺失必须硬失败，
    # 不依赖调用方自觉，堵死门禁真空
    if a.require_page_furniture and a.no_preflight:
        print("[warn] --require-page-furniture 场景强制启用 preflight，忽略 --no-preflight",
              file=sys.stderr)
        a.no_preflight = False
    if not a.no_preflight:
        cmd = [PY, os.path.join(HERE, "preflight_check.py"), "--html", a.html]
        if a.require_page_furniture:
            cmd.append("--require-page-furniture")
        rc, data, err = _run_json(cmd)
        result["preflight"] = data if isinstance(data, dict) else (err or f"exit {rc}")
        if rc != 0 or not isinstance(data, dict) or data.get("passed") is not True:
            issues = data.get("issues") if isinstance(data, dict) else None
            fail("preflight", issues or err or f"预检未确认通过（exit {rc}）")
        result["validation"]["preflight"] = "passed"
    else:
        result["validation"]["preflight"] = "skipped"

    # ② create → open → insert → save 直接到交付路径（产物即位，无中间拷贝）
    try:
        with open(a.html, encoding="utf-8") as source:
            html_text = source.read()
    except (OSError, UnicodeDecodeError) as e:
        fail("convert", f"读取 HTML 失败: {e}")

    try:
        charts = analyze_charts(html_text, chart_colors=False)
    except Exception as error:
        fail('charts', 'HTML解析或校验失败: ' + str(error))
    result["charts"] = chart_summary(charts)
    if charts["errors"]:
        fail("charts", charts["errors"])
    if charts["preserved_count"] and not (a.chart_manifest_id and a.chart_source_file_id):
        fail("charts", "既有图表需要宿主chart_manifest_id和仍打开的chart_source_file_id；不得丢弃原图或伪造scope")
    if bool(a.chart_manifest_id) != bool(a.chart_source_file_id) or (a.chart_manifest_id and not charts["preserved_count"]):
        fail("charts", "原图manifest和source必须成对传入，且HTML必须保留完整原图引用集合")
    if a.chart_source_chart_count is not None and (not charts['preserved_count'] or a.chart_source_chart_count < charts['preserved_count']):
        fail('charts', '源实际图表数必须与原图引用上下文一并提供，且不少于引用数')
    for warning in charts["warnings"]:
        print(json.dumps(warning, ensure_ascii=False), file=sys.stderr)

    create_fid = None
    live_id = None
    preserved_verified = False
    preserved_chart_count = 0
    chart_colors_supported = False
    try:
        if charts["chart_count"] or charts["preserved_count"]:
            listed = edsdk._rpc("tools/list", {})
            available = {t.get("name"): t for t in listed.get("tools", [])} if isinstance(listed, dict) else {}
            if "doc_insert_html_content" not in available:
                raise RuntimeError("[CHART-CAPABILITY] 当前引擎缺少HTML导入入口")
            capabilities = tool_capabilities(available['doc_insert_html_content'])
            chart_colors_supported = capabilities['chart_colors']
            if charts['preserved_count'] and not capabilities['native_chart_html']:
                raise RuntimeError('[CHART-CAPABILITY] 当前引擎或调用入口不支持已有图表完整保留')
            if charts["preserved_count"]:
                props = available.get("doc_insert_html_content", {}).get("inputSchema", {}).get("properties", {})
                if not {"chart_manifest_id", "chart_source_file_id"} <= set(props):
                    raise RuntimeError("[CHART-CAPABILITY] 当前引擎未提供完整原图manifest/资源复制能力")
            html_text, compatibility_warnings = adapt_chart_html(html_text, capabilities)
            result['warnings'].extend(compatibility_warnings)
            charts = analyze_charts(html_text, chart_colors=capabilities['chart_colors'])
            result['charts'] = chart_summary(charts)
            result['chart_colors'] = capabilities['chart_colors']
        # create 建新文档（引擎落在 uploads，返回会话 id 与实际路径——
        # 交付由下面 save 直接写到 output，uploads 里的创建副本无需关心）
        r_create, t_create = _call("create_doc", {"file_path": a.output})
        # 解析对齐 SKILL §2.1 契约：create_doc 的 file_id/file_path 在 JSON-RPC
        # result 的顶层字段（自写 driver 必须取顶层，不在 content[0].text 里）；
        # content 文本解析仅作引擎旧输出形态的兜底
        kv = {k: str(r_create[k]) for k in ("file_id", "file_path")
              if r_create.get(k) is not None}
        if not kv.get("file_id"):
            kv = _parse_tool_kv(t_create)
        create_fid = kv.get("file_id")
        if not create_fid:
            raise RuntimeError(f"create_doc 未返回 file_id: {t_create[:200]}")
        created_path = kv.get("file_path")
        # 显式激活编辑会话并等待导入完成，并改用 open 返回的编辑器 file_id（路径形式）——
        # create 自动 open 的会话闲置数十秒会被引擎回收（实测 2026-09-17），open(wait)
        # 幂等激活防竞态（open 同样顶层优先、文本兜底）
        r_open, t_open = _call("open_file", {"file_path": created_path, "wait": True})
        live_id = (r_open.get("file_id") or
                   _parse_tool_kv(t_open).get("file_id") or create_fid)
        # !66753 后引擎只读信任根内文件：本地图片先经 !66778 的
        # /localapi/doc/stage_images 拷进文档会话再 insert；旧 SDK 无端点
        # 时退化 dataURI 内联（发版解耦，失败不静默）
        trust_roots, root_warnings = _build_trust_roots(
            os.path.dirname(a.html), a.output, a.trust_root)
        result["warnings"].extend(root_warnings)
        html_text, img_warnings, img_stats = _stage_local_images(
            html_text, os.path.dirname(a.html), live_id, trust_roots)
        result["warnings"].extend(img_warnings)
        result["images"] = img_stats
        insert_args = {"file_id": live_id, "idx": 0, "html_text": html_text}
        if charts["preserved_count"]:
            insert_args.update(chart_manifest_id=a.chart_manifest_id, chart_source_file_id=a.chart_source_file_id)
        r_insert, text = _call("doc_insert_html_content", insert_args)
        feedback = r_insert.get('structuredContent', {})
        if not isinstance(feedback, dict):
            feedback = {}
        try:
            parsed = json.loads(text)
            if isinstance(parsed, dict):
                feedback = {**parsed, **feedback}
        except ValueError:
            pass
        feedback = {**feedback, **{key: r_insert[key] for key in ('chart_count', 'chart_count_known', 'preserved_chart_count', 'warnings') if key in r_insert}}
        engine_warnings = feedback.get('warnings') or []
        result['warnings'].extend(engine_warnings if isinstance(engine_warnings, list) else [engine_warnings])
        if charts["preserved_count"]:
            count = feedback.get('preserved_chart_count')
            preserved_verified = (type(count) is int and count >= charts['preserved_count']
                                  and (a.chart_source_chart_count is None or count == a.chart_source_chart_count))
            if not preserved_verified:
                raise RuntimeError("[CHART-PRESERVE] 宿主未确认完整原图和资源保留，拒绝保存")
            preserved_chart_count = count
        if charts['valid_count'] or charts['preserved_count']:
            if 'chart_count_known' in feedback and (type(feedback['chart_count_known']) is not bool or feedback['chart_count_known'] is False):
                raise RuntimeError('[CHART-OUTPUT] 导入图表计数未知，无法核验')
            if 'chart_count' in feedback:
                count = feedback['chart_count']
                if type(count) is not int or count != charts['valid_count'] + preserved_chart_count:
                    raise RuntimeError('[CHART-OUTPUT] 导入图表数与HTML不符: ' + json.dumps(engine_warnings, ensure_ascii=False))
        m = _RE_NUM_JSON.search(text)
        if m:
            result["chunks"] = int(m.group(1))
        # AIGC 隐标：insert 之后、save 之前写入（随 save 落盘），失败不阻断
        result["aigc_tag"] = _set_aigc_hidden_tag(live_id)
        # save 直接写到交付路径——产物即位
        out_dir = os.path.dirname(os.path.abspath(a.output))
        os.makedirs(out_dir, exist_ok=True)
        _call("save_file", {"file_id": live_id, "file_path": a.output})
        result["docx_path"] = a.output
    except Exception as e:
        fail("convert", e)
    finally:
        # close 失败仅告警不抛出：主流程已完成（save 已落盘）或已走 fail() 退出路径，
        # 此处异常不应掩盖主结果/主错误。
        # force=true：save 是"另存为"语义，交付路径已落盘，源会话（uploads 中间
        # 副本）仍为脏——不带 force 的 close 必然报 unsaved changes 失败，残留
        # 会话会锁住交付文件（Word 打开只读，实测 2026-10-19）并偶发后续转换
        # file is occupied。丢弃脏的中间副本无损失。
        for fid in (create_fid, live_id):
            if fid:
                try:
                    _call("close_file", {"file_id": fid, "force": True})
                except Exception as e:
                    print(f"[warn] close_file({fid}, force) 失败（不影响产物，会话由引擎闲置回收）: {e}",
                          file=sys.stderr, flush=True)

    # 图表是强制交付契约，--no-verify只跳过通用段落/目录检查。
    chart_output = verify_docx_charts(a.output, charts, preserved_verified, preserved_chart_count)
    result["charts"]["output"] = chart_output
    result['charts_summary'] = chart_output['charts_summary']
    if not chart_output["passed"]:
        fail("charts", chart_output["issues"])

    # ③ verify：出门校验（对交付文件；--no-verify 跳过：快通道）
    if not a.no_verify:
        from verify_output import toc_contract
        require_toc = a.require_toc or bool(toc_contract(html_text))
        if preserved_verified:
            # 私有宿主确认只在本进程传递，不提供可自行声称成功的CLI开关。
            from types import SimpleNamespace
            import verify_output
            try:
                data = verify_output.check(SimpleNamespace(html=a.html, docx=a.output,
                    require_toc=require_toc, preserved_charts_verified=True,
                    preserved_chart_count=preserved_chart_count, chart_colors=chart_colors_supported))
                rc, err = (0 if data["passed"] else 1), ""
            except (Exception, SystemExit) as error:
                fail("verify", error)
        else:
            cmd = [PY, os.path.join(HERE, "verify_output.py"),
                   "--html", a.html, "--docx", a.output,
                   '--chart-colors', 'true' if chart_colors_supported else 'false']
            if require_toc:
                cmd.append("--require-toc")
            with tempfile.TemporaryDirectory(prefix='chart-verify-') as verification_dir:
                effective_path = os.path.join(verification_dir, 'effective.html')
                with open(effective_path, 'w', encoding='utf-8') as effective:
                    effective.write(html_text)
                cmd[cmd.index('--html') + 1] = effective_path
                rc, data, err = _run_json(cmd)
        result["verify"] = data if isinstance(data, dict) else (err or f"exit {rc}")
        if rc != 0 or not isinstance(data, dict) or data.get("passed") is not True:
            issues = data.get("issues") if isinstance(data, dict) else None
            fail("verify", issues or err or f"输出校验未确认通过（exit {rc}）")
        result["validation"]["verify"] = "passed"
    else:
        result["validation"]["verify"] = "skipped"

    result["success"] = True
    print(json.dumps(result, ensure_ascii=False), flush=True)
    sys.exit(0)


if __name__ == "__main__":
    main()
