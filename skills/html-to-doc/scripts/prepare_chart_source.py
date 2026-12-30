#!/usr/bin/env python3
"""为整篇美化保留原生图表：优先读取live会话，有图导出宿主opaque引用并保持源会话。"""
import argparse
import json
from pathlib import Path
import os
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parents[1] / 'html-review/scripts'))
sys.path.insert(0, str(HERE.parents[2] / 'scripts/wb/local'))

import edsdk
from convert_doc import _call, _parse_tool_kv
from chart_html import CHART_EX, analyze_charts, source_chart_counts
from chart_capabilities import probe_capabilities
from editor_open import _entry_path, is_uuid_file_id, parse_pool_entries
# localapi_http 来自 sys.path 前插的 <plugin>/scripts/wb/local（通用本机 /localapi 客户端，任意路径）；
# 不是 skills/paper-online/scripts/localapi_http.py（那是在线通道的 get_document_content 映射存根）。
from localapi_http import localapi_post

CHART = '{http://schemas.openxmlformats.org/drawingml/2006/chart}chart'


def classify_live_charts(snapshot):
    if not isinstance(snapshot, dict):
        return 'unknown'
    if any(type(snapshot.get(key)) is int and snapshot[key] > 0
            for key in ('chart_count', 'chart_ref_count', 'unpreservable_chart_count')):
        return 'chart'
    content, furniture = snapshot.get('content'), snapshot.get('header_footer')
    complete = (isinstance(content, dict) and isinstance(content.get('blocks'), list)
                and isinstance(furniture, dict) and isinstance(furniture.get('headers'), list)
                and isinstance(furniture.get('footers'), list))
    pending, unknown = [snapshot], not complete
    while pending:
        node = pending.pop()
        if isinstance(node, dict):
            kinds = {value for value in (node.get('type'), node.get('kind')) if isinstance(value, str)}
            if 'chart' in kinds or node.get('chart_id') or node.get('contains_chart') or node.get('requires_preservation'):
                return 'chart'
            if kinds & {'drawing', 'unknown', 'shape', 'group', 'canvas', 'textbox', 'placeholder', 'object', 'graphic_frame'}:
                unknown = True
            pending.extend(node.values())
        elif isinstance(node, list):
            pending.extend(node)
    return 'unknown' if unknown else 'no_chart'


def _live_chart_state(source_id):
    from doc_snapshot import get_document_content
    try:
        return classify_live_charts(get_document_content(source_id, include_properties=False))
    except (Exception, SystemExit):
        return 'unknown'


def count_docx_charts(docx):
    source_count = 0
    with zipfile.ZipFile(docx) as package:
        for name in package.namelist():
            if name == 'word/document.xml' or re.fullmatch(r'word/(?:header|footer)[^/]*\.xml', name):
                source_count += sum(1 for node in ET.fromstring(package.read(name)).iter() if node.tag in {CHART, CHART_EX})
    return source_count


def _business(result, text):
    if isinstance(result.get('structuredContent'), dict):
        return result['structuredContent']
    try:
        decoded = json.loads(text)
        if isinstance(decoded, (dict, list)):
            return decoded
    except ValueError:
        pass
    return result


def _opened_by_us(opened, text, source_id, before_ids, wanted):
    if source_id in before_ids or 'open reused existing editor ' in text:
        return False
    data = _business(opened, text)
    if isinstance(data, dict) and type(data.get('opened_by_us')) is bool:
        return data['opened_by_us']
    if any(action in text for action in ('open completed ', 'open started ', 'open reused existing in-memory ')):
        return True
    try:
        after = parse_pool_entries(_business(*_call('get_pool_status', {})))
        return any(entry.get('file_id') == source_id and _entry_path(entry) == wanted for entry in after)
    except (Exception, SystemExit):
        return False  # 无法确认归属时保持会话打开，不能关闭用户文档。


def prepare(docx, output_html):
    # pool优先：磁盘没有图不代表用户未保存的编辑会话没有图。
    pool = _business(*_call('get_pool_status', {}))
    wanted = os.path.realpath(os.path.abspath(docx))
    matches = []
    entries = parse_pool_entries(pool)
    for entry in entries:
        if _entry_path(entry) == wanted and entry.get('file_id'):
            matches.append(entry['file_id'])
    matches.sort(key=lambda file_id: not is_uuid_file_id(file_id))
    source_id = matches[0] if matches else None
    state = _live_chart_state(source_id) if source_id else None
    source_count = None if source_id else count_docx_charts(docx)
    if source_count == 0 or state == 'no_chart':
        return {'success': True, 'chart_count': 0, 'source_html_path': None,
                'chart_manifest_id': '', 'chart_source_file_id': '', 'chart_source_opened_by_us': False}
    listed = edsdk._rpc('tools/list', {})
    tools = {tool.get('name'): tool for tool in listed.get('tools', []) if isinstance(tool, dict)}
    capabilities = probe_capabilities(listed, 'doc_insert_html_content', 'doc_convert_to_html')
    if not capabilities['chart_preservation']:
        reason = '无法确认live源中是否有图表' if state == 'unknown' else '无法保留原文图表'
        raise ValueError('[CHART-PRESERVE] 当前引擎或调用入口不支持已有图表完整保留，' + reason)
    insert_schema = tools.get('doc_insert_html_content', {}).get('inputSchema')
    properties = insert_schema.get('properties') if isinstance(insert_schema, dict) else None
    properties = properties if isinstance(properties, dict) else {}
    if source_count and not {'chart_manifest_id', 'chart_source_file_id'} <= set(properties):
        raise ValueError('[CHART-PRESERVE] 当前引擎未提供原图导出/私有manifest与资源复制能力，拒绝丢图美化')
    opened_by_us = False
    try:
        if not source_id:
            opened, text = _call('open_file', {'file_path': os.path.abspath(docx), 'wait': True, 'open_with_existing': True, 'file_type': 'doc'})
            opened_data = _business(opened, text)
            source_id = (opened_data.get('file_id') if isinstance(opened_data, dict) else None) or _parse_tool_kv(text).get('file_id')
            if source_id:
                opened_by_us = _opened_by_us(opened, text, source_id, {entry.get('file_id') for entry in entries}, wanted)
        if not source_id:
            raise ValueError('open_file未返回源file_id')
        os.makedirs(os.path.dirname(os.path.abspath(output_html)), exist_ok=True)
        export_args = {'file_id': source_id, 'output_path': os.path.abspath(output_html)}
        # doc_convert_to_html 不在 MCP（不暴露给模型），只走本机 /localapi；该入口恒做原图保留，无需 preserve_charts。
        # localapi_post 来自 sys.path 前插的 <plugin>/scripts/wb/local/localapi_http.py（通用本机 /localapi 客户端，
        # 任意路径可 POST）；不是 skills/paper-online/scripts/localapi_http.py——那是在线通道里把
        # doc/get_document_content 映射到在线工具的存根，与本脚本无关（同名模块，勿混淆）。
        exported = localapi_post('doc/convert_to_html', export_args, timeout=300, label='doc/convert_to_html')
        if not isinstance(exported, dict):
            raise ValueError('[CHART-PRESERVE] doc/convert_to_html 返回结构异常')
        count, ref_count = source_chart_counts(exported)
        manifest = exported.get('chart_manifest_id') or ''
        bound_source = exported.get('chart_source_file_id')
        if (exported.get('chart_html_profile') != 'figure-table-v1'
                or type(count) is not int or count < 0 or (source_count is not None and count != source_count)
                or bool(manifest) != bool(ref_count) or bound_source != source_id):
            raise ValueError('[CHART-PRESERVE] 导出未确认源会话全部图表与私有manifest绑定（或源在读取期间发生变化）')
        if count and not {'chart_manifest_id', 'chart_source_file_id'} <= set(properties):
            raise ValueError('[CHART-PRESERVE] 当前HTML导入入口缺少完整原图manifest/资源复制能力')
        html_path = exported.get('html_path')
        if not html_path:
            raise ValueError('doc_convert_to_html未返回html_path')
        with open(html_path, encoding='utf-8') as html_file:
            analysis = analyze_charts(html_file.read())
        if analysis['errors'] or analysis['preserved_count'] != ref_count or analysis['chart_count']:
            raise ValueError('[CHART-PRESERVE] 源HTML原图引用不完整或非法')
        return {'success': True, 'chart_count': count, 'chart_ref_count': ref_count, 'source_html_path': os.path.abspath(html_path),
                'chart_manifest_id': manifest, 'chart_source_file_id': source_id,
                'chart_source_version': exported.get('version'), 'chart_source_opened_by_us': opened_by_us}
    except BaseException:
        if opened_by_us and source_id:
            try:
                _call('close_file', {'file_id': source_id})
            except Exception:
                pass
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--docx', required=True)
    parser.add_argument('--output-html')
    parser.add_argument('--check-only', action='store_true', help='只读检查原生图表数，不打开引擎/导出/保持会话')
    args = parser.parse_args()
    try:
        if args.check_only:
            result = {'success': True, 'chart_count': count_docx_charts(args.docx)}
        else:
            if not args.output_html:
                raise ValueError('导出原图时必须传--output-html')
            result = prepare(args.docx, args.output_html)
    except (Exception, SystemExit) as error:
        print(json.dumps({'success': False, 'error': str(error)}, ensure_ascii=False))
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
