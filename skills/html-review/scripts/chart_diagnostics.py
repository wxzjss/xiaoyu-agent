"""读取随插件发布的图表诊断动作。"""
import json
import re
from pathlib import Path


def load_diagnostics():
    here = Path(__file__).resolve().parent
    path = here / 'chart_diag_codes.json'
    if not path.is_file():
        raise ValueError('图表诊断码表缺失，请重新安装插件')
    data = json.loads(path.read_text(encoding='utf-8'))
    if type(data.get('version')) is not int or data['version'] != 1:
        raise ValueError('图表诊断码表版本不支持')
    result = {}
    for item in data['diagnostics']:
        if item['code'] in result or item['action'] not in {'retry', 'table'} or not item['fix']:
            raise ValueError('图表诊断码表无效')
        result[item['code']] = item
    return result


def diagnostic_action(issue, after_retry=False):
    code = issue.get('code', '')
    if code.startswith('CHART_W_'):
        return 'notice'
    if code == 'CHART_TABLE_FALLBACK':
        return 'table'
    action = load_diagnostics().get(code, {}).get('action', 'abort')
    return 'table' if after_retry and action == 'retry' else action


def preservation_next_action(message):
    actions = {'CHART_REF_UNKNOWN': 're_export', 'CHART_REF_DUPLICATE': 'fix_html',
               'CHART_REF_MISSING': 'fix_html', 'CHART_SOURCE_STALE': 're_export',
               'CHART_ASSET_COPY_FAILED': 'retry_once', 'CHART_MANIFEST_REQUIRED': 'abort'}
    match = re.search(r'(?:^|失败:\s*)(CHART_[A-Z_]+)(?=[:\s]|$)', message)
    return actions.get(match.group(1), 'abort') if match else None
