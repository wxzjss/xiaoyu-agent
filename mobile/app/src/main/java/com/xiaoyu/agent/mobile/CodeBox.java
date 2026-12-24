package com.xiaoyu.agent.mobile;

import android.app.Dialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.graphics.Typeface;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.xiaoyu.agent.mobile.ui.Ui;

import org.json.JSONObject;

/**
 * 【1.1.11 加·聊天里的代码框】
 *
 * 主人要：她发代码时写在一个框框里 —— 等宽字体、深色底、圆角；
 * 框右上角有「复制」「放大」「预览」三个按钮：
 *   · 复制：一键把这框代码整段放进剪贴板（有提示）；
 *   · 放大：全屏看这段代码（可选中、可滚动、也能复制）；
 *   · 预览：能跑的代码直接跑出结果 —— HTML / SVG / JS / CSS 用系统 WebView 离线渲染，
 *           JSON 格式化成可读文本；Python/Java/C 这类手机上跑不了的，老实说跑不了。
 *
 * 零第三方依赖：WebView 是安卓平台自带组件。
 */
final class CodeBox {

    private static final int BOX_BG = 0xFF1B1F27;
    private static final int HEAD_BG = 0xFF232A35;
    private static final int CODE_FG = 0xFFE6EDF3;
    private static final int TAG_FG = 0xFF8FA3B8;
    private static final int BTN_FG = 0xFF6CC0FF;

    private CodeBox() {
    }

    /** 亮色/暗色主题下都用同一套深色代码底，保证等宽代码清晰。 */
    static View create(Context ctx, String lang, String code) {
        final Context c = ctx;
        final String language = lang == null ? "" : lang.trim();
        final String body = code == null ? "" : code;

        LinearLayout root = new LinearLayout(c);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackground(Ui.round(BOX_BG, 10, c));
        root.setClipToOutline(true);

        LinearLayout head = new LinearLayout(c);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.setBackgroundColor(HEAD_BG);
        int hp = Ui.dp(c, 10);
        head.setPadding(hp, Ui.dp(c, 4), Ui.dp(c, 4), Ui.dp(c, 4));

        TextView tag = new TextView(c);
        tag.setText(language.isEmpty() ? "代码" : language);
        tag.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
        tag.setTextColor(TAG_FG);
        tag.setTypeface(Typeface.DEFAULT_BOLD);
        tag.setSingleLine(true);
        tag.setEllipsize(TextUtils.TruncateAt.END);
        head.addView(tag, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView copy = headBtn(c, "⧉", "复制代码");
        copy.setOnClickListener(v -> {
            copyToClipboard(c, body);
            Toast.makeText(c, "代码已复制", Toast.LENGTH_SHORT).show();
        });
        head.addView(copy);

        TextView big = headBtn(c, "⤢", "放大全屏看代码");
        big.setOnClickListener(v -> showFull(c, language, body));
        head.addView(big);

        TextView run = new TextView(c);
        run.setText("▶ 预览");
        run.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        run.setTextColor(BTN_FG);
        run.setTypeface(Typeface.DEFAULT_BOLD);
        run.setPadding(Ui.dp(c, 8), Ui.dp(c, 6), Ui.dp(c, 8), Ui.dp(c, 6));
        run.setContentDescription("预览运行这段代码");
        run.setOnClickListener(v -> preview(c, language, body));
        head.addView(run);

        root.addView(head, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        MaxScrollView vs = new MaxScrollView(c);
        vs.setVerticalScrollBarEnabled(true);
        HorizontalScrollView hs = new HorizontalScrollView(c);
        hs.setHorizontalScrollBarEnabled(true);
        hs.setFillViewport(true);
        /* 【1.1.15 改】SelTextView：可选中但不抢外层滚动（上下滚 MaxScrollView / 左右滚 HS） */
        TextView tv = new SelTextView(c);
        tv.setText(body);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        tv.setTextColor(CODE_FG);
        tv.setTypeface(Typeface.MONOSPACE);
        tv.setLineSpacing(Ui.dp(c, 2), 1f);
        int tp = Ui.dp(c, 11);
        tv.setPadding(tp, Ui.dp(c, 9), tp, Ui.dp(c, 10));
        hs.addView(tv, new HorizontalScrollView.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        vs.addView(hs, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(vs, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return root;
    }

    private static TextView headBtn(Context c, String icon, String desc) {
        TextView b = new TextView(c);
        b.setText(icon);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        b.setTextColor(BTN_FG);
        b.setPadding(Ui.dp(c, 9), Ui.dp(c, 5), Ui.dp(c, 9), Ui.dp(c, 5));
        b.setContentDescription(desc);
        return b;
    }

    static void copyToClipboard(Context c, String text) {
        try {
            ClipboardManager cm = (ClipboardManager) c.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("小鱼Agent", text));
        } catch (Exception ignore) {
        }
    }

    /** 高度最多 340dp 的竖向滚动容器：代码再长也不会把整屏聊天撑爆。 */
    private static final class MaxScrollView extends ScrollView {
        MaxScrollView(Context c) {
            super(c);
        }

        @Override
        protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
            int max = Ui.dp(getContext(), 340);
            int mode = MeasureSpec.makeMeasureSpec(max, MeasureSpec.AT_MOST);
            super.onMeasure(widthMeasureSpec, mode);
            if (getMeasuredHeight() > max) {
                super.onMeasure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(max, MeasureSpec.EXACTLY));
            }
        }
    }

    /** 全屏看代码：顶栏（标题 · 复制 · 关闭）+ 可选中滚动的等宽正文。 */
    static void showFull(Context ctx, String lang, String code) {
        final Dialog d = new Dialog(ctx);
        View content = new LinearLayout(ctx);
        ((LinearLayout) content).setOrientation(LinearLayout.VERTICAL);
        content.setBackgroundColor(BOX_BG);

        LinearLayout bar = new LinearLayout(ctx);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(HEAD_BG);
        bar.setPadding(Ui.dp(ctx, 14), Ui.dp(ctx, 8), Ui.dp(ctx, 8), Ui.dp(ctx, 8));

        TextView title = new TextView(ctx);
        title.setText("代码" + (lang == null || lang.isEmpty() ? "" : " · " + lang));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        title.setTextColor(CODE_FG);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView copy = new TextView(ctx);
        copy.setText("⧉ 复制");
        copy.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        copy.setTextColor(BTN_FG);
        copy.setPadding(Ui.dp(ctx, 10), Ui.dp(ctx, 6), Ui.dp(ctx, 10), Ui.dp(ctx, 6));
        copy.setOnClickListener(v -> {
            copyToClipboard(ctx, code);
            Toast.makeText(ctx, "代码已复制", Toast.LENGTH_SHORT).show();
        });
        bar.addView(copy);

        TextView close = new TextView(ctx);
        close.setText("✕");
        close.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        close.setTextColor(0xFFE6EDF3);
        close.setPadding(Ui.dp(ctx, 12), Ui.dp(ctx, 4), Ui.dp(ctx, 12), Ui.dp(ctx, 4));
        close.setContentDescription("关闭全屏代码");
        close.setOnClickListener(v -> d.dismiss());
        bar.addView(close);
        ((LinearLayout) content).addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        ScrollView vs = new ScrollView(ctx);
        HorizontalScrollView hs = new HorizontalScrollView(ctx);
        TextView tv = new SelTextView(ctx);
        tv.setText(code == null ? "" : code);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        tv.setTextColor(CODE_FG);
        tv.setTypeface(Typeface.MONOSPACE);
        tv.setLineSpacing(Ui.dp(ctx, 3), 1f);
        int p = Ui.dp(ctx, 14);
        tv.setPadding(p, p, p, p);
        hs.addView(tv, new HorizontalScrollView.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        vs.addView(hs, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        ((LinearLayout) content).addView(vs, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        d.setContentView(content);
        Window w = d.getWindow();
        if (w != null) {
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            w.setBackgroundDrawableResource(android.R.color.black);
        }
        d.show();
        if (w != null) w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    /** 预览：能离线跑的跑起来，跑不了的给一句人话。 */
    static void preview(Context ctx, String lang, String code) {
        final Context c = ctx;
        String l = lang == null ? "" : lang.trim().toLowerCase(java.util.Locale.ROOT);
        if (l.startsWith(".")) l = l.substring(1);
        if (l.equals("htm") || l.equals("html") || l.equals("xhtml")) {
            showWeb(c, "HTML 预览", code, false);
            return;
        }
        if (l.equals("svg")) {
            showWeb(c, "SVG 预览", "<!doctype html><html><head><meta charset=\"utf-8\">"
                    + "<style>body{margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#fff}</style>"
                    + "</head><body>" + code + "</body></html>", false);
            return;
        }
        if (l.equals("js") || l.equals("javascript") || l.equals("mjs") || l.equals("node")) {
            showWeb(c, "JavaScript 运行结果", jsWrapper(code), false);
            return;
        }
        if (l.equals("css")) {
            showWeb(c, "CSS 预览", "<!doctype html><html><head><meta charset=\"utf-8\"><style>"
                    + code + "</style></head><body style=\"margin:16px;font-family:sans-serif\">"
                    + "<h1>标题示例 Heading</h1><p>这是一段示例文字，用来查看样式效果。段落里有 <a href=\"#\">链接</a> 和 <b>粗体</b>。</p>"
                    + "<button>按钮 Button</button> <input placeholder=\"输入框\"><ul><li>列表项一</li><li>列表项二</li></ul>"
                    + "</body></html>", false);
            return;
        }
        if (l.equals("json")) {
            String out;
            try {
                Object obj = new org.json.JSONTokener(code).nextValue();
                if (obj instanceof JSONObject) out = ((JSONObject) obj).toString(2);
                else if (obj instanceof org.json.JSONArray) out = ((org.json.JSONArray) obj).toString(2);
                else out = String.valueOf(obj);
                out = "JSON 格式正确 ✓\n\n" + out;
            } catch (Exception e) {
                out = "JSON 解析失败 ✗\n" + e.getMessage();
            }
            showFull(c, "JSON 检查", out);
            return;
        }
        if (l.equals("md") || l.equals("markdown") || l.equals("txt") || l.equals("text") || l.equals("plaintext") || l.isEmpty()) {
            Toast.makeText(c, "这段是文本内容，点「放大」可以全屏看", Toast.LENGTH_SHORT).show();
            return;
        }
        Toast.makeText(c, "「" + lang + "」代码手机上没法直接运行。可以先复制，到电脑或对应环境里跑",
                Toast.LENGTH_LONG).show();
    }

    /** 把 JS 包进一页 HTML：console.log / 报错都收到页面上，不只是静默执行。 */
    static String jsWrapper(String code) {
        String safe = code == null ? "" : code;
        /* 防止代码里的 </script> 提前把标签闭合 */
        safe = safe.replace("</script", "<\\/script");
        return "<!doctype html><html><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                + "<style>body{margin:0;background:#1b1f27;color:#e6edf3;font:13px/1.6 monospace}"
                + "#out{white-space:pre-wrap;word-break:break-word;padding:12px;min-height:40vh}"
                + ".err{color:#ff8a80}.ok{color:#7ee787}</style></head><body>"
                + "<div id=\"out\"></div><script>\n"
                + "var __o=document.getElementById('out');\n"
                + "function __p(s,cls){var d=document.createElement('div');if(cls)d.className=cls;d.textContent=s;__o.appendChild(d);}\n"
                + "function __fmt(a){return Array.prototype.map.call(a,function(x){try{return typeof x==='object'?JSON.stringify(x):String(x);}catch(e){return String(x);}}).join(' ');}\n"
                + "console.log=function(){__p(__fmt(arguments));};\n"
                + "console.info=function(){__p(__fmt(arguments));};\n"
                + "console.warn=function(){__p('⚠ '+__fmt(arguments),'err');};\n"
                + "console.error=function(){__p('✗ '+__fmt(arguments),'err');};\n"
                + "window.onerror=function(m,s,l){__p('✗ '+m+'（第 '+l+' 行）','err');return true;};\n"
                + "try{\n" + safe + "\n}catch(e){__p('✗ '+(e&&e.stack?e.stack:e),'err');}\n"
                + "__p('—— 运行结束 ——','ok');\n"
                + "</script></body></html>";
    }

    /** 全屏预览窗口：顶栏 + WebView（离线 loadData，不联网、不落盘）。 */
    private static void showWeb(Context ctx, String title, String html, boolean unused) {
        final Dialog d = new Dialog(ctx);
        LinearLayout root = new LinearLayout(ctx);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(0xFF11141A);

        LinearLayout bar = new LinearLayout(ctx);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(HEAD_BG);
        bar.setPadding(Ui.dp(ctx, 14), Ui.dp(ctx, 8), Ui.dp(ctx, 8), Ui.dp(ctx, 8));

        TextView t = new TextView(ctx);
        t.setText(title);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        t.setTextColor(CODE_FG);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        bar.addView(t, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView close = new TextView(ctx);
        close.setText("✕ 关闭");
        close.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        close.setTextColor(BTN_FG);
        close.setPadding(Ui.dp(ctx, 10), Ui.dp(ctx, 6), Ui.dp(ctx, 10), Ui.dp(ctx, 6));
        close.setContentDescription("关闭预览");
        close.setOnClickListener(v -> d.dismiss());
        bar.addView(close);
        root.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        WebView web = new WebView(ctx);
        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        ws.setSupportZoom(true);
        ws.setBuiltInZoomControls(true);
        ws.setDisplayZoomControls(false);
        ws.setLoadWithOverviewMode(true);
        ws.setUseWideViewPort(true);
        web.setWebViewClient(new WebViewClient());
        web.setBackgroundColor(0xFF11141A);
        root.addView(web, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        d.setContentView(root);
        Window w = d.getWindow();
        if (w != null) {
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        }
        d.setOnDismissListener(dd -> {
            try {
                web.stopLoading();
                web.destroy();
            } catch (Exception ignore) {
            }
        });
        d.show();
        if (w != null) w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        web.loadDataWithBaseURL("about:blank", html, "text/html", "utf-8", null);
    }
}
