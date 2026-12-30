#!/usr/bin/env python3
"""按共享诊断动作将非法新图改为普通表格；原图引用错误始终失败。"""
import argparse
import json
from pathlib import Path
import sys
from chart_html import analyze_charts, fallback_invalid_charts
from chart_diagnostics import diagnostic_action


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--html', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--after-retry', action='store_true')
    args = parser.parse_args(argv)
    try:
        source = Path(args.html).read_text(encoding='utf-8')
        effective, selected = fallback_invalid_charts(source, args.after_retry)
        remaining = analyze_charts(effective)
        actions = {diagnostic_action(issue, args.after_retry) for issue in remaining['warnings'] + remaining['errors']}
        next_action = 'abort' if 'abort' in actions else 'retry' if 'retry' in actions else 'table' if 'table' in actions else 'done'
        Path(args.out).write_text(effective, encoding='utf-8')
        report = {'success': next_action == 'done', 'next_action': next_action,
                  'output_path': str(Path(args.out).resolve()), 'downgraded_count': len(selected)}
    except Exception as error:
        report = {'success': False, 'next_action': 'abort', 'error': '[charts] ' + str(error)}
    print(json.dumps(report, ensure_ascii=False))
    return 0 if report['success'] else 1


if __name__ == '__main__':
    sys.exit(main())
