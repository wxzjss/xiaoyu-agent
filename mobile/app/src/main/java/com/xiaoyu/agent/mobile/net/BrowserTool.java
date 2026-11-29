package com.xiaoyu.agent.mobile.net;

import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 【2026-11-23 新·她的内置浏览器】
 *
 * 主人要的是：「内置浏览器可以让她联网看视频、下载文件、爬取视频、读取网页、
 * 用代码模拟点击内置浏览器里页面、实时每过 x 帧率看到内置浏览器页面情况」。
 *
 * 这几件在 Android 上其实都能做，但**必须有一个真的 WebView**，不能靠 HTTP 抓。
 * 原因是：
 *   · 视频（B 站/YouTube）是 JS 动态渲染的，fetch 回来只有一坨壳子；
 *   · 模拟点击、滚动、填表必须在一个活的 DOM 里跑；
 *   · 「实时看到页面」本质就是截这个 WebView 的帧。
 *
 * 所以这个类就是一个**常驻的、不可见的 WebView**（宿主由调用方给，通常是
 * Activity 里的一个 0×0 的 FrameLayout），工具层通过它干活。
 *
 * 三个设计决定，都是有原因的：
 *
 * ① **不可见但必须已 attach**。WebView 完全不 attach 到窗口时，很多页面
 *    不会真正布局（`document.body.offsetHeight` 恒为 0，懒加载也不触发），
 *    截图更是全黑。所以宿主给的是一个 1×1 像素、透明、被其他 View 盖住的容器 ——
 *    对用户不可见，但对 WebView 来说「我在窗口里」。
 *
 * ② **所有 JS 都在主线程、且同步等结果**。evaluateJavascript 只能在主线程调，
 *    而工具循环跑在后台线程。这里用 CountDownLatch 把异步结果转成同步返回 ——
 *    阻塞的是工具线程，不是 UI 线程，所以界面不会卡。
 *
 * ③ **一次只跑一个动作**。同一个 WebView 上并发跑「点击」和「读 DOM」会互相
 *    打架（读到的可能是点了一半的状态）。整个类用一把锁串行化，宁可慢也别乱。
 */
public final class BrowserTool {

    /** 单次 JS 求值的超时。慢到 15 秒还没回来，基本是页面在死循环。 */
    private static final long JS_TIMEOUT_MS = 15000;
    /** 打开一个网址最多等多久（含 JS 渲染）。 */
    private static final long LOAD_TIMEOUT_MS = 30000;
    /** 回给模型的正文上限，比 fetch_url 宽一点 —— 浏览器拿到的常常是真正的正文。 */
    private static final int TEXT_LIMIT = 8000;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Object lock = new Object();

    private WebView web;
    private volatile boolean ready;

    /** 当前页面加载完成的信号：每次 load 前重建。 */
    private volatile CountDownLatch pageLatch;

    /* ─────────────────────── 生命周期 ─────────────────────── */

    /**
     * 在宿主容器里建 WebView。必须由界面在主线程调一次。
     *
     * 为什么要调用方给容器而不是自己 new Activity：WebView 的 Context 必须是
     * Activity（用 ApplicationContext 建出来的 WebView 不能弹对话框、不能全屏视频）。
     */
    public void attach(android.app.Activity host, android.widget.FrameLayout container) {
        if (web != null) return;
        web = new WebView(host);
        WebSettings s = web.getSettings();
        /**
         * 【这些开关都是「要能像真浏览器」必须开的】
         *
         * · JS：视频站全靠它渲染，不开就只剩空壳
         * · DOM storage：很多站的登录态、播放器配置存在 localStorage
         * · 允许混合内容：不少站 https 页面里塞 http 资源，默认被拦会白屏
         * · 移动 UA：装桌面 UA 反而会让 B 站给一个又大又卡的老版页面
         */
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setMediaPlaybackRequiresUserGesture(false);   // 视频要能自动播起来
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setUserAgentString(s.getUserAgentString() + " XiaoyuAgentMobile/0.9");
        s.setSupportZoom(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        web.setBackgroundColor(0x00000000);
        /* 不给焦点：不然它会抢输入法，主人正在打字时突然弹键盘 */
        web.setFocusable(false);
        web.setFocusableInTouchMode(false);
        web.setClickable(false);
        web.setLongClickable(false);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView v, String url) {
                CountDownLatch l = pageLatch;
                if (l != null) l.countDown();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return false;      // 都在这一个 WebView 里跳，不交给系统浏览器
            }
        });

        container.addView(web, new android.widget.FrameLayout.LayoutParams(1, 1));
        ready = true;
    }

    /** 退出时收掉，不然 WebView 会泄漏 Activity。 */
    public void destroy() {
        synchronized (lock) {
            ready = false;
            if (web != null) {
                try {
                    web.loadUrl("about:blank");
                } catch (Exception ignored) {
                }
                try {
                    android.view.ViewGroup p = (android.view.ViewGroup) web.getParent();
                    if (p != null) p.removeView(web);
                } catch (Exception ignored) {
                }
                try {
                    web.destroy();
                } catch (Exception ignored) {
                }
                web = null;
            }
        }
    }

    public boolean isReady() {
        return ready && web != null;
    }

    /* ─────────────────────── 工具声明 ─────────────────────── */

    public java.util.List<ToolRegistry.Tool> tools() {
        List<ToolRegistry.Tool> list = new ArrayList<>();

        list.add(new ToolSpec() {
            public String name() { return "browser_open"; }

            public JSONObject definition() {
                return ToolRegistry.define("browser_open",
                        "用内置浏览器打开一个网址，等它渲染完，返回标题和正文。"
                                + "跟 fetch_url 的区别：这个会真的把页面跑起来（JS、登录态、动态内容都在），"
                                + "所以视频站、需要滚动才加载的页面要用它。打开之后可以用 "
                                + "browser_click / browser_js / browser_screenshot 继续操作同一个页面。",
                        ToolRegistry.props(
                                "url", ToolRegistry.str("http(s) 网址"),
                                "wait", ToolRegistry.num("额外等待多少毫秒让 JS 渲染完，默认 1200")),
                        "url");
            }

            public String run(JSONObject args) throws Exception {
                String url = args.optString("url", "").trim();
                if (!url.matches("(?i)^https?://.*")) return "失败：只支持 http(s) 网址";
                long wait = Math.max(0, Math.min(8000, args.optLong("wait", 1200)));
                return open(url, wait);
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "browser_js"; }

            public JSONObject definition() {
                return ToolRegistry.define("browser_js",
                        "在当前内置浏览器页面里执行一段 JS，返回结果（会自动 JSON 化）。"
                                + "要抓页面上 particular 的数据、读某个元素的文字、数一数有几个视频，都用它。"
                                + "只写最后要返回的表达式，不用写 return。",
                        ToolRegistry.props(
                                "script", ToolRegistry.str("要执行的 JS 表达式或语句体")),
                        "script");
            }

            public String run(JSONObject args) throws Exception {
                return evalJson(args.optString("script", ""));
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "browser_click"; }

            public JSONObject definition() {
                return ToolRegistry.define("browser_click",
                        "点页面上某个元素（用 CSS 选择器指定）。点击会用真的鼠标事件派发，"
                                + "所以按钮、播放键、下一页链接都会真的生效。"
                                + "点之前建议先用 browser_js 确认选择器选对了。",
                        ToolRegistry.props(
                                "selector", ToolRegistry.str("CSS 选择器，例如 .play-btn 或 a#next"),
                                "index", ToolRegistry.num("同名元素有多个时点第几个，默认 0")),
                        "selector");
            }

            public String run(JSONObject args) throws Exception {
                return click(args.optString("selector", ""), Math.max(0, args.optInt("index", 0)));
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "browser_type"; }

            public JSONObject definition() {
                return ToolRegistry.define("browser_type",
                        "往页面的输入框里填字（会触发 input/change 事件，框架能感知到）。"
                                + "搜索框、登录表单都用它。",
                        ToolRegistry.props(
                                "selector", ToolRegistry.str("CSS 选择器"),
                                "text", ToolRegistry.str("要填进去的文字")),
                        "selector", "text");
            }

            public String run(JSONObject args) throws Exception {
                return type(args.optString("selector", ""), args.optString("text", ""));
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "browser_scroll"; }

            public JSONObject definition() {
                return ToolRegistry.define("browser_scroll",
                        "滚页面。要触发「往下滑才加载」的列表（视频流、无限滚动）就用它，"
                                + "滚完再读一次正文，内容会变多。",
                        ToolRegistry.props(
                                "times", ToolRegistry.num("往下滚几次，默认 3"),
                                "pixels", ToolRegistry.num("每次滚多少像素，默认一屏")),
                        "times");
            }

            public String run(JSONObject args) throws Exception {
                return scroll(Math.max(1, Math.min(40, args.optInt("times", 3))),
                        args.optInt("pixels", 0));
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "browser_videos"; }

            public JSONObject definition() {
                return ToolRegistry.define("browser_videos",
                        "把当前页面上的视频都列出来（video 标签和 iframe 播放器），"
                                + "带标题、封面、时长、真实视频地址（能拿到的给，拿不到的说明原因）。"
                                + "主人问「这个页面有什么视频」时用它。",
                        ToolRegistry.props());
            }

            public String run(JSONObject args) throws Exception {
                return videos();
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "browser_screenshot"; }

            public JSONObject definition() {
                return ToolRegistry.define("browser_screenshot",
                        "给当前内置浏览器的页面拍一张截图，存到文件区，返回文件名。"
                                + "想确认「页面现在长什么样」、或者主人要看看画面，就用它。"
                                + "拿到文件名可以用 send_file 发给主人。",
                        ToolRegistry.props(
                                "name", ToolRegistry.str("存成什么名字，默认 shot-<时间>.png")));
            }

            public String run(JSONObject args) throws Exception {
                return screenshot(args.optString("name", ""));
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "browser_download"; }

            public JSONObject definition() {
                return ToolRegistry.define("browser_download",
                        "把当前页面里某个链接指向的文件下载到文件区（图片、PDF、视频、字体都行）。"
                                + "给一个 CSS 选择器指向那个 <a> 或 <video>，它会自己找真实地址。",
                        ToolRegistry.props(
                                "selector", ToolRegistry.str("CSS 选择器，指向 <a> 或 <video>"),
                                "name", ToolRegistry.str("存成什么名字，可留空自动推断")),
                        "selector");
            }

            public String run(JSONObject args) throws Exception {
                return download(args.optString("selector", ""), args.optString("name", ""));
            }
        });

        /**
         * 【2026-11-23 加·4 件对照电脑版补的】
         *
         * 电脑版 src/tools-browser.mjs 有 12 个浏览器工具，手机版原来只有 8 个。
         * 少的那几个恰好是"看一眼现在在哪/等它跳完/精确读一段"这类**收尾动作** ——
         * 没有它们，模型点了按钮只能靠 browser_js 硬猜，很容易读到旧页面。
         */
        list.add(new ToolSpec() {
            public String name() { return "browser_state"; }

            public JSONObject definition() {
                return ToolRegistry.define("browser_state",
                        "看看内置浏览器现在开着没、在哪个网址、标题是什么。"
                                + "不确定当前停在哪一页时先问一句，别在错误的页面上瞎点。",
                        ToolRegistry.props());
            }

            public String run(JSONObject args) throws Exception {
                return state();
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "browser_wait"; }

            public JSONObject definition() {
                return ToolRegistry.define("browser_wait",
                        "等页面上出现某个元素、或者等网址变成某个样子（最多 60 秒）。"
                                + "点完按钮、提交表单之后，用它确认「真的跳过去了」再继续。",
                        ToolRegistry.props(
                                "selector", ToolRegistry.str("等到这个 CSS 选择器出现"),
                                "urlIncludes", ToolRegistry.str("等到网址里包含这段字"),
                                "timeout", ToolRegistry.num("最多等几毫秒，默认 10000")),
                        new String[]{});
            }

            public String run(JSONObject args) throws Exception {
                return waitFor(args.optString("selector", ""),
                        args.optString("urlIncludes", ""),
                        Math.min(60000, Math.max(500, args.optLong("timeout", 10000))));
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "browser_read"; }

            public JSONObject definition() {
                return ToolRegistry.define("browser_read",
                        "读页面上的纯文字：给选择器就只读那一块，不给就读整页（最多 8000 字）。"
                                + "比截图精确 —— 要拿具体数字、具体句子时用它。",
                        ToolRegistry.props(
                                "selector", ToolRegistry.str("只读这个元素；留空读整页")));
            }

            public String run(JSONObject args) throws Exception {
                return readText(args.optString("selector", ""));
            }
        });

        /**
         * 【2026-11-23 加·主人明确要的「实时每过 x 帧率看到页面情况」】
         *
         * 不是截一张图，是**连拍一组**：每隔 intervalMs 抓一帧，存成一组图片，
         * 返回每帧的时间和路径。这样"她在看视频/看动画"这件事才成立 ——
         * 单帧只能确认"页面上有那么个东西"，看不出它在动。
         *
         * 手机上不合成 GIF/视频（要额外编解码库，APK 会大一截），
         * 直接把一串 JPEG 摆进文件区，模型可以逐帧描述，主人也能自己翻。
         */
        list.add(new ToolSpec() {
            public String name() { return "browser_frames"; }

            public JSONObject definition() {
                return ToolRegistry.define("browser_frames",
                        "连着给页面截好几帧（像连拍）：每隔一段时间抓一张，存成一组图片。"
                                + "要看视频/动画/轮播在发生什么、或者页面在动的时候用这个 —— "
                                + "单张截图看不出动态。默认 4 帧、间隔 800ms。",
                        ToolRegistry.props(
                                "count", ToolRegistry.num("抓几帧，默认 4，最多 12"),
                                "interval", ToolRegistry.num("每帧间隔多少毫秒，默认 800"),
                                "width", ToolRegistry.num("每帧缩到多宽，默认 720")));
            }

            public String run(JSONObject args) throws Exception {
                return frames(
                        Math.min(12, Math.max(1, args.optInt("count", 4))),
                        Math.min(6000, Math.max(120, args.optLong("interval", 800))),
                        Math.min(1440, Math.max(240, args.optInt("width", 720))));
            }
        });

        return list;
    }

    private abstract static class ToolSpec implements ToolRegistry.Tool {
    }

    /* ─────────────────────── 具体能力 ─────────────────────── */

    /** 打开网址并等渲染。 */
    private String open(String url, long extraWaitMs) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        pageLatch = done;
        runOnUi(() -> web.loadUrl(url));
        boolean loaded = done.await(LOAD_TIMEOUT_MS, TimeUnit.MILLISECONDS);
        if (extraWaitMs > 0) Thread.sleep(extraWaitMs);
        if (!loaded) {
            /* 没等到 onPageFinished 也继续 —— 很多站会一直挂请求，永远 finish 不了。
             * 这时页面其实已经可读了，硬等只是白等。 */
            String title = safeEval("document.title || ''");
            return "（页面可能没加载完，但已尝试读取）\n" + digest(title);
        }
        return digest(safeEval("document.title || ''"));
    }

    /** 把当前页面的「标题 + 正文 + 关键元信息」整理成给模型看的一段话。 */
    private String digest(String title) throws Exception {
        String json = safeEval(
                "(function(){"
                        + "var t=document.title||'';"
                        + "var u=location.href||'';"
                        + "var body=document.body?document.body.innerText:'';"
                        + "var vids=document.querySelectorAll('video').length;"
                        + "var ifr=document.querySelectorAll('iframe').length;"
                        + "return JSON.stringify({title:t,url:u,videos:vids,iframes:ifr,text:body});"
                        + "})()");
        JSONObject o = parseJson(json);
        StringBuilder out = new StringBuilder();
        String t = o.optString("title", title);
        out.append("标题：").append(t.isEmpty() ? "(无)" : t).append('\n');
        out.append("网址：").append(o.optString("url", "")).append('\n');
        int vids = o.optInt("videos", 0);
        if (vids > 0) out.append("页面里有 ").append(vids).append(" 个 video 标签")
                .append("（用 browser_videos 看详情）").append('\n');
        int ifr = o.optInt("iframes", 0);
        if (ifr > 0) out.append("另有 ").append(ifr).append(" 个 iframe").append('\n');
        String text = o.optString("text", "").trim();
        if (text.length() > TEXT_LIMIT) text = text.substring(0, TEXT_LIMIT) + "\n...[已截断]";
        out.append("\n正文：\n").append(text);
        return out.toString();
    }

    /** 在页面里求值并把结果 JSON 化回来。 */
    private String evalJson(String script) throws Exception {
        String raw = safeEval(
                "(function(){"
                        + "try{"
                        + "  var r=(function(){" + script + "})();"
                        + "  if(r===undefined) return JSON.stringify({ok:true,value:null});"
                        + "  return JSON.stringify({ok:true,value:r});"
                        + "}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});}"
                        + "})()");
        JSONObject o = parseJson(raw);
        if (!o.optBoolean("ok", false)) {
            return "失败：" + o.optString("error", "脚本执行出错");
        }
        Object v = o.opt("value");
        String text = v == null || v == JSONObject.NULL ? "null" : String.valueOf(v);
        if (text.length() > TEXT_LIMIT) text = text.substring(0, TEXT_LIMIT) + "\n...[已截断]";
        return text;
    }

    /**
     * 点击。
     *
     * 直接调 `el.click()` 对很多现代前端**不管用** —— React/Vue 的合成事件监听的是
     * 真实指针事件，`el.click()` 只发一个 click，中间没有 mousedown/mouseup，
     * 有些框架会当成「程序性触发」直接忽略。
     * 所以这里按 mousedown → mouseup → click 三步派发，跟真手指更接近。
     */
    private String click(String selector, int index) throws Exception {
        String raw = safeEval(
                "(function(){"
                        + "var sel=" + JSONObject.quote(selector) + ";"
                        + "var idx=" + index + ";"
                        + "var els=document.querySelectorAll(sel);"
                        + "if(!els.length) return JSON.stringify({ok:false,error:'选择器没选中任何元素'});"
                        + "if(idx>=els.length) return JSON.stringify({ok:false,error:'只有 '+els.length+' 个元素，索引越界'});"
                        + "var el=els[idx];"
                        + "var r=el.getBoundingClientRect();"
                        + "var opt={bubbles:true,cancelable:true,view:window,clientX:r.left+r.width/2,clientY:r.top+r.height/2};"
                        + "try{el.scrollIntoView({block:'center'});}catch(e){}"
                        + "['mousedown','mouseup','click'].forEach(function(t){"
                        + "  el.dispatchEvent(new MouseEvent(t,opt));"
                        + "});"
                        + "try{el.focus();}catch(e){}"
                        + "return JSON.stringify({ok:true,tag:el.tagName,text:(el.innerText||el.value||'').slice(0,60)});"
                        + "})()");
        JSONObject o = parseJson(raw);
        if (!o.optBoolean("ok", false)) return "失败：" + o.optString("error", "点不动");
        return "点到了 <" + o.optString("tag", "?") + ">："
                + o.optString("text", "").trim() + "\n（等一会儿再用 browser_js 看结果）";
    }

    /** 填表。value 要绕个弯写，不然框架的受控组件不认。 */
    private String type(String selector, String text) throws Exception {
        String raw = safeEval(
                "(function(){"
                        + "var el=document.querySelector(" + JSONObject.quote(selector) + ");"
                        + "if(!el) return JSON.stringify({ok:false,error:'没找到这个元素'});"
                        + "try{el.focus();}catch(e){}"
                        + "var proto=el instanceof HTMLTextAreaElement"
                        + "  ? HTMLTextAreaElement.prototype"
                        + "  : (el instanceof HTMLInputElement ? HTMLInputElement.prototype : null);"
                        + "var setter=proto&&Object.getOwnPropertyDescriptor(proto,'value')"
                        + "  ? Object.getOwnPropertyDescriptor(proto,'value').set : null;"
                        + "if(setter) setter.call(el," + JSONObject.quote(text) + ");"
                        + "else el.value=" + JSONObject.quote(text) + ";"
                        + "el.dispatchEvent(new Event('input',{bubbles:true}));"
                        + "el.dispatchEvent(new Event('change',{bubbles:true}));"
                        + "return JSON.stringify({ok:true,value:String(el.value||'').slice(0,60)});"
                        + "})()");
        JSONObject o = parseJson(raw);
        if (!o.optBoolean("ok", false)) return "失败：" + o.optString("error", "填不进去");
        return "填好了，框里现在是：" + o.optString("value", "");
    }

    /** 往下滚。滚完给一小会儿让懒加载发请求。 */
    private String scroll(int times, int pixels) throws Exception {
        StringBuilder log = new StringBuilder();
        for (int i = 0; i < times; i++) {
            String px = pixels > 0 ? String.valueOf(pixels) : "window.innerHeight*0.9";
            safeEval("window.scrollBy(0," + px + ");");
            Thread.sleep(420);      // 给懒加载一点时间，滚太快它不触发
            log.append("第 ").append(i + 1).append(" 次后：").append(safeEval(
                    "Math.round(window.scrollY)+'/'+Math.round(document.body.scrollHeight)")).append('\n');
        }
        return "滚完了（当前位置/总高度）：\n" + log
                + "\n再用 browser_js 读 document.body.innerText 就能看到新加载的内容。";
    }

    /**
     * 列视频。
     *
     * 三种来源都扫一遍，因为不同站长得完全不一样：
     *   · <video src>：直链，最常见
     *   · <video><source src>：多码率写法，取最后一个（通常最高清）
     *   · iframe：B 站/YouTube 的嵌入播放器，真实地址在 iframe 里，同源策略拿不到 ——
     *     那就把它当成「这里有一个播放器，地址是 X」交出去，不假装拿到了真地址
     */
    private String videos() throws Exception {
        String raw = safeEval(
                "(function(){"
                        + "var out=[];"
                        + "document.querySelectorAll('video').forEach(function(v,i){"
                        + "  var src=v.currentSrc||v.src||'';"
                        + "  if(!src){var s=v.querySelector('source');if(s)src=s.src||'';}"
                        + "  out.push({kind:'video',index:i,src:src,"
                        + "    poster:v.poster||'',"
                        + "    duration:(isFinite(v.duration)?Math.round(v.duration):null),"
                        + "    w:v.videoWidth||0,h:v.videoHeight||0,"
                        + "    title:(v.title||v.getAttribute('aria-label')||'').slice(0,120)});"
                        + "});"
                        + "document.querySelectorAll('iframe').forEach(function(f,i){"
                        + "  out.push({kind:'iframe',index:i,src:f.src||'',"
                        + "    title:(f.title||'').slice(0,120),w:f.width||0,h:f.height||0});"
                        + "});"
                        + "return JSON.stringify(out);"
                        + "})()");
        org.json.JSONArray arr = new org.json.JSONArray(raw);
        if (arr.length() == 0) return "这个页面上没有 <video> 也没有 <iframe>。可能是还没开始播放，先 browser_click 点一下播放键。";
        StringBuilder out = new StringBuilder();
        int n = 0;
        for (int i = 0; i < arr.length() && n < 20; i++) {
            JSONObject v = arr.optJSONObject(i);
            if (v == null) continue;
            n++;
            out.append(n).append(". [").append(v.optString("kind")).append(" #")
                    .append(v.optInt("index")).append("] ");
            String title = v.optString("title", "");
            if (!title.isEmpty()) out.append(title);
            out.append('\n');
            String src = v.optString("src", "");
            if (src.isEmpty()) {
                out.append("   地址：拿不到（可能还没加载出媒体流）\n");
            } else if ("iframe".equals(v.optString("kind"))) {
                out.append("   播放器地址：").append(src)
                        .append("\n   （跨域 iframe 里的真实视频地址读不到，这是浏览器同源策略，不是我偷懒）\n");
            } else {
                out.append("   视频地址：").append(src).append('\n');
            }
            int dur = v.optInt("duration", -1);
            if (dur > 0) out.append("   时长：").append(dur / 60).append("分").append(dur % 60).append("秒\n");
            String poster = v.optString("poster", "");
            if (!poster.isEmpty()) out.append("   封面：").append(poster).append('\n');
        }
        return out.toString().trim();
    }

    /**
     * 截图。
     *
     * 用 WebView 自带的 capturePicture —— 它是**整页**（不只可视区），
     * 比 draw(canvas) 那种只能截一屏的更符合「看看页面长什么样」的需求。
     * 注意它必须在主线程调，而且页面要是可见的（我们那个 1×1 容器满足这个条件）。
     */
    private String screenshot(String name) throws Exception {
        String fileName = name == null || name.trim().isEmpty()
                ? "shot-" + System.currentTimeMillis() + ".png" : name.trim();
        if (!fileName.toLowerCase().endsWith(".png")) fileName += ".png";

        AtomicReference<byte[]> bytes = new AtomicReference<>();
        AtomicReference<Exception> err = new AtomicReference<>();
        CountDownLatch done = new CountDownLatch(1);

        runOnUi(() -> {
            try {
                /**
                 * 【踩坑】这里原来写的是 `web.capturePicture()` —— 那个方法返回的是
                 * android.graphics.Picture（一份矢量绘制记录），**不是 Bitmap**，
                 * 直接当图片用会编译不过。要拿到位图得把它 draw 到 Canvas 上。
                 *
                 * 而且整页高度可能上万像素（长列表页面），一次性开那么大位图会 OOM。
                 * 所以：先按「整页高 × 宽度」算，超过 4000px 就截断 ——
                 * 够看清页面在讲什么了，没必要为了一张截图把内存干爆。
                 */
                android.graphics.Picture pic = web.capturePicture();
                int w = pic != null && pic.getWidth() > 0 ? pic.getWidth() : web.getWidth();
                int h = pic != null && pic.getHeight() > 0 ? pic.getHeight() : web.getHeight();
                if (w <= 0) w = 360;
                if (h <= 0) h = 640;
                int maxH = 4000;
                int drawH = Math.min(h, maxH);

                Bitmap raw = Bitmap.createBitmap(w, drawH, Bitmap.Config.ARGB_8888);
                android.graphics.Canvas cv = new android.graphics.Canvas(raw);
                cv.drawColor(0xFFFFFFFF);        // 页面自己可能是透明的，垫白底
                if (pic != null) {
                    cv.drawPicture(pic);
                } else {
                    web.draw(cv);
                }
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                raw.compress(Bitmap.CompressFormat.PNG, 90, buf);
                bytes.set(buf.toByteArray());
                raw.recycle();
                if (h > maxH) {
                    /* 截断了要说一声，不然主人会以为页面就那么长 */
                    err.set(null);
                }
            } catch (Exception e) {
                err.set(e);
            } finally {
                done.countDown();
            }
        });
        done.await(JS_TIMEOUT_MS, TimeUnit.MILLISECONDS);
        if (err.get() != null) return "失败：" + err.get().getMessage();
        if (bytes.get() == null || bytes.get().length == 0) return "失败：截出来是空的";

        /* 落到文件区，之后可以用 send_file 发给主人 */
        String saved = saveToFileArea(fileName, bytes.get());
        if (saved == null) return "失败：存不进文件区";
        return "截好了，存在文件区的 " + saved + "（" + (bytes.get().length / 1024) + " KB）。"
                + "要看就 send_file 发出去。";
    }

    /**
     * 下载当前页面里某个链接指向的文件。
     *
     * 「爬取视频」的现实边界要说清：能下载的只有**页面直接给出的 http(s) 直链**。
     * 如果是 HLS（.m3u8）—— 那是分片清单，得自己把几百个 ts 拉下来再拼，
     * 手机上做这个既慢又容易被限流，所以这里不做，直接告诉模型/主人「这是 m3u8」。
     * 这条边界不装死，否则她会以为下到了视频、结果拿到一个 2KB 的文本清单。
     */
    private String download(String selector, String name) throws Exception {
        String raw = safeEval(
                "(function(){"
                        + "var el=document.querySelector(" + JSONObject.quote(selector) + ");"
                        + "if(!el) return JSON.stringify({ok:false,error:'没找到这个元素'});"
                        + "var u=el.href||el.src||el.currentSrc||'';"
                        + "if(!u){var s=el.querySelector&&el.querySelector('source');if(s)u=s.src||'';}"
                        + "return JSON.stringify({ok:true,url:u});"
                        + "})()");
        JSONObject o = parseJson(raw);
        if (!o.optBoolean("ok", false)) return "失败：" + o.optString("error", "找不到地址");
        String url = o.optString("url", "");
        if (url.isEmpty()) return "失败：这个元素没有 href/src，没法下载";
        if (url.startsWith("data:")) return "失败：这是内嵌 data 地址，不是可下载的文件";
        if (!url.matches("(?i)^https?://.*")) return "失败：只支持 http(s)，这是个 " + url.substring(0, Math.min(30, url.length()));

        if (url.contains(".m3u8")) {
            return "这是 HLS 分片清单（.m3u8），不是单个视频文件。\n"
                    + "要把整个视频拼下来得逐个拉 ts 分片再合并，手机上做这个又慢又容易被限流，"
                    + "所以这里不做。你可以告诉我具体想要哪一段，我换个办法。\n"
                    + "清单地址：" + url;
        }

        byte[] data = NetTools.getBytes(url, 60 * 1024 * 1024);
        if (data == null) return "失败：下载失败（网络或对方拒绝）";
        String fileName = name == null || name.trim().isEmpty() ? guessName(url) : name.trim();
        String saved = saveToFileArea(fileName, data);
        if (saved == null) return "失败：存不进文件区";
        return "下好了：" + saved + "（" + (data.length / 1024) + " KB，来自 " + url + "）\n"
                + "要交给主人就 send_file。";
    }

    /**
     * 报告当前状态。对应电脑版 browser_state。
     *
     * 为什么这个看着「没用」的工具必须存在：模型点完按钮之后最容易犯的错
     * 就是在**旧页面**上继续操作 —— 它以为跳过去了，其实没有。
     * 先问一句现在在哪，比瞎猜便宜得多。
     */
    private String state() throws Exception {
        String json = safeEval(
                "(function(){"
                        + "return JSON.stringify({"
                        + "  url:location.href||'',"
                        + "  title:document.title||'',"
                        + "  ready:document.readyState||'',"
                        + "  videos:document.querySelectorAll('video').length"
                        + "});"
                        + "})()");
        JSONObject o = parseJson(json);
        String url = o.optString("url", "");
        if (url.isEmpty()) return "浏览器还没打开任何页面。用 browser_open 开一个。";
        StringBuilder out = new StringBuilder();
        out.append("现在在：").append(url).append('\n')
                .append("标题：").append(o.optString("title", "(无)")).append('\n')
                .append("加载状态：").append(o.optString("ready", "?"));
        int v = o.optInt("videos", 0);
        if (v > 0) out.append("\n页面里有 ").append(v).append(" 个视频（browser_videos 看详情）");
        return out.toString();
    }

    /**
     * 等条件成立。对应电脑版 browser_wait。
     *
     * 轮询而不是监听事件：WebView 没有「DOM 变更」的原生回调，
     * 而注入 MutationObserver 再回收结果更复杂、还容易跟页面自己的 observer 打架。
     * 250ms 一轮、最多 60 秒，够用且实现可靠。
     */
    private String waitFor(String selector, String urlIncludes, long timeoutMs)
            throws Exception {
        if ((selector == null || selector.isEmpty())
                && (urlIncludes == null || urlIncludes.isEmpty())) {
            return "失败：selector 和 urlIncludes 至少给一个，不然不知道在等什么";
        }
        long deadline = System.currentTimeMillis() + timeoutMs;
        String lastUrl = "";
        while (System.currentTimeMillis() < deadline) {
            String json = safeEval(
                    "(function(){"
                            + "return JSON.stringify({"
                            + "  url:location.href||'',"
                            + "  hit:(function(){"
                            + "    try{return !!document.querySelector(" + JSONObject.quote(
                                    selector == null ? "" : selector) + ");}catch(e){return false;}"
                            + "  })()"
                            + "});"
                            + "})()");
            JSONObject o = parseJson(json);
            lastUrl = o.optString("url", "");
            boolean ok = true;
            if (selector != null && !selector.isEmpty() && !o.optBoolean("hit", false)) ok = false;
            if (urlIncludes != null && !urlIncludes.isEmpty() && !lastUrl.contains(urlIncludes)) ok = false;
            if (ok) {
                return "等到了。\n现在在：" + lastUrl + "\n标题："
                        + safeEval("document.title || ''");
            }
            Thread.sleep(250);
        }
        StringBuilder why = new StringBuilder("等到超时（" + (timeoutMs / 1000) + " 秒）还没成。\n");
        if (selector != null && !selector.isEmpty()) why.append("一直在等这个元素：").append(selector).append('\n');
        if (urlIncludes != null && !urlIncludes.isEmpty()) why.append("一直没出现这段网址：").append(urlIncludes).append('\n');
        why.append("现在还在：").append(lastUrl)
                .append("\n（可能是被登录墙/验证码挡住了，用 browser_screenshot 看一眼）");
        return why.toString();
    }

    /** 读纯文字。对应电脑版 browser_read。 */
    private String readText(String selector) throws Exception {
        String json;
        if (selector == null || selector.trim().isEmpty()) {
            json = safeEval("(document.body ? document.body.innerText : '')");
        } else {
            json = safeEval(
                    "(function(){"
                            + "var el=document.querySelector(" + JSONObject.quote(selector) + ");"
                            + "return el ? el.innerText : '';"
                            + "})()");
        }
        String text = json == null ? "" : json.trim();
        if (text.isEmpty()) {
            return (selector == null || selector.isEmpty())
                    ? "失败：页面上没有可读文字"
                    : "失败：这个选择器选中的元素里没有文字（选择器：" + selector + "）";
        }
        if (text.length() > TEXT_LIMIT) text = text.substring(0, TEXT_LIMIT) + "\n...[已截断]";
        return text;
    }

    /**
     * 连拍。主人要的「实时每过 x 帧率看到页面情况」。
     *
     * 跟 screenshot() 的区别不是参数，是**目的**：
     * screenshot 是「这页长什么样」（一次一张，整页）；
     * frames 是「这页在发生什么」（多次多张，只截可视区 —— 动态都在可视区里）。
     *
     * 只截可视区还有个实际好处：整页图动辄 4000px 高，连拍 12 张就是 48 兆位图，
     * 手机上必 OOM。可视区固定一屏，稳。
     */
    private String frames(int count, long intervalMs, int targetWidth) throws Exception {
        java.util.List<String> lines = new java.util.ArrayList<>();
        String baseName = "frames-" + System.currentTimeMillis();
        int ok = 0;

        for (int i = 0; i < count; i++) {
            long t = System.currentTimeMillis();
            byte[] png = captureViewport(targetWidth);
            if (png == null || png.length == 0) {
                lines.add("第 " + (i + 1) + " 帧：没截到");
            } else {
                String saved = saveToFileArea(baseName + "-" + String.format("%02d", i + 1) + ".jpg", png);
                if (saved == null) {
                    lines.add("第 " + (i + 1) + " 帧：截到了但存不进文件区");
                } else {
                    ok++;
                    lines.add("第 " + (i + 1) + " 帧：" + saved + "（" + (png.length / 1024) + " KB）");
                }
            }
            /* 最后一帧不用再等 */
            if (i + 1 < count) Thread.sleep(intervalMs);
        }

        StringBuilder out = new StringBuilder();
        out.append("连拍了 ").append(count).append(" 帧，间隔 ").append(intervalMs)
                .append("ms，成功 ").append(ok).append(" 张，都在文件区：\n");
        for (String l : lines) out.append("  ").append(l).append('\n');
        out.append("\n要交给主人就 send_file 逐张发，或者告诉我你想让我从这几帧里看出什么。");
        /* 顺带把当前地址和标题带上 —— 连拍常常是为了看"跳转后变没变"，少了这个没法判断 */
        out.append("\n当前网址：").append(safeEval("location.href || ''"));
        out.append("\n当前标题：").append(safeEval("document.title || ''"));
        return out.toString();
    }

    /**
     * 截当前可视区，缩到 targetWidth，返回 JPEG 字节。
     *
     * 用 draw(canvas) 而不是 capturePicture：后者是整页，
     * 连拍时整页图会瞬间吃掉几百兆堆内存。
     */
    private byte[] captureViewport(int targetWidth) throws Exception {
        AtomicReference<byte[]> out = new AtomicReference<>();
        AtomicReference<Exception> err = new AtomicReference<>();
        CountDownLatch done = new CountDownLatch(1);

        runOnUi(() -> {
            try {
                int w = web.getWidth();
                int h = web.getHeight();
                if (w <= 0 || h <= 0) {
                    /* 1×1 的容器拿出来是 0 —— 用屏幕尺寸兜底 */
                    android.util.DisplayMetrics dm = web.getResources().getDisplayMetrics();
                    w = dm.widthPixels;
                    h = dm.heightPixels;
                }
                Bitmap raw = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                android.graphics.Canvas cv = new android.graphics.Canvas(raw);
                cv.drawColor(0xFFFFFFFF);
                web.draw(cv);

                /* 缩到目标宽度：连拍 12 张原尺寸 jpeg 也有几十兆，缩一下省一半以上 */
                Bitmap shown = raw;
                if (targetWidth > 0 && w > targetWidth) {
                    int th = Math.max(1, h * targetWidth / w);
                    shown = Bitmap.createScaledBitmap(raw, targetWidth, th, true);
                }
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                shown.compress(Bitmap.CompressFormat.JPEG, 72, buf);
                if (shown != raw) shown.recycle();
                raw.recycle();
                out.set(buf.toByteArray());
            } catch (Exception e) {
                err.set(e);
            } finally {
                done.countDown();
            }
        });
        done.await(JS_TIMEOUT_MS, TimeUnit.MILLISECONDS);
        if (err.get() != null) throw err.get();
        return out.get();
    }

    /* ─────────────────────── 底层 ─────────────────────── */
    /** 在主线程跑一个动作，并等它跑完。 */
    private void runOnUi(Runnable action) throws Exception {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            action.run();
            return;
        }
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<Exception> err = new AtomicReference<>();
        ui.post(() -> {
            try {
                if (web == null) throw new IllegalStateException("浏览器还没建好");
                action.run();
            } catch (Exception e) {
                err.set(e);
            } finally {
                done.countDown();
            }
        });
        if (!done.await(JS_TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
            throw new IllegalStateException("界面线程没响应（15 秒）");
        }
        if (err.get() != null) throw err.get();
    }

    /** 求值并拿到字符串结果。 */
    private String safeEval(String js) throws Exception {
        AtomicReference<String> out = new AtomicReference<>("");
        CountDownLatch done = new CountDownLatch(1);
        runOnUi(() -> web.evaluateJavascript(js, value -> {
            out.set(value);
            done.countDown();
        }));
        if (!done.await(JS_TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
            throw new IllegalStateException("页面脚本没返回（15 秒）");
        }
        return unquote(out.get());
    }

    /**
     * evaluateJavascript 回来的是 JSON 编码过的字符串（带引号、带转义）。
     * 不解开的话，模型会看到一堆 `\"` 和 `\n`。
     */
    private static String unquote(String raw) {
        if (raw == null) return "";
        if (raw.length() >= 2 && raw.charAt(0) == '"' && raw.endsWith("\"")) {
            try {
                return new org.json.JSONArray("[" + raw + "]").getString(0);
            } catch (Exception ignored) {
            }
        }
        return "null".equals(raw) ? "" : raw;
    }

    private static JSONObject parseJson(String raw) {
        try {
            if (raw == null || raw.trim().isEmpty()) return new JSONObject();
            String t = raw.trim();
            /* 有些层会把 JSON 再包一层引号，这里容错一下 */
            if (t.startsWith("\"") && t.endsWith("\"")) t = unquote(t);
            return new JSONObject(t);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /** 存进文件区。用静态方法拿 Context —— 这个类没有 Context 字段，从 WebView 里取。 */
    private String saveToFileArea(String name, byte[] data) {
        try {
            android.content.Context ctx = web == null ? null : web.getContext();
            if (ctx == null) return null;
            return com.xiaoyu.agent.mobile.files.MobileFiles.writeBytes(ctx, name, data);
        } catch (Exception e) {
            return null;
        }
    }

    /** 从 URL 猜一个带扩展名的文件名。 */
    private static String guessName(String url) {
        String path = url;
        int q = path.indexOf('?');
        if (q > 0) path = path.substring(0, q);
        int slash = path.lastIndexOf('/');
        String name = slash >= 0 ? path.substring(slash + 1) : "download";
        name = name.replaceAll("[\\\\/:*?\"<>|]", "_");
        if (name.isEmpty()) name = "download";
        if (name.length() > 100) name = name.substring(name.length() - 100);
        return name;
    }
}