"""HTML工具的细分能力，未知值不视为支持；不按引擎包版本推断。"""


def tool_capabilities(tool):
    tool = tool if isinstance(tool, dict) else {}
    schema = tool.get('inputSchema') or {}
    meta = tool.get('_meta') or {}
    schema = schema if isinstance(schema, dict) else {}
    meta = meta if isinstance(meta, dict) else {}
    marker = meta.get('x-native-chart-html', schema.get('x-native-chart-html'))
    native = type(marker) is int and marker == 1
    # Go 在线侧 Tool 无 _meta 字段，特性声明落在 inputSchema.Extensions
    features = meta.get('x-native-chart-html-features', schema.get('x-native-chart-html-features'))
    features = features if isinstance(features, dict) else {}
    colors = native and features.get('colors') is True
    data_labels = native and features.get('dataLabels') is True
    return {'native_chart_html': native, 'chart_colors': colors, 'chart_data_labels': data_labels}


def probe_capabilities(listed, write_name, read_name):
    tools = {tool.get('name'): tool for tool in listed.get('tools', []) if isinstance(tool, dict)}
    result = tool_capabilities(tools.get(write_name))
    properties = tools.get(write_name, {}).get('inputSchema', {}).get('properties', {})
    if read_name in tools:
        # 线上入口 / 旧版本地引擎：读工具仍在 tools/list，按它自己的 schema 判断。
        read_native = tool_capabilities(tools[read_name])['native_chart_html']
    else:
        # 本地新版引擎：doc_convert_to_html 不在 MCP（只走 /localapi），读 schema 不再可行，
        # 由写工具 _meta 的 x-native-chart-html-export 声明导出入口的原生图表能力。
        meta = tools.get(write_name, {}).get('_meta') or {}
        marker = meta.get('x-native-chart-html-export') if isinstance(meta, dict) else None
        read_native = type(marker) is int and marker == 1
    result['chart_preservation'] = (result['native_chart_html'] and read_native
        and {'chart_manifest_id', 'chart_source_file_id'} <= set(properties))
    return result
