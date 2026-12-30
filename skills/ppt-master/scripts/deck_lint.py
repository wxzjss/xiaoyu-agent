#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ppt-master · deck_lint.py
用真实浏览器渲染，逐页体检演示文稿。抓的是肉眼最容易漏、投屏最容易翻车的问题。

用法：
    python deck_lint.py ./deck/index.html
    python deck_lint.py ./deck/index.html --strict --json

检查项：
    error  content-overflow   内容溢出页面（被裁切）
    error  tiny-text          字号 < 14px（1280 画布基准）
    error  empty-slide        空白页
    error  broken-image       图片加载失败
    error  theme-missing      主题变量未定义
    warn   small-text         字号 13–14px
    warn   too-many-chars     单页文字超量
    warn   out-of-bounds      元素横向越界
    warn   no-notes           缺讲稿备注

退出码：0 通过 / 1 有 error（--strict 下有 warning 也算失败）
"""

import argparse
import json
import sys
from pathlib import Path

PROBE = r"""
() => {
  const slides = Array.prototype.slice.call(document.querySelectorAll('.slide'));
  const de = document.documentElement;
  const cs = getComputedStyle(de);
  const w = parseFloat(cs.getPropertyValue('--w')) || 1280;
  const h = parseFloat(cs.getPropertyValue('--h')) || 720;
  const ratio = de.getAttribute('data-ratio') || '16:9';
  const theme = de.getAttribute('data-theme') || '(none)';

  // 字号按 1280 画布基准归一化，否则 4:3 / 9:16 会误判
  const scRaw = (ratio === '9:16') ? (w / 1000) : (w / 1280);

  // 设计内的辅助元素（眉标、脚注、编号、标签、页码），字号可以小，不按正文字号判
  const AUX = /kicker|tag|foot|cap|cite|small|idx|pill|pg|mid|eyebrow|note|meta|label|badge|\bd\b|\bsh\b|sub|desc/;

  const vars = ['--accent','--bg','--ink','--ink-2','--surface','--line'];
  const missingVars = vars.filter(v => !cs.getPropertyValue(v).trim());

  const pages = slides.map((s, i) => {
    const inner = s.querySelector('.inner');
    const sr = s.getBoundingClientRect();
    const overflow = {
      slide: Math.max(0, s.scrollHeight - s.clientHeight),
      inner: inner ? Math.max(0, inner.scrollHeight - inner.clientHeight) : 0
    };
    const texts = [];
    const all = s.querySelectorAll('*');
    for (let k = 0; k < all.length; k++) {
      const el = all[k];
      if (el.classList.contains('notes')) continue;
      let hasText = false;
      for (let n = 0; n < el.childNodes.length; n++) {
        const c = el.childNodes[n];
        if (c.nodeType === 3 && c.textContent.trim()) { hasText = true; break; }
      }
      if (!hasText) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      // 自身 class + 两层祖先 class：<div class="foot"><span>说明</span></div> 这种
      // 辅助文字自身没有 class，必须靠祖先才能识别，否则会误报字号过小
      const chain = [
        (el.className || '').toString(),
        (el.parentElement && el.parentElement.className || '').toString(),
        (el.parentElement && el.parentElement.parentElement && el.parentElement.parentElement.className || '').toString()
      ].join(' ');
      texts.push({
        tag: el.tagName.toLowerCase(),
        cls: (el.className || '').toString().slice(0, 40),
        aux: AUX.test(chain),
        size: (parseFloat(st.fontSize) || 0) / scRaw,
        text: el.textContent.trim().slice(0, 32),
        oob: (r.right > sr.right + 2) || (r.left < sr.left - 2),
        oobY: r.bottom > sr.bottom + 2
      });
    }
    const raw = (inner || s).textContent || '';   // 注意：用 textContent，innerText 对隐藏页返回空
    const chars = raw.replace(/\s+/g, '').length;
    const imgs = Array.prototype.slice.call(s.querySelectorAll('img')).map(im => ({
      src: (im.getAttribute('src') || '').slice(0, 60),
      ok: im.complete && im.naturalWidth > 0
    }));
    return {
      index: i,
      title: s.getAttribute('data-title') || '(未命名)',
      overflow: overflow,
      chars: chars,
      minSize: texts.length ? Math.min.apply(null, texts.map(t => t.size)) : 0,
      tiny: texts.filter(t => t.size > 0 && t.size < 13 && t.text.length >= 4 && !t.aux)
                 .map(t => t.text + ' @' + t.size.toFixed(1) + 'px').slice(0, 3),
      small: texts.filter(t => t.size >= 13 && t.size < 15 && t.text.length >= 14 && !t.aux)
                  .map(t => t.text + ' @' + t.size.toFixed(1) + 'px').slice(0, 3),
      oob: texts.filter(t => t.oob).map(t => t.text).slice(0, 3),
      oobY: texts.filter(t => t.oobY).map(t => t.text).slice(0, 2),
      imgs: imgs,
      hasNotes: !!s.querySelector('.notes')
    };
  });

  return { w: w, h: h, ratio: ratio, theme: theme, total: slides.length,
           missingVars: missingVars, pages: pages };
}
"""


def main():
    ap = argparse.ArgumentParser(description="PPT Master 演示文稿质检")
    ap.add_argument("html", help="index.html 路径")
    ap.add_argument("--json", action="store_true", help="输出 JSON")
    ap.add_argument("--strict", action="store_true", help="有 warning 也返回非零退出码")
    ap.add_argument("--max-chars", type=int, default=0, help="单页字数上限，默认按比例自动")
    args = ap.parse_args()

    path = Path(args.html).expanduser().resolve()
    if not path.exists():
        sys.exit(f"[x] 文件不存在: {path}")

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        sys.exit("[x] 需要 playwright：pip install playwright && python -m playwright install chromium")

    with sync_playwright() as p:
        try:
            browser = p.chromium.launch()
        except Exception as e:
            sys.exit(f"[x] 无法启动 Chromium，请先执行：python -m playwright install chromium\n    {e}")
        page = browser.new_page(viewport={"width": 1600, "height": 950}, device_scale_factor=1)
        page.goto(path.as_uri())
        # 关键：非激活页是 visibility:hidden，会让字号采集整体跳过；
        # 同时入场动画的 translateY 会被误判成内容溢出。两者都在这里强制归位。
        page.add_style_tag(content="""
            .slide{visibility:visible!important;opacity:1!important;transform:none!important}
            .slide .anim{transform:none!important;opacity:1!important;transition:none!important}
            .hud{display:none!important}
        """)
        page.wait_for_timeout(700)
        data = page.evaluate(PROBE)
        browser.close()

    issues = []  # (level, page_idx, title, msg)

    if data["missingVars"]:
        issues.append(("error", 0, "全局", "主题变量未定义: " + ", ".join(data["missingVars"]) +
                       "（检查 html[data-theme] 是否为合法风格 id）"))

    vertical = data["ratio"] == "9:16"
    char_limit = args.max_chars or (150 if vertical else 175)
    char_hard = int(char_limit * 1.6)

    for pg in data["pages"]:
        n = pg["index"] + 1
        t = pg["title"]
        ov_y = max(pg["overflow"]["slide"], pg["overflow"]["inner"])
        if ov_y > 4:
            issues.append(("error", n, t, f"内容溢出，超出 {ov_y:.0f}px（页面 {data['h']:.0f}px 高）——删内容或换版式"))
        if pg["chars"] < 8 and not pg["imgs"]:
            issues.append(("error", n, t, "空白页：没有文字也没有图片"))
        if pg["minSize"] and pg["minSize"] < 13:
            issues.append(("error", n, t, f"字号过小 {pg['minSize']:.1f}px：{'; '.join(pg['tiny'])}"))
        elif pg["small"]:
            issues.append(("warn", n, t, f"字号偏小：{'; '.join(pg['small'])}"))
        if pg["chars"] > char_hard:
            issues.append(("error", n, t, f"文字太多 {pg['chars']} 字（建议 ≤{char_limit}）——把细节移进讲稿备注"))
        elif pg["chars"] > char_limit:
            issues.append(("warn", n, t, f"文字偏多 {pg['chars']} 字（建议 ≤{char_limit}）"))
        if pg["oob"]:
            issues.append(("warn", n, t, "元素横向越界被裁切：" + "; ".join(pg["oob"])))
        if pg["oobY"]:
            issues.append(("warn", n, t, "元素超出底部：" + "; ".join(pg["oobY"])))
        for im in pg["imgs"]:
            if not im["ok"]:
                issues.append(("error", n, t, f"图片加载失败: {im['src']}"))
        if not pg["hasNotes"]:
            issues.append(("warn", n, t, "缺少 .notes 讲稿备注"))

    errors = [i for i in issues if i[0] == "error"]
    warns = [i for i in issues if i[0] == "warn"]

    if args.json:
        print(json.dumps({
            "file": str(path), "total": data["total"], "theme": data["theme"],
            "ratio": data["ratio"], "errors": len(errors), "warnings": len(warns),
            "issues": [{"level": l, "page": p, "title": t, "message": m} for l, p, t, m in issues],
        }, ensure_ascii=False, indent=2))
    else:
        print("=" * 68)
        print("PPT Master · 质检报告")
        print("=" * 68)
        print(f"文件   {path.name}")
        print(f"规格   {data['total']} 页 · {data['ratio']}（{data['w']:.0f}x{data['h']:.0f}） · 主题 {data['theme']}")
        print(f"字数   单页建议 ≤ {char_limit} 字")
        print("-" * 68)
        if not issues:
            print("全部通过，可以导出。")
        else:
            cur = None
            for lv, pn, t, msg in issues:
                if pn != cur:
                    print(f"\nP{pn}  {t}")
                    cur = pn
                mark = "ERROR" if lv == "error" else " WARN"
                print(f"  [{mark}] {msg}")
        print("-" * 68)
        print(f"结果：{len(errors)} 个错误 · {len(warns)} 个警告")
        if errors:
            print("有 error 不建议交付，先修完再导出。")
        elif warns:
            print("可以交付，warning 建议扫一眼。")
        print("=" * 68)

    if errors:
        sys.exit(1)
    if args.strict and warns:
        sys.exit(1)


if __name__ == "__main__":
    main()
