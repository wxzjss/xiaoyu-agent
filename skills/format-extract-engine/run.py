#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
format-extract-engine — 纯引擎版 DOCX 格式提取
用法: python3 run.py <input_docx_path> --output-dir <dir> [--mcp-url <url>]

与原 format-extract（JS 转换器）的差异：
  - 转换内核：editor-sdk 引擎 doc_convert_to_html（经本机 POST /localapi/doc/convert_to_html，
    该工具不在 MCP 里，不暴露给模型），**无 JS 兜底**
  - 产物形态：**完整 HTML 文档**（引擎原生产出，含 body 版心布局 / 页面 meta，
    不做剥壳与片段化包装）——排版特征保真全量传递
  - 图片契约：与原 skill 一致（images/ 目录 + 相对引用）

对外契约（与原 skill 对齐的部分，调用方迁移成本低）：
  - artifact_id 隔离：<output-dir>/<docx_stem>_<md5_8>/
  - 产物：reference_format.html + images/ + format_artifact.json
  - 成功时 stdout 最后一行 = HTML 绝对路径
  - exit code：0 成功 / 1 失败 / 2 参数错误

引擎端点发现（端口来源与 <plugin_root>/scripts/wb/local/edsdk.py 相同，但本脚本逐个探活、
不发送鉴权 token）：
  --mcp-url 参数 > EDITOR_SDK_MCP_URL 环境变量 > editor_sdk_port 环境变量
  > ~/.editor_sdk_ports 配置的额外端口（优先探测）> 端口扫描 39099-39108。
  只接受本机回环地址（127.0.0.1 / ::1 / localhost）的 http 端点，且不走系统代理；
  每个候选端点探活时校验 /localapi/doc/convert_to_html 路由存在（旧版 SDK 返回 404），全部失败才报错。
引擎不可用 = 硬失败（本 skill 不做任何降级）。
"""

import sys
import json
import re
import os
import hashlib
import urllib.parse
import urllib.request
import urllib.error
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

# 端口扫描范围与 edsdk.py 对齐：默认常驻段 + 配置的额外端口
DEFAULT_PORT = 39099
PORT_SCAN_COUNT = 10
OPEN_TIMEOUT = 120     # 大文档导入 + model ready 等待
CONVERT_TIMEOUT = 180  # 转换导出

# editor_sdk 只在本机监听；端点来自参数 / 环境变量，限定回环地址，避免被指向内网或外部服务。
LOOPBACK_HOSTS = {"127.0.0.1", "::1", "localhost"}
# 与 edsdk.py 一致：显式绕过系统代理，回环请求不能经代理转发。
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def is_loopback_http_url(url: str) -> bool:
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    return parts.scheme == "http" and parts.hostname in LOOPBACK_HOSTS


def log(msg: str):
    print(msg, file=sys.stderr)


# ============================================================
# MCP 客户端（editor-sdk HTTP 面）
# ============================================================
class McpClient:
    def __init__(self, url: str):
        self.url = url
        self._id = 0

    def _call(self, method: str, params: dict, timeout: int) -> dict:
        self._id += 1
        body = json.dumps({
            "jsonrpc": "2.0",
            "id": self._id,
            "method": method,
            "params": params,
        }).encode()
        req = urllib.request.Request(
            self.url,
            data=body,
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
            },
        )
        try:
            with _OPENER.open(req, timeout=timeout) as resp:
                raw = resp.read().decode()
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise EngineUnavailableError(f"MCP 请求失败: {e}") from e

        # 响应可能是纯 JSON 或 SSE（data: 行）
        payload = None
        for line in raw.splitlines():
            if line.startswith("data:"):
                payload = json.loads(line[5:].strip())
                break
        if payload is None:
            payload = json.loads(raw)

        if "error" in payload:
            raise EngineCallError(
                f"MCP 错误: {payload['error'].get('message', payload['error'])}"
            )
        return payload

    def _localapi_convert_url(self) -> str:
        """doc_convert_to_html 已不在 MCP 里，只走本机 /localapi（与 MCP 同一 editor_sdk 进程）。"""
        parts = urllib.parse.urlsplit(self.url)
        return urllib.parse.urlunsplit((parts.scheme, parts.netloc, "/localapi/doc/convert_to_html", "", ""))

    def _post_localapi(self, body: dict, timeout: int):
        """POST /localapi/doc/convert_to_html，返回 (HTTP 状态码, 解析后的 JSON 或 None)。

        错误响应体（4xx/5xx 的 JSON）与成功响应同样解析返回，不在此判成败：
        成功与否由调用方结合 status 与 body.code 判定（ping 用 404 判路由缺失，
        convert_to_html 要求 status==200 且 code==0），错误 message 原样保留供排查。
        """
        req = urllib.request.Request(
            self._localapi_convert_url(),
            data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json", "Accept": "application/json"},
            method="POST",
        )
        try:
            with _OPENER.open(req, timeout=timeout) as resp:
                status, raw = resp.status, resp.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            try:
                status, raw = e.code, e.read().decode("utf-8", "replace")
            finally:
                e.close()
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise EngineUnavailableError(f"localapi 请求失败: {e}") from e
        try:
            return status, json.loads(raw)
        except json.JSONDecodeError:
            return status, None

    def ping(self) -> bool:
        """探活：/localapi/doc/convert_to_html 路由存在即可用。

        不带 file_id 请求：新版 SDK 返回 400 + {"code": -1, ...}（路由存在、参数校验拒绝）；
        旧版 SDK 没有该路由，返回 404。连接失败 / 版本过旧都视为"该候选端点不可用"，
        本方法只抛 EngineUnavailableError，端口发现循环据此继续尝试下一个。
        """
        status, payload = self._post_localapi({}, 15)
        if status == 404 or not isinstance(payload, dict) or "code" not in payload:
            raise EngineUnavailableError(f"缺少 /localapi/doc/convert_to_html 端点（HTTP {status}，旧版 SDK 或非 editor_sdk）")
        return True

    def convert_to_html(self, arguments: dict, timeout: int) -> dict:
        """导出 HTML，返回响应 data（含 html / version 等）。失败抛 EngineCallError。"""
        status, payload = self._post_localapi(arguments, timeout)
        # 非双保险不放行：HTTP 必须 200 且业务 code==0，二者任一不满足即失败。
        if status != 200 or not isinstance(payload, dict) or payload.get("code") != 0:
            message = payload.get("message") if isinstance(payload, dict) else None
            raise EngineCallError(f"转换失败（HTTP {status}）: {message or '响应非 JSON'}")
        data = payload.get("data")
        if not isinstance(data, dict):
            raise EngineCallError(f"转换响应 data 结构异常: {str(payload)[:200]}")
        return data

    def call_tool(self, name: str, arguments: dict, timeout: int) -> str:
        """调用工具并返回 content[0].text"""
        r = self._call(
            "tools/call",
            {"name": name, "arguments": arguments},
            timeout,
        )
        try:
            return r["result"]["content"][0]["text"]
        except (KeyError, IndexError, TypeError) as e:
            raise EngineCallError(f"工具响应结构异常: {r}") from e


class EngineUnavailableError(Exception):
    """引擎实例不可达 / 版本不支持"""


class EngineCallError(Exception):
    """引擎调用过程出错（打开失败 / 转换失败等）"""


# ============================================================
# 主流程
# ============================================================
def is_password_protected_docx(input_path: Path) -> bool:
    """识别 CFB 目录中的加密 Office 流，不把任意 OLE 文件当作密码文档。"""
    FAT_ENTRY_SIZE = 4
    STREAM_ENTRY_TYPE = 2
    NAME_TERMINATOR_SIZE = 2
    UTF16_UNIT_SIZE = 2
    CFB_HEADER_SIZE = 512
    try:
        with input_path.open("rb") as source:
            header = source.read(CFB_HEADER_SIZE)
            if len(header) != CFB_HEADER_SIZE or header[:8] != b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
                return False
            version = int.from_bytes(header[26:28], "little")
            shift = int.from_bytes(header[30:32], "little")
            if (version, shift) not in ((3, 9), (4, 12)) or header[28:30] != b"\xfe\xff":
                return False
            size = 1 << shift
            source.seek(0, os.SEEK_END)
            sector_count = source.tell() // size - 1

            def read_sector(sector_id: int) -> bytes:
                if not 0 <= sector_id < sector_count:
                    raise ValueError("CFB sector out of bounds")
                source.seek((sector_id + 1) * size)
                data = source.read(size)
                if len(data) != size:
                    raise ValueError("CFB sector truncated")
                return data

            def entries(data: bytes) -> list:
                return [int.from_bytes(data[i:i + FAT_ENTRY_SIZE], "little")
                        for i in range(0, len(data), FAT_ENTRY_SIZE)]

            fat_count = int.from_bytes(header[44:48], "little")
            if fat_count > sector_count:
                return False
            fat_sectors = [sid for sid in entries(header[76:CFB_HEADER_SIZE]) if sid != 0xffffffff]
            difat = int.from_bytes(header[68:72], "little")
            visited = set()
            while len(fat_sectors) < fat_count:
                if difat in visited or len(visited) >= min(sector_count, 4096):
                    return False
                visited.add(difat)
                ids = entries(read_sector(difat))
                fat_sectors.extend(sid for sid in ids[:-1] if sid != 0xffffffff)
                difat = ids[-1]
            if any(sid >= sector_count for sid in fat_sectors):
                return False
            directory = int.from_bytes(header[48:52], "little")
            names = set()
            visited.clear()
            while directory != 0xfffffffe:
                if directory in visited or len(visited) >= min(sector_count, 4096):
                    return False
                visited.add(directory)
                data = read_sector(directory)
                for offset in range(0, size, 128):
                    entry = data[offset:offset + 128]
                    length = int.from_bytes(entry[64:66], "little")
                    if entry[66] == STREAM_ENTRY_TYPE and NAME_TERMINATOR_SIZE <= length <= 64 and length % UTF16_UNIT_SIZE == 0:
                        names.add(entry[:length - NAME_TERMINATOR_SIZE].decode("utf-16le", "replace"))
                if {"EncryptionInfo", "EncryptedPackage"} <= names:
                    return True
                fat_index, offset = divmod(directory, size // FAT_ENTRY_SIZE)
                if fat_index >= fat_count:
                    return False
                directory = entries(read_sector(fat_sectors[fat_index]))[offset]
    except (ValueError, IndexError):
        return False
    except OSError as e:
        log(f"CFB 解析 IO 错误（按非加密处理）: {e}")
        return False
    return False


def compute_artifact_id(input_path: Path) -> str:
    """<docx_stem>_<md5_8>，与原 format-extract 规则一致（幂等隔离）"""
    try:
        content_hash = hashlib.md5(input_path.read_bytes()).hexdigest()[:8]
    except (OSError, PermissionError):
        content_hash = datetime.now().strftime("%H%M%S")
    stem = re.sub(r"[^\w\u4e00-\u9fff.\-]+", "_", input_path.stem).strip("_") or "template"
    return f"{stem}_{content_hash}"


def resolve_output_dir(custom_out_dir: str, artifact_id: str) -> Path:
    """与原 format-extract 相同的落点策略（追加 artifact_id 子目录）"""
    if not custom_out_dir:
        log("❌ 缺少必传参数 --output-dir")
        sys.exit(2)

    custom_path = Path(custom_out_dir).resolve()
    if custom_path.suffix:
        base_dir = custom_path.parent / custom_path.stem
    else:
        base_dir = custom_path

    out_dir = base_dir if base_dir.name == artifact_id else base_dir / artifact_id

    try:
        out_dir.mkdir(parents=True, exist_ok=True)
    except (PermissionError, OSError) as e:
        log(f"❌ 无法创建输出目录: {out_dir} ({e})")
        sys.exit(1)
    return out_dir


def rewrite_img_src(html: str) -> tuple[str, int]:
    """
    引擎 image_dir 模式把 <img src="xxx.png"> 重写为纯文件名。
    本 skill 的目录契约是 HTML 与 images/ 同级，因此 src 需加 ./images/ 前缀。
    只改写"无路径分隔符"的 src（相对路径/绝对路径/URL 不动）。
    """
    count = 0

    def _replacer(m):
        nonlocal count
        prefix, src, _suffix = m.group(1), m.group(2), m.group(3)
        if "/" not in src and not src.startswith("data:"):
            count += 1
            return f"{prefix}./images/{src}\""
        return m.group(0)

    html = re.sub(r'(<img[^>]*?src=")([^"]+)(")', _replacer, html)
    return html, count


# 位图对账口径：emf/wmf 矢量图引擎侧位图化行为未定，先排除出对账集合，
# 待引擎行为确认后再收紧（MR 描述注明）
# 口径须与 html-to-doc/scripts/convert_doc.py 的 _IMG_MIME 位图部分保持一致（本地
# 图片准入白名单）：此处计入对账的格式，转换端必须放行，两个 skill 各自一份、改动同步
BITMAP_EXTS = (".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp", ".tiff", ".tif")


def _iter_docx_media_bitmaps(zf: zipfile.ZipFile):
    """zip 内 word/media **顶层**的位图条目。

    过滤目录项（含名为 *.png/ 的目录 entry）；media 子目录不计——与落盘
    侧只扫 images/ 顶层的口径一致。
    """
    for name in zf.namelist():
        if not name.startswith("word/media/") or name.endswith("/"):
            continue
        if "/" in name[len("word/media/"):]:
            continue
        if name.lower().endswith(BITMAP_EXTS):
            yield name


def _hash_stream(stream, chunk_size: int = 1 << 20) -> str:
    """流式 SHA-256：分块读取更新 digest，单文件不全量驻留内存。

    源 docx 是外部输入（不受 stage 通道 64MB 上限保护），恶意构造或超大
    媒体条目下 zf.read()/read_bytes() 的全量载入可能触发 MemoryError。
    """
    digest = hashlib.sha256()
    while chunk := stream.read(chunk_size):
        digest.update(chunk)
    return digest.hexdigest()


def reconcile_bitmaps(docx_path: Path, images_dir: Path) -> tuple[int, int]:
    """fail-closed 位图对账（内容级多重集）。

    数量对账挡不住"数量相同但内容错位"：本次漏提某张而 images/ 留有上次
    运行的旧图、重复图或无关位图时仍会通过。改为源 word/media 位图与
    落盘文件的 SHA-256 **多重集**一一核对（multiset：docx 内多个 media 条目
    内容相同是常态；选 SHA-256 而非 MD5——对账虽非抗攻击场景，但 MD5
    碰撞会让不同内容被误判一致，与 fail-closed 目标冲突）——漏提（源有
    落盘无）与异位/残留（落盘有源无）双向
    暴露，目录"干净"由内容对账自然保证（artifact 目录按源 docx md5
    幂等复用，无需删除重建）。

    形态口径：zip 侧目录项与 media 子目录不计；落盘侧只计普通文件
    （目录与符号链接不计，防对账被链接伪造）；两侧均只看顶层。不等即抛
    EngineCallError，返回 (源数, 落盘数) 供日志。
    """
    with zipfile.ZipFile(docx_path) as zf:
        source_hashes = Counter()
        for name in _iter_docx_media_bitmaps(zf):
            with zf.open(name) as stream:
                source_hashes[_hash_stream(stream)] += 1
    extracted_files = ([p for p in images_dir.iterdir()
                        if p.is_file() and not p.is_symlink()
                        and p.suffix.lower() in BITMAP_EXTS]
                       if images_dir.is_dir() else [])
    extracted_hashes = Counter()
    for path in extracted_files:
        with path.open("rb") as stream:
            extracted_hashes[_hash_stream(stream)] += 1
    missing = source_hashes - extracted_hashes  # 源有落盘无：漏提
    extra = extracted_hashes - source_hashes    # 落盘有源无：旧图/无关/错位
    if missing or extra:
        raise EngineCallError(
            f"位图对账失败: 源 word/media {sum(source_hashes.values())} 张 vs "
            f"images/ 落盘 {sum(extracted_hashes.values())} 张"
            f"（漏提 {sum(missing.values())} 张，异位/残留 {sum(extra.values())} 张）——"
            f"引擎提取不全或目录不净，拒绝交付")
    return sum(source_hashes.values()), sum(extracted_hashes.values())


def discover_endpoint(mcp_url_arg):
    """端点发现：--mcp-url > EDITOR_SDK_MCP_URL > editor_sdk_port 环境变量
    > ~/.editor_sdk_ports（优先探测）> 端口扫描 39099-39108。

    每个候选逐个探活（校验本机 /localapi/doc/convert_to_html 路由响应），
    首个通过者胜出；全部失败抛 EngineUnavailableError。
    """
    if mcp_url_arg:
        candidates = [mcp_url_arg]
    else:
        candidates = []
        env_url = os.environ.get("EDITOR_SDK_MCP_URL", "").strip()
        if env_url:
            candidates.append(env_url)
        ports: list[str] = []
        env_port = os.environ.get("editor_sdk_port", "").strip()
        if env_port:
            ports.append(env_port)
        try:
            raw = open(os.path.expanduser("~/.editor_sdk_ports")).read().strip()
            ports.extend(p.strip() for p in raw.split(",") if p.strip())
        except OSError:
            pass
        ports.extend(str(p) for p in range(DEFAULT_PORT, DEFAULT_PORT + PORT_SCAN_COUNT))
        seen: set[str] = set()
        for p in ports:
            if p not in seen:
                seen.add(p)
                candidates.append(f"http://127.0.0.1:{p}/mcp")

    errors = []
    for url in candidates:
        if not is_loopback_http_url(url):
            errors.append(f"{url}: 非本机回环 http 地址")
            log(f"… 跳过端点: {url}（只接受 127.0.0.1 / ::1 / localhost 的 http 地址）")
            continue
        try:
            McpClient(url).ping()
            log(f"✅ 引擎端点: {url}")
            return url
        except (EngineUnavailableError, EngineCallError, json.JSONDecodeError) as e:
            errors.append(f"{url}: {e}")
            log(f"… 端点不可用: {url}（{e}）")
    raise EngineUnavailableError(
        "已依次探测的端点均不可用（缺本机转换路由的旧版实例按不可用计）：" + "; ".join(errors)
    )


def main():
    args = sys.argv[1:]
    if not args or args[0] in ("-h", "--help"):
        print(f"""用法: {sys.argv[0]} <input_docx_path> --output-dir <dir> [--mcp-url <url>]

参数:
  <input_docx_path>        要转换的 .docx 文件路径
  -o, --output-dir <dir>   ★ 必传 ★ 输出父目录（自动追加 <artifact_id> 子目录）
  --mcp-url <url>          引擎 MCP 端点（缺省时自动发现：
                           EDITOR_SDK_MCP_URL / editor_sdk_port 环境变量
                           > ~/.editor_sdk_ports > 端口扫描 39099-39108）
  -h, --help               帮助

产物（<output-dir>/<artifact_id>/）:
  - reference_format.html  完整 HTML 文档（引擎原生产出，未做片段化）
  - images/                提取的图片（src 已改写为 ./images/ 相对引用）
  - format_artifact.json   manifest（backend=engine）

⚠️ 本 skill 纯引擎转换，无 JS 兜底——引擎不可用直接失败（exit 1）。
""", file=sys.stderr)
        sys.exit(0)

    input_path_str = args[0]
    custom_out_dir = None
    mcp_url = None

    i = 1
    while i < len(args):
        if args[i] in ("-o", "--output-dir"):
            if i + 1 >= len(args):
                log(f"❌ {args[i]} 需要指定目录")
                sys.exit(2)
            custom_out_dir = args[i + 1]
            i += 2
        elif args[i] == "--mcp-url":
            if i + 1 >= len(args):
                log("❌ --mcp-url 需要指定 URL")
                sys.exit(2)
            mcp_url = args[i + 1]
            i += 2
        else:
            log(f"⚠️ 未知参数: {args[i]}")
            i += 1

    if not custom_out_dir:
        log("❌ 缺少必传参数 --output-dir")
        sys.exit(2)

    input_path = Path(input_path_str).resolve()
    if not input_path.is_file():
        log(f"❌ 输入文件不存在: {input_path_str}（解析为 {input_path}）")
        sys.exit(1)

    if is_password_protected_docx(input_path):
        log("REF_DOC_PASSWORD_PROTECTED: 输入 DOCX 已加密，请移除密码后重试；"
            "未提取正文或参考风格，不降级为模板排版")
        sys.exit(1)

    try:
        with zipfile.ZipFile(input_path) as package:
            body = ET.fromstring(package.read("word/document.xml"))
    except (zipfile.BadZipFile, KeyError, ET.ParseError, OSError) as e:
        log(f"DOCX_INVALID: 输入 DOCX 损坏或正文结构不可读: {e}")
        sys.exit(1)
    text_tags = {
        "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t",
        "{http://schemas.openxmlformats.org/officeDocument/2006/math}t",
    }
    if not any(node.tag in text_tags and node.text and node.text.strip()
               for node in body.iter()):
        log("NO_TEXT_LAYER: 未检测到可提取正文（空文档或仅图片）；"
            "不执行 OCR，不进行 JS 自动降级，未完成正文提取")
        sys.exit(1)

    artifact_id = compute_artifact_id(input_path)
    log(f"🔖 artifact_id: {artifact_id}")
    out_dir = resolve_output_dir(custom_out_dir, artifact_id)
    images_dir = out_dir / "images"
    images_dir.mkdir(parents=True, exist_ok=True)
    html_path = out_dir / "reference_format.html"

    # ── 引擎转换（无兜底）──
    try:
        mcp_url = discover_endpoint(mcp_url)
        client = McpClient(mcp_url)

        log(f"▶ 打开文档: {input_path}")
        open_text = client.call_tool("open_file", {
            "file_path": str(input_path),
            "allow_shared": True,
            "wait": True,
        }, OPEN_TIMEOUT)
        if "model ready" not in open_text:
            raise EngineCallError(f"open_file 未就绪: {open_text[:200]}")

        log("▶ 引擎转换中 …")
        payload = client.convert_to_html({
            "file_id": str(input_path),
            "image_dir": str(images_dir),
        }, CONVERT_TIMEOUT)

        html = payload.get("html")
        if not html:
            raise EngineCallError(f"转换响应无 html 字段: {list(payload.keys())}")
    except EngineUnavailableError as e:
        log(f"❌ 引擎不可用: {e}")
        log("   本 skill 无兜底——请确认 editor-sdk 实例运行中且支持 /localapi/doc/convert_to_html")
        sys.exit(1)
    except EngineCallError as e:
        log(f"❌ 引擎转换失败: {e}")
        sys.exit(1)

    # ── 图片 src 改写（唯一后处理）──
    html, img_count = rewrite_img_src(html)
    log(f"▶ 图片 src 改写: {img_count} 处")

    # ── 位图对账门禁（fail-closed）──
    try:
        source_pics, extracted_pics = reconcile_bitmaps(input_path, images_dir)
    except (EngineCallError, zipfile.BadZipFile, OSError) as e:
        log(f"❌ {e}")
        sys.exit(1)
    log(f"▶ 位图对账通过: word/media {source_pics} 张 ↔ images/ {extracted_pics} 张")

    html_path.write_text(html, encoding="utf-8")

    # ── manifest ──
    manifest = {
        "artifact_id": artifact_id,
        "source_docx": str(input_path),
        "source_docx_md5": hashlib.md5(input_path.read_bytes()).hexdigest(),
        "html_path": str(html_path),
        "images_dir": str(images_dir),
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "generator": "format-extract-engine/run.py",
        "backend": "engine",
        "engine": {
            "mcp_url": mcp_url,
            "html_form": "full-document",
            "image_count": payload.get("image_count", 0),
        },
        "schema_version": "1.0",
    }
    (out_dir / "format_artifact.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8",
    )

    log(f"✅ 完成: {html_path}")
    print(str(html_path))


if __name__ == "__main__":
    main()
