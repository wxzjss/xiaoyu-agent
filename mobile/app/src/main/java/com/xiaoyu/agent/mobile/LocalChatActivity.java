package com.xiaoyu.agent.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.InputType;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.util.AtomicFile;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

import com.xiaoyu.agent.mobile.ui.Ui;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;

/**
 * 不连电脑时的本地模式：手机上自己填模型地址、密钥、模型名，直接跟模型说话。
 *
 * 本地模式保存手机里的聊天会话和手动填写的本机记忆，不读取电脑端的记忆文件、工具或会话分支。
 *
 * 为什么不用 WebView 装个网页：手机上没有服务端，网页直接 fetch 模型接口会被
 * 浏览器 CORS 拦死（file:// 源）。所以这里用 HttpURLConnection 原生的，没有 CORS 这回事。
 *
 * 对话存在应用私有目录 local-chat.json 里，杀进程、重启手机都还在 ——
 * 「退出重进还能看见之前说的话」在这个模式下是本来就成立的。
 */
public class LocalChatActivity extends Activity {

    private static final String SP = "xiaoyu_local";
    private static final String K_BASE = "base";
    private static final String K_KEY = "key";
    private static final String K_MODEL = "model";
    private static final String K_SYS = "sys";
    private static final String K_LOCAL_MEMORY = "localMemory";
    private static final String K_SEND_LOCAL_MEMORY = "sendLocalMemory";
    private static final int LOCAL_MEMORY_LIMIT = 4000;
    /** 外观：面板不透明度（0 最透、100 最实）。跟电脑端那个 --surface 是一个意思 */
    private static final String K_SURFACE = "surface";
    /** 背景音乐：开没开、音量、哪首（空 = 内置那首，也就是电脑端默认的壁纸音乐） */
    private static final String K_MUSIC_ON = "musicOn";
    private static final String K_MUSIC_VOL = "musicVol";
    private static final String K_MUSIC_FILE = "musicFile";
    /** 本地视频背景：默认关闭；视频文件只使用用户选入应用目录的版本 */
    private static final String K_VIDEO_ON = "videoOn";
    private static final String K_VEIL = "veil";
    private static final String K_VIDEO_FILE = "videoFile";

    private static final String DEFAULT_BASE = "https://api.deepseek.com/v1";
    private static final String DEFAULT_MODEL = "deepseek-chat";

    private SharedPreferences sp;

    private LinearLayout list;          // 消息都挂这儿
    private ScrollView scroll;
    private EditText input;
    private Button sendBtn;
    private Button drawerBtn;
    private Button modelBtn;
    private Button thinkingBtn;
    private TextView subtitle;

    /** 根界面与用户主动开启的本地视频层 */
    private FrameLayout root;
    private SurfaceView videoSurface;
    private MediaPlayer videoMp;
    private View veil;
    /** 聊天内容区，视频关闭时保持纯色背景 */
    private LinearLayout page;

    /**
     * 【0.9.52 加】浮层宿主：侧边栏和底部面板都挂在 root 最上面。
     *
     * 为什么不用 AlertDialog：主人明确说讨厌那套系统白框（「有时候不是你UI做的不好，
     * 而是麻烦」）。系统弹窗要选、要取消、层级还深；自绘浮层点遮罩就收，一步到位。
     */
    private FrameLayout overlay;
    /** 侧边栏 / 面板开着的时候按返回键先收它，而不是退出页面 */
    private boolean overlayOpen;
    /** 侧边栏多选模式：选中的会话 id */
    private final Set<String> picked = new HashSet<>();
    private boolean selecting;
    private String sessionQuery = "";
    /** 侧边栏里的会话列表容器（搜索时只重画它，不动搜索框，免得打字丢焦点） */
    private LinearLayout drawerList;

    /**
     * 【0.9.52】待发送的图片（绝对路径）。
     *
     * 为什么存路径不存 base64：base64 让一条消息膨胀 33%，存档每次 save() 都要重写
     * 整个 local-chat.json —— 挂两张截图就是几 MB，写一次卡一下。
     * 只存路径，请求前才读出来转 data URL。
     */
    private final List<String> pendingImages = new ArrayList<>();
    /** 待发图片那一行（缩略图 + 删除按钮），有条目时才显示 */
    private LinearLayout attachStrip;
    /** 拍照落到哪儿（必须记下来，相机回来只有一个 data 里没有 data.getData()） */
    private File cameraTarget;

    /**
     * 【0.9.52】从侧边栏搜索点进来时要定位的消息下标；-1 = 不定位。
     * 由 render() 一次性消费（读完就清零），避免切会话时乱滚。
     */
    private int pendingJumpIndex = -1;
    /** 定位时顺手高亮的关键词；空 = 只按下标高亮 */
    private String pendingJumpQuery = "";
    /** render() 里被标为命中的那个气泡，滚完就置空 */
    private TextView jumpTarget;

    /**
     * 【0.9.53 加】每个会话各自记住滚到哪儿了。
     *
     * 为什么不写进存档：这是「这次打开 App 里翻到哪儿」的临时状态，
     * 冷启动从头看更合理，也会让 local-chat.json 多出一堆没人看的数据。
     *
     * 为什么连消息条数一起记：主人翻到中间、切去隔壁问一句，隔壁在跑回复时
     * 这条会话的历史可能又多了几条。这种时候还原旧位置就会停在中间，
     * 看不见新来的回复 —— 条数变了就当「上次的位置作废」，直接跳到底。
     */
    private final Map<String, ScrollMark> scrollMemory = new HashMap<>();

    private static final class ScrollMark {
        final int y;
        final int messageCount;

        ScrollMark(int y, int messageCount) {
            this.y = y;
            this.messageCount = messageCount;
        }
    }

    /**
     * 【0.9.53 加】下一次 render() 无视 scrollMemory，一定跳到底。
     *
     * 发消息、重新生成、重试之后要看到新内容 —— 这时候还原「上次翻到中间的位置」
     * 就变成 bug 了（发了消息却看不见回复）。这些入口先把它置 true。
     */
    private boolean scrollToBottomNext = false;

    /**
     * 【0.9.53】多长算「长文」。按字符算而不是按行算 —— 渲染前拿不到行数，
     * 按字符是最省事的近似。约 600 字在手机上已经超过一屏了。
     */
    private static final int COLLAPSE_CHARS = 600;
    /** 收起时露几行：12 行大约一屏多一点，够看清在讲什么 */
    private static final int COLLAPSED_LINES = 12;

    /**
     * 【0.9.53】这条气泡要不要折起来。
     *
     * 单独抽成方法是为了能离机验（见 docs/offline-checks）：三条边界很容易写错 ——
     * 错误提示不该折、流式里的临时气泡不该折（它一会儿还要长）、短回复不该折。
     */
    static boolean shouldCollapse(String role, String content, int msgIndex) {
        if ("error".equals(role)) return false;          // 错误提示要让人立刻看全
        if (msgIndex < 0) return false;                  // 不在历史里的临时气泡（等待中、流式）
        return content != null && content.length() > COLLAPSE_CHARS;
    }

    private static final int STORE_VERSION = 1;

    private static final class Session {
        final String id;
        JSONArray messages;
        String modelOverride = "";
        ThinkingLevel thinking = ThinkingLevel.DEFAULT;
        /** 【0.9.52 加】用户手动改的名字；空 = 自动取第一条用户消息 */
        String title = "";
        /** 【0.9.52 加】置顶的排在侧边栏最上面 */
        boolean pinned = false;
        /** 【0.9.52 加】最后动过的时间，侧边栏按它倒序（老的存档是 0，稳定排序保持原顺序） */
        long updatedAt = 0L;

        Session(String id, JSONArray messages) {
            this.id = id;
            this.messages = messages;
        }
    }

    private enum ThinkingLevel {
        DEFAULT("default", "模型默认"),
        OFF("off", "关");

        final String id;
        final String label;

        ThinkingLevel(String id, String label) {
            this.id = id;
            this.label = label;
        }

        static ThinkingLevel fromId(String id) {
            for (ThinkingLevel level : values()) {
                if (level.id.equals(id)) return level;
            }
            return DEFAULT;
        }
    }

    private enum ThinkingSupport {
        NONE,
        DEEPSEEK(ThinkingLevel.OFF);

        final ThinkingLevel[] options;

        ThinkingSupport(ThinkingLevel... options) {
            this.options = options;
        }

        ThinkingLevel validate(ThinkingLevel selected) {
            for (ThinkingLevel option : options) {
                if (option == selected) return selected;
            }
            return ThinkingLevel.DEFAULT;
        }
    }

    private final List<Session> sessions = new ArrayList<>();
    private Session activeSession;
    private AtomicFile store;
    private boolean storeReadOnly;

    private static final class Turn {
        final Session session;
        final String url;
        final String key;
        final byte[] payload;
        volatile HttpURLConnection connection;
        volatile boolean cancelled;
        TextView bubble;

        Turn(Session session, String url, String key, byte[] payload) {
            this.session = session;
            this.url = url;
            this.key = key;
            this.payload = payload;
        }

        void throwIfCancelled() throws IOException {
            if (cancelled) throw new IOException("请求已取消");
        }
    }

    private Turn activeTurn;
    private final Handler ui = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        sp = getSharedPreferences(SP, MODE_PRIVATE);
        store = new AtomicFile(new File(getFilesDir(), "local-chat.json"));

        Window w = getWindow();
        /**
         * 【2026-11-11 加】安全区（跟 MainActivity 同一套）：
         * API 30+ edge-to-edge 后状态栏/手势条会压住顶栏和输入框，把 inset 作为 root 的
         * padding；ime 参与底边（decorFits(false) 之后 adjustResize 不再生效）。
         * API 30 以下维持原来的着色方案。零 AndroidX，全平台 API。
         */
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(false);
        } else {
            w.setStatusBarColor(Ui.BG);
            w.setNavigationBarColor(Ui.BG);
        }
        w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);

        buildUi();
        // root 在 buildUi() 里创建，listener 只能建完再挂
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                Insets ime = insets.getInsets(WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
                return WindowInsets.CONSUMED;
            });
        }
        loadHistory();
        if (savedInstanceState != null) {
            String pending = savedInstanceState.getString(STATE_TEXT_PICKER_SESSION);
            if (activeSession.id.equals(pending)) {
                textImportTarget = activeSession;
                textPickerOpen = true;
            }
        }
        render();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (textPickerOpen && textImportTarget != null) {
            state.putString(STATE_TEXT_PICKER_SESSION, textImportTarget.id);
        }
    }

    // ────────────────────────────── 界面 ──────────────────────────────

    private void buildUi() {
        // 默认纯色，不解码或展示图片。用户主动开启的本地视频仍可选。
        root = new FrameLayout(this);
        root.setBackground(Ui.patternedBackground(this));
        getWindow().setStatusBarColor(Ui.BG);
        getWindow().setNavigationBarColor(Ui.BG);

        page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setBackgroundColor(0x00FFFFFF);

        // ---- 顶栏 ----
        int bp = Ui.dp(this, 14);
        LinearLayout bar = Ui.row(this);
        bar.setPadding(bp, Ui.dp(this, 6), bp, Ui.dp(this, 6));
        bar.setBackgroundColor(0x00FFFFFF);

        LinearLayout identity = Ui.column(this, 0);
        TextView title = Ui.text(this, "小鱼Agent", 21, Ui.TEXT, true);
        title.setTypeface(Typeface.create("serif", Typeface.BOLD));
        identity.addView(title);
        subtitle = Ui.text(this, "独立模式 · 数据留在手机", 12, Ui.DIM, false);
        identity.addView(subtitle);

        /**
         * 【0.9.52 改】左上角一个「≡」开侧边栏，取代原来那个「会话 ▾」下拉。
         *
         * 原来点「会话」弹系统单选对话框：要选、要取消、还只能新建/清空，
         * 删不了单个会话。主人说「不如 deepseek 侧边栏方便」—— 侧边栏能看见全部
         * 会话、长按多选、单条删除/重命名/置顶，一步到位。
         */
        drawerBtn = compactButton("≡");
        drawerBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        drawerBtn.setMinWidth(Ui.dp(this, 44));
        drawerBtn.setContentDescription("打开会话侧边栏");
        drawerBtn.setOnClickListener(v -> openDrawer());
        bar.addView(drawerBtn, Ui.lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0));

        LinearLayout.LayoutParams identityParams = Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        identityParams.leftMargin = Ui.dp(this, 10);
        bar.addView(identity, identityParams);
        page.addView(bar, Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, 0));

        LinearLayout modelBar = Ui.row(this);
        modelBar.setPadding(bp, 0, bp, Ui.dp(this, 7));
        modelBar.setBackgroundColor(0x00FFFFFF);
        modelBtn = compactButton("模型选择");
        modelBtn.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        modelBtn.setOnClickListener(v -> showSessionModel());
        modelBar.addView(modelBtn, Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        thinkingBtn = compactButton("思考");
        thinkingBtn.setOnClickListener(v -> showSessionThinking());
        thinkingBtn.setContentDescription("选择当前模型支持的思考强度");
        LinearLayout.LayoutParams thinkParams = Ui.lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0);
        thinkParams.leftMargin = Ui.dp(this, 8);
        modelBar.addView(thinkingBtn, thinkParams);
        page.addView(modelBar, Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0));

        // ---- 消息区 ----
        scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(android.graphics.Color.TRANSPARENT);
        list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        int lp = Ui.dp(this, 12);
        list.setPadding(lp, lp, lp, lp);
        scroll.addView(list, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        page.addView(scroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // ---- 输入区与快捷入口 ----
        LinearLayout composer = Ui.column(this, 0);
        composer.setPadding(bp, Ui.dp(this, 8), bp, Ui.dp(this, 6));
        composer.setBackgroundColor(0x00FFFFFF);
        LinearLayout bar2 = Ui.row(this);
        bar2.setGravity(Gravity.BOTTOM);

        /**
         * 【0.9.52 改】输入框左边一个「+」，替掉原来底部那排「导入文本 / 工具 / 更多」。
         *
         * 那三个等分大按钮常驻占一整行，点开还是系统白框（主人截图里最烦的两张），
         * 二次选择 + 还得按取消。现在低频功能全收进「+」：一次点击、面板就地弹出、
         * 点遮罩就收，跟 DeepSeek 的附件面板同一个路子。
         */
        Button plusBtn = compactButton("+");
        plusBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        plusBtn.setMinWidth(Ui.dp(this, 46));
        plusBtn.setMinHeight(Ui.dp(this, 50));
        plusBtn.setBackground(Ui.roundStroke(Ui.PANEL, Ui.LINE, 14, this));
        plusBtn.setContentDescription("更多功能：导入文本、本机记忆、设置");
        plusBtn.setOnClickListener(v -> openPlusSheet());
        LinearLayout.LayoutParams plusParams = Ui.lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0);
        plusParams.rightMargin = Ui.dp(this, 8);
        bar2.addView(plusBtn, plusParams);

        input = new EditText(this);
        input.setHint("跟小鱼说点什么…");
        input.setHintTextColor(Ui.DIM);
        input.setTextColor(Ui.TEXT);
        input.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        input.setBackground(Ui.roundStroke(Ui.PANEL, Ui.LINE, 14, this));
        int ip = Ui.dp(this, 14);
        input.setPadding(ip, Ui.dp(this, 12), ip, Ui.dp(this, 12));
        input.setMinHeight(Ui.dp(this, 50));
        input.setMaxLines(5);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        bar2.addView(input, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        sendBtn = Ui.button(this, "发送", true);
        sendBtn.setMinHeight(Ui.dp(this, 50));
        sendBtn.setMinWidth(Ui.dp(this, 66));
        LinearLayout.LayoutParams sbp = Ui.lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0);
        sbp.leftMargin = Ui.dp(this, 8);
        bar2.addView(sendBtn, sbp);
        sendBtn.setOnClickListener(v -> {
            if (activeTurn == null) send();
            else stopTurn();
        });
        composer.addView(bar2, Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, 0));

        // 【0.9.52】待发图片：有图才占位，没图不显示（不留一条空条）
        attachStrip = new LinearLayout(this);
        attachStrip.setOrientation(LinearLayout.HORIZONTAL);
        attachStrip.setVisibility(View.GONE);
        LinearLayout.LayoutParams stripParams = Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0);
        stripParams.topMargin = Ui.dp(this, 6);
        composer.addView(attachStrip, stripParams);

        page.addView(composer, Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, 0));

        // 纯色底；仅在用户手动开启视频时叠加视频与压暗层。
        root.addView(page, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        startVideoBackdrop();
        setContentView(root);
    }

    private Button compactButton(String text) {
        Button button = Ui.button(this, text, false);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        button.setMinWidth(0);
        button.setMinHeight(Ui.dp(this, 44));
        button.setPadding(Ui.dp(this, 9), Ui.dp(this, 6), Ui.dp(this, 9), Ui.dp(this, 6));
        button.setSingleLine(true);
        button.setEllipsize(TextUtils.TruncateAt.END);
        return button;
    }

    /** 切换会话时重画历史，流式回复只更新自己的气泡。 */
    private void render() {
        list.removeAllViews();
        JSONArray msgs = activeSession.messages;
        /**
         * 【0.9.52】搜索命中定位：从侧边栏点进来时，记着要跳到第几条、标哪一条。
         * 一次性消费 —— 跳完就清，免得下次切换会话又自己滚回去。
         */
        final int jumpTo = pendingJumpIndex;
        pendingJumpIndex = -1;
        final String hitQuery = pendingJumpQuery;
        pendingJumpQuery = "";

        if (msgs.length() == 0) {
            boolean needsKey = sp.getString(K_KEY, "").trim().isEmpty();
            LinearLayout empty = Ui.column(this, 16);
            empty.setBackground(Ui.round(Ui.bgAlpha(82), 16, this));
            TextView headline = Ui.text(this, needsKey ? "先配置聊天模型" : "开启对话", 19, Ui.TEXT, true);
            empty.addView(headline);
            TextView guidance = Ui.text(this, needsKey ? "添加接口地址和密钥后即可聊天。"
                    : "在下方输入消息；导入文本、本机记忆这些都在「+」里。", 14, Ui.DIM, false);
            guidance.setPadding(0, Ui.dp(this, 5), 0, 0);
            empty.addView(guidance);
            if (needsKey) {
                Button configure = compactButton("模型设置");
                configure.setOnClickListener(v -> showSettings());
                empty.addView(configure, Ui.lpMT(ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT, 10, this));
            }
            /**
             * 【0.9.53 加】空会话时给个「看历史会话」的入口。
             *
             * 以前新开一个空会话，屏幕上只有一句「开启对话」，想说「我上次问的那个呢」
             * 只能自己去猜左上角那个「≡」是干什么的。这里直接把路指出来。
             * 只在**真的有别的会话**时才显示 —— 整个 App 只有一个空会话时，
             * 摆个「看历史会话」点进去还是空的，纯属添乱。
             */
            if (sessions.size() > 1) {
                Button history = compactButton("看历史会话");
                history.setOnClickListener(v -> openDrawer());
                LinearLayout.LayoutParams hp = Ui.lpMT(ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT, needsKey ? 6 : 12, this);
                empty.addView(history, hp);
            }
            list.addView(empty, Ui.lpMT(ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT, 16, this));
        } else {
            for (int i = 0; i < msgs.length(); i++) {
                JSONObject m = msgs.optJSONObject(i);
                if (m == null) continue;
                String role = m.optString("role", "assistant");
                String content = flatText(m.opt("content"));
                if (TextUtils.isEmpty(content)) continue;
                boolean hit = i == jumpTo
                        || (!hitQuery.isEmpty()
                            && content.toLowerCase(Locale.CHINA).contains(hitQuery.toLowerCase(Locale.CHINA)));
                TextView bubble = addBubble(role, content, i, hit);
                if (i == jumpTo) jumpTarget = bubble;
            }
        }

        updateHeader();
        if (jumpTarget != null && jumpTo >= 0) {
            // 滚到命中那条，让它停在屏幕靠上的位置，别被输入框压住
            final View target = jumpTarget;
            jumpTarget = null;
            scroll.post(() -> {
                int y = target.getTop() - Ui.dp(this, 40);
                scroll.smoothScrollTo(0, Math.max(0, y));
            });
        } else {
            /**
             * 【0.9.53】切回来时还原上次翻到的位置；没记过（新会话、冷启动）才跳到底。
             *
             * 以前这里无条件 fullScroll(FOCUS_DOWN)：主人翻到三天前的对话，
             * 去隔壁会话问一句再切回来，直接被弹到最底下，得重新往上翻。
             */
            final ScrollMark mark = scrollToBottomNext ? null : scrollMemory.get(activeSession.id);
            scrollToBottomNext = false;
            // 历史条数变了就说明期间又来了消息，旧位置作废
            final Integer remembered = (mark == null || mark.messageCount != activeSession.messages.length())
                    ? null : mark.y;
            scroll.post(() -> {
                if (remembered != null) {
                    scroll.scrollTo(0, remembered);
                } else {
                    scroll.fullScroll(View.FOCUS_DOWN);
                }
            });
        }
    }

    private void updateHeader() {
        String label = sessionLabel(activeSession, sessions.indexOf(activeSession));
        drawerBtn.setContentDescription("打开会话侧边栏，当前：" + label);
        String model = modelFor(activeSession);
        String base = sp.getString(K_BASE, DEFAULT_BASE);
        ThinkingSupport support = thinkingSupport(base, model);
        ThinkingLevel thinking = support.validate(activeSession.thinking);
        subtitle.setText(storeReadOnly ? "存档只读" : "本机独立聊天");
        subtitle.setContentDescription(storeReadOnly ? "旧存档无法读取，本次聊天不会覆盖它"
                : "本机独立聊天，模型接口 " + hostOf(base));
        modelBtn.setText("模型 · " + model + " ▾");
        modelBtn.setContentDescription("切换当前会话模型，当前：" + model);
        thinkingBtn.setVisibility(support == ThinkingSupport.NONE ? View.GONE : View.VISIBLE);
        thinkingBtn.setText("强度 · " + thinking.label + " ▾");
        thinkingBtn.setContentDescription("切换当前会话思考档位，当前：" + thinking.label);
    }

    private static String sessionLabel(Session session, int index) {
        // 【0.9.52 改】改过名字就用名字，否则取第一条用户消息
        if (!TextUtils.isEmpty(session.title)) return clip(session.title, 26);
        for (int i = 0; i < session.messages.length(); i++) {
            JSONObject message = session.messages.optJSONObject(i);
            if (message == null || !"user".equals(message.optString("role"))) continue;
            String text = clip(flatText(message.opt("content")), 24);
            if (text.isEmpty()) continue;
            return text;
        }
        return "会话 " + (index + 1);
    }

    /**
     * content 可能是纯字符串，也可能是多模态数组，统一取「能读给人看的那部分」。
     *
     * 数组形如 [{type:"text",text:"..."},{type:"image_url",image_url:{url:"data:..."}}]，
     * 图片那部分不能直接甩在界面上（几千字符的 base64），换成一句「[图片]」。
     */
    private static String flatText(Object content) {
        if (content instanceof String) return (String) content;
        if (!(content instanceof JSONArray)) return "";
        JSONArray parts = (JSONArray) content;
        StringBuilder out = new StringBuilder();
        int images = 0;
        for (int i = 0; i < parts.length(); i++) {
            JSONObject part = parts.optJSONObject(i);
            if (part == null) continue;
            String type = part.optString("type", "");
            if ("image_url".equals(type)) {
                images++;
            } else if ("text".equals(type)) {
                String t = part.optString("text", "");
                if (!t.isEmpty()) {
                    if (out.length() > 0) out.append('\n');
                    out.append(t);
                }
            }
        }
        if (images > 0) {
            if (out.length() > 0) out.append('\n');
            out.append(images == 1 ? "[图片]" : "[图片 ×" + images + "]");
        }
        return out.toString();
    }

    private static String clip(String raw, int limit) {
        String text = raw == null ? "" : raw.replaceAll("\\s+", " ").trim();
        if (text.isEmpty()) return "";
        int n = Math.min(limit, text.codePointCount(0, text.length()));
        int end = text.offsetByCodePoints(0, n);
        return end == text.length() ? text : text.substring(0, end) + "…";
    }

    /**
     * 存档里给眼睛看的占位符，塞给模型前换成它能读懂的话。
     *
     * 存档为了体积和可读性，图片只留 "[图片]" / "[图片 ×2]"（见 flatText）。
     * 下次请求把这段历史发回去时，模型会以为主人真的打了这几个方括号字，
     * 回复里就可能冒出「你发的[图片]我看不到」这种怪话。这里改成一句陈述。
     * 只改请求副本，不动存档本体。
     */
    private static String forModel(Object content) {
        String text = flatText(content);
        // 绝大多数消息不含占位符，这里直接返回，顺带省掉一次正则编译
        if (!text.contains("[图片")) return text;
        /**
         * 只改写**结尾**那个占位符 —— flatText 生成它时永远是最后追加的一段。
         * 不能用 replaceAll 全文替换：主人可能真的在正文里打了「[图片]」两个字
         * （比如问「[图片] 这个写法对吗」），那是他自己的话，不该被我们改掉。
         */
        java.util.regex.Matcher tail = java.util.regex.Pattern
                .compile("\\[图片(?: ×\\d+)?\\]$").matcher(text);
        if (!tail.find()) return text;
        return text.substring(0, tail.start())
                + "（此处原有一张图片，本次对话中看不到）"
                + text.substring(tail.end());
    }

    // ────────────────────── 侧边栏与底部面板（自绘，不用系统弹窗） ──────────────────────

    /**
     * 【0.9.52 新】点「+」弹的底部面板。
     *
     * 把原来「工具」「更多」两级系统弹窗压平成一张面板：一次点击看到全部，
     * 点遮罩就收。顺序按使用频率排，不是按原来的分组。
     */
    private void openPlusSheet() {
        if (activeTurn != null) {
            Toast.makeText(this, "等这一轮说完再操作", Toast.LENGTH_SHORT).show();
            return;
        }
        openSheet("更多功能",
                new String[]{"拍照", "相册", "导入文本", "本机记忆", "模型设置", "外观与背景", "连接电脑"},
                new Runnable[]{
                        this::takePhoto,
                        this::pickImage,
                        this::pickTextDocument,
                        this::showLocalMemory,
                        this::showSettings,
                        this::showLook,
                        this::connectDesktop,
                });
    }

    // ────────────────────── 图片附件（0.9.52） ──────────────────────

    /** 相册：系统文档选择器，只挑图片。选完压缩落地到 shots/。 */
    private void pickImage() {
        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.setType("image/*");
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(i, REQ_GALLERY);
        } catch (Exception e) {
            Toast.makeText(this, "这台手机没有图片选择器", Toast.LENGTH_LONG).show();
        }
    }

    /** 拍照：先查相机权限，再拉起系统相机写进我们自己的临时文件。 */
    private void takePhoto() {
        if (Build.VERSION.SDK_INT >= 23
                && checkSelfPermission(android.Manifest.permission.CAMERA)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.CAMERA}, REQ_CAMERA_PERM);
            return;
        }
        Intent i = new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE);
        try {
            cameraTarget = new File(LocalFileProvider.shotsDir(this), "cam-" + System.currentTimeMillis() + ".jpg");
            android.net.Uri out = LocalFileProvider.uriFor(cameraTarget);
            i.putExtra(android.provider.MediaStore.EXTRA_OUTPUT, out);
            /**
             * 光 addFlags 在部分国产 ROM 上不够，相机拿到 uri 仍然 Permission Denial。
             * 老办法是同时塞进 clipData —— 系统会按 clipData 里的 uri 批量授权。
             */
            i.setClipData(android.content.ClipData.newRawUri("", out));
            i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(i, REQ_CAMERA_SHOT);
        } catch (Exception e) {
            cameraTarget = null;
            Toast.makeText(this, "这台手机没有可用的相机", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] granted) {
        super.onRequestPermissionsResult(req, perms, granted);
        if (req != REQ_CAMERA_PERM) return;
        if (granted.length > 0 && granted[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            takePhoto();
        } else {
            Toast.makeText(this, "没给相机权限，拍照用不了；可以先从相册选", Toast.LENGTH_LONG).show();
        }
    }

    /**
     * 把一张图读进来、缩到长边 1280、JPEG 质量 85，落到 shots/。
     *
     * 为什么要缩：现在手机随手一张 4000×3000 十几 MB，base64 之后更大，
     * 大多模型中转直接 413 或者超时。1280 长边够看清截图和文字，也压得住体积。
     */
    private File shrinkToFile(android.net.Uri src) throws Exception {
        android.graphics.BitmapFactory.Options probe = new android.graphics.BitmapFactory.Options();
        probe.inJustDecodeBounds = true;
        try (InputStream in = getContentResolver().openInputStream(src)) {
            if (in == null) throw new IOException("读不到这张图");
            android.graphics.BitmapFactory.decodeStream(in, null, probe);
        }
        if (probe.outWidth <= 0 || probe.outHeight <= 0) throw new IOException("这不是一张能识别的图");

        int longEdge = Math.max(probe.outWidth, probe.outHeight);
        int sample = 1;
        while (longEdge / sample > 1280) sample *= 2;

        android.graphics.BitmapFactory.Options opt = new android.graphics.BitmapFactory.Options();
        opt.inSampleSize = sample;
        android.graphics.Bitmap bmp;
        try (InputStream in = getContentResolver().openInputStream(src)) {
            if (in == null) throw new IOException("读不到这张图");
            bmp = android.graphics.BitmapFactory.decodeStream(in, null, opt);
        }
        if (bmp == null) throw new IOException("这不是一张能识别的图");

        // 二次精确缩放：inSampleSize 只能按 2 的幂，缩完可能还大
        int w = bmp.getWidth(), h = bmp.getHeight();
        int bigger = Math.max(w, h);
        if (bigger > 1280) {
            float k = 1280f / bigger;
            android.graphics.Bitmap scaled = android.graphics.Bitmap.createScaledBitmap(
                    bmp, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), true);
            if (scaled != bmp) bmp.recycle();
            bmp = scaled;
        }

        File dir = LocalFileProvider.shotsDir(this);
        File out = new File(dir, "img-" + System.currentTimeMillis() + "-" + Math.abs(src.hashCode()) + ".jpg");
        try (java.io.FileOutputStream os = new java.io.FileOutputStream(out)) {
            bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 85, os);
        }
        bmp.recycle();
        return out;
    }

    private void addPendingImage(File file) {
        if (file == null || !file.exists() || file.length() == 0) return;
        // 一图一轮上限 4 张，跟主流客户端一致，再多了模型也看不完
        if (pendingImages.size() >= 4) {
            Toast.makeText(this, "一次最多带 4 张图", Toast.LENGTH_SHORT).show();
            return;
        }
        pendingImages.add(file.getAbsolutePath());
        refreshAttachStrip();
    }

    /** 待发图片那一行：缩略图（点一下删掉）。 */
    private void refreshAttachStrip() {
        if (attachStrip == null) return;
        attachStrip.removeAllViews();
        if (pendingImages.isEmpty()) {
            attachStrip.setVisibility(View.GONE);
            return;
        }
        attachStrip.setVisibility(View.VISIBLE);
        for (int i = 0; i < pendingImages.size(); i++) {
            final String path = pendingImages.get(i);
            final File f = new File(path);

            FrameLayout cell = new FrameLayout(this);
            android.widget.ImageView iv = new android.widget.ImageView(this);
            iv.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);
            /**
             * 缩略图按 62dp 目标尺寸解码。
             *
             * 直接 decodeFile 会按原图尺寸解（1280 长边 → 一张 6MB 的 Bitmap），
             * 挂 4 张就是 24MB，低端机直接 OOM。inSampleSize 让它一上手就小。
             */
            android.graphics.BitmapFactory.Options to = new android.graphics.BitmapFactory.Options();
            to.inJustDecodeBounds = true;
            android.graphics.BitmapFactory.decodeFile(path, to);
            int want = Ui.dp(this, 62);
            int s = 1;
            if (to.outWidth > 0 && to.outHeight > 0) {
                while (to.outWidth / (s * 2) >= want && to.outHeight / (s * 2) >= want) s *= 2;
            }
            android.graphics.BitmapFactory.Options to2 = new android.graphics.BitmapFactory.Options();
            to2.inSampleSize = s;
            android.graphics.Bitmap thumb = android.graphics.BitmapFactory.decodeFile(path, to2);
            if (thumb != null) iv.setImageBitmap(thumb);
            iv.setBackground(Ui.round(Ui.LINE, 10, this));
            cell.addView(iv, new FrameLayout.LayoutParams(Ui.dp(this, 62), Ui.dp(this, 62)));

            TextView x = Ui.text(this, "×", 13, 0xFFFFFFFF, true);
            x.setGravity(Gravity.CENTER);
            x.setBackground(Ui.round(0x99000000, 9, this));
            FrameLayout.LayoutParams xp = new FrameLayout.LayoutParams(Ui.dp(this, 18), Ui.dp(this, 18),
                    Gravity.TOP | Gravity.END);
            xp.topMargin = Ui.dp(this, -2);
            xp.rightMargin = Ui.dp(this, -2);
            cell.addView(x, xp);
            x.setContentDescription("移除这张图");
            x.setOnClickListener(v -> {
                pendingImages.remove(path);
                // 临时文件是我们自己缩出来的，删了就删了；不删会在私有目录里越堆越多
                try {
                    if (f.getName().startsWith("img-") || f.getName().startsWith("cam-")) f.delete();
                } catch (Exception ignore) {
                }
                refreshAttachStrip();
            });

            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            cp.rightMargin = Ui.dp(this, 8);
            attachStrip.addView(cell, cp);
        }
    }

    /** 把待发图片读成 data URL 列表。失败就跳过，不让一张坏图把整条消息卡死。 */
    private List<String> pendingImageUrls() {
        List<String> urls = new ArrayList<>();
        for (String path : pendingImages) {
            try {
                File f = new File(path);
                if (!f.exists() || f.length() == 0) continue;
                byte[] raw = new byte[(int) f.length()];
                try (InputStream in = new java.io.FileInputStream(f)) {
                    int off = 0;
                    while (off < raw.length) {
                        int n = in.read(raw, off, raw.length - off);
                        if (n < 0) break;
                        off += n;
                    }
                }
                urls.add("data:image/jpeg;base64,"
                        + android.util.Base64.encodeToString(raw, android.util.Base64.NO_WRAP));
            } catch (Exception ignore) {
                // 单张读失败就当没有这张，继续
            }
        }
        return urls;
    }

    private void clearPendingImages(boolean deleteFiles) {
        if (deleteFiles) {
            for (String path : pendingImages) {
                try {
                    File f = new File(path);
                    if (f.getName().startsWith("img-") || f.getName().startsWith("cam-")) f.delete();
                } catch (Exception ignore) {
                }
            }
        }
        pendingImages.clear();
        refreshAttachStrip();
    }

    /** 通用底部面板：标题 + 若干行，点行就执行并收起，点遮罩也收起。 */
    private void openSheet(String title, String[] labels, Runnable[] actions) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        card.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 10));

        TextView head = Ui.text(this, title, 12.5f, Ui.DIM, true);
        head.setPadding(Ui.dp(this, 22), Ui.dp(this, 14), Ui.dp(this, 22), Ui.dp(this, 6));
        card.addView(head);

        for (int i = 0; i < labels.length; i++) {
            final Runnable action = actions[i];
            TextView row = Ui.text(this, labels[i], 16, Ui.TEXT, false);
            row.setPadding(Ui.dp(this, 22), Ui.dp(this, 15), Ui.dp(this, 22), Ui.dp(this, 15));
            row.setOnClickListener(v -> {
                closeOverlay();
                if (action != null) action.run();
            });
            card.addView(row);
        }

        View gap = new View(this);
        gap.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(this, 8)));
        gap.setBackgroundColor(Ui.BG);
        card.addView(gap);

        TextView cancel = Ui.text(this, "取消", 15, Ui.DIM, false);
        cancel.setGravity(Gravity.CENTER);
        cancel.setPadding(0, Ui.dp(this, 14), 0, Ui.dp(this, 14));
        cancel.setOnClickListener(v -> closeOverlay());
        card.addView(cancel);

        showOverlay(card, true);
    }

    /** 侧边栏：新对话 / 搜索 / 会话列表 / 底部动作。每次重新打开都清掉多选状态。 */
    private void openDrawer() {
        selecting = false;
        picked.clear();
        buildDrawer();
    }

    /** 只重画，不动多选状态（勾选、长按进多选都走这里，不然刚勾上就被清了）。 */
    private void refreshDrawer() {
        buildDrawer();
    }

    private void buildDrawer() {
        closeOverlay();

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackgroundColor(Ui.PANEL);

        // ---- 头：标题 + 新对话 ----
        LinearLayout head = Ui.row(this);
        head.setPadding(Ui.dp(this, 16), Ui.dp(this, 16), Ui.dp(this, 12), Ui.dp(this, 6));
        TextView title = Ui.text(this, "会话", 19, Ui.TEXT, true);
        head.addView(title, Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        Button fresh = compactButton("＋ 新对话");
        fresh.setOnClickListener(v -> newSession());
        head.addView(fresh);
        card.addView(head);

        // ---- 搜索 ----
        EditText search = Ui.input(this, "搜索对话内容…", false);
        search.setSingleLine(true);
        search.setText(sessionQuery);
        LinearLayout.LayoutParams searchParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        searchParams.leftMargin = Ui.dp(this, 16);
        searchParams.rightMargin = Ui.dp(this, 16);
        searchParams.topMargin = Ui.dp(this, 6);
        search.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void afterTextChanged(Editable s) {
                sessionQuery = s == null ? "" : s.toString().trim();
                fillDrawerList();
            }
        });
        card.addView(search, searchParams);

        // ---- 列表 ----
        drawerList = new LinearLayout(this);
        drawerList.setOrientation(LinearLayout.VERTICAL);
        drawerList.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 6));
        ScrollView sc = new ScrollView(this);
        sc.setFillViewport(true);
        sc.addView(drawerList, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        card.addView(sc, Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        fillDrawerList();

        // ---- 底部 ----
        card.addView(selecting ? selectFooter() : drawerFooter());

        showOverlay(card, false);
    }

    private void fillDrawerList() {
        if (drawerList == null) return;
        drawerList.removeAllViews();
        int shown = 0;
        for (Session session : orderedSessions()) {
            if (!matchesQuery(session, sessionQuery)) continue;
            drawerList.addView(sessionRow(session));
            shown++;
        }
        if (shown == 0) {
            TextView empty = Ui.text(this,
                    sessionQuery.isEmpty() ? "还没有会话，点右上角新建" : "没有匹配的对话",
                    13.5f, Ui.DIM, false);
            empty.setPadding(Ui.dp(this, 22), Ui.dp(this, 22), Ui.dp(this, 22), Ui.dp(this, 22));
            drawerList.addView(empty);
        }
    }

    private View sessionRow(Session session) {
        LinearLayout row = Ui.row(this);
        row.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 6), Ui.dp(this, 10));
        boolean on = selecting && picked.contains(session.id);
        if (on) row.setBackground(Ui.round(Ui.bgAlpha(72), 10, this));

        if (selecting) {
            TextView tick = Ui.text(this, on ? "✓" : "○", 16, on ? Ui.ACCENT : Ui.DIM, true);
            tick.setGravity(Gravity.CENTER);
            tick.setWidth(Ui.dp(this, 30));
            row.addView(tick);
        }

        LinearLayout col = Ui.column(this, 0);
        String name = (session.pinned ? "置顶 · " : "") + sessionLabel(session, sessions.indexOf(session));
        TextView label = Ui.text(this, name, 15, Ui.TEXT, on || session == activeSession);
        label.setSingleLine(true);
        label.setEllipsize(TextUtils.TruncateAt.END);
        col.addView(label);

        /**
         * 【0.9.52】搜索时多出一行「命中片段」。
         *
         * 以前搜索只把会话筛出来，点进去还得自己往下翻找在哪 —— 等于搜了但没搜着。
         * 这里直接把命中那句截出来给看，点它跳过去并高亮。
         */
        int hitIndex = sessionQuery.isEmpty() ? -1 : firstHitIndex(session, sessionQuery);
        if (hitIndex >= 0) {
            TextView snip = Ui.text(this, "…" + snippetOf(session, hitIndex, sessionQuery) + "…",
                    12, Ui.ACCENT, false);
            snip.setSingleLine(true);
            snip.setEllipsize(TextUtils.TruncateAt.END);
            snip.setPadding(0, Ui.dp(this, 4), 0, 0);
            col.addView(snip);
        } else {
            String meta = metaOf(session);
            if (!meta.isEmpty()) {
                TextView m = Ui.text(this, meta, 11.5f, Ui.DIM, false);
                m.setPadding(0, Ui.dp(this, 3), 0, 0);
                col.addView(m);
            }
        }
        row.addView(col, Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        if (!selecting) {
            Button more = compactButton("⋯");
            more.setMinWidth(Ui.dp(this, 38));
            more.setContentDescription("这个会话的更多操作");
            more.setOnClickListener(v -> showSessionMenu(session));
            row.addView(more);
        }

        final int jump = hitIndex;
        row.setOnClickListener(v -> {
            if (selecting) {
                if (!picked.add(session.id)) picked.remove(session.id);
                refreshDrawer();
            } else {
                if (jump >= 0) {
                    pendingJumpIndex = jump;
                    pendingJumpQuery = sessionQuery;
                }
                selectSession(session);
                closeOverlay();
            }
        });
        row.setOnLongClickListener(v -> {
            if (!selecting) {
                selecting = true;
                picked.add(session.id);
                refreshDrawer();
            }
            return true;
        });
        return row;
    }

    /** 会话里第一条含关键词的消息下标；没有就 -1。 */
    private int firstHitIndex(Session session, String query) {
        if (TextUtils.isEmpty(query)) return -1;
        String q = query.toLowerCase(Locale.CHINA);
        for (int i = 0; i < session.messages.length(); i++) {
            JSONObject m = session.messages.optJSONObject(i);
            if (m == null) continue;
            if (flatText(m.opt("content")).toLowerCase(Locale.CHINA).contains(q)) return i;
        }
        return -1;
    }

    /** 命中处前后各留一些字，太长就只给一句。 */
    private static String snippetOf(Session session, int index, String query) {
        JSONObject m = session.messages.optJSONObject(index);
        if (m == null) return "";
        String text = flatText(m.opt("content")).replaceAll("\\s+", " ").trim();
        if (query.isEmpty()) return clip(text, 40);
        int at = text.toLowerCase(Locale.CHINA).indexOf(query.toLowerCase(Locale.CHINA));
        if (at < 0) return clip(text, 40);
        int from = Math.max(0, at - 12);
        int to = Math.min(text.length(), at + query.length() + 18);
        return clip(text.substring(from, to), 46);
    }

    private String metaOf(Session session) {
        StringBuilder b = new StringBuilder();
        int n = session.messages.length();
        if (n > 0) b.append(n).append(" 条");
        if (session.updatedAt > 0) {
            if (b.length() > 0) b.append(" · ");
            b.append(shortTime(session.updatedAt));
        }
        return b.toString();
    }

    /**
     * 时间显示：今天只给「时:分」，昨天以后才带日期。
     *
     * 侧边栏一行就那么宽，全都写成「11-21 22:38」既挤又没用 —— 会话大多是今天昨天的。
     */
    private static String shortTime(long at) {
        if (at <= 0) return "";
        java.util.Calendar then = java.util.Calendar.getInstance();
        then.setTimeInMillis(at);
        java.util.Calendar now = java.util.Calendar.getInstance();
        boolean sameDay = then.get(java.util.Calendar.YEAR) == now.get(java.util.Calendar.YEAR)
                && then.get(java.util.Calendar.DAY_OF_YEAR) == now.get(java.util.Calendar.DAY_OF_YEAR);
        String pattern = sameDay ? "HH:mm" : "MM-dd HH:mm";
        return new SimpleDateFormat(pattern, Locale.CHINA).format(new Date(at));
    }

    private View drawerFooter() {
        LinearLayout foot = Ui.column(this, 0);
        foot.setPadding(Ui.dp(this, 14), Ui.dp(this, 8), Ui.dp(this, 14), Ui.dp(this, 12));

        LinearLayout row = Ui.row(this);
        Button settings = compactButton("设置");
        settings.setOnClickListener(v -> openSettingsSheet());
        Button pc = compactButton("连接电脑");
        pc.setOnClickListener(v -> {
            closeOverlay();
            connectDesktop();
        });
        LinearLayout.LayoutParams half = Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        row.addView(settings, half);
        LinearLayout.LayoutParams half2 = Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        half2.leftMargin = Ui.dp(this, 8);
        row.addView(pc, half2);
        foot.addView(row);

        TextView delAll = Ui.text(this, "删除所有对话", 13, Ui.RED, false);
        delAll.setGravity(Gravity.CENTER);
        delAll.setPadding(0, Ui.dp(this, 12), 0, Ui.dp(this, 4));
        delAll.setOnClickListener(v -> confirmDeleteAll());
        foot.addView(delAll);
        return foot;
    }

    private View selectFooter() {
        LinearLayout foot = Ui.row(this);
        foot.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 14), Ui.dp(this, 12));

        Button pin = compactButton("置顶 (" + picked.size() + ")");
        pin.setOnClickListener(v -> pinPicked());
        Button del = compactButton("删除 (" + picked.size() + ")");
        del.setTextColor(Ui.RED);
        del.setOnClickListener(v -> deletePicked());
        Button cancel = compactButton("取消");
        cancel.setOnClickListener(v -> {
            selecting = false;
            picked.clear();
            openDrawer();
        });

        foot.addView(pin, Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        LinearLayout.LayoutParams dp2 = Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        dp2.leftMargin = Ui.dp(this, 8);
        foot.addView(del, dp2);
        LinearLayout.LayoutParams cp2 = Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        cp2.leftMargin = Ui.dp(this, 8);
        foot.addView(cancel, cp2);
        return foot;
    }

    /** 单个会话的「⋯」：重命名 / 置顶 / 清空 / 删除。 */
    private void showSessionMenu(Session session) {
        boolean pinned = session.pinned;
        openSheet(sessionLabel(session, sessions.indexOf(session)),
                new String[]{
                        "重命名",
                        pinned ? "取消置顶" : "置顶",
                        "清空这个会话",
                        "删除这个会话",
                },
                new Runnable[]{
                        () -> renameSession(session),
                        () -> {
                            session.pinned = !session.pinned;
                            save();
                            openDrawer();
                        },
                        () -> clearSession(session),
                        () -> deleteSession(session),
                });
    }

    private void renameSession(Session session) {
        EditText editor = new EditText(this);
        editor.setSingleLine(true);
        editor.setText(session.title);
        editor.setHint(sessionLabel(session, sessions.indexOf(session)));
        editor.setSelection(editor.getText().length());
        editor.setInputType(InputType.TYPE_CLASS_TEXT);
        LinearLayout form = Ui.column(this, 0);
        int pad = Ui.dp(this, 20);
        form.setPadding(pad, Ui.dp(this, 4), pad, 0);
        form.addView(editor, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        new AlertDialog.Builder(this)
                .setTitle("重命名会话")
                .setView(form)
                .setPositiveButton("保存", (d, w) -> {
                    session.title = editor.getText().toString().trim();
                    save();
                    openDrawer();
                })
                .setNegativeButton("算了", (d, w) -> openDrawer())
                .show();
    }

    private void clearSession(Session session) {
        if (activeTurn != null && activeTurn.session == session) {
            Toast.makeText(this, "这一轮还在跑，先停一下", Toast.LENGTH_SHORT).show();
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("清空这个会话")
                .setMessage("只清空这个会话的聊天记录；其他会话和模型设置不受影响。")
                .setPositiveButton("清空", (d, w) -> {
                    session.messages = new JSONArray();
                    save();
                    render();
                })
                .setNegativeButton("算了", null)
                .show();
    }

    private void deleteSession(Session session) {
        if (sessions.size() <= 1) {
            // 只剩一个就退回「清空」，不然删完连输入框都没地方放
            clearSession(session);
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("删除这个会话")
                .setMessage("删除后该对话将不可恢复。")
                .setPositiveButton("删除", (d, w) -> {
                    if (activeTurn != null && activeTurn.session == session) return;
                    sessions.remove(session);
                    // 【0.9.53】会话没了，它的滚动记忆也得跟上，否则死死攥着一个没人认领的 id
                    scrollMemory.remove(session.id);
                    if (activeSession == session) {
                        activeSession = orderedSessions().get(0);
                        render();
                    }
                    save();
                    openDrawer();
                })
                .setNegativeButton("算了", null)
                .show();
    }

    private void deletePicked() {
        final List<Session> targets = new ArrayList<>();
        for (Session session : sessions) {
            if (picked.contains(session.id)) targets.add(session);
        }
        if (targets.isEmpty()) return;
        new AlertDialog.Builder(this)
                .setTitle("删除选择的 " + targets.size() + " 个对话")
                .setMessage("删除后这些对话将不可恢复。")
                .setPositiveButton("删除", (d, w) -> {
                    for (Session session : targets) {
                        if (activeTurn != null && activeTurn.session == session) continue;
                        sessions.remove(session);
                        scrollMemory.remove(session.id);
                    }
                    if (sessions.isEmpty()) {
                        sessions.add(new Session(UUID.randomUUID().toString(), new JSONArray()));
                    }
                    if (!sessions.contains(activeSession)) {
                        activeSession = orderedSessions().get(0);
                        render();
                    }
                    picked.clear();
                    selecting = false;
                    save();
                    openDrawer();
                })
                .setNegativeButton("算了", null)
                .show();
    }

    private void pinPicked() {
        boolean pin = false;
        for (Session session : sessions) {
            if (picked.contains(session.id) && !session.pinned) pin = true;
        }
        for (Session session : sessions) {
            if (picked.contains(session.id)) session.pinned = pin;
        }
        save();
        picked.clear();
        selecting = false;
        openDrawer();
    }

    private void confirmDeleteAll() {
        if (activeTurn != null) {
            Toast.makeText(this, "这一轮还在跑，先停一下", Toast.LENGTH_SHORT).show();
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("删除所有对话")
                .setMessage("所有对话将都被清空且无法找回。")
                .setPositiveButton("全部删除", (d, w) -> {
                    sessions.clear();
                    scrollMemory.clear();
                    activeSession = new Session(UUID.randomUUID().toString(), new JSONArray());
                    sessions.add(activeSession);
                    picked.clear();
                    selecting = false;
                    save();
                    render();
                    closeOverlay();
                })
                .setNegativeButton("算了", null)
                .show();
    }

    private void newSession() {
        if (activeTurn != null) {
            Toast.makeText(this, "等这一轮说完再新建", Toast.LENGTH_SHORT).show();
            return;
        }
        /**
         * 【0.9.53】这里不走 selectSession，所以两件本该它做的事得自己做：
         *  · 记下当前会话翻到哪儿了（不然从 A 新建会话，A 的位置就丢了）
         *  · 清掉待发图片（那是准备发给 A 的，带到新会话里点发送不是主人的意思）
         */
        if (activeSession != null) {
            scrollMemory.put(activeSession.id,
                    new ScrollMark(scroll.getScrollY(), activeSession.messages.length()));
        }
        clearPendingImages(true);
        Session session = new Session(UUID.randomUUID().toString(), new JSONArray());
        session.updatedAt = System.currentTimeMillis();
        sessions.add(session);
        activeSession = session;
        scrollToBottomNext = true;
        save();
        render();
        closeOverlay();
    }

    /** 置顶优先，其余按最近动过的排前面；老存档 updatedAt 都是 0，稳定排序保住原顺序。 */
    private List<Session> orderedSessions() {
        List<Session> out = new ArrayList<>(sessions);
        Collections.sort(out, (a, b) -> {
            if (a.pinned != b.pinned) return a.pinned ? -1 : 1;
            return Long.compare(b.updatedAt, a.updatedAt);
        });
        return out;
    }

    private boolean matchesQuery(Session session, String query) {
        if (TextUtils.isEmpty(query)) return true;
        String q = query.toLowerCase(Locale.CHINA);
        if (sessionLabel(session, sessions.indexOf(session)).toLowerCase(Locale.CHINA).contains(q)) return true;
        for (int i = 0; i < session.messages.length(); i++) {
            JSONObject m = session.messages.optJSONObject(i);
            if (m == null) continue;
            if (flatText(m.opt("content")).toLowerCase(Locale.CHINA).contains(q)) return true;
        }
        return false;
    }

    /**
     * 把浮层挂到 root 最上面。
     *
     * @param bottom true = 从底部弹出的面板（铺满宽、只圆上边），false = 左侧抽屉
     */
    private void showOverlay(View card, boolean bottom) {
        // 先收掉上一个浮层，免得抽屉里再开面板时两层叠一起
        closeOverlay();
        overlay = new FrameLayout(this);
        View mask = new View(this);
        mask.setBackgroundColor(0x66000000);
        mask.setOnClickListener(v -> closeOverlay());
        overlay.addView(mask, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        FrameLayout.LayoutParams lp;
        if (bottom) {
            lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
        } else {
            int width = (int) (getResources().getDisplayMetrics().widthPixels * 0.86f);
            lp = new FrameLayout.LayoutParams(width, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.START);
        }
        overlay.addView(card, lp);
        root.addView(overlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        overlayOpen = true;
    }

    private void closeOverlay() {
        if (overlay != null) {
            try {
                root.removeView(overlay);
            } catch (Exception ignore) {
            }
            overlay = null;
        }
        drawerList = null;
        overlayOpen = false;
        // 多选状态故意不清：勾选后要重画列表，清了就等于白勾。
        // 真正要复位的地方是 openDrawer()（从「≡」或底部按钮进来）。
    }

    /** 浮层开着的时候，返回键先收浮层，别直接退出页面。 */
    @Override
    public void onBackPressed() {
        if (overlayOpen) {
            closeOverlay();
            return;
        }
        super.onBackPressed();
    }

    private void selectSession(Session session) {
        /**
         * 【0.9.52 修】原来是「同一个会话就直接 return」。
         * 但搜索点进来时可能点的就是当前会话 —— 那样 return 掉就永远不会滚到命中那条，
         * 看着像「搜了没反应」。所以有定位需求时，即使同一个会话也重画一遍。
         */
        if (session == activeSession && pendingJumpIndex < 0) return;
        if (session != activeSession) {
            /**
             * 换会话时把待发图片收掉：那几张是「准备发给上一个会话」的，
             * 带到另一个会话里再点发送，主人根本没这个意思。
             */
            clearPendingImages(true);
            /**
             * 【0.9.53】走之前把当前会话翻到哪儿记下来，一会儿切回来能原位还回去。
             * 记在 scrollMemory 里而不是存档里 —— 这是本次运行的临时状态。
             */
            if (activeSession != null) {
                scrollMemory.put(activeSession.id,
                        new ScrollMark(scroll.getScrollY(), activeSession.messages.length()));
            }
        }
        activeSession = session;
        input.setText("");
        save();
        render();
    }

    /** 一条气泡。user 靠右、assistant 靠左，error 是提示（不算对话内容）。 */
    /**
     * 一条气泡。
     *
     * @param msgIndex 这条消息在 {@code activeSession.messages} 里的下标；
     *                 流式过程中的临时气泡、错误提示传 -1（它们不在历史里，不能删也不能重生成）。
     */
    private TextView addBubble(String role, String content, int msgIndex) {
        return addBubble(role, content, msgIndex, false);
    }

    /**
     * @param hit 搜索命中的那条：气泡外面加一圈主色描边，进会话一眼就看到在哪
     */
    private TextView addBubble(String role, String content, int msgIndex, boolean hit) {
        boolean me = "user".equals(role);
        boolean err = "error".equals(role);

        LinearLayout rowWrap = new LinearLayout(this);
        rowWrap.setOrientation(LinearLayout.HORIZONTAL);
        rowWrap.setGravity(me ? Gravity.END : Gravity.START);
        rowWrap.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 6));

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int p = Ui.dp(this, 11);
        box.setPadding(p, Ui.dp(this, 9), p, Ui.dp(this, 9));
        if (hit) {
            /**
             * 命中用「描边」不用「换底色」：气泡本身有蓝底（用户侧）和白底（助手侧），
             * 再涂一层任何颜色都会把字压暗。描一圈主色哪个底上都看得清。
             */
            android.graphics.drawable.GradientDrawable d = Ui.roundStroke(
                    me ? Ui.ACCENT : Ui.PANEL, Ui.ACCENT, 12, this);
            d.setStroke(Ui.dp(this, 2), Ui.ACCENT);
            box.setBackground(d);
        } else {
            box.setBackground(me
                    ? Ui.round(Ui.ACCENT, 12, this)
                    : Ui.roundStroke(err ? 0xFFFFF2E8 : Ui.PANEL, err ? 0xFFE2A06A : Ui.LINE, 12, this));
        }

        TextView b = new TextView(this);
        b.setText(content);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        b.setTextColor(me ? 0xFFffffff : (err ? 0xFFAE5B25 : Ui.TEXT));
        b.setTextIsSelectable(true);
        b.setLineSpacing(Ui.dp(this, 3), 1f);
        // 最宽占屏幕八成，再长就自己换行（TextView 自己的上限，不用外面套壳）
        b.setMaxWidth((int) (getResources().getDisplayMetrics().widthPixels * 0.82f));
        box.addView(b);
        /**
         * 【0.9.53 加】长文折叠。
         *
         * 模型一答两千字，一条气泡就铺满整屏，想回头找上一句得一直往上划。
         * 收起时只露前 12 行（约一屏多一点点，能看清在说什么），下面给「展开全文」。
         *
         * 三条约束，缺一个就变成新的麻烦：
         *  · 只折「本来就长」的（字符数够多）。短回复也加个展开键就是画蛇添足。
         *  · 错误提示和「正在等待回复…」绝不折 —— 那两种就是要让人立刻看全。
         *  · 折叠是纯界面行为，**不动 content**：复制、搜索、发给模型拿到的还是全文。
         * 用 maxLines 而不是截字符串，就是为了留全文；展开只需把 maxLines 设回 MAX。
         *
         * 【跟 finishTurn 的配合】流式过程中的气泡 msgIndex = -1，本来就不折（见 shouldCollapse）；
         * 回复结束时 finishTurn 只调 updateReply 改文字、不重画，所以正在长出来的那条
         * 不会在瞬间被折回去。折叠只在「下次重画」时出现 —— 主人重新打开这一段时才收起，
         * 这个时机是对的：刚说完时他想看全文，隔天再看时收起才省地方。
         */
        if (shouldCollapse(role, content, msgIndex)) {
            b.setMaxLines(COLLAPSED_LINES);
            b.setEllipsize(android.text.TextUtils.TruncateAt.END);
            TextView toggle = Ui.text(this, "展开全文", 12.5f, me ? 0xFFE8F4FF : Ui.ACCENT, true);
            toggle.setPadding(0, Ui.dp(this, 6), 0, 0);
            final boolean[] expanded = {false};
            toggle.setOnClickListener(v -> {
                expanded[0] = !expanded[0];
                b.setMaxLines(expanded[0] ? Integer.MAX_VALUE : COLLAPSED_LINES);
                b.setEllipsize(expanded[0] ? null : android.text.TextUtils.TruncateAt.END);
                toggle.setText(expanded[0] ? "收起" : "展开全文");
                if (!expanded[0]) {
                    // 收起时要让气泡自己露出来，否则主人收完发现眼前是空的
                    scroll.post(() -> {
                        int y = box.getTop() - Ui.dp(this, 60);
                        scroll.smoothScrollTo(0, Math.max(0, y));
                    });
                }
            });
            box.addView(toggle);
        }

        /**
         * 【0.9.52 加】长按操作：复制 / 重新生成 / 删除这条。
         *
         * 以前消息只能看、只能长按选中文字，想删一条只能整段清空。
         * 这里挂在 box 上（不是 TextView），点气泡任何地方都算。
         * 按住要看得到反馈 —— 长按选中文字（textIsSelectable）本身也会响应长按，
         * 所以这里额外给个震动，让用户知道是「菜单」而不是「选字」。
         */
        if (msgIndex >= 0) {
            box.setOnLongClickListener(v -> {
                v.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS);
                showMessageActions(msgIndex, role, content);
                return true;
            });
        }

        rowWrap.addView(box, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        list.addView(rowWrap, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return b;
    }

    /** 老签名：临时气泡 / 错误提示用，默认不在历史里。 */
    private TextView addBubble(String role, String content) {
        return addBubble(role, content, -1);
    }

    /** 消息操作面板：复制 / 重新生成 / 删除这条。 */
    private void showMessageActions(int index, String role, String content) {
        boolean fromMe = "user".equals(role);
        List<String> labels = new ArrayList<>();
        List<Runnable> actions = new ArrayList<>();

        labels.add("复制");
        actions.add(() -> copyText(content));

        if (!fromMe) {
            labels.add("重新生成");
            actions.add(() -> regenerate(index));
        }

        labels.add("删除这条");
        actions.add(() -> deleteMessage(index));

        openSheet("消息", labels.toArray(new String[0]), actions.toArray(new Runnable[0]));
    }

    private void copyText(String text) {
        android.content.ClipboardManager cm =
                (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (cm == null) {
            Toast.makeText(this, "这台手机没有剪贴板", Toast.LENGTH_SHORT).show();
            return;
        }
        cm.setPrimaryClip(android.content.ClipData.newPlainText("小鱼Agent", text));
        // Android 13 起系统自己会弹「已复制」，再弹一条就重复了
        if (Build.VERSION.SDK_INT < 33) {
            Toast.makeText(this, "已复制", Toast.LENGTH_SHORT).show();
        }
    }

    private void deleteMessage(int index) {
        if (activeTurn != null) {
            Toast.makeText(this, "这一轮还在跑，先停一下", Toast.LENGTH_SHORT).show();
            return;
        }
        JSONArray msgs = activeSession.messages;
        if (index < 0 || index >= msgs.length()) return;
        JSONArray next = new JSONArray();
        for (int i = 0; i < msgs.length(); i++) {
            if (i == index) continue;
            JSONObject m = msgs.optJSONObject(i);
            if (m != null) next.put(m);
        }
        activeSession.messages = next;
        save();
        render();
    }

    /**
     * 重新生成：把这条助手回复从历史里摘掉，用剩下的历史（末尾是那条用户消息）再问一次。
     *
     * 只允许对最后一条动手。中间那条重生成等于把后面的对话全丢了 ——
     * 主人没要求的东西不能顺手删，所以直接说清楚、不给按。
     */
    private void regenerate(int index) {
        if (activeTurn != null) {
            Toast.makeText(this, "等这一轮说完", Toast.LENGTH_SHORT).show();
            return;
        }
        JSONArray msgs = activeSession.messages;
        if (index < 0 || index >= msgs.length()) return;
        if (index != msgs.length() - 1) {
            Toast.makeText(this, "只能重生成最后一条，不然后面的对话就被删了", Toast.LENGTH_LONG).show();
            return;
        }
        JSONObject target = msgs.optJSONObject(index);
        if (target == null || "user".equals(target.optString("role"))) return;

        JSONArray next = new JSONArray();
        for (int i = 0; i < msgs.length(); i++) {
            if (i == index) continue;
            JSONObject m = msgs.optJSONObject(i);
            if (m != null) next.put(m);
        }
        activeSession.messages = next;
        startTurn(null, null);
    }

    // ────────────────────────────── 模型设置 ──────────────────────────────

    private String defaultModel() {
        String model = sp.getString(K_MODEL, DEFAULT_MODEL).trim();
        return model.isEmpty() ? DEFAULT_MODEL : model;
    }

    private String modelFor(Session session) {
        return session.modelOverride.isEmpty() ? defaultModel() : session.modelOverride;
    }

    private void showSessionModel() {
        if (activeTurn != null) return;
        Session target = activeSession;
        EditText field = Ui.input(this, defaultModel(), true);
        field.setText(target.modelOverride);
        field.setSelectAllOnFocus(true);
        LinearLayout form = Ui.column(this, 18);
        form.addView(field, Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0));
        new AlertDialog.Builder(this)
                .setTitle("当前会话模型")
                .setMessage("填写当前接口支持的模型 ID。留空时跟随默认模型。")
                .setView(form)
                .setPositiveButton("保存", (d, w) -> setSessionModel(target, field.getText().toString().trim()))
                .setNeutralButton("用默认模型", (d, w) -> setSessionModel(target, ""))
                .setNegativeButton("取消", null)
                .show();
    }

    private void setSessionModel(Session target, String modelOverride) {
        if (activeTurn != null || activeSession != target || target.modelOverride.equals(modelOverride)) return;
        String previousModel = modelFor(target);
        target.modelOverride = modelOverride;
        if (!previousModel.equals(modelFor(target))) target.thinking = ThinkingLevel.DEFAULT;
        save();
        updateHeader();
    }

    private void showSessionThinking() {
        if (activeTurn != null) return;
        Session target = activeSession;
        String base = sp.getString(K_BASE, DEFAULT_BASE);
        String model = modelFor(target);
        ThinkingSupport support = thinkingSupport(base, model);
        if (support == ThinkingSupport.NONE) return;
        ThinkingLevel current = support.validate(target.thinking);
        String[] labels = new String[support.options.length + 1];
        labels[0] = ThinkingLevel.DEFAULT.label;
        int selected = 0;
        for (int i = 0; i < support.options.length; i++) {
            ThinkingLevel option = support.options[i];
            labels[i + 1] = option.label;
            if (option == current) selected = i + 1;
        }
        new AlertDialog.Builder(this)
                .setTitle("当前会话思考档位")
                .setSingleChoiceItems(labels, selected, (d, index) -> {
                    d.dismiss();
                    if (activeTurn != null || activeSession != target) return;
                    target.thinking = index == 0 ? ThinkingLevel.DEFAULT : support.options[index - 1];
                    save();
                    updateHeader();
                })
                .setNegativeButton("取消", null)
                .show();
    }

    /**
     * 【0.9.52】设置不再走「点工具 → 点本机设置 → 再选」的两级系统弹窗，
     * 直接一张底部面板两行，跟「+」里同一套形态。
     */
    private void openSettingsSheet() {
        openSheet("设置",
                new String[]{"模型设置", "外观与背景"},
                new Runnable[]{this::showSettings, this::showLook});
    }

    private void connectDesktop() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.putExtra(MainActivity.EXTRA_CONNECT_FROM_LOCAL, true);
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        startActivity(intent);
    }

    private void showLocalMemory() {
        EditText note = new EditText(this);
        note.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        note.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(LOCAL_MEMORY_LIMIT)});
        note.setMinLines(4);
        note.setGravity(Gravity.TOP);
        note.setHint("写下希望小鱼记住的偏好或背景");
        note.setText(sp.getString(K_LOCAL_MEMORY, ""));
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        int pad = Ui.dp(this, 20);
        form.setPadding(pad, 0, pad, 0);
        form.addView(note, new LinearLayout.LayoutParams(-1, -2));
        CheckBox sendMemory = new CheckBox(this);
        sendMemory.setText("随消息发给当前模型");
        sendMemory.setChecked(sp.getBoolean(K_SEND_LOCAL_MEMORY, false));
        form.addView(sendMemory);
        new AlertDialog.Builder(this)
                .setTitle("本机记忆")
                .setMessage("独立会话共用。默认不发送给模型，但可能随系统备份或迁移。勾选后会随每轮消息发给当前配置的模型。留空保存即可清空，请勿填写密钥。")
                .setView(form)
                .setNegativeButton("取消", null)
                .setPositiveButton("保存", (dialog, which) -> sp.edit()
                        .putString(K_LOCAL_MEMORY, note.getText().toString().trim())
                        .putBoolean(K_SEND_LOCAL_MEMORY, sendMemory.isChecked()).apply())
                .show();
    }

    private void showSettings() {
        if (activeTurn != null) return;
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        int p = Ui.dp(this, 18);
        col.setPadding(p, p, p, p);
        col.setBackgroundColor(Ui.BG);

        final EditText eBase = Ui.input(this, "https://api.deepseek.com/v1", true);
        eBase.setText(sp.getString(K_BASE, DEFAULT_BASE));
        final EditText eKey = Ui.input(this, "sk-…", true);
        eKey.setText(sp.getString(K_KEY, ""));
        final EditText eModel = Ui.input(this, DEFAULT_MODEL, true);
        eModel.setText(sp.getString(K_MODEL, DEFAULT_MODEL));
        final EditText eSys = Ui.input(this, "（可留空）", false);
        eSys.setText(sp.getString(K_SYS, ""));

        col.addView(label("接口地址（OpenAI 兼容，一般到 /v1 为止）"));
        col.addView(eBase);
        col.addView(label("密钥"));
        col.addView(eKey);
        col.addView(label("默认模型名"));
        col.addView(eModel);
        col.addView(label("人设 / 系统提示（可留空）"));
        col.addView(eSys);

        TextView hint = Ui.text(this,
                "地址填到 /v1 就行，程序自己补 /chat/completions。\n"
                        + "DeepSeek：https://api.deepseek.com/v1\ndeepseek-chat\n"
                        + "通义：https://dashscope.aliyuncs.com/compatible-mode/v1\nqwen-plus\n"
                        + "本地 Ollama：http://192.168.1.5:11434/v1\nqwen2.5",
                11.5f, Ui.DIM, false);
        hint.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams hp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hp.topMargin = Ui.dp(this, 12);
        col.addView(hint, hp);

        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(Ui.BG);
        sv.addView(col);

        new AlertDialog.Builder(this)
                .setTitle("模型设置")
                .setView(sv)
                .setPositiveButton("保存", (d, which) -> {
                    String base = eBase.getText().toString().trim();
                    if (base.isEmpty()) base = DEFAULT_BASE;
                    String model = eModel.getText().toString().trim();
                    if (model.isEmpty()) model = DEFAULT_MODEL;
                    boolean endpointChanged = !chatUrl(base).equals(chatUrl(sp.getString(K_BASE, DEFAULT_BASE)));
                    boolean defaultChanged = !model.equals(defaultModel());
                    boolean resetThinking = false;
                    for (Session session : sessions) {
                        if (session.thinking != ThinkingLevel.DEFAULT
                                && (endpointChanged || (defaultChanged && session.modelOverride.isEmpty()))) {
                            session.thinking = ThinkingLevel.DEFAULT;
                            resetThinking = true;
                        }
                    }
                    if (resetThinking) save();
                    sp.edit()
                            .putString(K_BASE, base)
                            .putString(K_KEY, eKey.getText().toString().trim())
                            .putString(K_MODEL, model)
                            .putString(K_SYS, eSys.getText().toString().trim())
                            .apply();
                    if (activeSession.messages.length() == 0) render();
                    else updateHeader();
                    Toast.makeText(this, "存好了", Toast.LENGTH_SHORT).show();
                })
                .setNegativeButton("取消", null)
                .show();
    }

    // ────────────────────────────── 外观 / 背景音乐 ──────────────────────────────

    /**
     * 外观面板。
     *
     * 比电脑端简化的理由：手机屏幕小，塞不下「面板暗度 / 蒙版 / 原色 / 均衡 / 透明」
     * 那一整套。只留最有感知的几样 —— 视频背景开关、背景暗度、背景音乐开关和音量。
     *
     * 视频背景只播用户自选的文件；APK 里不再内置示例视频。
     */
    private void showLook() {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        int p = Ui.dp(this, 18);
        col.setPadding(p, p, p, p);
        col.setBackgroundColor(Ui.BG);

        // ---- 可选背景视频：默认关闭，图片背景已移除 ----
        final CheckBox cvOn = new CheckBox(this);
        cvOn.setText("启用本地视频背景");
        cvOn.setTextColor(Ui.TEXT);
        cvOn.setChecked(sp.getBoolean(K_VIDEO_ON, false));
        col.addView(cvOn);

        TextView videoNow = Ui.text(this, "", 12f, Ui.DIM, false);
        videoNow.setLineSpacing(Ui.dp(this, 3), 1f);
        col.addView(videoNow);

        col.addView(label("自选视频暗度"));
        final SeekBar veilBar = new SeekBar(this);
        veilBar.setMax(100);
        veilBar.setProgress(sp.getInt(K_VEIL, 85));
        col.addView(veilBar);
        final TextView veilNote = Ui.text(this, "", 11.5f, Ui.DIM, false);
        col.addView(veilNote);

        LinearLayout vbtns = new LinearLayout(this);
        vbtns.setOrientation(LinearLayout.HORIZONTAL);

        Button pickV = Ui.button(this, "选本地视频", false);
        pickV.setOnClickListener(v -> pickVideo());
        vbtns.addView(pickV);

        Button defV = Ui.button(this, "恢复默认", false);
        LinearLayout.LayoutParams dvp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dvp.leftMargin = Ui.dp(this, 8);
        defV.setOnClickListener(v -> {
            // 清除自选视频，回到纯色界面。
            String old = sp.getString(K_VIDEO_FILE, "");
            if (!TextUtils.isEmpty(old)) {
                try {
                    new File(old).delete();
                } catch (Throwable ignored) {
                }
            }
            sp.edit().putString(K_VIDEO_FILE, "").putBoolean(K_VIDEO_ON, false)
                    .putInt(K_VEIL, 85).apply();
            refreshVideoNote(videoNow);
            veilBar.setProgress(85);
            veilNote.setText("暗度 85%");
            startVideoBackdrop();
        });
        vbtns.addView(defV, dvp);
        LinearLayout.LayoutParams vbp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        vbp.topMargin = Ui.dp(this, 10);
        col.addView(vbtns, vbp);

        // ---- 分隔 ----
        View hr = new View(this);
        hr.setBackgroundColor(Ui.LINE);
        LinearLayout.LayoutParams hrp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, Ui.dp(this, 0.7f)));
        hrp.topMargin = Ui.dp(this, 16);
        col.addView(hr, hrp);

        final CheckBox cOn = new CheckBox(this);
        cOn.setText("播背景音乐");
        cOn.setTextColor(Ui.TEXT);
        cOn.setChecked(sp.getBoolean(K_MUSIC_ON, true));
        col.addView(cOn);

        TextView musicNow = Ui.text(this, "", 12f, Ui.DIM, false);
        musicNow.setLineSpacing(Ui.dp(this, 3), 1f);
        col.addView(musicNow);

        col.addView(label("音量"));
        final SeekBar vol = new SeekBar(this);
        vol.setMax(100);
        vol.setProgress(sp.getInt(K_MUSIC_VOL, 40));
        col.addView(vol);

        LinearLayout btns = new LinearLayout(this);
        btns.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bp.topMargin = Ui.dp(this, 10);

        Button pick = Ui.button(this, "选本地音乐", false);
        pick.setOnClickListener(v -> pickMusic());
        btns.addView(pick);

        Button def = Ui.button(this, "恢复默认", false);
        LinearLayout.LayoutParams dp2 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dp2.leftMargin = Ui.dp(this, 8);
        def.setOnClickListener(v -> {
            sp.edit().putString(K_MUSIC_FILE, "").putBoolean(K_MUSIC_ON, true).apply();
            refreshMusicNote(musicNow);
            restartMusic();
        });
        btns.addView(def, dp2);
        col.addView(btns, bp);

        TextView tip = Ui.text(this,
                "默认的影音都是电脑端壁纸那套，已经打进 App 里了 —— 不连电脑也有。\n"
                        + "想用自己的就点「选本地视频 / 选本地音乐」，会拷进 App 私有目录，之后离线也能放。\n"
                        + "切到别的 App 时视频和音乐都会停，省电。",
                11.5f, Ui.DIM, false);
        tip.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.topMargin = Ui.dp(this, 12);
        col.addView(tip, tp);

        refreshMusicNote(musicNow);
        refreshVideoNote(videoNow);
        veilNote.setText("暗度 " + veilBar.getProgress() + "%");

        // 拖滑杆即时生效（只改压暗层颜色，不重启视频，不然每次拖都 prepare 一遍会顿）
        veilBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar sb, int v, boolean fromUser) {
                sp.edit().putInt(K_VEIL, v).apply();
                veilNote.setText("暗度 " + v + "%");
                applyVeil();
            }

            @Override
            public void onStartTrackingTouch(SeekBar sb) {
            }

            @Override
            public void onStopTrackingTouch(SeekBar sb) {
            }
        });

        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(Ui.BG);
        sv.addView(col);

        new AlertDialog.Builder(this)
                .setTitle("外观 / 视频 / 背景音乐")
                .setView(sv)
                .setPositiveButton("保存", (d, which) -> {
                    boolean wantVideo = cvOn.isChecked();
                    boolean hadVideo = sp.getBoolean(K_VIDEO_ON, false);
                    sp.edit()
                            .putBoolean(K_VIDEO_ON, wantVideo)
                            .putInt(K_VEIL, veilBar.getProgress())
                            .putBoolean(K_MUSIC_ON, cOn.isChecked())
                            .putInt(K_MUSIC_VOL, vol.getProgress())
                            .apply();
                    // 开关状态变了才重铺视频；只是拖了暗度的话视频不用动
                    if (wantVideo != hadVideo) startVideoBackdrop();
                    else if (wantVideo) applyVeil();
                    restartMusic();
                })
                .setNegativeButton("取消", null)
                .show();

        vol.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar sb, int v, boolean fromUser) {
                sp.edit().putInt(K_MUSIC_VOL, v).apply();
                applyMusicVolume();
            }

            @Override
            public void onStartTrackingTouch(SeekBar sb) {
            }

            @Override
            public void onStopTrackingTouch(SeekBar sb) {
            }
        });
    }

    /** 面板上那行「现在放的是…」 */
    private void refreshMusicNote(TextView tv) {
        if (tv == null) return;
        String f = sp.getString(K_MUSIC_FILE, "");
        boolean on = sp.getBoolean(K_MUSIC_ON, true);
        String name = TextUtils.isEmpty(f) ? "自带的壁纸音乐" : new File(f).getName();
        tv.setText(on ? "现在放的是：" + name : "已关闭。上次放的是：" + name);
    }

    /** 视频那行「现在放的是…」 */
    private void refreshVideoNote(TextView tv) {
        if (tv == null) return;
        String f = sp.getString(K_VIDEO_FILE, "");
        boolean on = sp.getBoolean(K_VIDEO_ON, false);
        File custom = TextUtils.isEmpty(f) ? null : new File(f);
        String name = custom != null && custom.isFile() && custom.length() > 0 ? custom.getName() : "未选择";
        tv.setText(on ? "当前视频：" + name : "背景已关闭");
    }

    /**
     * 「默认那首」= APK 里自带的那段音频（assets/bg-music.m4a，约 2MB）。
     *
     * 以前这里写的是 http://<电脑IP>:8787/api/skin/music，两个毛病：
     *   1. 本地模式本来就不连电脑，等于一开机就放不出来；
     *   2. 那个 IP 是我编的占位符，永远连不上。
     * 现在打进 APK，离线也有声音。要换的话，走「选本地音乐」。
     */
    private static final String ASSET_BUNDLED_MUSIC = "bg-music.m4a";

    private MediaPlayer player;

    private void applyMusicVolume() {
        if (player != null) {
            try {
                player.setVolume(v01(), v01());
            } catch (Exception ignored) {
            }
        }
    }

    private float v01() {
        return Math.max(0f, Math.min(1f, sp.getInt(K_MUSIC_VOL, 40) / 100f));
    }

    private void restartMusic() {
        stopMusic();
        if (!sp.getBoolean(K_MUSIC_ON, true)) return;
        String f = sp.getString(K_MUSIC_FILE, "");
        try {
            player = new MediaPlayer();
            player.setLooping(true);
            if (TextUtils.isEmpty(f)) {
                // 用 AssetFileDescriptor 喂进 MediaPlayer，省得先拷一份到内部存储
                android.content.res.AssetFileDescriptor afd = getAssets().openFd(ASSET_BUNDLED_MUSIC);
                player.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
                afd.close();
            } else {
                player.setDataSource(f);
            }
            player.setVolume(v01(), v01());
            player.setOnPreparedListener(mp -> {
                try {
                    mp.start();
                } catch (Exception ignored) {
                }
            });
            player.setOnErrorListener((mp, what, extra) -> {
                // 自己选的音乐被删了、格式不认，都会走这儿：静音就行，别弹框烦人
                stopMusic();
                return true;
            });
            player.prepareAsync();
        } catch (Exception e) {
            stopMusic();
        }
    }

    private void stopMusic() {
        if (player != null) {
            try {
                if (player.isPlaying()) player.stop();
            } catch (Exception ignored) {
            }
            try {
                player.release();
            } catch (Exception ignored) {
            }
            player = null;
        }
    }

    // ────────────────────────────── 视频背景 ──────────────────────────────

    /**
     * 把 assets 里那段 7MB 的视频摊到缓存目录，返回真实文件路径（失败返回 null）。
     *
     * 为什么不能直接播 assets：跟连接页撞的是同一个坑，那段详情写在
     * MainActivity.assetToCache 的注释里，这里只说结论 ——
     *   MediaPlayer.setDataSource(fd, offset, length) 读 assets 会报 error (-38, 0)，
     *   VideoView 的 file:///android_asset/ 根本打不开。
     * 摊成真实文件一次解决两条路。已经摊过且字节数对得上就复用，不重复拷 7MB。
     */
    private File assetToCache(String name) {
        try {
            File dir = new File(getCacheDir(), "bg");
            if (!dir.exists() && !dir.mkdirs()) return null;
            File out = new File(dir, name);

            // 已经摊好了？（长度对得上就当没坏）
            if (out.exists() && out.length() > 0) {
                long expect = -1;
                try {
                    android.content.res.AssetFileDescriptor afd = getAssets().openFd(name);
                    expect = afd.getLength();
                    afd.close();
                } catch (Throwable ignored) {
                }
                if (expect <= 0 || out.length() == expect) return out;
            }

            long expect = -1;
            try {
                android.content.res.AssetFileDescriptor afd = getAssets().openFd(name);
                expect = afd.getLength();
                afd.close();
            } catch (Throwable ignored) {
            }

            InputStream in = getAssets().open(name);
            OutputStream os = new FileOutputStream(out);
            byte[] buf = new byte[64 * 1024];
            int n;
            long total = 0;
            while ((n = in.read(buf)) > 0) {
                os.write(buf, 0, n);
                total += n;
            }
            os.flush();
            os.close();
            in.close();
            // 拷完核一下字节数，短了就是坏文件，别拿去播
            if (total <= 0 || (expect > 0 && total != expect)) {
                out.delete();
                return null;
            }
            return out;
        } catch (Throwable e) {
            return null;
        }
    }

    /** 返回用户选中的本地视频；默认界面使用纯色底。 */
    private File pickVideoFile() {
        String path = sp.getString(K_VIDEO_FILE, "");
        if (TextUtils.isEmpty(path)) return null;
        File file = new File(path);
        return file.isFile() && file.length() > 0 ? file : null;
    }

    /** 背景默认使用立绘，用户选过视频时再启动播放器。 */
    private void startVideoBackdrop() {
        stopVideoBackdrop();
        if (!sp.getBoolean(K_VIDEO_ON, false)) return;

        try {
            final File vfile = pickVideoFile();
            if (vfile == null) return;   // 摊不出来就干脆不画，别留一块黑

            SurfaceView sv = new SurfaceView(this);
            sv.setLayoutParams(new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            final MediaPlayer mp = new MediaPlayer();

            sv.getHolder().addCallback(new SurfaceHolder.Callback() {
                @Override
                public void surfaceCreated(SurfaceHolder h) {
                    // 画面到手了才喂数据：没有 Surface 时 setDisplay 会抛错
                    try {
                        mp.setDisplay(h);
                        mp.setDataSource(vfile.getAbsolutePath());
                        mp.setLooping(true);
                        mp.setVolume(0f, 0f);   // 画面归画面，声音交给音乐那一路，免得两条音轨叠着响
                        try {
                            mp.setVideoScalingMode(MediaPlayer.VIDEO_SCALING_MODE_SCALE_TO_FIT_WITH_CROPPING);
                        } catch (Throwable ignored) {
                        }
                        mp.setOnPreparedListener(m -> {
                            try {
                                m.setVolume(0f, 0f);
                                m.start();
                            } catch (Throwable ignored) {
                            }
                        });
                        mp.setOnErrorListener((m, what, extra) -> {
                            // 解不了就把画面层藏掉，只留压暗底色，别让聊天跟着挂
                            sv.setVisibility(View.GONE);
                            return true;
                        });
                        mp.prepareAsync();
                    } catch (Throwable e) {
                        sv.setVisibility(View.GONE);
                    }
                }

                @Override
                public void surfaceChanged(SurfaceHolder h, int fmt, int w, int hh) {
                }

                @Override
                public void surfaceDestroyed(SurfaceHolder h) {
                    try {
                        if (mp.isPlaying()) mp.pause();
                    } catch (Throwable ignored) {
                    }
                }
            });

            videoSurface = sv;
            videoMp = mp;
            // 自选视频始终在聊天内容下面。
            root.addView(sv, 0, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        } catch (Throwable e) {
            videoSurface = null;
            videoMp = null;
        }

        // 压暗层：垫在视频和字之间。滑杆调的就是它的不透明度。
        // 直接 addView 就是加在最上面 —— 所以加完必须把 page 提回最前，
        // 顺序是：videoSurface(0) → veil(1) → page(2)。
        veil = new View(this);
        veil.setBackgroundColor(Ui.bgAlpha(sp.getInt(K_VEIL, 85)));
        veil.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(veil);
        page.bringToFront();
    }

    /** 视频层收工。不解会漏 MediaPlayer，Activity 走了必须调。 */
    private void stopVideoBackdrop() {
        if (videoMp != null) {
            try {
                videoMp.stop();
            } catch (Throwable ignored) {
            }
            try {
                videoMp.release();
            } catch (Throwable ignored) {
            }
            videoMp = null;
        }
        if (videoSurface != null) {
            try {
                ViewGroup parent = (ViewGroup) videoSurface.getParent();
                if (parent != null) parent.removeView(videoSurface);
            } catch (Throwable ignored) {
            }
            videoSurface = null;
        }
        if (veil != null) {
            try {
                ViewGroup parent = (ViewGroup) veil.getParent();
                if (parent != null) parent.removeView(veil);
            } catch (Throwable ignored) {
            }
            veil = null;
        }
    }

    /** 只调压暗层的不透明度，不重启视频（拖滑杆时用，重启一次要重新 prepare，会顿） */
    private void applyVeil() {
        if (veil == null) return;
        veil.setBackgroundColor(Ui.bgAlpha(sp.getInt(K_VEIL, 85)));
    }

    private static final int REQ_VIDEO = 4302;

    /** 选一段手机里的视频当背景，拷进 App 私有目录（卸载才没） */
    private void pickVideo() {
        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.setType("video/*");
        i.addCategory(Intent.CATEGORY_OPENABLE);
        try {
            startActivityForResult(i, REQ_VIDEO);
        } catch (Exception e) {
            Toast.makeText(this, "这台手机没有可用的选视频界面", Toast.LENGTH_SHORT).show();
        }
    }

    private void onPickedVideo(Intent data) {
        try (InputStream in = getContentResolver().openInputStream(data.getData())) {
            File dir = new File(getFilesDir(), "video");
            if (!dir.exists()) dir.mkdirs();
            File dest = new File(dir, "bg-" + System.currentTimeMillis() + ".mp4");
            try (FileOutputStream out = new FileOutputStream(dest)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            // 换了新的就把上一段删掉，不然私有目录里越攒越大
            String old = sp.getString(K_VIDEO_FILE, "");
            if (!TextUtils.isEmpty(old)) {
                try {
                    File o = new File(old);
                    if (o.exists() && !o.getAbsolutePath().equals(dest.getAbsolutePath())) o.delete();
                } catch (Throwable ignored) {
                }
            }
            sp.edit().putString(K_VIDEO_FILE, dest.getAbsolutePath())
                    .putBoolean(K_VIDEO_ON, false).apply();
            startVideoBackdrop();
            Toast.makeText(this, "换好了", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, "这段视频读不出来：" + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private static final int REQ_MUSIC = 4301;
    private static final int REQ_TEXT = 4303;
    /** 【0.9.52】相册选图 */
    private static final int REQ_GALLERY = 4304;
    /** 【0.9.52】拍照（结果落在 LocalFileProvider 给的 content:// 上） */
    private static final int REQ_CAMERA_SHOT = 4305;
    private static final int REQ_CAMERA_PERM = 4306;
    private static final int IMPORT_LIMIT_BYTES = 32 * 1024;
    private static final String STATE_TEXT_PICKER_SESSION = "textPickerSession";
    private Session textImportTarget;
    private boolean textPickerOpen;
    private TextImport textImport;
    private static final int TEXT_IMPORT_TIMEOUT_MS = 20_000;
    private static final java.util.concurrent.ExecutorService TEXT_IMPORT_READERS =
            new java.util.concurrent.ThreadPoolExecutor(0, 2, 30, java.util.concurrent.TimeUnit.SECONDS,
                    new java.util.concurrent.SynchronousQueue<>());

    private static final class TextImport {
        java.util.concurrent.Future<?> reader;
        AlertDialog dialog;
        Runnable timeout;
    }

    private void pickTextDocument() {
        if (activeTurn != null || textImportTarget != null) {
            Toast.makeText(this, "请等当前操作结束后再导入", Toast.LENGTH_SHORT).show();
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("text/*");
        textImportTarget = activeSession;
        textPickerOpen = true;
        try {
            startActivityForResult(intent, REQ_TEXT);
        } catch (android.content.ActivityNotFoundException | SecurityException e) {
            textPickerOpen = false;
            textImportTarget = null;
            Toast.makeText(this, "无法打开系统文件选择器", Toast.LENGTH_SHORT).show();
        }
    }

    static String readImportedText(InputStream in) throws IOException {
        if (in == null) throw new IOException("文件无法打开");
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] chunk = new byte[4096];
        for (int count; (count = in.read(chunk)) != -1; ) {
            if (count > IMPORT_LIMIT_BYTES - bytes.size()) throw new IOException("文件超过 32 KiB");
            bytes.write(chunk, 0, count);
        }
        String text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes.toByteArray())).toString();
        if (text.startsWith("\uFEFF")) text = text.substring(1);
        if (text.indexOf('\0') >= 0 || text.trim().isEmpty()) throw new IOException("文件为空或不是有效文本");
        return text;
    }

    private void importText(android.net.Uri uri, Session target) {
        TextImport job = new TextImport();
        textImport = job;
        job.timeout = () -> {
            if (finishTextImport(job, true)) {
                Toast.makeText(this, "读取超时，请重试或选择本地文件", Toast.LENGTH_LONG).show();
            }
        };
        job.dialog = new AlertDialog.Builder(this)
                .setTitle("正在读取文本")
                .setNegativeButton("取消", (dialog, which) -> finishTextImport(job, true))
                .setOnCancelListener(dialog -> finishTextImport(job, true))
                .show();
        ui.postDelayed(job.timeout, TEXT_IMPORT_TIMEOUT_MS);
        android.content.ContentResolver resolver = getContentResolver();
        try {
            job.reader = TEXT_IMPORT_READERS.submit(() -> {
                String text;
                try (InputStream in = resolver.openInputStream(uri)) {
                    text = readImportedText(in);
                } catch (IOException | RuntimeException e) {
                    ui.post(() -> {
                        if (!finishTextImport(job, false) || isFinishing() || isDestroyed()
                                || activeSession != target) return;
                        String hint = e instanceof java.nio.charset.CharacterCodingException
                                ? "只支持 UTF-8 文本" : (e instanceof SecurityException ? "没有读取权限" : e.getMessage());
                        Toast.makeText(this, "导入失败：" + (hint == null ? "文件无法读取" : hint), Toast.LENGTH_LONG).show();
                    });
                    return;
                }
                ui.post(() -> {
                    if (finishTextImport(job, false)) previewImportedText(target, text);
                });
            });
        } catch (java.util.concurrent.RejectedExecutionException busy) {
            finishTextImport(job, false);
            Toast.makeText(this, "文件提供方仍在读取，请稍后重试", Toast.LENGTH_LONG).show();
        }
    }

    private boolean finishTextImport(TextImport job, boolean cancel) {
        if (job == null || textImport != job) return false;
        textImport = null;
        textImportTarget = null;
        ui.removeCallbacks(job.timeout);
        if (cancel && job.reader != null) job.reader.cancel(true);
        job.dialog.dismiss();
        return true;
    }

    private void previewImportedText(Session target, String text) {
        if (isFinishing() || isDestroyed() || target != activeSession || activeTurn != null) return;
        int end = text.offsetByCodePoints(0, Math.min(600, text.codePointCount(0, text.length())));
        new AlertDialog.Builder(this)
                .setTitle("导入文本预览")
                .setMessage(text.substring(0, end) + (end < text.length() ? "\n…（仅显示开头）" : "")
                        + "\n\n插入后可以编辑。只有点发送，文本才会随消息发送给当前模型。")
                .setNegativeButton("取消", null)
                .setPositiveButton("插入草稿", (dialog, which) -> {
                    if (target != activeSession || activeTurn != null) return;
                    if (input.length() > 0) input.append("\n\n");
                    input.append(text);
                    input.setSelection(input.length());
                }).show();
    }

    /** 选一首手机里的歌，拷进 App 私有目录再播（换了手机也还在，除非卸载） */
    private void pickMusic() {
        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.setType("audio/*");
        i.addCategory(Intent.CATEGORY_OPENABLE);
        try {
            startActivityForResult(i, REQ_MUSIC);
        } catch (Exception e) {
            Toast.makeText(this, "这台手机没有可用的选歌界面", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_TEXT) {
            textPickerOpen = false;
            Session target = textImportTarget;
            if (res == RESULT_OK && target != null && target == activeSession
                    && data != null && data.getData() != null) {
                importText(data.getData(), target);
            } else {
                textImportTarget = null;
                if (res == RESULT_OK) {
                    Toast.makeText(this, "无法确认导入目标，请重新选择文件", Toast.LENGTH_SHORT).show();
                }
            }
            return;
        }
        if (res != RESULT_OK || data == null || data.getData() == null) {
            // 【0.9.52】拍照这条 data 里没有 data.getData()，必须单独处理
            if (req == REQ_CAMERA_SHOT) {
                onPickedCamera(res);
                return;
            }
            // 相册点了取消：什么都不做。之前已经挂上去的那几张不能被顺手清掉。
            if (req == REQ_GALLERY) {
                android.content.ClipData clip = data == null ? null : data.getClipData();
                if (clip != null) onPickedGallery(data);   // 有些机型取消也回 clip，靠 onPickedGallery 自己判空
            }
            return;
        }
        if (req == REQ_VIDEO) {
            onPickedVideo(data);
            return;
        }
        // 【0.9.52】相册（支持多选，也要兼容单选）
        if (req == REQ_GALLERY) {
            onPickedGallery(data);
            return;
        }
        if (req != REQ_MUSIC) return;
        try (InputStream in = getContentResolver().openInputStream(data.getData())) {
            File dir = new File(getFilesDir(), "music");
            if (!dir.exists()) dir.mkdirs();
            File dest = new File(dir, "bg-" + System.currentTimeMillis() + ".m4a");
            try (java.io.FileOutputStream out = new java.io.FileOutputStream(dest)) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            sp.edit().putString(K_MUSIC_FILE, dest.getAbsolutePath()).putBoolean(K_MUSIC_ON, true).apply();
            restartMusic();
            Toast.makeText(this, "换好了", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, "这首读不出来：" + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    /** 相册回来：可能多选也可能单选，都要接住。 */
    private void onPickedGallery(Intent data) {
        final List<android.net.Uri> uris = new ArrayList<>();
        android.content.ClipData clip = data.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                android.net.Uri u = clip.getItemAt(i).getUri();
                if (u != null) uris.add(u);
            }
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }
        if (uris.isEmpty()) return;
        // 读图 + 缩放要走磁盘，别在主线程上顿一下
        Toast.makeText(this, "正在处理图片…", Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            int ok = 0;
            String why = null;
            for (android.net.Uri u : uris) {
                try {
                    File f = shrinkToFile(u);
                    final File landed = f;
                    ui.post(() -> addPendingImage(landed));
                    ok++;
                } catch (Exception e) {
                    why = e.getMessage();
                }
            }
            final int done = ok;
            final String reason = why;
            ui.post(() -> {
                if (done == 0) {
                    Toast.makeText(this, "这张图读不出来" + (reason == null ? "" : "：" + reason),
                            Toast.LENGTH_LONG).show();
                }
            });
        }, "image-shrink").start();
    }

    /** 拍照回来：图片已经写在 cameraTarget 里了，缩一下再挂上去。 */
    private void onPickedCamera(int res) {
        final File shot = cameraTarget;
        cameraTarget = null;
        if (res != RESULT_OK || shot == null || !shot.exists() || shot.length() == 0) {
            if (shot != null) {
                try {
                    shot.delete();
                } catch (Exception ignore) {
                }
            }
            return;
        }
        new Thread(() -> {
            try {
                File f = shrinkToFile(android.net.Uri.fromFile(shot));
                try {
                    shot.delete();
                } catch (Exception ignore) {
                }
                final File landed = f;
                ui.post(() -> addPendingImage(landed));
            } catch (Exception e) {
                final String why = e.getMessage();
                ui.post(() -> Toast.makeText(this, "这张图读不出来：" + why, Toast.LENGTH_LONG).show());
            }
        }, "image-shrink").start();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (player == null) restartMusic();
        // 视频回来：onPause 时画面被 pause 了，这里得重新铺（Surface 也重建了）
        if (videoMp == null) startVideoBackdrop();
    }

    @Override
    protected void onPause() {
        super.onPause();
        // 切出去就停，别在后台一直响
        stopMusic();
        // 视频也收：MediaPlayer 在后台解 7MB 的 H.264 是纯耗电
        stopVideoBackdrop();
    }

    @Override
    protected void onDestroy() {
        /**
         * 【0.9.52】退出前把临时图片收干净。
         *
         * 待发图片和拍照半成品都落在 filesDir/shots/ 里，不删就一直在，
         * 用得久了会攒出几十上百 MB —— 用户看不见也清不掉。
         */
        clearPendingImages(true);
        if (cameraTarget != null) {
            try {
                cameraTarget.delete();
            } catch (Exception ignore) {
            }
            cameraTarget = null;
        }
        finishTextImport(textImport, true);
        cancelActiveTurn();
        ui.removeCallbacksAndMessages(null);
        stopMusic();
        stopVideoBackdrop();
        super.onDestroy();
    }

    private TextView label(String s) {
        TextView v = Ui.text(this, s, 12.5f, Ui.DIM, true);
        LinearLayout.LayoutParams lp2 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp2.topMargin = Ui.dp(this, 12);
        v.setLayoutParams(lp2);
        return v;
    }

    // ────────────────────────────── 发消息 ──────────────────────────────

    private void send() {
        if (activeTurn != null) return;
        String text = input.getText().toString().trim();
        if (text.isEmpty()) {
            // 【0.9.52】只发图不写字也算一条消息，但得给个占位文字，不然模型不知道要干嘛
            if (pendingImages.isEmpty()) return;
            text = "看看这张图";
        }
        if (!hasKey()) return;
        List<String> urls = pendingImageUrls();
        input.setText("");
        startTurn(text, urls);
    }

    private boolean hasKey() {
        String key = sp.getString(K_KEY, "").trim();
        if (key.isEmpty()) {
            Toast.makeText(this, "请先填写模型密钥", Toast.LENGTH_LONG).show();
            showSettings();
            return false;
        }
        return true;
    }

    /** 重试用：历史里已经有一条没答上的用户消息，直接再问一遍。 */
    private void retryLast() {
        if (activeTurn != null) return;
        if (!hasKey()) return;
        JSONArray msgs = activeSession.messages;
        if (msgs.length() == 0) return;
        JSONObject last = msgs.optJSONObject(msgs.length() - 1);
        if (last == null || !"user".equals(last.optString("role"))) {
            Toast.makeText(this, "上一次的问题已经不在历史里了，重新输入吧", Toast.LENGTH_SHORT).show();
            return;
        }
        startTurn(null, null);
    }

    /**
     * 真正发请求的地方。send / 重新生成 / 重试 都从这里走，保证三条路的行为一致。
     *
     * @param userText 要追加的新用户消息；null = 不追加，直接用现有历史（重新生成、重试）
     * @param images   随这条消息一起发的图片（base64 data URL 列表）；null/空 = 纯文字
     */
    private void startTurn(String userText, List<String> images) {
        String key = sp.getString(K_KEY, "").trim();
        String base = sp.getString(K_BASE, DEFAULT_BASE);
        String url = chatUrl(base);
        String sys = sp.getString(K_SYS, "").trim();
        Session target = activeSession;
        String model = modelFor(target);
        ThinkingSupport support = thinkingSupport(base, model);
        Turn turn;
        try {
            JSONArray requestMessages = new JSONArray();
            String memory = sp.getBoolean(K_SEND_LOCAL_MEMORY, false)
                    ? sp.getString(K_LOCAL_MEMORY, "").trim() : "";
            String systemContext = sys;
            if (!memory.isEmpty()) {
                systemContext += (systemContext.isEmpty() ? "" : "\n\n") + "用户手动填写的本机记忆：\n" + memory;
            }
            if (!systemContext.isEmpty()) {
                requestMessages.put(new JSONObject().put("role", "system").put("content", systemContext));
            }
            for (int i = 0; i < target.messages.length(); i++) {
                JSONObject kept = target.messages.getJSONObject(i);
                Object keptContent = kept.opt("content");
                /**
                 * 【0.9.52】存档里的图片只剩占位符（"[图片]" / "[图片 ×2]"），那是给眼睛看的。
                 * 原样塞回请求里，模型会当成主人真的打出了这串方括号文字。
                 * 所以发出去之前把占位符改写成一句说明：图看不到，但知道当时有图。
                 * 注意只在「含占位符」时才新建对象 —— 绝不能就地改 kept，那是存档本体。
                 */
                if (keptContent instanceof String && ((String) keptContent).contains("[图片")) {
                    requestMessages.put(new JSONObject()
                            .put("role", kept.optString("role"))
                            .put("content", forModel(keptContent)));
                } else {
                    requestMessages.put(kept);
                }
            }

            if (userText != null) {
                /**
                 * 发出去的 content 可能带 base64 图片数组，但**存档里只存文字**。
                 *
                 * 一开始写成「原样存进去」，等于把几百 KB 的 base64 写进 local-chat.json：
                 * 之后每按一次发送、切一次会话，save() 都要把整个档重写一遍，卡得明显；
                 * 而且存档体积失控。这里拆成两份：
                 *  · 请求用 contentOf()（带图，一次性）
                 *  · 存档用 flatText()（"[图片]" 占位，可读、可搜、体积不涨）
                 * 视觉上不变 —— 界面本来就是显示 "[图片]"。
                 */
                JSONObject user = new JSONObject().put("role", "user")
                        .put("content", contentOf(userText, images));
                requestMessages.put(user);
                target.messages.put(new JSONObject().put("role", "user")
                        .put("content", flatText(user.get("content"))));
                // 【0.9.52】动过的会话排到侧边栏前面
                target.updatedAt = System.currentTimeMillis();
            }

            JSONObject body = new JSONObject().put("model", model)
                    .put("messages", requestMessages).put("stream", true);
            applyThinking(body, support, target.thinking);
            turn = new Turn(target, url, key, body.toString().getBytes(StandardCharsets.UTF_8));
        } catch (JSONException e) {
            Toast.makeText(this, "无法组装聊天请求", Toast.LENGTH_LONG).show();
            return;
        }

        activeTurn = turn;
        setBusy(true);
        // 图已经读进 payload 了，临时文件留着没用，直接删（存档里只留文字）
        clearPendingImages(true);
        save();
        /**
         * 【0.9.52 注意】render() 会重画整列气泡，等于把上一次 turn 的 bubble 从界面上摘掉。
         * 顺序必须是「先 render、再挂占位气泡」—— 反过来写，turn.bubble 就指向一个
         * 已经不在布局里的 TextView，流式更新全打在空气上，界面永远停在「正在等待回复…」。
         * 这里保持原顺序，别改。
         */
        // 【0.9.53】发送/重生成/重试都要看见新内容，别还原上次翻到中间的位置
        scrollToBottomNext = true;
        render();
        turn.bubble = addBubble("assistant", "正在等待回复…");
        new Thread(() -> runTurn(turn), "local-chat").start();
    }

    /**
     * 消息的 content：没图就是纯字符串，有图才用 OpenAI 的多模态数组。
     *
     * 为什么不一律用数组：不少中转站和小模型只认纯字符串，见到数组直接 400。
     * 只有真带图的时候才冒险，没图时保持最保守的形态。
     */
    private static Object contentOf(String text, List<String> images) throws JSONException {
        if (images == null || images.isEmpty()) return text;
        JSONArray parts = new JSONArray();
        parts.put(new JSONObject().put("type", "text").put("text", text));
        for (String url : images) {
            parts.put(new JSONObject().put("type", "image_url")
                    .put("image_url", new JSONObject().put("url", url)));
        }
        return parts;
    }

    /**
     * 切换「回复中 / 空闲」时的界面状态。
     *
     * 【0.9.53 注意，别再把 input 加回来】以前这里是 input.setEnabled(!busy)。
     * 禁用 EditText 会让它立刻失去焦点，系统跟着把键盘收回去 —— 主人正打着字，
     * 一点发送键盘就「啪」地掉下去，光标也没了，想接着说下一句得再点一次输入框。
     * 而且禁用还会让正在打的草稿被系统存进「禁用态」，回来时要重画。
     *
     * 保持输入框可用是安全的：busy 时发送键已经变成「停止」，
     * send() 和 retryLast() 开头都有 activeTurn 拦截，不会误发第二条。
     */
    private void setBusy(boolean busy) {
        sendBtn.setText(busy ? "停止" : "发送");
        drawerBtn.setEnabled(!busy);
        modelBtn.setEnabled(!busy);
        thinkingBtn.setEnabled(!busy);
    }

    private void stopTurn() {
        Turn turn = cancelActiveTurn();
        if (turn == null) return;
        removeReplyBubble(turn);
        setBusy(false);
    }

    private Turn cancelActiveTurn() {
        Turn turn = activeTurn;
        if (turn == null) return null;
        turn.cancelled = true;
        activeTurn = null;
        HttpURLConnection connection = turn.connection;
        if (connection != null) {
            // disconnect 可能等待网络流关闭，不能阻塞界面线程。
            new Thread(connection::disconnect, "local-chat-cancel").start();
        }
        return turn;
    }

    private boolean isCurrentTurn(Turn turn) {
        return !turn.cancelled && activeTurn == turn && activeSession == turn.session && !isFinishing();
    }

    private void updateReply(Turn turn, String reply) {
        boolean atBottom = !scroll.canScrollVertically(1);
        turn.bubble.setText(reply);
        if (atBottom) scroll.post(() -> {
            if (!turn.cancelled && activeSession == turn.session) scroll.fullScroll(View.FOCUS_DOWN);
        });
    }

    private void removeReplyBubble(Turn turn) {
        View bubbleRow = (View) turn.bubble.getParent().getParent();
        list.removeView(bubbleRow);
    }

    private void runTurn(Turn turn) {
        String reply = null;
        String error = null;
        try {
            reply = askModel(turn, new Consumer<CharSequence>() {
                private long lastUpdate;

                @Override
                public void accept(CharSequence text) {
                    long now = System.nanoTime();
                    if (turn.cancelled || (lastUpdate != 0 && now - lastUpdate < 40_000_000L)) return;
                    lastUpdate = now;
                    String snapshot = text.toString();
                    ui.post(() -> {
                        if (isCurrentTurn(turn)) updateReply(turn, snapshot);
                    });
                }
            });
        } catch (Exception e) {
            error = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
        }
        if (turn.cancelled) return;
        String finalReply = reply;
        String finalError = error;
        ui.post(() -> finishTurn(turn, finalReply, finalError));
    }

    private void finishTurn(Turn turn, String reply, String error) {
        if (!isCurrentTurn(turn)) return;
        activeTurn = null;
        setBusy(false);
        if (reply != null) {
            try {
                turn.session.messages.put(new JSONObject().put("role", "assistant").put("content", reply));
                updateReply(turn, reply);
                save();
                return;
            } catch (JSONException e) {
                error = "无法保存模型回复";
            }
        }
        // 未完成的回复不进入历史或下一次模型上下文。
        boolean atBottom = !scroll.canScrollVertically(1);
        removeReplyBubble(turn);
        addErrorBubble("回复未完成：" + error);
        if (atBottom) scroll.post(() -> scroll.fullScroll(View.FOCUS_DOWN));
    }

    /**
     * 【0.9.52 加】失败气泡带一个「重试」。
     *
     * 以前失败只在屏幕上留一行红字，想再试一次得把问题重新打一遍 —— 明明历史里
     * 那条用户消息还在。重试直接把历史尾巴再发一次，不新增用户消息。
     */
    private void addErrorBubble(String text) {
        LinearLayout rowWrap = new LinearLayout(this);
        rowWrap.setOrientation(LinearLayout.HORIZONTAL);
        rowWrap.setGravity(Gravity.START);
        rowWrap.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 6));

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int p = Ui.dp(this, 11);
        box.setPadding(p, Ui.dp(this, 9), p, Ui.dp(this, 9));
        box.setBackground(Ui.roundStroke(0xFFFFF2E8, 0xFFE2A06A, 12, this));

        TextView b = Ui.text(this, text, 15, 0xFFAE5B25, false);
        b.setTextIsSelectable(true);
        b.setLineSpacing(Ui.dp(this, 3), 1f);
        b.setMaxWidth((int) (getResources().getDisplayMetrics().widthPixels * 0.82f));
        box.addView(b);

        TextView retry = Ui.text(this, "重试", 13.5f, Ui.ACCENT, true);
        retry.setPadding(0, Ui.dp(this, 8), Ui.dp(this, 4), Ui.dp(this, 2));
        retry.setContentDescription("重新发送上一条消息");
        retry.setOnClickListener(v -> retryLast());
        box.addView(retry);

        rowWrap.addView(box, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        list.addView(rowWrap, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
    }

    private static String askModel(Turn turn, Consumer<CharSequence> progress) throws Exception {
        turn.throwIfCancelled();
        HttpURLConnection c = (HttpURLConnection) new URL(turn.url).openConnection();
        turn.connection = c;
        try {
            turn.throwIfCancelled();
            c.setRequestMethod("POST");
            c.setConnectTimeout(20000);
            c.setReadTimeout(180000);
            c.setInstanceFollowRedirects(false);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            c.setRequestProperty("Authorization", "Bearer " + turn.key);
            c.setRequestProperty("Accept", "text/event-stream, application/json");
            c.setFixedLengthStreamingMode(turn.payload.length);
            turn.throwIfCancelled();
            try (OutputStream os = c.getOutputStream()) {
                turn.throwIfCancelled();
                os.write(turn.payload);
            }

            turn.throwIfCancelled();
            int code = c.getResponseCode();
            turn.throwIfCancelled();
            if (code < 200 || code >= 300) {
                String brief = "";
                InputStream err = c.getErrorStream();
                if (err != null) {
                    try (InputStreamReader reader = new InputStreamReader(err, StandardCharsets.UTF_8)) {
                        char[] buffer = new char[300];
                        int count = reader.read(buffer);
                        if (count > 0) brief = new String(buffer, 0, count).replaceAll("\\s+", " ").trim();
                    }
                }
                throw new IOException("接口返回 " + code + (brief.isEmpty() ? "" : "：" + brief));
            }
            try (InputStream in = c.getInputStream()) {
                return readReply(turn, in, progress);
            }
        } finally {
            c.disconnect();
            turn.connection = null;
        }
    }

    private static String readReply(Turn turn, InputStream in, Consumer<CharSequence> progress) throws Exception {
        BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        String line = readReplyLine(turn, reader);
        if (line != null && line.startsWith("\uFEFF")) line = line.substring(1);
        while (line != null && line.trim().isEmpty()) line = readReplyLine(turn, reader);
        if (line == null) throw new IOException("接口没有返回内容");
        if (line.trim().startsWith("{")) {
            StringBuilder json = new StringBuilder(line);
            while ((line = readReplyLine(turn, reader)) != null) json.append('\n').append(line);
            JSONObject choice = firstChoice(new JSONObject(json.toString()));
            JSONObject message = choice == null ? null : choice.optJSONObject("message");
            String content = messageText(message, "content");
            return requireReply(content.isEmpty() ? messageText(message, "reasoning_content") : content);
        }

        StringBuilder data = new StringBuilder();
        StringBuilder content = new StringBuilder();
        StringBuilder reasoning = new StringBuilder();
        while (true) {
            if (line == null || line.isEmpty()) {
                if (data.length() > 0) {
                    if ("[DONE]".equals(data.toString().trim())) break;
                    JSONObject choice = firstChoice(new JSONObject(data.toString()));
                    if (choice != null) {
                        JSONObject delta = choice.optJSONObject("delta");
                        String part = messageText(delta, "content");
                        String thought = messageText(delta, "reasoning_content");
                        if (!part.isEmpty()) {
                            content.append(part);
                            progress.accept(content);
                        } else if (content.length() == 0 && !thought.isEmpty()) {
                            reasoning.append(thought);
                            progress.accept(reasoning);
                        }
                        if (!messageText(choice, "finish_reason").isEmpty()) break;
                    }
                    data.setLength(0);
                }
                if (line == null) throw new IOException("连接在回复结束前断开，未保存这次回复");
            } else if (line.equals("data") || line.startsWith("data:")) {
                String value = line.equals("data") ? "" : line.substring(5);
                if (value.startsWith(" ")) value = value.substring(1);
                data.append(value).append('\n');
            }
            line = readReplyLine(turn, reader);
        }
        return requireReply((content.length() > 0 ? content : reasoning).toString());
    }

    private static String readReplyLine(Turn turn, BufferedReader reader) throws IOException {
        turn.throwIfCancelled();
        return reader.readLine();
    }

    private static JSONObject firstChoice(JSONObject event) throws IOException {
        Object error = event.opt("error");
        if (error != null && error != JSONObject.NULL) {
            String message = error instanceof JSONObject ? messageText((JSONObject) error, "message") : String.valueOf(error);
            throw new IOException(message.isEmpty() ? "模型接口返回了错误" : message.substring(0, Math.min(300, message.length())));
        }
        JSONArray choices = event.optJSONArray("choices");
        return choices == null ? null : choices.optJSONObject(0);
    }

    private static String messageText(JSONObject object, String field) {
        Object value = object == null ? null : object.opt(field);
        return value instanceof String ? (String) value : "";
    }

    private static String requireReply(String text) throws IOException {
        if (text.isEmpty()) throw new IOException("模型这次没有返回可显示的内容");
        return text;
    }

    private static String chatUrl(String base) {
        String url = base.trim();
        while (url.endsWith("/")) url = url.substring(0, url.length() - 1);
        return url.endsWith("/chat/completions") ? url : url + "/chat/completions";
    }

    private static ThinkingSupport thinkingSupport(String base, String model) {
        // 与桌面实测映射一致，只在官方端点的这个模型上提供关闭选项。
        try {
            URI endpoint = new URI(base.trim());
            if ("https".equalsIgnoreCase(endpoint.getScheme())
                    && "api.deepseek.com".equalsIgnoreCase(endpoint.getHost())
                    && (endpoint.getPort() == -1 || endpoint.getPort() == 443)
                    && "deepseek-flash".equals(model)) {
                return ThinkingSupport.DEEPSEEK;
            }
        } catch (URISyntaxException ignored) {
            return ThinkingSupport.NONE;
        }
        return ThinkingSupport.NONE;
    }

    private static void applyThinking(JSONObject body, ThinkingSupport support, ThinkingLevel selection)
            throws JSONException {
        if (support.validate(selection) == ThinkingLevel.OFF) {
            body.put("thinking", new JSONObject().put("type", "disabled"));
        }
    }

    private static String hostOf(String base) {
        try {
            String u = base.replace("https://", "").replace("http://", "");
            int slash = u.indexOf('/');
            return slash > 0 ? u.substring(0, slash) : u;
        } catch (Exception e) {
            return base;
        }
    }

    // ────────────────────────────── 存档 ──────────────────────────────

    private void save() {
        if (storeReadOnly) return;
        FileOutputStream out = null;
        try {
            JSONArray entries = new JSONArray();
            for (Session session : sessions) {
                JSONObject entry = new JSONObject().put("id", session.id).put("messages", session.messages);
                if (!session.modelOverride.isEmpty()) entry.put("modelOverride", session.modelOverride);
                if (session.thinking != ThinkingLevel.DEFAULT) entry.put("thinking", session.thinking.id);
                // 【0.9.52】新字段都可选：老版本读到会忽略，新版本读老存档就是空/假/0
                if (!TextUtils.isEmpty(session.title)) entry.put("title", session.title);
                if (session.pinned) entry.put("pinned", true);
                if (session.updatedAt > 0) entry.put("updatedAt", session.updatedAt);
                entries.put(entry);
            }
            JSONObject data = new JSONObject().put("version", STORE_VERSION)
                    .put("activeSessionId", activeSession.id).put("sessions", entries);
            out = store.startWrite();
            out.write(data.toString().getBytes(StandardCharsets.UTF_8));
            store.finishWrite(out);
        } catch (Exception e) {
            if (out != null) store.failWrite(out);
            Toast.makeText(this, "聊天存档写入失败", Toast.LENGTH_LONG).show();
        }
    }

    private void loadHistory() {
        try {
            String raw = StandardCharsets.UTF_8.newDecoder()
                    .decode(ByteBuffer.wrap(store.readFully())).toString();
            JSONTokener input = new JSONTokener(raw);
            Object data = input.nextValue();
            if (input.nextClean() != 0 || input.more() || raw.indexOf('\0') >= 0) {
                throw new JSONException("存档含无效内容");
            }
            if (data instanceof JSONArray) {
                JSONArray messages = validateMessages((JSONArray) data);
                activeSession = new Session(UUID.randomUUID().toString(), messages);
                sessions.add(activeSession);
                save();
                return;
            }
            if (!(data instanceof JSONObject)) throw new JSONException("未知的存档格式");
            JSONObject root = (JSONObject) data;
            if (!Integer.valueOf(STORE_VERSION).equals(root.opt("version"))) {
                throw new JSONException("未知的存档版本");
            }
            Object activeId = root.opt("activeSessionId");
            JSONArray entries = root.getJSONArray("sessions");
            List<Session> loaded = new ArrayList<>();
            Set<String> ids = new HashSet<>();
            Session selected = null;
            for (int i = 0; i < entries.length(); i++) {
                JSONObject entry = entries.getJSONObject(i);
                Object id = entry.opt("id");
                if (!(id instanceof String) || ((String) id).isEmpty() || !ids.add((String) id)) {
                    throw new JSONException("无效或重复的会话编号");
                }
                Session session = new Session((String) id, validateMessages(entry.getJSONArray("messages")));
                session.modelOverride = messageText(entry, "modelOverride").trim();
                session.thinking = ThinkingLevel.fromId(messageText(entry, "thinking"));
                session.title = messageText(entry, "title").trim();
                session.pinned = entry.optBoolean("pinned", false);
                session.updatedAt = entry.optLong("updatedAt", 0L);
                loaded.add(session);
                if (session.id.equals(activeId)) selected = session;
            }
            if (loaded.isEmpty()) throw new JSONException("存档没有会话");
            sessions.addAll(loaded);
            activeSession = selected != null ? selected : loaded.get(0);
            return;
        } catch (FileNotFoundException e) {
            File base = store.getBaseFile();
            storeReadOnly = base.exists() || new File(base.getPath() + ".bak").exists();
        } catch (Exception e) {
            storeReadOnly = true;
        }
        activeSession = new Session(UUID.randomUUID().toString(), new JSONArray());
        sessions.add(activeSession);
        // Persist the first session before an external picker can recreate this Activity.
        if (!storeReadOnly) save();
    }

    private static JSONArray validateMessages(JSONArray messages) throws JSONException {
        for (int i = 0; i < messages.length(); i++) {
            JSONObject message = messages.getJSONObject(i);
            Object role = message.opt("role");
            if (!"user".equals(role) && !"assistant".equals(role)) {
                throw new JSONException("无效的聊天消息");
            }
            /**
             * 【0.9.52 改】content 允许两种形态：
             *  · 纯字符串（没图的老消息，占绝大多数）
             *  · 多模态数组（带图那条，OpenAI 那套 {type:text|image_url}）
             *
             * 以前这里只认字符串 —— 发过一张图之后，下次启动读存档会判定「无效消息」，
             * 整个存档变只读，等于聊天记录全废。这条必须跟 contentOf() 一起改。
             */
            Object content = message.opt("content");
            if (!(content instanceof String) && !(content instanceof JSONArray)) {
                throw new JSONException("无效的聊天消息");
            }
        }
        return messages;
    }
}
