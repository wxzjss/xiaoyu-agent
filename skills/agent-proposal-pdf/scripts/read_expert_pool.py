#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
read_expert_pool.py - 动态读取 WorkBuddy 默认专家池，按关键词/分类/类型查询专家和专家团。

数据源：~/.workbuddy/app/cache/experts/manifest.json
用法：
  python3 read_expert_pool.py                          # 列出全部（默认 limit=20）
  python3 read_expert_pool.py --keyword 销售           # 按关键词搜索
  python3 read_expert_pool.py --keyword 数据分析 --type team  # 搜专家团
  python3 read_expert_pool.py --category 销售商务       # 按分类名筛选
  python3 read_expert_pool.py --category 07-SalesCommerce  # 按分类 id 筛选
  python3 read_expert_pool.py --type team --limit 50    # 列出全部专家团
  python3 read_expert_pool.py --keyword 财务 --json     # JSON 输出（供程序消费）
  python3 read_expert_pool.py --stats                   # 只看统计
"""

import argparse
import json
import os
import sys
from pathlib import Path

MANIFEST_PATH = Path.home() / ".workbuddy" / "app" / "cache" / "experts" / "manifest.json"


def load_manifest():
    if not MANIFEST_PATH.exists():
        print(f"错误：专家池文件不存在：{MANIFEST_PATH}", file=sys.stderr)
        print("请确认 WorkBuddy 已启动并缓存专家市场数据。", file=sys.stderr)
        sys.exit(1)
    try:
        with open(MANIFEST_PATH, encoding="utf-8") as f:
            return json.load(f)
    except json.JSONDecodeError as e:
        print(f"错误：专家池文件解析失败：{e}", file=sys.stderr)
        sys.exit(1)


def get_zh(field, fallback_en=True):
    """从中英字典字段取中文，fallback 英文，再 fallback 空串。"""
    if field is None:
        return ""
    if isinstance(field, str):
        return field
    if isinstance(field, dict):
        zh = field.get("zh") or field.get("zh-CN") or field.get("cn")
        if zh:
            return zh
        if fallback_en:
            return field.get("en", "")
    return str(field)


def get_tags_zh(tags):
    """从 tags 数组取中文标签列表。"""
    if not tags or not isinstance(tags, list):
        return []
    result = []
    for t in tags:
        zh = get_zh(t)
        if zh:
            result.append(zh)
    return result


def build_category_map(manifest):
    """categoryId -> categoryName(zh) 映射。"""
    cmap = {}
    for c in manifest.get("categories", []):
        cid = c.get("id", "")
        cmap[cid] = get_zh(c.get("name"))
    return cmap


def match_keyword(expert, keyword):
    """关键词在 displayName/profession/description/tags 中模糊匹配（大小写不敏感）。"""
    if not keyword:
        return True
    kw = keyword.lower()
    fields = [
        get_zh(expert.get("displayName")),
        get_zh(expert.get("profession")),
        get_zh(expert.get("description")),
        " ".join(get_tags_zh(expert.get("tags"))),
    ]
    return any(kw in f.lower() for f in fields if f)


def match_category(expert, category_query, category_map):
    """按分类 id 或分类名匹配。"""
    if not category_query:
        return True
    q = category_query.lower()
    cid = expert.get("categoryId", "")
    cname = category_map.get(cid, "")
    # 匹配 id 或中文名（包含）
    return q == cid.lower() or q in cname.lower()


def match_type(expert, type_filter):
    """按 expertType 筛选。"""
    if not type_filter or type_filter == "all":
        return True
    return expert.get("expertType", "") == type_filter


def format_expert(expert, category_map):
    """格式化单条专家为可读字符串。"""
    name = get_zh(expert.get("displayName"))
    prof = get_zh(expert.get("profession"))
    etype = expert.get("expertType", "")
    type_label = "专家团" if etype == "team" else "专家"
    cid = expert.get("categoryId", "")
    cname = category_map.get(cid, cid)
    tags = get_tags_zh(expert.get("tags"))
    tags_str = "、".join(tags[:4]) if tags else "-"
    return f"[{type_label}] {name} | {prof} | 分类:{cname} | 标签:{tags_str}"


def main():
    parser = argparse.ArgumentParser(
        description="动态读取 WorkBuddy 默认专家池，按关键词/分类/类型查询",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    parser.add_argument("--keyword", "-k", default="", help="关键词搜索（在名称/职业/描述/标签中匹配）")
    parser.add_argument("--category", "-c", default="", help="按分类 id 或中文名筛选（如 '销售商务' 或 '07-SalesCommerce'）")
    parser.add_argument("--type", "-t", choices=["agent", "team", "all"], default="all", help="专家类型：agent=单专家，team=专家团，all=全部")
    parser.add_argument("--limit", "-n", type=int, default=20, help="输出数量限制（默认 20，0=全部）")
    parser.add_argument("--json", action="store_true", help="JSON 输出（供程序消费）")
    parser.add_argument("--stats", action="store_true", help="只输出统计信息")
    args = parser.parse_args()

    manifest = load_manifest()
    experts = manifest.get("experts", [])
    category_map = build_category_map(manifest)

    # 统计模式
    if args.stats:
        type_count = {}
        for e in experts:
            t = e.get("expertType", "unknown")
            type_count[t] = type_count.get(t, 0) + 1
        print(f"专家池总数：{len(experts)}")
        print(f"  单专家（agent）：{type_count.get('agent', 0)}")
        print(f"  专家团（team）：{type_count.get('team', 0)}")
        print(f"分类数：{len(manifest.get('categories', []))}")
        print("\n分类列表：")
        for c in manifest.get("categories", []):
            cid = c.get("id", "")
            cname = get_zh(c.get("name"))
            cnt = sum(1 for e in experts if e.get("categoryId") == cid)
            print(f"  {cid}: {cname} ({cnt})")
        return

    # 筛选
    matched = []
    for e in experts:
        if not match_keyword(e, args.keyword):
            continue
        if not match_category(e, args.category, category_map):
            continue
        if not match_type(e, args.type):
            continue
        matched.append(e)

    # 排序：专家团优先，然后按分类
    matched.sort(key=lambda x: (0 if x.get("expertType") == "team" else 1, x.get("categoryId", "")))

    # 限制数量
    limit = args.limit if args.limit > 0 else len(matched)
    output = matched[:limit]

    # JSON 输出
    if args.json:
        result = []
        for e in output:
            result.append({
                "displayName": get_zh(e.get("displayName")),
                "profession": get_zh(e.get("profession")),
                "description": get_zh(e.get("description"))[:120],
                "expertType": e.get("expertType", ""),
                "categoryId": e.get("categoryId", ""),
                "categoryName": category_map.get(e.get("categoryId", ""), ""),
                "tags": get_tags_zh(e.get("tags")),
            })
        print(json.dumps({
            "total_matched": len(matched),
            "showing": len(output),
            "experts": result,
        }, ensure_ascii=False, indent=2))
        return

    # 表格输出
    print(f"查询条件：keyword='{args.keyword}' category='{args.category}' type='{args.type}'")
    print(f"匹配：{len(matched)} 条，显示：{len(output)} 条（专家团优先）")
    print("-" * 80)
    if not output:
        print("无匹配结果。用 --stats 查看分类列表，或调整关键词。")
        return
    for e in output:
        print(format_expert(e, category_map))


if __name__ == "__main__":
    main()
