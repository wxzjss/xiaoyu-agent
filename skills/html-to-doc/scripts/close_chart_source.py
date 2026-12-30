#!/usr/bin/env python3
"""转换收尾：仅由编排层在源会话归属为本流程时调用，不查询或关闭其它会话。"""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from convert_doc import _call


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--session-id', required=True)
    args = parser.parse_args()
    try:
        if not args.session_id.strip():
            raise ValueError('源会话ID不能为空')
        _call('close_file', {'file_id': args.session_id})
    except (Exception, SystemExit) as error:
        print(json.dumps({'success': False, 'error': str(error)}, ensure_ascii=False))
        return 1
    print(json.dumps({'success': True, 'closed_session_id': args.session_id}, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
