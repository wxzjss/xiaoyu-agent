#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""edsdk.py —— 本地 editor_sdk MCP 服务的轻封装（直连 POST /mcp，Agent 会话通过 IPC 判定权限、审批及登记备份）。

    python3 edsdk.py list [doc|sheet|slide|common]   # 列工具（名 + 一句话描述）
    python3 edsdk.py schema <工具名>                  # 查单个工具参数（★调用前必做）
    python3 edsdk.py call <工具名> [k=v ...] [--json '{...}'] [--json-file args.json]

未设置 editor_sdk_port 时，从 39099 起依次探测 10 个端口（39099-39108）；
设置后只使用指定端口。若服务启用鉴权，设 editor_sdk_token。
"""

import argparse
import json
import os
import re
import socket
import sys
import urllib.error
import urllib.request

DEFAULT_PORT = 39099
PORT_SCAN_COUNT = 10
DISCOVERY_TIMEOUT = 2
CONFIGURED_PORT = os.environ.get("editor_sdk_port", "").strip()
TOKEN = os.environ.get("editor_sdk_token", "")
CATEGORIES = ("doc", "sheet", "slide")
_ENDPOINT = None

# 本地直连，绕开环境里的 http_proxy/HTTP_PROXY/all_proxy 等代理设置（等价于 curl --noproxy）。
# 否则即便目标是 127.0.0.1，请求也可能被公司代理拦截，导致连接超时。
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _emit_error(msg, *, rpc_code=None):
    """失败信息必须落在 stdout（多数 Agent 只采集 stdout）；stderr 仅作镜像。"""
    payload = {"ok": False, "exit_code": 1, "error": msg}
    if rpc_code is not None:
        payload["rpc_code"] = rpc_code
    human = f"error: {msg}"
    machine = json.dumps(payload, ensure_ascii=False)
    print(human, flush=True)
    print(machine, flush=True)
    print(human, file=sys.stderr, flush=True)
    print(machine, file=sys.stderr, flush=True)
    sys.exit(1)


def _die(msg, rpc_code=None):
    _emit_error(msg, rpc_code=rpc_code)


def _endpoint(port):
    return f"http://127.0.0.1:{port}/mcp"


def _request(endpoint, method, params=None, timeout=30):
    data = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method,
                       "params": params or {}}).encode("utf-8")
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"
    req = urllib.request.Request(endpoint, data=data, headers=headers, method="POST")
    with _OPENER.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _discover_endpoint():
    """按端口顺序探测 editor_sdk，并缓存首个有效的 JSON-RPC 端点。"""
    global _ENDPOINT
    if _ENDPOINT:
        return _ENDPOINT
    if CONFIGURED_PORT:
        _ENDPOINT = _endpoint(CONFIGURED_PORT)
        return _ENDPOINT

    last_port = DEFAULT_PORT + PORT_SCAN_COUNT - 1
    for port in range(DEFAULT_PORT, DEFAULT_PORT + PORT_SCAN_COUNT):
        endpoint = _endpoint(port)
        try:
            obj = _request(endpoint, "tools/list", timeout=DISCOVERY_TIMEOUT)
        except urllib.error.HTTPError as e:
            if e.code == 401:
                _die("401 未授权：请设置环境变量 editor_sdk_token")
            continue
        except (urllib.error.URLError, ConnectionError, TimeoutError,
                UnicodeDecodeError, json.JSONDecodeError):
            continue
        result = obj.get("result") if isinstance(obj, dict) else None
        if (isinstance(obj, dict) and obj.get("jsonrpc") == "2.0"
                and isinstance(result, dict)
                and isinstance(result.get("tools"), list)):
            _ENDPOINT = endpoint
            return _ENDPOINT

    _die(f"连接失败（已依次探测端口 {DEFAULT_PORT}-{last_port}，"
         "editor_sdk 是否已运行？）")


def _ipc_request(address, action, **fields):
    capability = os.environ.get("CODEBUDDY_DOCUMENT_TOKEN")
    if not capability:
        raise OSError("缺少文档备份 IPC 凭证")
    message = json.dumps({"command": "DocumentBackup", "capability": capability,
                          "action": action, **fields}).encode("utf-8") + b"\n"

    def exchange(stream):
        remaining = memoryview(message)
        while remaining:
            written = stream.write(remaining)
            if not written:
                raise OSError("文档 IPC 写入中断")
            remaining = remaining[written:]
        response = stream.readline(1024 * 1024 + 1)
        if not response.endswith(b"\n") or len(response) > 1024 * 1024:
            raise OSError("文档 IPC 响应不完整或超过 1 MiB")
        result = json.loads(response.decode("utf-8"))
        if result.get("ok") is not True:
            raise OSError(result.get("error") or "文档备份 IPC 请求失败")
        return result

    if os.name == "nt":
        with open(address, "r+b", buffering=0) as pipe:
            return exchange(pipe)
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
        client.settimeout(180)
        client.connect(address)
        with client.makefile("rwb", buffering=0) as stream:
            return exchange(stream)


def _result_data(response):
    result = response.get("result") or {}
    if result.get("structuredContent") is not None:
        return result["structuredContent"]
    for item in result.get("content") or []:
        if item.get("type") == "text":
            try:
                return json.loads(item.get("text", ""))
            except json.JSONDecodeError:
                pass
    return {}


def _succeeded(response):
    data = _result_data(response)
    return (not response.get("error") and not (response.get("result") or {}).get("isError")
            and (not isinstance(data, dict) or (data.get("success") is not False and data.get("code", 0) == 0)))


def _document_resource_path(value):
    from urllib.parse import urlsplit
    from urllib.request import url2pathname
    if not isinstance(value, str) or not value:
        raise OSError("文档读取资源必须是明确的路径")
    parsed = urlsplit(value)
    if parsed.scheme == "data":
        return None
    if (parsed.scheme in ("http", "https") and parsed.hostname in ("127.0.0.1", "localhost")
            and parsed.path.startswith(("/localapi/resources/", "/resources/"))
            and ".." not in parsed.path.split("/")):
        return None
    if parsed.scheme in ("http", "https"):
        raise OSError("远程图片尚未接入文档资源权限判定")
    if parsed.scheme == "file":
        if parsed.netloc not in ("", "localhost"):
            raise OSError("不支持远程 file URL")
        value = url2pathname(parsed.path)
    if value.startswith(("/localapi/resources/", "/resources/")) and ".." not in value.split("/"):
        return None
    value = os.path.expanduser(value)
    if not os.path.isabs(value):
        raise OSError("文档读取资源需要绝对路径")
    return os.path.realpath(value)


def _is_edit_document_tool(name):
    document_tool = re.match(r"^(doc|sheet|slide|mind)_", name)
    return bool(
        document_tool
        and not re.match(r"^(doc|sheet|slide|mind)_(get|list|read|search|render|export)(_|$)", name)
        and name not in ("doc_find", "doc_resolve_document_structure", "doc_python_get_model",
                         "doc_python_export", "doc_convert_to_html", "sheet_audit_formula_consistency",
                         "sheet_calculate_formulas", "sheet_calculate_single_formula")
    )


def _authorize_document_inputs(name, args, authorize_path, authorize_id, authorize_edit_id=None, depth=0):
    if depth > 8:
        raise OSError("文档批处理嵌套超过限制")
    image_fields = {
        "sheet_insert_image": ("image", "image_id", "content"),
        "sheet_insert_float_image": ("image",), "sheet_update_float_image": ("image",),
        "doc_insert_image": ("image_path", "content"),
        "doc_replace_image": ("new_image_path", "new_content"),
        "slide_add_image": ("image", "image_path", "image_url"),
        "slide_set_page_properties": ("image", "image_path", "image_url"),
        "mind_add_node_image": ("image", "image_path", "url"),
    }.get(name, ())
    is_edit = _is_edit_document_tool(name)

    def resource(value):
        path = _document_resource_path(value)
        if path is not None:
            authorize_path(path)

    def walk(value, root=False):
        if isinstance(value, list):
            for item in value:
                walk(item)
        elif isinstance(value, dict):
            for key, item in value.items():
                if key in ("code", "script", "command"):
                    raise OSError(f"工具参数尚未接入文件权限判定: {name}.{key}")
                if key == "blocks" and name == "doc_batch_execute":
                    continue
                if key.endswith("_file_id") or (key == "file_id" and not root):
                    if item not in (None, ""):
                        if key == "file_id" and not root and is_edit:
                            if authorize_edit_id is None:
                                raise OSError("嵌套写调用缺少写权限判定")
                            authorize_edit_id(item)
                        else:
                            authorize_id(item)
                elif key.endswith("_file_ids"):
                    if not isinstance(item, list):
                        raise OSError(f"文档引用列表无效: {key}")
                    for ref in item:
                        authorize_id(ref)
                elif key in ("image_path", "new_image_path", "source_file_path", "other_file_path") or key in image_fields or key == "image":
                    if item:
                        resource(item)
                elif key.endswith(("_path", "_paths", "_dir")):
                    if not (root and key == "file_path" and (name in ("open_file", "save_file", "doc_python_export") or name.startswith("create_"))):
                        raise OSError(f"工具参数尚未接入文件权限判定: {name}.{key}")
                if isinstance(item, (dict, list)):
                    walk(item)
    walk(args, True)
    if name == "doc_batch_execute":
        blocks = args.get("blocks", [])
        blocks = [blocks] if isinstance(blocks, dict) else blocks
        if not isinstance(blocks, list):
            raise OSError("文档批处理结构无效")
        for block in blocks:
            if not isinstance(block, dict) or not isinstance(block.get("calls", []), list):
                raise OSError("文档批处理结构无效")
            for call in block.get("calls", []):
                if not isinstance(call, dict) or not isinstance(call.get("tool"), str):
                    raise OSError("文档批处理调用无效")
                tool = call["tool"]
                if not tool.startswith("doc_") or tool in ("doc_python_export", "doc_compare_documents"):
                    raise OSError("批处理中的写盘或跨文档调用必须单独判权")
                nested = call.get("args", {})
                if not isinstance(nested, dict):
                    raise OSError("文档批处理参数无效")
                if nested.get("file_id") not in (None, ""):
                    if _is_edit_document_tool(tool):
                        if authorize_edit_id is None:
                            raise OSError("批处理中的嵌套写调用缺少写权限判定")
                        authorize_edit_id(nested["file_id"])
                    else:
                        authorize_id(nested["file_id"])
                _authorize_document_inputs(tool, nested, authorize_path, authorize_id, authorize_edit_id, depth + 1)


def _document_request(address, endpoint, method, params, memory_ids=()):
    name = (params or {}).get("name", "")
    args = dict((params or {}).get("arguments") or {})
    if method != "tools/call" or name in ("get_pool_status", "close_file"):
        return _request(endpoint, method, params)
    if not address:
        if os.environ.get("CODEBUDDY_DOCUMENT_BACKUP_ERROR"):
            raise OSError("Agent 文档权限通道不可用，已停止 editor-sdk 调用")
        return _request(endpoint, method, params)

    create = name.startswith("create_")
    document_tool = re.match(r"^(doc|sheet|slide|mind)_", name)
    edit = _is_edit_document_tool(name)
    if name == "doc_compare_documents":
        raise OSError("跨文档比较尚未接入文件权限判定")
    if not (create or document_tool or name in ("open_file", "save_file", "close_file", "find")):
        raise OSError(f"工具尚未接入文件权限判定: {name}")
    file_id = args.get("file_id")
    target = args.get("file_path")
    editor_path = target
    editors = None
    if not create and name != "open_file":
        key, value = ("file_id", file_id) if file_id and file_id != "_default" else ("file_path", target)
        if not value:
            raise OSError("文档操作需要明确的 file_id 或 file_path")
        pool = _request(endpoint, "tools/call", {"name": "get_pool_status", "arguments": {}})
        if not _succeeded(pool):
            raise OSError("无法查询文档实际路径")
        editors = _result_data(pool).get("open_editors", [])
        editor = next((e for e in editors
                       if e.get(key) == value or (isinstance(value, str) and os.path.isabs(value)
                           and e.get("file_path") and os.path.realpath(e["file_path"]) == os.path.realpath(value))), None)
        if editor is None:
            raise OSError(f"未找到编辑器: {value}")
        file_id = editor.get("file_id")
        editor_path = editor.get("file_path")
        target = target or editor_path
    checked = set()
    def authorize_path(path):
        if not isinstance(path, str) or not os.path.isabs(path):
            raise OSError("无法确定文档读取路径，请先明确文档路径")
        path = os.path.realpath(path)
        if path not in checked:
            _ipc_request(address, "authorize", path=path)
            checked.add(path)

    def authorize_id(ref):
        nonlocal editors
        if not isinstance(ref, str) or not ref or ref == "_default":
            raise OSError("文档读取需要明确的文件引用")
        if editors is None:
            response = _request(endpoint, "tools/call", {"name": "get_pool_status", "arguments": {}})
            if not _succeeded(response):
                raise OSError("无法查询文档实际路径")
            editors = _result_data(response).get("open_editors", [])
        editor = next((e for e in editors if e.get("file_id") == ref), None)
        if editor is None:
            raise OSError(f"未找到辅助文档: {ref}")
        if not editor.get("file_path") and ref in memory_ids:
            return editor
        authorize_path(editor.get("file_path"))
        return editor

    edit_targets = []
    seen_edit_targets = set()

    def queue_edit_target(target_id, target_path):
        normalized = os.path.realpath(target_path) if target_path else None
        key = (target_id, normalized)
        if key not in seen_edit_targets:
            seen_edit_targets.add(key)
            edit_targets.append((target_id, normalized))

    def authorize_edit_id(ref):
        editor = authorize_id(ref)
        queue_edit_target(editor.get("file_id"), editor.get("file_path"))

    if not create and not (not editor_path and file_id in memory_ids):
        authorize_path(editor_path)
    if edit:
        queue_edit_target(file_id, editor_path)
    _authorize_document_inputs(name, args, authorize_path, authorize_id, authorize_edit_id)

    ticket = None
    if name in ("save_file", "doc_python_export") or (create and target):
        if not isinstance(target, str) or not os.path.isabs(target):
            raise OSError("文档保存需要绝对目标路径")
        target = os.path.realpath(target)
        ticket = _ipc_request(address, "prepare", fileId=file_id or name, path=target).get("ticket")
        if not ticket:
            raise OSError("文档权限 IPC 未返回保存凭证")
        args["file_path"] = target
        params = {**params, "arguments": args}
    elif edit_targets:
        for target_id, target_path in edit_targets:
            _ipc_request(address, "edit", fileId=target_id, path=target_path)
    try:
        response = _request(endpoint, method, params)
    except Exception:
        if ticket:
            try:
                _ipc_request(address, "cancel", ticket=ticket)
            except Exception as error:
                print(f"[document-backup] 取消备份失败: {error}", file=sys.stderr)
        raise
    try:
        if ticket:
            _ipc_request(address, "complete" if _succeeded(response) else "cancel", ticket=ticket)
        if create and _succeeded(response):
            created_id = _result_data(response).get("file_id")
            if created_id:
                _ipc_request(address, "edit", fileId=created_id)
    except Exception as error:
        print(f"[document-backup] 备份登记失败，保留 SDK 执行结果: {error}", file=sys.stderr)
    return response


def _rpc(method, params=None):
    """发一条 JSON-RPC 请求，返回 result。Accept: application/json 走非流式分支。"""
    address = os.environ.get("CODEBUDDY_DOCUMENT_IPC_ADDRESS")
    endpoint = _discover_endpoint()
    try:
        obj = _document_request(address, endpoint, method, params)
    except urllib.error.HTTPError as e:
        _die("401 未授权：请设置环境变量 editor_sdk_token" if e.code == 401
             else f"HTTP {e.code} {e.reason}")
    except urllib.error.URLError as e:
        _die(f"连接失败（editor_sdk 是否在 {endpoint} 运行？）: {e.reason}")
    except TimeoutError as e:
        _die(f"连接超时（editor_sdk 是否在 {endpoint} 运行？）: {e}")
    except OSError as e:
        _die(str(e))
    except (json.JSONDecodeError, UnicodeDecodeError) as e:
        _die(f"解析响应失败: {e}")
    if obj.get("error"):
        err = obj["error"]
        code = err.get("code")
        message = err.get("message") or ""
        _die(f"JSON-RPC 错误 {code}: {message}", rpc_code=code)
    return obj.get("result") or {}


def _tools():
    return _rpc("tools/list").get("tools", [])


def _category_of(name):
    p = name.split("_", 1)[0]
    return p if p in CATEGORIES else "common"


def _cmd_list(args):
    cat = args.category
    if cat and cat not in (*CATEGORIES, "common"):
        _die(f"未知品类 {cat!r}（应为 doc/sheet/slide/common）")
    rows = sorted((t["name"], (t.get("description") or "").split("\n", 1)[0].strip())
                  for t in _tools() if not cat or _category_of(t["name"]) == cat)
    if not rows:
        print("(无工具，或服务未运行)")
        return
    width = max(len(n) for n, _ in rows)
    for name, desc in rows:
        print(f"{name:<{width}}  {desc}")


def _cmd_schema(args):
    t = next((x for x in _tools() if x.get("name") == args.tool), None)
    if t is None:
        _die(f"未找到工具 {args.tool}（用 `list` 确认工具名）")
    schema = t.get("inputSchema") or {}
    props = schema.get("properties") or {}
    required = schema.get("required") or []

    print(f"# {t['name']}")
    if t.get("description"):
        print(f"\n{t['description'].strip()}")
    if not props:
        print("\n（无参数）")
    else:
        print("\n参数（✓=必填）：")
        ordered = [k for k in required if k in props] + [k for k in props if k not in required]
        for k in ordered:
            spec = props.get(k, {})
            typ = spec.get("type", "")
            if typ == "array" and isinstance(spec.get("items"), dict):
                typ = f"array<{spec['items'].get('type', '')}>".replace("<>", "")
            mark = "✓" if k in required else " "
            desc = (spec.get("description") or "").strip()
            if not desc:
                print(f"  [{mark}] {k} ({typ}):")
                continue
            lines = desc.splitlines()
            print(f"  [{mark}] {k} ({typ}): {lines[0].strip()}")
            for line in lines[1:]:
                print(f"      {line.rstrip()}")
    if args.raw:
        print("\n--- raw inputSchema ---")
        print(json.dumps(schema, ensure_ascii=False, indent=2))


def _cmd_call(args):
    arguments = {}
    for p in args.kv:
        if "=" not in p:
            _die(f"参数需为 key=value 形式，得到 {p!r}")
        k, v = p.split("=", 1)
        try:
            arguments[k] = json.loads(v)  # 数字/布尔/数组/对象/null 自动类型化
        except json.JSONDecodeError:
            arguments[k] = v
    if args.json_file:
        try:
            with open(args.json_file, "r", encoding="utf-8") as f:
                extra = json.load(f)
        except OSError as e:
            _die(f"读取 --json-file 失败: {e}")
        except json.JSONDecodeError as e:
            _die(f"--json-file 不是合法 JSON: {e}")
        if not isinstance(extra, dict):
            _die("--json-file 必须是一个 JSON 对象")
        arguments.update(extra)
    if args.json_blob:
        try:
            extra = json.loads(args.json_blob)
        except json.JSONDecodeError as e:
            _die(f"--json 不是合法 JSON: {e}")
        if not isinstance(extra, dict):
            _die("--json 必须是一个 JSON 对象")
        arguments.update(extra)

    result = _rpc("tools/call", {"name": args.tool, "arguments": arguments})
    texts = [c.get("text", "") for c in (result.get("content") or [])
             if isinstance(c, dict) and c.get("type") == "text"]
    print("\n".join(texts) if texts else json.dumps(result, ensure_ascii=False, indent=2))


def main(argv=None):
    endpoint_hint = (_endpoint(CONFIGURED_PORT) if CONFIGURED_PORT else
                     f"自动探测端口 {DEFAULT_PORT}-{DEFAULT_PORT + PORT_SCAN_COUNT - 1}")
    ap = argparse.ArgumentParser(prog="edsdk.py",
                                 description=f"editor_sdk MCP 轻封装（{endpoint_hint}）")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("list", help="列出工具（工具名 + 一句话描述）")
    p.add_argument("category", nargs="?", help="可选品类：doc/sheet/slide/common")
    p.set_defaults(func=_cmd_list)

    p = sub.add_parser("schema", help="查单个工具的完整参数 schema（调用前必做）")
    p.add_argument("tool", help="工具名，如 doc_insert_text")
    p.add_argument("--raw", action="store_true", help="附带打印原始 inputSchema JSON")
    p.set_defaults(func=_cmd_schema)

    p = sub.add_parser("call", help="调用工具")
    p.add_argument("tool", help="工具名")
    p.add_argument("kv", nargs="*", help="key=value 入参（值优先按 JSON 解析）")
    p.add_argument("--json", dest="json_blob", help="完整 arguments JSON 对象（与 k=v 合并，同名以此为准）")
    p.add_argument("--json-file", dest="json_file", help="从文件读取 arguments JSON 对象（大 payload 用此）")
    p.set_defaults(func=_cmd_call)

    args = ap.parse_args(argv)
    try:
        args.func(args)
    except SystemExit:
        raise
    except Exception as e:
        _emit_error(f"edsdk 未捕获异常: {e}")


if __name__ == "__main__":
    main()
