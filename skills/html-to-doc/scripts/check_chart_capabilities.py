#!/usr/bin/env python3
"""S2前只读探测实际HTML入口，不打开文档、不按包版本猜测。"""
import json
import argparse
import sys
from convert_doc import edsdk
from chart_capabilities import probe_capabilities


def main():
    argparse.ArgumentParser(description=__doc__).parse_args()
    try:
        result = probe_capabilities(edsdk._rpc('tools/list', {}), 'doc_insert_html_content', 'doc_convert_to_html')
    except (Exception, SystemExit) as error:
        print(json.dumps({'success': False, 'native_chart_html': False, 'chart_colors': False,
                          'chart_data_labels': False,
                          'chart_preservation': False, 'error': str(error)}, ensure_ascii=False))
        return 1
    print(json.dumps({'success': True, **result}, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
