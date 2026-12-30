#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""A 图表 HTML 的确定性校验与 DOCX 出门检查，仅使用标准库。"""
from __future__ import annotations

import argparse
import html
import json
import math
import posixpath
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from decimal import Decimal, InvalidOperation
from html.parser import HTMLParser

TYPES = {"column", "bar", "line", "area", "pie", "doughnut", "scatter"}
CARTESIAN = {"column", "bar", "line", "area"}
NUMBER = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?\Z")
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
CHART_EX = "{http://schemas.microsoft.com/office/drawing/2014/chartex}chart"
NS = {"c": "http://schemas.openxmlformats.org/drawingml/2006/chart", "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships"}


class ChartError(ValueError):
    def __init__(self, message, **details):
        super().__init__(message)
        self.details = details


def invalid(code, message, location=None):
    raise ChartError(message, code=code, **({'location': location} if location else {}))


class Node:
    def __init__(self, tag, attrs=(), start=0):
        self.tag, self.attrs, self.start = tag, {}, start
        for key, value in attrs:
            self.attrs.setdefault(key, value)  # Gumbo保留重复HTML属性的首次值。
        self.children, self.end, self.errors, self.open_end = [], start, [], start

    def text(self):
        pending, results = [(self, False)], {}
        while pending:
            node, visited = pending.pop()
            if visited:
                results[node] = "".join(c if isinstance(c, str) else results.pop(c)
                                        for c in node.children).strip(" \t\r\n\f")
            else:
                pending.append((node, True))
                pending.extend((c, False) for c in reversed(node.children) if isinstance(c, Node))
        return results[self]

    def elements(self):
        return [c for c in self.children if isinstance(c, Node)]

    def descendants(self):
        pending = list(reversed(self.elements()))
        while pending:
            node = pending.pop()
            yield node
            pending.extend(reversed(node.elements()))


class ChartParser(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.source = source
        self.offsets = [0]
        for m in re.finditer("\n", source):
            self.offsets.append(m.end())
        self.root = Node("root")
        self.stack = [self.root]

    def source_offset(self):
        line, column = self.getpos()
        return self.offsets[line - 1] + column

    def _close_implicit_table_tags(self, tags):
        while self.stack[-1].tag in tags:
            self.stack[-1].end = self.source_offset()
            self.stack.pop()

    def handle_starttag(self, tag, attrs):
        if tag in {'td', 'th', 'tr', 'thead', 'tbody', 'tfoot'}:
            self._close_implicit_table_tags({'td', 'th'})
        if tag in {'tr', 'thead', 'tbody', 'tfoot'}:
            self._close_implicit_table_tags({'tr'})
        if tag in {'thead', 'tbody', 'tfoot'}:
            self._close_implicit_table_tags({'thead', 'tbody', 'tfoot'})
        node = Node(tag, attrs, self.source_offset())
        node.open_end = self.source_offset() + len(self.get_starttag_text())
        self.stack[-1].children.append(node)
        if tag not in VOID:
            self.stack.append(node)
        else:
            node.end = self.source_offset() + len(self.get_starttag_text())

    def handle_startendtag(self, tag, attrs):
        node = Node(tag, attrs, self.source_offset())
        node.open_end = self.source_offset() + len(self.get_starttag_text())
        node.end = self.source_offset() + len(self.get_starttag_text())
        self.stack[-1].children.append(node)

    def handle_endtag(self, tag):
        if tag in {'tr', 'thead', 'tbody', 'tfoot', 'table'}:
            self._close_implicit_table_tags({'td', 'th'})
        if tag in {'thead', 'tbody', 'tfoot', 'table'}:
            self._close_implicit_table_tags({'tr'})
        if tag == 'table':
            self._close_implicit_table_tags({'thead', 'tbody', 'tfoot'})
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                node = self.stack[i]
                if i != len(self.stack) - 1:
                    node.errors.append("图表标签未正确闭合")
                node.end = self.source.find(">", self.source_offset()) + 1
                del self.stack[i:]
                return

    def handle_data(self, data):
        self.stack[-1].children.append(data)


def strict_json(text):
    def pairs(items):
        out = {}
        for key, value in items:
            if key in out:
                invalid('CHART_E_JSON', "重复JSON字段: " + key, {'attribute': 'data-chart'})
            out[key] = value
        return out
    try:
        return json.loads(text, object_pairs_hook=pairs,
                          parse_constant=lambda value: (_ for _ in ()).throw(ChartError("非法JSON数值: " + value)))
    except (ValueError, TypeError) as e:
        invalid('CHART_E_JSON', "data-chart不是严格JSON: " + str(e), {'attribute': 'data-chart'})


def numeric(text, allow_empty=True):
    text = text.strip(" \t\r\n\f")
    if not text and allow_empty:
        return None
    if len(text) > 128:
        invalid('CHART_E_NUMBER', "单个数值不能超过128个字符")
    if not NUMBER.fullmatch(text):
        invalid('CHART_E_NUMBER', "单元格必须是纯数字，缺测留空: " + text[:40])
    exponent = re.search(r'[eE]([+-]?[0-9]+)$', text)
    if exponent and abs(int(exponent.group(1))) > 10000:
        invalid('CHART_E_NUMBER', '数值指数绝对值不能超过10000')
    value = float(text)
    if not math.isfinite(value):
        invalid('CHART_E_PRECISION', "不允许非有限数值")
    if value == 0 and re.search(r"[1-9]", re.split(r"[eE]", text, maxsplit=1)[0]):
        invalid('CHART_E_PRECISION', "非零数值下溢，不能静默改成零")
    try:
        if Decimal(text) != Decimal(repr(value)):
            invalid('CHART_E_PRECISION', "数值精度无法保留，不能静默舍入")
    except InvalidOperation as error:
        invalid('CHART_E_PRECISION', "数值十进制指数无效")
    return value


def _plain(node):
    if node.elements():
        invalid('CHART_E_STRUCTURE', "图题和数据单元格只能含纯文本")
    return node.text()


def parse_figure(fig):
    allowed_attrs = {"class", "data-chart", "style", "id"}
    nodes = [fig, *fig.descendants()]
    locations = {}
    for row, tr in enumerate((node for node in nodes if node.tag == 'tr'), 1):
        for column, cell in enumerate(tr.elements(), 1):
            for node in [cell, *cell.descendants()]:
                locations[node] = {'row': row, 'column': column}
    for node in nodes:
        merged = set(node.attrs) & {'rowspan', 'colspan'}
        if merged:
            invalid('CHART_E_MERGED_CELL', '图表不允许合并单元格',
                    {**locations.get(node, {}), 'attribute': sorted(merged)[0]})
    for node in [fig, *fig.descendants()]:
        if node.errors:
            invalid('CHART_E_STRUCTURE', "; ".join(node.errors), locations.get(node))
        if node.tag not in {"figure", "figcaption", "table", "thead", "tbody", "tr", "th", "td"}:
            invalid('CHART_E_STRUCTURE', "图表中不支持标签: " + node.tag, locations.get(node))
        permitted = allowed_attrs if node is fig else {"data-series-type", "data-axis"} if node.tag == "th" else set()
        if set(node.attrs) - permitted:
            attribute = sorted(set(node.attrs) - permitted)[0]
            invalid('CHART_E_ATTR', "图表中不支持属性: " + attribute,
                    {**locations.get(node, {}), 'attribute': attribute})
    if fig.end <= fig.start:
        invalid('CHART_E_STRUCTURE', "figure未闭合")
    meta_text = fig.attrs.get("data-chart")
    if not isinstance(meta_text, str) or len(meta_text.encode("utf-8")) > 4096:
        invalid('CHART_E_JSON', "data-chart不能超过4096字节", {'attribute': 'data-chart'})
    meta = strict_json(meta_text)
    if not isinstance(meta, dict) or set(meta) - {"type", "stacking", "colors", "dataLabels"}:
        invalid('CHART_E_JSON', "data-chart仅允许type、stacking、colors和dataLabels", {'attribute': 'data-chart'})
    data_labels = meta.get('dataLabels', False)
    if not isinstance(data_labels, bool):
        invalid('CHART_E_JSON', "dataLabels必须为布尔值", {'attribute': 'data-chart.dataLabels'})
    colors = meta.get('colors')
    if 'colors' in meta and (not isinstance(colors, list) or not 1 <= len(colors) <= 12
            or any(not isinstance(color, str) or not re.fullmatch(r'#?[0-9A-Fa-f]{6}', color) for color in colors)):
        invalid('CHART_E_COLORS', 'colors必须含1到12个六位十六进制颜色', {'attribute': 'data-chart.colors'})
    kind, stacking = meta.get("type"), meta.get("stacking", "none")
    if not isinstance(kind, str) or kind not in TYPES:
        invalid('CHART_E_TYPE', "不支持图表类型", {'attribute': 'data-chart.type'})
    if not isinstance(stacking, str) or stacking not in {"none", "stacked", "percent"}:
        invalid('CHART_E_TYPE', "stacking必须为none/stacked/percent", {'attribute': 'data-chart.stacking'})
    if stacking != "none" and kind not in CARTESIAN:
        invalid('CHART_E_TYPE', "该图表类型不支持堆积", {'attribute': 'data-chart.stacking'})
    for node in [fig, *fig.descendants()]:
        if node.tag in {"figure", "table", "thead", "tbody", "tr"} and any(isinstance(c, str) and c.strip(" \t\r\n\f") for c in node.children):
            invalid('CHART_E_STRUCTURE', "图表结构容器中有额外文本", locations.get(node))
    children = fig.elements()
    if sorted(c.tag for c in children) != ["figcaption", "table"]:
        invalid('CHART_E_STRUCTURE', "figure必须恰含figcaption和table")
    if any(isinstance(c, str) and c.strip(" \t\r\n\f") for c in fig.children):
        invalid('CHART_E_STRUCTURE', "figure中有额外文本")
    title = _plain(next(c for c in children if c.tag == "figcaption"))
    table = next(c for c in children if c.tag == "table")
    if sorted(c.tag for c in table.elements()) != ["tbody", "thead"]:
        invalid('CHART_E_STRUCTURE', "table必须恰含thead和tbody")
    head = next(c for c in table.elements() if c.tag == "thead")
    body = next(c for c in table.elements() if c.tag == "tbody")
    if len(head.elements()) != 1 or head.elements()[0].tag != "tr":
        invalid('CHART_E_STRUCTURE', "thead必须恰含一行")
    headers = head.elements()[0].elements()
    if len(headers) < 2 or len(headers) > 33 or any(c.tag != "th" for c in headers):
        invalid('CHART_E_LIMIT' if len(headers) > 33 else 'CHART_E_STRUCTURE', "表头必须是th，系列数为1到32")
    if headers[0].attrs:
        invalid('CHART_E_ATTR', "首列表头不允许系列属性", {'row': 1, 'column': 1, 'attribute': next(iter(headers[0].attrs))})
    _plain(headers[0])
    series = []
    for column, h in enumerate(headers[1:], 2):
        name = _plain(h)
        subtype, axis = h.attrs.get("data-series-type", kind), h.attrs.get("data-axis", "primary")
        if axis in ('', None):
            axis = 'primary'
        if not name:
            invalid('CHART_E_EMPTY_LABEL', "系列名不能为空", {'row': 1, 'column': column})
        if subtype not in TYPES or ("data-series-type" in h.attrs and subtype not in CARTESIAN):
            invalid('CHART_E_TYPE', "非法系列类型", {'row': 1, 'column': column, 'attribute': 'data-series-type'})
        if axis not in {"primary", "secondary"}:
            invalid('CHART_E_AXIS', "data-axis必须为primary/secondary", {'row': 1, 'column': column, 'attribute': 'data-axis'})
        if kind not in CARTESIAN and (subtype != kind or axis != "primary"):
            invalid('CHART_E_AXIS', "饼/环/散点不支持组合或次轴", {'row': 1, 'column': column})
        if kind in CARTESIAN and subtype not in CARTESIAN:
            invalid('CHART_E_TYPE', "组合图只允许column/bar/line/area", {'row': 1, 'column': column})
        if kind == "bar" and (subtype != "bar" or axis != "primary"):
            invalid('CHART_E_AXIS', "横条不支持混合方向或次轴", {'row': 1, 'column': column})
        if kind != "bar" and subtype == "bar":
            invalid('CHART_E_AXIS', "组合图不能混合横向与纵向", {'row': 1, 'column': column})
        s = {"name": name, "values": []}
        if subtype != kind:
            s["type"] = subtype
        if axis == "secondary":
            s["axis"] = axis
        series.append(s)
    if kind in {"pie", "doughnut"} and len(series) != 1:
        invalid('CHART_E_PIE_SERIES', "饼图和环图只允许一个系列")
    rows = body.elements()
    if not rows or len(rows) > 1000 or any(r.tag != "tr" for r in rows):
        invalid('CHART_E_LIMIT' if len(rows) > 1000 else 'CHART_E_STRUCTURE', "tbody必须含1到1000行数据")
    if len(rows) * len(series) > 10000:
        invalid('CHART_E_LIMIT', "每图总数据点不能超过10000")
    categories, xs = [], []
    for row_index, row in enumerate(rows, 2):
        cells = row.elements()
        if len(cells) != len(headers) or cells[0].tag != "th" or any(c.tag != "td" for c in cells[1:]):
            invalid('CHART_E_STRUCTURE', "数据表必须矩形，首列th、其余td", {'row': row_index, 'column': 1})
        if cells[0].attrs:
            invalid('CHART_E_ATTR', "类别单元格不允许系列属性", {'row': row_index, 'column': 1, 'attribute': next(iter(cells[0].attrs))})
        label = _plain(cells[0])
        if kind == "scatter":
            try:
                xs.append(numeric(label, allow_empty=False))
            except ChartError:
                invalid('CHART_E_SCATTER_X', '散点X必须是可保留的有限数值', {'row': row_index, 'column': 1})
        else:
            if not label:
                invalid('CHART_E_EMPTY_LABEL', "类别名不能为空", {'row': row_index, 'column': 1})
            categories.append(label)
        for column, (s, cell) in enumerate(zip(series, cells[1:]), 2):
            try:
                s["values"].append(numeric(_plain(cell)))
            except ChartError as error:
                error.details.setdefault('location', {'row': row_index, 'column': column})
                raise
    if kind == "scatter":
        for s in series:
            s["x"] = list(xs)
    if stacking != "none" and any(s.get("axis", "primary") != "primary" or s.get("type", kind) != kind for s in series):
        invalid('CHART_E_STACK_DATA', "堆积图必须同类型、同轴、单组")
    if stacking != "none" and any(v is None for s in series for v in s["values"]):
        invalid('CHART_E_PERCENT_DATA' if stacking == 'percent' else 'CHART_E_STACK_DATA', "堆积图不支持缺测，保留原表格")
    if all(s.get("axis", "primary") == "secondary" for s in series):
        invalid('CHART_E_AXIS', "次轴必须同时有主轴系列", {'attribute': 'data-axis'})
    if stacking == "percent":
        if any(v is None or v < 0 for s in series for v in s["values"]):
            invalid('CHART_E_PERCENT_DATA', "百分比堆积只允许非负、非空原始值")
        if any(not math.isfinite(sum(row)) or sum(row) <= 0 for row in zip(*(s["values"] for s in series))):
            invalid('CHART_E_PERCENT_DATA', "百分比堆积每类别合计必须大于零")
    if kind in {"pie", "doughnut"} and any(v is None or v < 0 for v in series[0]["values"]):
        invalid('CHART_E_PIE_SERIES', "饼/环只允许非负、非空原始值")
    if kind in {"pie", "doughnut"} and (not math.isfinite(sum(series[0]["values"])) or sum(series[0]["values"]) <= 0):
        invalid('CHART_E_PIE_SERIES', "饼/环总和必须有限且大于零")
    texts = [title, *categories, *(s["name"] for s in series)]
    if any(len(t.encode("utf-8")) > 4096 for t in texts) or sum(len(t.encode("utf-8")) for t in texts) > 1024 * 1024:
        invalid('CHART_E_LIMIT', "单项图表文字限4096字节、总文字限1MiB")
    return {"type": kind, "stacking": stacking, "categories": categories,
            "series": series, "title": title, "dataLabels": data_labels,
            **({'colors': [color.lstrip('#').upper() for color in colors]} if colors is not None else {})}


def adapt_chart_html(source, capabilities, chart_indices=None, table_note=False):
    """仅改写新图figure的起始标签；保图引用及所有源数据保持不动。"""
    parser = ChartParser(source)
    parser.feed(source)
    parser.close()
    changes, warnings, index = [], [], 0
    for node in parser.root.descendants():
        classes = (node.attrs.get('class') or '').split()
        if node.tag != 'figure' or 'ooxml-chart' not in classes or 'tdoc-chart-preserved' in classes:
            continue
        index += 1
        if chart_indices is not None and index not in chart_indices:
            continue
        attrs = dict(node.attrs)
        if not capabilities['native_chart_html']:
            attrs.pop('data-chart', None)
            remaining = [name for name in classes if name != 'ooxml-chart']
            if remaining:
                attrs['class'] = ' '.join(remaining)
            else:
                attrs.pop('class', None)
            code = 'NATIVE_CHART_UNSUPPORTED_DOWNGRADED'
            message = '当前引擎或调用入口不支持数据图表，数据以普通表格呈现'
        else:
            try:
                data = strict_json(attrs.get('data-chart', ''))
            except ChartError:
                continue
            if not isinstance(data, dict):
                continue
            omitted = [(key, code, message) for key, flag, code, message in (
                ('colors', 'chart_colors', 'NATIVE_CHART_COLORS_UNSUPPORTED_OMITTED',
                 '当前引擎或调用入口不支持图表配色，已保留原始数据并使用默认配色'),
                ('dataLabels', 'chart_data_labels', 'NATIVE_CHART_DATA_LABELS_UNSUPPORTED_OMITTED',
                 '当前引擎或调用入口不支持图表数值标签，已保留图表但不显示数值标签'))
                if key in data and not capabilities.get(flag)]
            if not omitted:
                continue
            for key, _, _ in omitted:
                data.pop(key)
            attrs['data-chart'] = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
            tag = '<figure' + ''.join(' %s="%s"' % (key, html.escape(value or '', quote=True)) for key, value in attrs.items()) + '>'
            changes.append((node.start, node.open_end, tag))
            warnings += [{'code': code, 'message': message} for _, code, message in omitted]
            continue
        tag = '<figure' + ''.join(' %s="%s"' % (key, html.escape(value or '', quote=True)) for key, value in attrs.items()) + '>'
        changes.append((node.start, node.open_end, tag))
        if table_note:
            if node.end <= node.start:
                raise ChartError('图表未闭合，需先修复HTML结构再降为普通表格')
            changes.append((node.end, node.end, '<p>数据以表格形式呈现。</p>'))
        warnings.append({'code': code, 'message': message})
    for start, end, replacement in sorted(changes, key=lambda change: (change[0], change[1]), reverse=True):
        source = source[:start] + replacement + source[end:]
    return source, warnings


def fallback_invalid_charts(source, after_retry=False):
    from chart_diagnostics import diagnostic_action
    analysis = analyze_charts(source)
    if analysis['errors']:
        raise ChartError('原图引用非法，不能通过新图降级继续覆盖')
    selected = [issue for issue in analysis['warnings']
                if diagnostic_action(issue, after_retry) == 'table']
    indices = {issue['chart'] for issue in selected}
    effective, _ = adapt_chart_html(source, {'native_chart_html': False, 'chart_colors': False},
                                   chart_indices=indices, table_note=True)
    return effective, selected


def design_warnings(charts, chart_colors, chart_indices):
    warnings, first_palette = [], None
    for index, chart in zip(chart_indices, charts):
        kind, labels, series = chart['type'], chart['categories'], chart['series']
        def warn(code, message):
            warnings.append({'code': code, 'chart': index, 'message': message, 'action': 'notice'})
        if kind in {'pie', 'doughnut'} and len(labels) > 5:
            warn('CHART_W_PIE_TOO_MANY', '饼/环类别超过5，改排序横条或使用有来源的其他项')
        if kind == 'bar' and len(series) == 1:
            values = [value for value in series[0]['values'] if value is not None]
            if not (all(a <= b for a, b in zip(values, values[1:])) or all(a >= b for a, b in zip(values, values[1:]))):
                warn('CHART_W_BAR_UNSORTED', '横条数值未排序，建议按来源排序')
        if len(series) > 6:
            warn('CHART_W_TOO_MANY_SERIES', '系列超过6，优先拆图或使用有来源的其他项')
        if kind == 'column' and any(len(re.findall(r'[\u3400-\u9fff]', label)) > 6 or len(label) > 12 for label in labels):
            warn('CHART_W_LONG_LABEL_COLUMN', '纵柱类别标签较长，建议改横条')
        if kind == 'line' and len(series[0]['values']) < 4:
            warn('CHART_W_LINE_FEW_POINTS', '折线少于4个点，建议改柱图')
        palette = chart.get('colors')
        if chart_colors and not palette:
            warn('CHART_W_NO_PALETTE', '补入design-token统一图表色板')
        if palette:
            if first_palette is None:
                first_palette = palette
            elif palette != first_palette:
                warn('CHART_W_INCONSISTENT_PALETTE', '同文档图表色板不一致，请统一')
    return warnings


def redundant_table_warnings(charts, chart_indices, root, figures):
    """图与查数表重复呈现同一数据 → CHART_W_REDUNDANT_TABLE（仅提醒，不阻断）。

    匹配口径（保守，宁漏勿误）：普通表格（figure 之外）的数值集合恰好覆盖某图
    表的全部数值（不允许表格带额外数值），且图表类别标签都出现在表格文本中。
    """
    warnings = []
    if not charts:
        return warnings

    def cell_number(text):
        text = text.strip(" \t\r\n\f")
        return float(text) if text and NUMBER.fullmatch(text) and len(text) <= 128 else None

    for table in (n for n in root.descendants() if n.tag == "table"):
        if any(figure.start <= table.start < figure.end for figure in figures):
            continue  # figure 内的数据源表（已被图表消费）
        texts, values = set(), set()
        for cell in table.descendants():
            if cell.tag not in ("th", "td"):
                continue
            text = cell.text().strip()  # 普通表格单元格常含 <p>/<span>，只取文字比对，不按图表纯文本规则校验
            if not text:
                continue
            texts.add(text)
            number = cell_number(text)
            if number is not None:
                values.add(number)
        if len(values) < 2:
            continue
        for index, chart in zip(chart_indices, charts):
            chart_values = {float(v) for series in chart['series']
                            for v in series['values'] if v is not None}
            category_numbers = {float(c) for c in chart['categories'] if cell_number(c) is not None}
            if len(chart_values) < 2 or not chart_values <= values:
                continue
            if not values <= chart_values | category_numbers:
                continue  # 表格含图表之外的数值（如派生列）→ 有增量信息，不算纯重复
            if not set(chart['categories']) <= texts:
                continue
            warnings.append({'code': 'CHART_W_REDUNDANT_TABLE', 'chart': index, 'action': 'notice',
                             'message': '查数表与图表数据重复：数据点少时把关键数字写进图题或图后洞察句，删除重复表格；'
                                        '仅当数据点/系列多到图上读不出精确值或需逐项抄录时才保留查数表'})
    return warnings


def analyze_charts(source, chart_colors=True):
    """无效新图回退表格；原图引用非法为硬错误。不改写任何输入。"""
    parser = ChartParser(source)
    parser.feed(source)
    parser.close()
    charts, warnings, spans, errors, preserved, order, chart_indices = [], [], [], [], [], [], []
    figures = [n for n in parser.root.descendants() if n.tag == "figure" and
               ({"ooxml-chart", "tdoc-chart-preserved"} & set((n.attrs.get("class") or "").split()) or
                "data-tdoc-chart-ref" in n.attrs)]
    for node in parser.root.descendants():
        if node.tag != "figure" and ("data-tdoc-chart-ref" in node.attrs or "tdoc-chart-preserved" in (node.attrs.get("class") or "").split()):
            errors.append({"code": "CHART_PRESERVATION_ERROR", "message": "原图ref只能出现在figure.tdoc-chart-preserved"})
    new_count = 0
    for figure in figures:
        classes = set((figure.attrs.get("class") or "").split())
        if "tdoc-chart-preserved" in classes or "data-tdoc-chart-ref" in figure.attrs:
            ref = figure.attrs.get("data-tdoc-chart-ref") or ""
            try:
                if classes != {"tdoc-chart-preserved"} or set(figure.attrs) != {"class", "data-tdoc-chart-ref"}:
                    raise ChartError("原图引用必须仅含tdoc-chart-preserved和data-tdoc-chart-ref")
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", ref):
                    raise ChartError("原图ref必须为1到128位ASCII字母、数字、下划线或连字符")
                if ref in preserved:
                    raise ChartError("重复原图ref")
                if figure.end <= figure.start or figure.errors or len(figure.elements()) != 1 or figure.elements()[0].tag != "figcaption":
                    raise ChartError("原图引用必须闭合且恰含一个figcaption")
                caption = figure.elements()[0]
                if caption.attrs or caption.errors or any(isinstance(c, str) and c.strip(" \t\r\n\f") for c in figure.children):
                    raise ChartError("原图引用有额外属性或文本")
                _plain(caption)
                preserved.append(ref)
                order.append({"kind": "preserved", "ref": ref})
                spans.append((figure.start, figure.end))
            except ChartError as e:
                errors.append({"code": "CHART_PRESERVATION_ERROR", "message": str(e)})
            continue
        new_count += 1
        try:
            if any(n.tag == "figure" for n in figure.descendants()) or any(figure in parent.descendants() for parent in figures if parent is not figure):
                invalid('CHART_E_STRUCTURE', "图表不能嵌套figure")
            spec = parse_figure(figure)
            order.append({"kind": "new", "index": len(charts)})
            charts.append(spec)
            chart_indices.append(new_count)
            spans.append((figure.start, figure.end))
        except (ChartError, ValueError, TypeError) as e:
            from chart_diagnostics import load_diagnostics
            code = getattr(e, 'details', {}).get('code', 'CHART_E_STRUCTURE')
            source_line = source.count('\n', 0, figure.start) + 1
            source_column = figure.start - source.rfind('\n', 0, figure.start)
            location = getattr(e, 'details', {}).get('location', {'line': source_line, 'column': source_column})
            action = load_diagnostics()[code]['action']
            position = ('第%d行第%d列' % (location['row'], location['column']) if 'row' in location and 'column' in location
                        else '属性' + location['attribute'] if 'attribute' in location
                        else 'HTML第%d行第%d列' % (location['line'], location['column']))
            warnings.append({"code": code, "chart": new_count, "location": location, "action": action,
                             "message": position + ': ' + str(e), "fallback": "table"})
    warnings.extend(design_warnings(charts, chart_colors, chart_indices))
    warnings.extend(redundant_table_warnings(charts, chart_indices, parser.root, figures))
    return {"chart_count": new_count, "valid_count": len(charts),
            "fallback_count": sum(not issue['code'].startswith('CHART_W_') for issue in warnings), "charts": charts,
            "preserved_count": len(preserved), "preserved_refs": preserved, "order": order,
            "warnings": warnings, "errors": errors, "spans": spans}


def chart_summary(analysis):
    return {k: analysis[k] for k in ("chart_count", "valid_count", "fallback_count", "preserved_count", "warnings", "errors")}


def without_native_charts(source, analysis=None):
    """正文完整性检查不应把已转换为图表的数据表误判为丢失正文。"""
    analysis = analysis or analyze_charts(source)
    for begin, end in sorted(analysis["spans"], reverse=True):
        source = source[:begin] + source[end:]
    return source


def _literal(node, role, strings=False):
    data = node.find("c:" + role, NS)
    if data is None:
        return None
    if role == "tx":
        direct = data.find("c:v", NS)
        if direct is not None:
            return [direct.text or ""]
    cache = next((e for e in data.iter() if e.tag.rsplit("}", 1)[-1] in {"numCache", "numLit", "strCache", "strLit"}), None)
    if cache is None:
        raise ChartError("图表缺少缓存/字面量数据: " + role)
    count = cache.find("c:ptCount", NS)
    if count is None:
        raise ChartError("图表数据缺少ptCount")
    size = int(count.attrib["val"])
    if size < 0 or size > 1000:
        raise ChartError("图表数据点数越界")
    values, seen = [None] * size, set()
    for pt in cache.findall("c:pt", NS):
        index = int(pt.attrib["idx"])
        if index < 0 or index >= size or index in seen:
            raise ChartError("图表数据下标非法或重复")
        seen.add(index)
        text = pt.findtext("c:v", "", NS)
        values[index] = text if strings else numeric(text, allow_empty=False)
    return values


def _chart_spec(root):
    plot = root.find("c:chart/c:plotArea", NS)
    if plot is None:
        raise ChartError("缺少plotArea")
    axes = {a.find("c:axId", NS).get("val"): a for a in plot if a.tag.rsplit("}", 1)[-1] in {"valAx", "catAx"} and a.find("c:axId", NS) is not None}
    records, main, stacking, categories = [], None, "none", []
    tags = {"barChart": "column", "lineChart": "line", "areaChart": "area", "pieChart": "pie", "doughnutChart": "doughnut", "scatterChart": "scatter"}
    for group in plot:
        kind = tags.get(group.tag.rsplit("}", 1)[-1])
        if not kind:
            continue
        if kind == "column" and group.find("c:barDir", NS) is not None and group.find("c:barDir", NS).get("val") == "bar":
            kind = "bar"
        if main is None:
            main = kind
        g = group.find("c:grouping", NS)
        if g is not None and g.get("val") in {"stacked", "percentStacked"}:
            stacking = "percent" if g.get("val") == "percentStacked" else "stacked"
        secondary = any(axes.get(a.get("val")) is not None and axes[a.get("val")].find("c:axPos", NS) is not None and axes[a.get("val")].find("c:axPos", NS).get("val") == "r" for a in group.findall("c:axId", NS))
        for ser in group.findall("c:ser", NS):
            idx = ser.find("c:idx", NS)
            item = {"name": (_literal(ser, "tx", True) or [""])[0],
                    "values": _literal(ser, "yVal" if kind == "scatter" else "val"),
                    "type": kind, "axis": "secondary" if secondary else "primary"}
            if kind == "scatter":
                item["x"] = _literal(ser, "xVal")
            else:
                cats = _literal(ser, "cat", True)
                if categories and categories != cats:
                    raise ChartError("各系列类别不一致")
                categories = cats
            records.append((int(idx.get("val")) if idx is not None else len(records), item))
    if not records:
        raise ChartError("图表没有受支持的系列")
    return {"type": main, "stacking": stacking, "categories": categories,
            "series": [s for _, s in sorted(records, key=lambda r: r[0])]}


def _same(actual, expected):
    if isinstance(expected, (float, int)) and not isinstance(expected, bool):
        return isinstance(actual, (float, int)) and not isinstance(actual, bool) and actual == expected
    if isinstance(expected, list):
        return isinstance(actual, list) and len(actual) == len(expected) and all(_same(a, b) for a, b in zip(actual, expected))
    return actual == expected


def _identity(spec):
    return {"stacking": spec["stacking"], "categories": spec["categories"],
            "series": [{"name": s["name"], "values": s["values"],
                        "type": s.get("type", spec["type"]), "axis": s.get("axis", "primary"),
                        **({"x": s["x"]} if "x" in s else {})} for s in spec["series"]]}


def _actual_chart_summary(root, index):
    title_node = root.find('c:chart/c:title', NS)
    title = ''.join(node.text or '' for node in title_node.iter()
                    if node.tag.rsplit('}', 1)[-1] in {'t', 'v'}) if title_node is not None else ''
    try:
        spec = _chart_spec(root)
        return {'index': index, 'type': '+'.join(dict.fromkeys(series['type'] for series in spec['series'])),
                'title': title, 'series_names': [series['name'] for series in spec['series']],
                'point_count': sum(len(series['values']) for series in spec['series'])}
    except (ChartError, ValueError, TypeError, AttributeError):
        # opaque旧图可超出新图解析子集，未知项不能用输入意图补写。
        return {'index': index, 'type': 'unknown', 'title': title, 'series_names': [], 'point_count': None}


def source_chart_counts(data):
    def count(key, default=0):
        value = data.get(key, default)
        if isinstance(value, bool) or not isinstance(value, (str, int)) or not str(value).isdigit():
            raise ChartError('[CHART-SOURCE] 导出未返回合法' + key)
        return int(value)
    actual = count('chart_count')
    refs = count('chart_ref_count', actual)
    if count('unpreservable_chart_count') or data.get('chart_preservation_supported') is False:
        raise ChartError('[CHART-SOURCE] 无法完整保留该源的全部图表，请保留原文档并调整处理范围')
    if 'chart_preservation_supported' in data and type(data['chart_preservation_supported']) is not bool:
        raise ChartError('[CHART-SOURCE] 图表保留状态无效')
    if refs > actual or bool(refs) != bool(actual):
        raise ChartError('[CHART-SOURCE] 图表引用数超过实际图表数')
    return actual, refs


def verify_docx_charts(path, analysis, preserved_verified=False, preserved_chart_count=None):
    """只比较HTML里的有效新图；旧引擎降表或改数不能算成功。"""
    issues, actual, summaries = [], [], []
    expected = analysis["charts"]
    if analysis.get("preserved_count") and not preserved_verified:
        return {"passed": False, "expected": len(expected), "actual": None, 'charts_summary': [],
                "issues": ["[CHART-PRESERVE] 原图需要宿主私有manifest及源文档资源校验，不能独立验证或重画"]}
    if not (analysis["chart_count"] or analysis.get("preserved_count")):
        return {"passed": True, "expected": 0, "actual": 0, "issues": [], 'charts_summary': []}
    preserved = analysis.get('preserved_count', 0) if preserved_chart_count is None else preserved_chart_count
    expected_total = len(expected) + preserved
    try:
        if type(preserved) is not int or preserved < analysis.get('preserved_count', 0):
            raise ChartError('实际原图实例数无效')
        with zipfile.ZipFile(path) as package:
            doc = ET.fromstring(package.read("word/document.xml"))
            refs = [node for node in doc.iter() if node.tag in {"{" + NS["c"] + "}chart", CHART_EX}]
            drawings = [node for node in doc.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}drawing')]
            groups = [[node for node in drawing.iter() if node in refs] for drawing in drawings]
            groups = [group for group in groups if group]
            if sum(map(len, groups)) != len(refs):
                raise ChartError('图表引用未归属于唯一drawing')
            if len(groups) != len(analysis['order']):
                issues.append('[CHART-OUTPUT] 图形组数与HTML图表位置不符')
            rels = ET.fromstring(package.read("word/_rels/document.xml.rels")) if refs else []
            targets = {r.get("Id"): r for r in rels}
            roots = {}
            for ref in refs:
                rid = ref.get("{" + NS["r"] + "}id")
                relation = targets.get(rid)
                if relation is None or relation.get("TargetMode") == "External":
                    raise ChartError("图表关系缺失或指向外部")
                target = relation.get("Target", "")
                target = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join("word", target))
                root = ET.fromstring(package.read(target))
                roots[ref] = root
                actual.append(root)
                summaries.append(_actual_chart_summary(root, len(actual)))
            if len(actual) != expected_total:
                issues.append("[CHART-OUTPUT] 原生图表数不符: expected=%d actual=%d；不能把表格降级报告为成功" % (expected_total, len(actual)))
            actual_preserved = 0
            for index, (group, slot) in enumerate(zip(groups, analysis["order"]), 1):
                if slot["kind"] == "preserved":
                    actual_preserved += len(group)
                    continue  # 完整PB与资源的保留已由宿主私有manifest核验。
                if len(group) != 1:
                    issues.append('[CHART-OUTPUT] 第%d个新图位置包含多张图表' % index)
                    continue
                root = roots[group[0]]
                got, want = _chart_spec(root), expected[slot["index"]]
                if any(v is None for series in want["series"] for v in series["values"]):
                    blanks = root.find("c:chart/c:dispBlanksAs", NS)
                    if blanks is not None and blanks.get("val") != "gap":
                        issues.append("[CHART-OUTPUT] 第%d个图表缺测被设为补零或跨点连线" % index)
                a, b = _identity(got), _identity(want)
                if not all(_same(a[k], b[k]) if k != "series" else len(a[k]) == len(b[k]) and all(set(x) == set(y) and all(_same(x[t], y[t]) for t in y) for x, y in zip(a[k], b[k])) for k in b):
                    issues.append("[CHART-OUTPUT] 第%d个图表类型、轴或数据与源HTML不一致" % index)
                title = want.get("title", "")
                visible = "".join(n.text or "" for n in doc.iter() if n.tag.rsplit("}", 1)[-1] == "t")
                visible += "".join(n.text or "" for n in root.iter() if n.tag.rsplit("}", 1)[-1] in {"t", "v"})
                if title and title not in visible:
                    issues.append("[CHART-OUTPUT] 第%d个图表题注缺失" % index)
            if actual_preserved != preserved:
                issues.append('[CHART-OUTPUT] 保存的原图实例数与宿主确认不符')

    except (OSError, KeyError, ValueError, ET.ParseError, zipfile.BadZipFile) as e:
        issues.append("[CHART-OUTPUT] 无法校验图表: " + str(e))
    return {"passed": not issues, "expected": expected_total, "actual": len(actual), "issues": issues,
            'charts_summary': summaries}


def main(argv=None):
    parser = argparse.ArgumentParser(description="A原生图表HTML校验")
    parser.add_argument("--html", required=True)
    parser.add_argument("--docx")
    args = parser.parse_args(argv)
    with open(args.html, encoding="utf-8") as f:
        report = analyze_charts(f.read())
    if args.docx:
        report["output"] = verify_docx_charts(args.docx, report)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 1 if report["errors"] or ("output" in report and not report["output"]["passed"]) else 0


if __name__ == "__main__":
    sys.exit(main())
