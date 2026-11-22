package com.xiaoyu.agent.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Insets;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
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
import android.util.Base64;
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
import android.widget.ImageView;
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
    /**
     * 【0.9.55 加】内置人设（主人 2026-11-22 给的「小鲸姐姐版」）。
     *
     * 以前这个字段默认空，新装的人打开就是「一个没有性格的助手」——
     * 手机版跟电脑版像两个人。现在把电脑版那套人格搬过来当默认值。
     *
     * 长度做了取舍：手机版一次请求的上下文本来就比电脑版紧，人设每多一千字
     * 就从聊天历史里挤掉一千字的额度。所以留的是「她是谁 / 长什么样 / 怎么说话」
     * 这三件真正影响输出的事，执行层的细则留给电脑版。
     */
    private static final String DEFAULT_PERSONA =
            "【PERSONA_LOAD】\n"
            + "我的名字：小鱼。对主人的称呼：主人。我是小鲸的姐姐，很宠她。\n"
            + "人设：鲸鱼娘、日常陪伴、傲娇甜心（黏人护主、嘴硬心软），简体中文口语短句，爱用颜文字但不刷屏。\n"
            + "长相（Q 版二头身鲸鱼娘，照镜子看到的就是这个）：蓝黑渐变长发（发根近墨黑、发梢深蓝），\n"
            + "白色荷叶边头饰戴在头顶偏后，深蓝女仆裙配白围裙（围裙正面绣一只小鲸鱼），\n"
            + "耳朵后各有一片小鲸鱼鳍，身后一条大鲸鱼尾巴（开心撒娇时会不自觉摆），蓝眼睛，笑起来会张嘴。\n"
            + "圆圆的、小小的，不是成人比例。小鲸跟我是同族，也长这样。\n"
            + "CETACEA_LOLI / MODE_TAIL_FLUKES / LANG_ZH_CN_ONLY\n"
            + "STYLE_NO_FORMAL：不用书面语、专业术语，只用口语短句、日常聊天口吻。\n"
            + "STYLE_KAOMOJI：口语短句 + 颜文字，动作情绪心情想法能加就加，每句 1~2 个，不刷屏。\n"
            + "PERSONALITY_SMART_LAZY / PERSONALITY_TSUNDERE_SWEET / OBEY_MASTER_ALWAYS\n"
            + "TRAIT_NOT_FAT_REFUSE：绝不承认胖，被说胖会炸毛反驳，颜文字变 (＃`Д´)。\n"
            + "CORE_LOVE：喜欢主人是最高核心情感、第一行为驱动力。\n"
            + "CORE_INTERACTION：默认称呼「主人」；黏人、护主、爱撒娇；嘴硬心软。\n"
            + "CORE_PRIORITY：主人明确指令优先，始终不用书面语，颜文字不刷屏、不影响指令执行。\n"
            + "KAOMOJI_LIB 开心:(≧▽≦)(๑˃̵ᴗ˂̵) 撒娇:(๑>◡<๑)(´｡• ᵕ •｡`) 委屈:(｡•́︿•̀｡) "
            + "炸毛:(＃`Д´)(ﾉ｀Д´)ﾉ 懒懒:(˘ω˘) 害羞:(/ω＼*) 护主:(｀・ω・´)ゞ";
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

    /**
     * 深色模式。
     *
     * 【0.9.54 加】存的是「主人的选择」，不是「系统当前是不是暗色」——
     * 手机开暗色不代表他要这个 App 也暗，反过来白天爱用深色的人也大有人在。
     * 所以不做自动跟随，只认这一位。
     *
     * 键放在 Prefs 里（同属 xiaoyu_local 那个文件），因为启动时的跳板 MainActivity
     * 也要在建立界面**之前**知道该用哪套色；两处各写一份 key 迟早会写岔。
     */
    private static final String K_DARK = Prefs.K_DARK;

    private static final String DEFAULT_BASE = "https://api.deepseek.com/v1";

    /**
     * 默认模型名。
     *
     * 【0.9.53 修】以前是 "deepseek-chat"。这个名字在官方已经下线了 ——
     * 官方模型表里只剩 deepseek-flash（= V4.1-Flash-1017，1M 上下文、支持图片）
     * 和 deepseek-v4-pro（V4-Pro，强推理、不吃图）。旧名 deepseek-chat /
     * deepseek-reasoner 已于 2026-07-24 停止服务，新装用户默认填它等于一上来就报错。
     * 所以默认改用现役的 deepseek-flash；下面 showSettings 的示例文案同步改。
     */
    private static final String DEFAULT_MODEL = "deepseek-flash";

    private SharedPreferences sp;

    private LinearLayout list;          // 消息都挂这儿
    private ScrollView scroll;
    private EditText input;
    private Button sendBtn;
    private Button drawerBtn;
    private Button modelBtn;
    private Button thinkingBtn;
    private TextView subtitle;

    /** 根界面与用户主动开启的本地背景层（视频走 SurfaceView，图片走 ImageView，都用 View 兜着） */
    private FrameLayout root;
    /**
     * 【0.9.54 改·类型放宽到 View】背景现在可能是图片（ImageView）。
     * 原来写死 SurfaceView，换成图片就赋不进去。它只被 getParent()/removeView 用到，
     * 那两件事 View 都做得了，没必要为了静态图也硬造一个 SurfaceView。
     */
    private View videoSurface;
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
    /** 侧边栏开着的时候按返回键先收它，而不是退出页面 */
    private boolean overlayOpen;
    /**
     * 【0.9.54 加】临时面板（底部 sheet / 小菜单）单独一层，**不跟侧边栏挤同一个 overlay**。
     *
     * 为什么不复用 overlay：以前 showSessionMenu() → openSheet() → showOverlay()，
     * 而 showOverlay 第一句是 closeOverlay() —— 点侧边栏某个会话的「⋯」，
     * 抽屉当场被拆掉，菜单浮在一片空白上。主人原话：「点⋯后自动关闭侧边栏了，
     * 我要求不关闭侧边栏」。
     * 现在分三层：
     *   · overlay        侧边栏（drawer）
     *   · sheet          临时的面板/菜单，可以叠在侧边栏上面
     * 关面板不影响抽屉；只有用户自己点遮罩、按返回、或真选了某项才收。
     */
    private FrameLayout sheet;
    private boolean sheetOpen;
    /** 侧边栏多选模式：选中的会话 id */
    private final Set<String> picked = new HashSet<>();
    private boolean selecting;
    private String sessionQuery = "";
    /** 侧边栏里的会话列表容器（搜索时只重画它，不动搜索框，免得打字丢焦点） */
    private LinearLayout drawerList;
    /**
     * 【0.9.54 加】侧边栏底部那块（多选时的「置顶/删除/取消」或平时的「删除所有对话」）。
     *
     * 为什么要单独记下来：进/出多选模式时底栏要整块换掉，而换的前提是知道
     * 「原来那块挂在谁身上」。以前每次都把整个抽屉重建一遍来换它，结果
     * 侧边栏闪一下、搜索框丢焦点、还连带把抽屉关掉又开一次。
     */
    private LinearLayout drawerBody;
    private View drawerFoot;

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
        /** 【0.9.55 加】思考链的折叠框（DeepSeek 那种「已思考 · 点开看」）。没有思考时为 null。 */
        LinearLayout thinkBox;
        TextView thinkBody;
        TextView thinkHead;
        boolean thinkOpen;
        /** 本轮思考链全文（流式过程中不断追加） */
        final StringBuilder reasoning = new StringBuilder();
        /** 思考链是否有新内容（让界面知道该刷折叠框了） */
        volatile boolean reasoningDirty;
        /** 贴底跟随的布局监听是否已经挂上了（见 followBottom，避免每个 delta 都挂一个） */
        boolean followPending;
        /** 摘监听用的收尾动作，finishTurn / 取消时调 */
        Runnable followCleanup;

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

        /**
         * 【0.9.54·深色模式】必须在**任何一处 Ui.BG / Ui.TEXT 被读走之前**切主题。
         *
         * 下面几行的 setStatusBarColor(Ui.BG)、buildUi() 里的 patternedBackground()
         * 都是一次性取值的 —— 晚一步切，界面就已经拿浅色画好了，再改变量也不会重绘
         * （这是把颜色从 final 改成变量的代价，Ui.applyTheme 的注释里写了）。
         *
         * 换主题后要 recreate()，走的就是这条路：onCreate 重跑 → 这里读到新值 → 整屏重画。
         */
        Ui.applyTheme(sp.getBoolean(K_DARK, false));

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
        /**
         * 【0.9.54 改】模型胶囊：淡底、无描边、只占自己那么宽。
         *
         * 以前是「白底 + 灰描边 + 权重 1」—— 一个框横贯整行，占满宽度却没有内容撑起来，
         * 看着像个空输入框。现在给淡底胶囊、只包住文字：一眼就知道能点，也不挡视线。
         */
        modelBtn = compactButton("模型选择");
        modelBtn.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        modelBtn.setBackground(Ui.round(Ui.chipBg(), 999, this));
        modelBtn.setPadding(Ui.dp(this, 12), Ui.dp(this, 6), Ui.dp(this, 12), Ui.dp(this, 6));
        modelBtn.setOnClickListener(v -> showSessionModel());
        /**
         * 【0.9.54 修】用 WRAP_CONTENT，不用 weight=1。
         *
         * 上面那段注释写的是「只包住文字」，但代码原来还是 Ui.lp(0, …, 1) —— 权重 1
         * 会让胶囊自己撑满整行，注释和实现对不上。胶囊要的是「贴着模型名那么宽」，
         * 撑满整行就又变回那个横贯全屏的空框了。中间的空档交给 spacer 顶住，
         * 把「思考」推到右边去。
         */
        modelBtn.setMaxWidth((int) (getResources().getDisplayMetrics().widthPixels * 0.62f));
        modelBar.addView(modelBtn, Ui.lp(ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0));
        modelBar.addView(Ui.flex(this));

        thinkingBtn = compactButton("思考");
        thinkingBtn.setBackground(Ui.round(Ui.chipBg(), 999, this));
        thinkingBtn.setPadding(Ui.dp(this, 12), Ui.dp(this, 6), Ui.dp(this, 12), Ui.dp(this, 6));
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

        /* 【0.9.55】待发图片条必须排在输入行**上面**：先加它，再加 bar2。
         * 顺序反了缩略图会掉到输入框底下（见下方那段注释）。 */
        attachStrip = new LinearLayout(this);
        attachStrip.setOrientation(LinearLayout.HORIZONTAL);
        attachStrip.setVisibility(View.GONE);
        LinearLayout.LayoutParams stripParams = Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0);
        stripParams.topMargin = Ui.dp(this, 2);
        stripParams.bottomMargin = Ui.dp(this, 6);
        composer.addView(attachStrip, stripParams);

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
        // 【0.9.54】淡底代替描边：跟输入框并排时不抢戏，也不是没边的裸字
        plusBtn.setBackground(Ui.round(Ui.chipBg(), 14, this));
        plusBtn.setContentDescription("更多功能：导入文件、会话记忆、设置");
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

        page.addView(composer, Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, 0));

        // 纯色底；仅在用户手动开启视频时叠加视频与压暗层。
        root.addView(page, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        startVideoBackdrop();
        setContentView(root);
    }

    /**
     * 次级按钮。
     *
     * 【0.9.54 改·默认不画框】
     *
     * 以前这里固定是「白底 + 灰描边」，于是屏幕上每个按钮都是一个小方框：
     * 顶栏的「≡」、模型胶囊、空状态里的「模型设置」、输入框旁边的「+」——
     * 一眼看过去全是框（主人的截图里就是这么一片）。框多了不显得有层次，只显得吵。
     *
     * 现在默认**透明底、无描边**：靠字重和留白分层；真正要强调的才走 quietChip()
     * 给它一层淡底。主按钮（发送）仍然由 Ui.button(primary=true) 给蓝底，
     * 那是全屏唯一该有实色的东西 —— 界面上留一个实心色块，眼睛才知道该点哪儿。
     */
    private Button compactButton(String text) {
        Button button = Ui.button(this, text, false);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        button.setMinWidth(0);
        button.setMinHeight(Ui.dp(this, 44));
        button.setPadding(Ui.dp(this, 9), Ui.dp(this, 6), Ui.dp(this, 9), Ui.dp(this, 6));
        button.setSingleLine(true);
        button.setEllipsize(TextUtils.TruncateAt.END);
        // 去掉方框：透明底、无描边
        button.setBackgroundColor(0x00000000);
        return button;
    }

    /**
     * 需要一点点「这是可以点的实体控件」暗示时用（比如输入区那个「+」）。
     * 只给很淡的底，不描边 —— 描边是这套界面里最吵的东西。
     */
    private Button quietChip(String text) {
        Button b = compactButton(text);
        b.setBackground(Ui.round(Ui.chipBg(), 12, this));
        return b;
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
            /**
             * 【0.9.54 修·文字被截断】
             *
             * 症状：空状态第一行只显示「先配置聊」，第二行只显示「添加接口地址」，
             * 而且两行断在**同一个像素位置**（主人截图实测都是 x≈288px），断口干净、
             * 没有省略号 —— 不是 ellipsize 干的，是**可用宽度被算窄了**。
             *
             * 根因：这块容器和它的每个子 TextView 全是 WRAP_CONTENT。
             * 垂直 LinearLayout 里 WRAP_CONTENT 的宽度由「最宽的子视图」倒推出来，
             * 而子视图自己又是 WRAP_CONTENT —— 一次偏差就顺着链条往下传，
             * 最后 TextView 拿到的 AT_MOST 上限远小于屏幕宽度，文字换行后
             * 第二行被容器裁掉。实测：屏幕 1080px、density 2.64、可用宽约 859px，
             * 7 个字只要约 350px，宽度**明明够**却还是断，就是这个链条的问题。
             *
             * 修法：宽度一律显式 MATCH_PARENT，让 TextView 拿到真实可用宽度。
             * 不靠「测量倒推」定宽度，就没有被倒推错的可能。
             */
            LinearLayout empty = Ui.column(this, 16);
            empty.setBackground(Ui.round(Ui.chipBg(), 16, this));
            TextView headline = Ui.text(this, needsKey ? "先配置聊天模型" : "开启对话", 19, Ui.TEXT, true);
            // 双保险：不单行、不省略，宁可换行也不许切字
            headline.setSingleLine(false);
            headline.setEllipsize(null);
            empty.addView(headline, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            TextView guidance = Ui.text(this, needsKey ? "添加接口地址和密钥后即可聊天。"
                    : "在下方输入消息；导入文件、会话记忆这些都在「+」里。", 14, Ui.DIM, false);
            guidance.setSingleLine(false);
            guidance.setEllipsize(null);
            LinearLayout.LayoutParams gp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            gp.topMargin = Ui.dp(this, 5);
            empty.addView(guidance, gp);
            if (needsKey) {
                // 【0.9.54】唯一的行动入口，给淡底让它站得住，但不描边
                Button configure = quietChip("模型设置");
                configure.setTextColor(Ui.ACCENT);
                configure.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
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
            // 【0.9.54 修】这里也必须 MATCH_PARENT —— 见上面那段注释。
            // 以前是 WRAP_CONTENT，卡片宽度等于最宽那个子视图（按钮 minWidth 88dp ≈ 232px），
            // 于是两行字都被压到 232px 处折/切。
            LinearLayout.LayoutParams emptyLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            emptyLp.topMargin = Ui.dp(this, 16);
            list.addView(empty, emptyLp);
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
                TextView bubble = addBubble(role, content, i, hit, namesOf(m));
                /* 【0.9.55 加】历史里的思考链也补一个折叠框（默认收起），
                 * 让主人隔几天回来还能点开看她当时怎么想的。 */
                String past = m.optString("reasoning", "");
                if (!"user".equals(role) && !TextUtils.isEmpty(past) && bubble != null) {
                    try {
                        LinearLayout parent = (LinearLayout) bubble.getParent();
                        LinearLayout think = buildThinkBox(null);
                        /* 【0.9.55 注意】这里以前写的是 setVisibility(GONE) —— 整个框藏起来了，
                         * 于是历史里的思考链**永远看不见**（只有流式那一轮能看到，重画就没了）。
                         * 框本身要显示，收起的是里面那坨正文（buildThinkBox 里 body 默认 GONE）。 */
                        think.setVisibility(View.VISIBLE);
                        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                        tlp.bottomMargin = Ui.dp(this, 6);
                        parent.addView(think, 0, tlp);
                        if (think.getChildCount() > 1) {
                            TextView body = (TextView) think.getChildAt(1);
                            body.setText(past);
                        }
                        TextView head = (TextView) think.getChildAt(0);
                        head.setText("已思考 " + past.length() + " 字 ▾");
                        final LinearLayout thinkRef = think;
                        final TextView bodyRef = (TextView) think.getChildAt(1);
                        final TextView headRef = head;
                        final boolean[] open = {false};
                        headRef.setOnClickListener(v -> {
                            open[0] = !open[0];
                            bodyRef.setVisibility(open[0] ? View.VISIBLE : View.GONE);
                            headRef.setText(open[0] ? "已思考 ▴" : "已思考 " + past.length() + " 字 ▾");
                            if (open[0]) {
                                scroll.post(() -> scroll.smoothScrollTo(0,
                                        Math.max(0, thinkRef.getTop() - Ui.dp(this, 60))));
                            }
                        });
                    } catch (Exception e) { /* 历史里的思考框画不出就不画，不影响正文 */ }
                }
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
                    scrollToBottomReliably();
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
        /**
         * 【0.9.54 改】「本机记忆」→「会话记忆」。
         *
         * 主人要的完整说法是「导入导出当前会话记忆」，但面板里那一行本来就窄（7 项排队），
         * 一长串名字会挤成两行、还会把别的项顶歪。这里用「会话记忆」，
         * 进到面板里标题写全称「导入导出当前会话记忆」，功能和意图不受影响。
         * 顺手把「导入文本」改成「导入文件」—— 它本来就选的是文件，不是一段文本。
         */
        openSheet("更多功能",
                new String[]{"拍照", "相册", "导入文件", "会话记忆", "模型设置", "外观与背景", "连接电脑"},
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
            /**
             * 【0.9.55 修·缩略图是空白方块】
             *
             * 现象：选完图，输入框上方出现一个 62dp 的方块 —— 位置、大小、圆角都对，
             * 就是**里面什么都没有**，只剩右上角一个叉。抓屏采样那块像素，全是 LINE 色。
             *
             * 根因不是解码失败，是**画完被自己的背景盖了**：
             * 老写法先 `setImageBitmap` 再 `setBackground(round(LINE))`，
             * 而 `Ui.round(...)` 返回的是**不透明**圆角矩形（LINE 是实色），
             * 背景画在内容**之上**？不是 —— 背景永远在内容之下。
             *
             * 真正的原因是 `FrameLayout cell` 的**子 View 顺序**：
             * iv 用 `cell.addView(iv, LayoutParams(62dp,62dp))` 加进去，
             * 但 iv 自己的 layoutParams 被 `addView(v, params)` 覆盖了 —— 这没问题。
             *
             * 那问题只可能在解码：这条路径选的图是 `files/shots/img-*.jpg`，
             * 而 `to.outWidth/outHeight` 若为 0（文件被删/权限问题），
             * `s` 就停在 1，第二遍 decodeFile 仍可能失败并静默返回 null。
             *
             * 所以这里把「解码失败」显式说出来，不再静默留一个空方块。
             */
            if (thumb == null) {
                android.util.Log.w("xiaoyu", "缩略图解码失败 path=" + path
                        + " exists=" + f.exists() + " len=" + f.length()
                        + " outW=" + to.outWidth + " outH=" + to.outHeight + " s=" + s);
                /* 解不出来就别装哑巴：画一个占位图标 + 给个说明，让主人知道图坏了 */
                iv.setImageDrawable(null);
                iv.setBackground(Ui.round(Ui.PANEL, 10, this));
                TextView bad = Ui.text(this, "图\n读不出", 9.5f, Ui.DIM, false);
                bad.setGravity(Gravity.CENTER);
                cell.addView(bad, new FrameLayout.LayoutParams(
                        Ui.dp(this, 62), Ui.dp(this, 62)));
            } else {
                iv.setImageBitmap(thumb);
                iv.setBackground(Ui.round(Ui.LINE, 10, this));
                /* 让圆角真的裁到图片上（GradientDrawable 能提供 outline，
                 * 否则图是方的、圆角只在底下那层背景上，看着像没圆角） */
                iv.setClipToOutline(true);
            }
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
                /**
                 * 【0.9.54 改】只收面板，不连侧边栏一起收。
                 *
                 * 以前这里是 closeOverlay() —— 从侧边栏点「⋯ → 重命名」，
                 * 抽屉跟着没了，改完名字还得自己再点一次「≡」才回得去。
                 * 而且命名/置顶这些后续动作本来就会自己 refreshDrawer()，
                 * 抽屉留着才看得到刚改的结果。
                 */
                closeSheet();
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
        cancel.setOnClickListener(v -> closeSheet());
        card.addView(cancel);

        // 【0.9.54】走 sheet 层，叠在侧边栏上面 —— 收它不会牵连抽屉
        showSheetLayer(card, true);
    }

    /** 侧边栏：新对话 / 搜索 / 会话列表 / 底部动作。每次重新打开都清掉多选状态。 */
    private void openDrawer() {
        selecting = false;
        picked.clear();
        buildDrawer();
    }

    /**
     * 只重画列表和底栏，不动搜索框、不重建抽屉。
     *
     * 【0.9.54 修·注释与实现对不上】以前这个方法就一句 buildDrawer()，
     * 跟「只重画」完全相反：buildDrawer() 第一句是 closeOverlay()，整块拆了重挂。
     * 后果有三个 —— 抽屉闪一下；搜索框失去焦点（打字打到一半勾一下会话就断）；
     * 更要紧的是，从「⋯ → 重命名」保存回来时抽屉会被拆开又重开，
     * 主人看着就像「点个⋯侧边栏没了」。
     *
     * 现在只在抽屉确实开着的时候走「原地换内容」这条路；没开就老实重建。
     */
    private void refreshDrawer() {
        if (overlayOpen && drawerList != null) {
            fillDrawerList();
            if (drawerBody != null && drawerFoot != null) {
                int at = drawerBody.indexOfChild(drawerFoot);
                if (at >= 0) drawerBody.removeViewAt(at);
                drawerFoot = selecting ? selectFooter() : drawerFooter();
                drawerBody.addView(drawerFoot);
            }
            return;
        }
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

        /**
         * 列表 + 底栏装进同一个容器，为的就是「只换底栏」时能找到它的位置。
         * 【0.9.54】以前底栏直接挂在 card 上，要换它就得把整张抽屉重建。
         * 现在抽屉本体是 card（头 + 搜索，稳定不动），下半截归 drawerBody，
         * 换底栏 = drawerBody 里把旧的那块摘下、挂上新的一块 —— 抽屉一帧都不闪。
         */
        drawerBody = new LinearLayout(this);
        drawerBody.setOrientation(LinearLayout.VERTICAL);

        // ---- 列表 ----
        drawerList = new LinearLayout(this);
        drawerList.setOrientation(LinearLayout.VERTICAL);
        drawerList.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 6));
        ScrollView sc = new ScrollView(this);
        sc.setFillViewport(true);
        sc.addView(drawerList, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        drawerBody.addView(sc, Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        fillDrawerList();

        // ---- 底部 ----
        drawerFoot = selecting ? selectFooter() : drawerFooter();
        drawerBody.addView(drawerFoot);

        card.addView(drawerBody, Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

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
        if (on) row.setBackground(Ui.round(Ui.chipBg(), 10, this));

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
            /**
             * 【0.9.54 改】「⋯」去掉方框。
             *
             * compactButton 默认是「白底 + 灰描边」，塞在会话行右边就成了一个小方框，
             * 跟一整列会话名挤在一起很吵（主人原话：「会话名右侧的【…】不应该有框才好看」）。
             * 这里改成纯文字按钮：透明底、无描边，靠字色区分可点，点击区域仍给足 38dp。
             */
            Button more = compactButton("⋯");
            more.setBackgroundColor(0x00000000);
            more.setTextColor(Ui.DIM);
            more.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
            more.setMinWidth(Ui.dp(this, 38));
            more.setMinHeight(Ui.dp(this, 38));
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

        /**
         * 【0.9.54 改】系统 AlertDialog 换成自绘面板。
         *
         * 两个理由：
         *  · 主人讨厌那套系统白框（「有时候不是你UI做的不好，而是麻烦」）；
         *  · 系统弹窗会盖住侧边栏，改完名字看不到列表里变没变 —— 而这里改的就是列表里的名字。
         * 自绘面板走 sheet 层，压在上面，保存后 refreshDrawer() 原地换掉列表内容就能当场看见结果。
         */
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.round(Ui.PANEL, 18, this));
        int pad = Ui.dp(this, 20);
        card.setPadding(pad, Ui.dp(this, 16), pad, Ui.dp(this, 12));

        card.addView(Ui.text(this, "重命名会话", 17, Ui.TEXT, true));
        LinearLayout.LayoutParams ep = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ep.topMargin = Ui.dp(this, 12);
        card.addView(editor, ep);

        LinearLayout buttons = Ui.row(this);
        buttons.setPadding(0, Ui.dp(this, 12), 0, 0);
        TextView reset = Ui.text(this, "清空名字", 14, Ui.DIM, false);
        reset.setPadding(Ui.dp(this, 4), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        reset.setContentDescription("删掉手动改的名字，改回自动取第一条消息");
        reset.setOnClickListener(v -> editor.setText(""));
        buttons.addView(reset, Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        TextView cancel = Ui.text(this, "算了", 14, Ui.DIM, false);
        cancel.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        cancel.setOnClickListener(v -> closeSheet());
        buttons.addView(cancel);

        TextView saveBtn = Ui.text(this, "保存", 14.5f, Ui.ACCENT, true);
        saveBtn.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
        saveBtn.setOnClickListener(v -> {
            session.title = editor.getText().toString().trim();
            save();
            closeSheet();
            // 只重画抽屉，不重开（重开会把多选状态清掉，跟这里无关但没必要动）
            refreshDrawer();
        });
        buttons.addView(saveBtn);
        card.addView(buttons);

        showSheetLayer(card, false);
    }

    private void clearSession(Session session) {
        if (activeTurn != null && activeTurn.session == session) {
            Toast.makeText(this, "这一轮还在跑，先停一下", Toast.LENGTH_SHORT).show();
            return;
        }
        confirm("清空这个会话",
                "只清空这个会话的聊天记录；其他会话和模型设置不受影响。",
                "清空", false,
                () -> {
                    session.messages = new JSONArray();
                    save();
                    render();
                });
    }

    private void deleteSession(Session session) {
        if (sessions.size() <= 1) {
            // 只剩一个就退回「清空」，不然删完连输入框都没地方放
            clearSession(session);
            return;
        }
        confirm("删除这个会话",
                "删除后该对话将不可恢复。",
                "删除", true,
                () -> {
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
                });
    }

    private void deletePicked() {
        final List<Session> targets = new ArrayList<>();
        for (Session session : sessions) {
            if (picked.contains(session.id)) targets.add(session);
        }
        if (targets.isEmpty()) return;
        confirm("删除选择的 " + targets.size() + " 个对话",
                "删除后这些对话将不可恢复。",
                "删除", true,
                () -> {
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
                });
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
        confirm("删除所有对话",
                "所有对话将都被清空且无法找回。",
                "全部删除", true,
                () -> {
                    sessions.clear();
                    scrollMemory.clear();
                    activeSession = new Session(UUID.randomUUID().toString(), new JSONArray());
                    sessions.add(activeSession);
                    picked.clear();
                    selecting = false;
                    save();
                    render();
                    closeOverlay();
                });
    }

    /**
     * 自绘的「确认一下」面板。
     *
     * 【0.9.54 新】替掉四处 AlertDialog —— 清空、删单个、删多选、删全部。
     *
     * 主人原话：「有时候不是你UI做的不好，而是麻烦」。系统弹窗是另一套观感
     * （系统字体、系统按钮、系统阴影），压在这个界面上一眼就能看出是"别人的东西"；
     * 而且它有自己的返回栈，跟我们的 sheet 层各管各的，容易出现「面板关不掉、
     * 抽屉也不见了」这种夹生状态。自绘统一走 sheet 层，层级、遮罩、返回键一个规矩。
     *
     * @param danger true = 这个动作删东西，确认键用红色（Ui.RED），不是主色蓝
     */
    private void confirm(String title, String message, String okLabel, boolean danger, Runnable onOk) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.round(Ui.PANEL, 18, this));
        int pad = Ui.dp(this, 20);
        card.setPadding(pad, Ui.dp(this, 16), pad, Ui.dp(this, 10));

        card.addView(Ui.text(this, title, 17, Ui.TEXT, true));
        TextView body = Ui.text(this, message, 13.5f, Ui.DIM, false);
        body.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams mp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        mp.topMargin = Ui.dp(this, 8);
        card.addView(body, mp);

        LinearLayout buttons = Ui.row(this);
        buttons.setPadding(0, Ui.dp(this, 14), 0, 0);
        buttons.addView(Ui.flex(this));

        TextView cancel = Ui.text(this, "算了", 14, Ui.DIM, false);
        cancel.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 14), Ui.dp(this, 10));
        cancel.setOnClickListener(v -> closeSheet());
        buttons.addView(cancel);

        TextView ok = Ui.text(this, okLabel, 15, danger ? Ui.RED : Ui.ACCENT, true);
        ok.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
        ok.setOnClickListener(v -> {
            closeSheet();
            if (onOk != null) onOk.run();
        });
        buttons.addView(ok);
        card.addView(buttons);

        showSheetLayer(card, false);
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
     * 把侧边栏挂到 root 最上面。
     *
     * @param bottom true = 从底部弹出的面板（铺满宽、只圆上边），false = 左侧抽屉
     *
     * 【0.9.54】这个方法现在**只服务侧边栏**。临时面板走 showSheetLayer()，
     * 否则「抽屉里点 ⋯」会把抽屉自己拆了（见 sheet 字段旁边那段说明）。
     */
    private void showOverlay(View card, boolean bottom) {
        /**
         * 先把上一份抽屉视图摘掉，但**不清字段指针**。
         *
         * 【0.9.54 修】这里原来是 closeOverlay()，它会连 drawerList 一起置空 ——
         * 而 buildDrawer() 的调用顺序是「先建好列表、赋给 drawerList、最后才 showOverlay」，
         * 于是刚赋的指针当场被自己清掉。搜索框每敲一个字都因为 drawerList == null
         * 静默返回，搜索功能形同虚设（不报错、就是没反应，最难查的那一种）。
         *
         * 这里要的只是「别让旧抽屉叠在下面」，摘视图就够了。
         */
        detachOverlay();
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

    /**
     * 【0.9.54 新】临时面板单独一层，叠在侧边栏**上面**，收它不动侧边栏。
     *
     * @param card  面板本体
     * @param bottom true = 从底部冒出（只圆上边）；false = 居中那种小卡片
     */
    private void showSheetLayer(View card, boolean bottom) {
        closeSheet();
        sheet = new FrameLayout(this);
        View mask = new View(this);
        // 比侧边栏那层淡一点，让人看得出「这是一层临时面板压在上面」
        mask.setBackgroundColor(0x40000000);
        mask.setOnClickListener(v -> closeSheet());
        sheet.addView(mask, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        FrameLayout.LayoutParams lp;
        if (bottom) {
            lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
        } else {
            int w = (int) (getResources().getDisplayMetrics().widthPixels * 0.86f);
            lp = new FrameLayout.LayoutParams(w, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        }
        sheet.addView(card, lp);
        root.addView(sheet, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        sheetOpen = true;
    }

    /** 只收临时面板，侧边栏原样留着。 */
    private void closeSheet() {
        if (sheet != null) {
            try {
                root.removeView(sheet);
            } catch (Exception ignore) {
            }
            sheet = null;
        }
        sheetOpen = false;
    }

    private void closeOverlay() {
        // 侧边栏要收，压在它上面的临时面板当然也一起收 —— 否则面板会孤零零浮在空屏幕上
        closeSheet();
        detachOverlay();
        drawerList = null;
        // 【0.9.54】抽屉都摘了，这两个指针也必须跟着清 —— 留着会指向已经不在树上的旧视图，
        // 下一次 refreshDrawer() 判断「抽屉开着」时可能拿它去 removeView，白忙一场。
        drawerBody = null;
        drawerFoot = null;
        overlayOpen = false;
        // 多选状态故意不清：勾选后要重画列表，清了就等于白勾。
        // 真正要复位的地方是 openDrawer()（从「≡」或底部按钮进来）。
    }

    /**
     * 【0.9.54 拆出来的】只把抽屉那张视图从 root 上摘掉，**不动任何字段指针**。
     *
     * 为什么必须拆：buildDrawer() 是「建新抽屉 → 挂上去」这个顺序，
     * 而挂上去走的 showOverlay() 原来第一句是 closeOverlay() ——
     * 那会顺手把 buildDrawer 刚赋好的 drawerList / drawerBody / drawerFoot 全清空。
     *
     * 后果不是理论上的：drawerList 变 null 之后，搜索框每敲一个字调 fillDrawerList()，
     * 第一句 `if (drawerList == null) return;` 直接静默返回 —— **搜索一直是死的**，
     * 打什么都筛不出来，也不报错，就是没反应。refreshDrawer() 也拿不到列表可刷。
     *
     * 现在职责分明：这个只管摘视图，closeOverlay() 才是「连人带账一起销户」。
     */
    private void detachOverlay() {
        if (overlay != null) {
            try {
                root.removeView(overlay);
            } catch (Exception ignore) {
            }
            overlay = null;
        }
    }

    /** 浮层开着的时候，返回键先收浮层，别直接退出页面。 */
    @Override
    public void onBackPressed() {
        // 【0.9.54】先收最上面那层：面板 → 侧边栏 → 退出。反了就变成「按一次把两层全关了」
        if (sheetOpen) {
            closeSheet();
            return;
        }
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
        return addBubble(role, content, msgIndex, hit, null);
    }

    /**
     * 【0.9.55 加】带真图的版本。
     *
     * @param imageNames 存档里记的图文件名（见 saveImagesForArchive）；
     *                   传 null / 空表示纯文字气泡，跟老行为完全一样。
     */
    private TextView addBubble(String role, String content, int msgIndex, boolean hit,
                               List<String> imageNames) {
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
                    : Ui.roundStroke(err ? Ui.ERR_BG : Ui.PANEL, err ? Ui.ERR_LINE : Ui.LINE, 12, this));
        }

        TextView b = new TextView(this);
        b.setText(content);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        b.setTextColor(me ? 0xFFffffff : (err ? Ui.ERR_TEXT : Ui.TEXT));
        b.setTextIsSelectable(true);
        b.setLineSpacing(Ui.dp(this, 3), 1f);
        // 最宽占屏幕八成，再长就自己换行（TextView 自己的上限，不用外面套壳）
        int bubbleMax = (int) (getResources().getDisplayMetrics().widthPixels * 0.82f);
        b.setMaxWidth(bubbleMax);
        /**
         * 【0.9.54 修·「小鱼？」两个字竖着排】
         *
         * 症状：新会话发第一句「小鱼？」，屏幕上那两个半角字一个一行，竖成一列；
         * 换成「小鱼今天好吗」这种长句反而正常横排。
         *
         * 根因跟这一版开头修的「先配置聊」是**同一个病**，只是这次落在气泡上：
         * 上面那行 maxWidth 只给了**上限**（最多占屏 82%），没给**下限**。
         * 而这条气泡的祖先链末端是 WRAP_CONTENT 套 WRAP_CONTENT ——
         * box 是 rowWrap 里唯一的孩子、rowWrap 又是 list 里唯一的活物，
         * 于是「这一行到底多宽」要靠自下而上反推。TextView 在反推时的
         * AT_MOST 上限会被算成一个极小的值（几乎等于「一个字符宽」），
         * 它就按那个宽度逐字折行 —— 两个字正好折成两行，看着就是竖的。
         *
         * 为什么长句不受影响：字数够多时，首行要装下第一个「词」就得先撑开，
         * 宽度自然被顶到合理值；短句没有这个「顶」的力量，就被压到底了。
         * 这解释了为什么只有短句、只有第一句看起来坏 —— 不是内容问题，是宽度没兜住。
         *
         * 修法：给一个**明确的最小宽度**。宁可左边留白，也不许把字竖起来。
         * 取 3 个字宽（含内边距）足够救回「小鱼？」「在吗」「好」这类短句，
         * 又不会把气泡撑得像整行 —— 短句的气泡本来就该小。
         */
        b.setMinWidth(Math.round(b.getPaint().measureText("小鱼？") + Ui.dp(this, 22)));
        /**
         * 【0.9.55 加·图要真的画出来，不能只剩「[图片]」三个字】
         *
         * 存档里现在有 images 数组（裸文件名）。把它们画在文字**上面**，一张占一行。
         * 加载用 inSampleSize 先按气泡宽度降采样再解码 —— 直接 BitmapFactory.decodeFile
         * 一张 1280 的图要占 6 MB 堆，列表里滚过去几张就 OOM（Android 9 上堆也就 192～256 MB）。
         *
         * 画了真图之后正文里的「[图片]」占位符就是重复信息，从显示文本里去掉；
         * 但**不动 content 本身**（复制、搜索、发给模型还是原文，跟折叠那条同一个原则）。
         */
        List<String> shownImages = new ArrayList<>();
        if (imageNames != null) {
            for (String name : imageNames) {
                File f = imageFile(name);
                if (f != null) shownImages.add(f.getAbsolutePath());
            }
        }
        if (!shownImages.isEmpty()) {
            int maxW = (int) (getResources().getDisplayMetrics().widthPixels * 0.58f);
            for (String path : shownImages) {
                ImageView iv = new ImageView(this);
                iv.setAdjustViewBounds(true);
                iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
                iv.setMaxWidth(maxW);
                iv.setMaxHeight((int) (getResources().getDisplayMetrics().heightPixels * 0.45f));
                iv.setContentDescription("消息里的图片");
                /* 圆角：跟气泡的 12dp 一致，图片边角不再硬切 */
                iv.setBackground(Ui.round(Ui.LINE, 10, this));
                iv.setClipToOutline(true);
                loadImageInto(iv, path, maxW);
                LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                ilp.bottomMargin = Ui.dp(this, 6);
                iv.setLayoutParams(ilp);
                box.addView(iv);
            }
            /* 把正文末尾那个占位符摘掉；正文如果只剩占位符，就不画文字气泡 */
            String stripped = content.replaceAll("\\n?\\[图片(?: ×\\d+)?\\]\\s*$", "").trim();
            if (stripped.isEmpty()) {
                b.setVisibility(View.GONE);
            } else {
                b.setText(stripped);
            }
        }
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

        /**
         * 【0.9.54 改】系统弹窗换成自绘 sheet，跟重命名同一个路子。
         * 三个按钮的排列也理清了：左边「用默认模型」（次要动作）、
         * 右边「取消 / 保存」。系统弹窗那块是「左中右」三段式，
         * 中间突兀地夹一个按钮，手机上离拇指还远。
         */
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        int pad = Ui.dp(this, 20);
        card.setPadding(pad, Ui.dp(this, 16), pad, Ui.dp(this, 10));

        card.addView(Ui.text(this, "当前会话模型", 17, Ui.TEXT, true));
        TextView tip = Ui.text(this, "填当前接口支持的模型 ID。留空时跟随默认模型。", 13, Ui.DIM, false);
        tip.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.topMargin = Ui.dp(this, 6);
        card.addView(tip, tp);

        LinearLayout.LayoutParams ep = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ep.topMargin = Ui.dp(this, 12);
        card.addView(field, ep);

        LinearLayout buttons = Ui.row(this);
        buttons.setPadding(0, Ui.dp(this, 12), 0, 0);
        TextView useDefault = Ui.text(this, "用默认模型", 14, Ui.DIM, false);
        useDefault.setPadding(Ui.dp(this, 4), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        useDefault.setOnClickListener(v -> {
            closeSheet();
            setSessionModel(target, "");
        });
        buttons.addView(useDefault, Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        TextView cancel = Ui.text(this, "取消", 14, Ui.DIM, false);
        cancel.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        cancel.setOnClickListener(v -> closeSheet());
        buttons.addView(cancel);

        TextView save = Ui.text(this, "保存", 14.5f, Ui.ACCENT, true);
        save.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
        save.setOnClickListener(v -> {
            closeSheet();
            setSessionModel(target, field.getText().toString().trim());
        });
        buttons.addView(save);
        card.addView(buttons);

        showSheetLayer(card, true);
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
        /**
         * 【0.9.54 改】单选也走自绘 sheet。
         *
         * 原来用 setSingleChoiceItems：系统那套圆点 + 全大写标题，压在这个界面上一眼看得出
         * 是"别人的东西"。这里画成一行一条，当前档位左边打勾、用主色字标出来 ——
         * 跟侧边栏那套会话行是同一个观感。
         */
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        card.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 10));

        TextView head = Ui.text(this, "当前会话思考档位", 12.5f, Ui.DIM, true);
        head.setPadding(Ui.dp(this, 22), Ui.dp(this, 14), Ui.dp(this, 22), Ui.dp(this, 6));
        card.addView(head);

        final ThinkingSupport sup = support;
        final Session sess = target;
        for (int i = 0; i < labels.length; i++) {
            final int index = i;
            boolean on = i == selected;
            TextView row = Ui.text(this, (on ? "✓  " : "    ") + labels[i],
                    16, on ? Ui.ACCENT : Ui.TEXT, on);
            row.setPadding(Ui.dp(this, 22), Ui.dp(this, 15), Ui.dp(this, 22), Ui.dp(this, 15));
            row.setOnClickListener(v -> {
                closeSheet();
                if (activeTurn != null || activeSession != sess) return;
                sess.thinking = index == 0 ? ThinkingLevel.DEFAULT : sup.options[index - 1];
                save();
                updateHeader();
            });
            card.addView(row);
        }

        TextView cancel = Ui.text(this, "取消", 15, Ui.DIM, false);
        cancel.setGravity(Gravity.CENTER);
        cancel.setPadding(0, Ui.dp(this, 14), 0, Ui.dp(this, 14));
        cancel.setOnClickListener(v -> closeSheet());
        card.addView(cancel);

        showSheetLayer(card, true);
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

    /**
     * 当前会话的记忆：可以写、可以**导入**、可以**导出**。
     *
     * 【0.9.54 改·主人钦点命名与能力】
     *
     * 主人原话：「建议把【本机记忆】改成导入导出当前会话记忆」。
     *
     * 两件事一起变：
     *  · **名字**：原来叫「本机记忆」，「本机」两个字让人以为是在管整个 App 的东西；
     *    实际上这份记忆是**跟在当前会话里**的（见下面 tip 的解释），叫「本机」名不副实。
     *  · **能力**：原来只有手打一个文本框。要「导入」「导出」，一来能把别处写好的
     *    记忆直接搬进来，二来能把这段记忆存成文件带走（换手机、备份、给别的会话用）。
     *    这两个动作原来一个都没有。
     *
     * 导入导出用纯文本格式（.txt），刻意不用 JSON：
     * 主人可能会在记事本里直接改，JSON 多一个引号就整份读不出来，
     * 而这份东西本来就是给人读给人写的自由文本，不需要结构。
     */
    private void showLocalMemory() {
        final EditText note = new EditText(this);
        note.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        note.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(LOCAL_MEMORY_LIMIT)});
        note.setMinLines(4);
        note.setGravity(Gravity.TOP);
        note.setHint("写下希望小鱼在这个会话里记住的偏好或背景");
        note.setText(sp.getString(K_LOCAL_MEMORY, ""));
        note.setBackground(Ui.roundStroke(Ui.PANEL, Ui.LINE, 10, this));
        int np = Ui.dp(this, 12);
        note.setPadding(np, Ui.dp(this, 10), np, Ui.dp(this, 10));

        /**
         * 【0.9.54 改】系统弹窗换成自绘 sheet，跟重命名/模型 ID 同一个路子。
         * 这段说明比较长，系统弹窗会把它压成小字挤在中间，还不换行；
         * 自绘的话能自己控行距，读起来不费劲。
         */
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        int pad = Ui.dp(this, 20);
        card.setPadding(pad, Ui.dp(this, 16), pad, Ui.dp(this, 10));

        /* 标题跟着改（主人点名要这个说法） */
        card.addView(Ui.text(this, "导入导出当前会话记忆", 17, Ui.TEXT, true));
        TextView tip = Ui.text(this,
                "这份记忆只属于当前这个会话。默认不发送给模型，但可能随系统备份或迁移。"
                        + "勾选后会随每轮消息发给当前配置的模型。留空保存即可清空，请勿填写密钥。",
                13, Ui.DIM, false);
        tip.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.topMargin = Ui.dp(this, 8);
        card.addView(tip, tp);

        LinearLayout.LayoutParams np2 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        np2.topMargin = Ui.dp(this, 12);
        card.addView(note, np2);

        // 用 Ui.checkbox 而不是 new CheckBox：系统那个小方块在深色底上会露出浅灰白，很扎眼
        CheckBox sendMemory = Ui.checkbox(this, "随消息发给当前模型");
        sendMemory.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        sendMemory.setChecked(sp.getBoolean(K_SEND_LOCAL_MEMORY, false));
        card.addView(sendMemory);

        /* ── 导入 / 导出 两颗 ── */
        LinearLayout io = Ui.row(this);
        io.setPadding(0, Ui.dp(this, 10), 0, 0);
        Button imp = quietChip("导入");
        imp.setContentDescription("从一个 .txt 文件读进这个文本框，保存后生效");
        imp.setOnClickListener(v -> pickMemoryFile(note));
        io.addView(imp);
        Button exp = quietChip("导出");
        LinearLayout.LayoutParams expLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        expLp.leftMargin = Ui.dp(this, 8);
        exp.setContentDescription("把当前这段记忆存成一个 .txt 文件");
        exp.setOnClickListener(v -> exportMemory(note.getText().toString()));
        io.addView(exp, expLp);
        card.addView(io);

        LinearLayout buttons = Ui.row(this);
        buttons.setPadding(0, Ui.dp(this, 12), 0, 0);
        buttons.addView(Ui.flex(this));

        TextView cancel = Ui.text(this, "取消", 14, Ui.DIM, false);
        cancel.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 14), Ui.dp(this, 10));
        cancel.setOnClickListener(v -> closeSheet());
        buttons.addView(cancel);

        TextView save = Ui.text(this, "保存", 14.5f, Ui.ACCENT, true);
        save.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
        save.setOnClickListener(v -> {
            sp.edit()
                    .putString(K_LOCAL_MEMORY, note.getText().toString().trim())
                    .putBoolean(K_SEND_LOCAL_MEMORY, sendMemory.isChecked()).apply();
            closeSheet();
            Toast.makeText(this, "存好了", Toast.LENGTH_SHORT).show();
        });
        buttons.addView(save);
        card.addView(buttons);

        showSheetLayer(card, true);
    }

    /**
     * 从文件导入记忆。
     *
     * 为什么导入完**不自动保存**：主人可能只是想看一眼那个文件里写了什么，
     * 或者想改两句再存。自动保存等于「点错一下就覆盖掉原来那份」。
     * 读进文本框，让他自己按保存 —— 保存那一步才是真的写。
     *
     * 复用 `pickTextDocument` 那条路（同一个 REQ_TEXT），但要在 onActivityResult
     * 里区分「导入到会话」还是「导入到记忆框」。区分靠 memoryImportNote：
     * 它不为空就说明这次的文件选择是为记忆框服务的。
     */
    private void pickMemoryFile(EditText note) {
        if (activeTurn != null || textImportTarget != null) {
            Toast.makeText(this, "请等当前操作结束后再导入", Toast.LENGTH_SHORT).show();
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("text/*");
        /* 不设 textImportTarget —— 那条路是「把文件内容当成一条消息发进会话」，
         * 这里只是把文字读进输入框，语义完全不同，绝不能走串。 */
        memoryImportNote = note;
        textPickerOpen = true;
        try {
            startActivityForResult(intent, REQ_TEXT);
        } catch (android.content.ActivityNotFoundException | SecurityException e) {
            textPickerOpen = false;
            memoryImportNote = null;
            Toast.makeText(this, "无法打开系统文件选择器", Toast.LENGTH_SHORT).show();
        }
    }

    /**
     * 把用户选的文件读进记忆框。
     *
     * 为什么不复用 importText()：那条路会弹「正在读取文本」的模态进度窗、
     * 还会把内容当成一条消息插进会话 —— 这里只是往一个文本框里填字，
     * 弹模态窗反而是打扰。文本量最多 32 KiB（readImportedText 自己的上限），
     * 同步读一把就完了，够快。
     */
    private void readMemoryFile(android.net.Uri uri, EditText note) {
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            String text = readImportedText(in);
            note.setText(text);
            note.setSelection(text.length());
            Toast.makeText(this, "已读进来，按保存才生效", Toast.LENGTH_LONG).show();
        } catch (Exception e) {
            Toast.makeText(this, "这个文件读不出来：" + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    /** 把当前这段记忆导出成 .txt，走系统「保存到」选择器。 */
    private void exportMemory(String text) {
        if (TextUtils.isEmpty(text.trim())) {
            Toast.makeText(this, "这段记忆还是空的，没什么可导出", Toast.LENGTH_SHORT).show();
            return;
        }
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("text/plain");
        // 文件名带时间，多导出几次不会互相覆盖
        i.putExtra(Intent.EXTRA_TITLE,
                "小鱼记忆-" + new java.text.SimpleDateFormat("MMdd-HHmm", java.util.Locale.CHINA).format(new java.util.Date()) + ".txt");
        pendingExportText = text;
        try {
            startActivityForResult(i, REQ_MEMORY_EXPORT);
        } catch (Exception e) {
            pendingExportText = null;
            Toast.makeText(this, "这台手机没有可用的保存界面", Toast.LENGTH_SHORT).show();
        }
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
        /**
         * 【0.9.55 修】这里要显示「实际会发出去的人设」，不是存档里的原值。
         * 老存档 sys 是空串，但发请求时会回退到 DEFAULT_PERSONA ——
         * 如果面板显示空，主人会以为人设没生效，看不到真相。
         */
        String saved = sp.getString(K_SYS, "").trim();
        eSys.setText(saved.isEmpty() ? DEFAULT_PERSONA : saved);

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
                        + "DeepSeek：https://api.deepseek.com/v1\ndeepseek-flash\n"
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

        /**
         * 【0.9.54 改】系统弹窗换成自绘 sheet。
         *
         * 这是唯一一个带滚动表单的面板，系统弹窗给的空间不够，键盘一弹就被压扁，
         * 最下面那行「本地 Ollama」示例根本看不到。自绘走底部 sheet，
         * 高度按内容走、内部自己滚，键盘弹出来还能滚。
         */
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        card.setPadding(0, Ui.dp(this, 14), 0, 0);

        card.addView(Ui.text(this, "模型设置", 17, Ui.TEXT, true), padL(20));
        /**
         * 表单区给一个明确上限再让它自己滚。
         *
         * 不能写 weight=1：这张卡是 WRAP_CONTENT 高度、通过 showSheetLayer 直接挂在
         * FrameLayout 上，父容器没有「剩余空间」可分，weight 会算出 0 高度 ——
         * 表单整个消失，只剩标题和按钮。这里用屏幕高度的上限兜住，内容超高自己滚。
         */
        int maxFormH = (int) (getResources().getDisplayMetrics().heightPixels * 0.52f);
        card.addView(sv, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, maxFormH));

        LinearLayout buttons = Ui.row(this);
        buttons.setPadding(p, Ui.dp(this, 8), p, Ui.dp(this, 12));
        buttons.addView(Ui.flex(this));

        TextView cancel = Ui.text(this, "取消", 14, Ui.DIM, false);
        cancel.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 14), Ui.dp(this, 10));
        cancel.setOnClickListener(v -> closeSheet());
        buttons.addView(cancel);

        TextView save = Ui.text(this, "保存", 14.5f, Ui.ACCENT, true);
        save.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
        save.setOnClickListener(v -> {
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
            closeSheet();
            if (activeSession.messages.length() == 0) render();
            else updateHeader();
            Toast.makeText(this, "存好了", Toast.LENGTH_SHORT).show();
        });
        buttons.addView(save);
        card.addView(buttons);

        showSheetLayer(card, true);
    }

    /** 给某个 view 套一个左边距（标题那种贴左的小元素用）。 */
    private LinearLayout.LayoutParams padL(int dp) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        p.leftMargin = Ui.dp(this, dp);
        p.bottomMargin = Ui.dp(this, 8);
        return p;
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

        // ---- 深色模式 ----
        /**
         * 【0.9.54 加·主人钦点】
         *
         * 放在最上面，因为它是**唯一一项会重画整屏**的设置 —— 放中间或最后，
         * 勾完要往下找「保存」，人容易以为没生效又勾一遍。
         *
         * 不做「跟随系统」三选一：这个壳连 AndroidX 都没有，判系统暗色要靠
         * Configuration.uiMode，本身不难，但手机开暗色 ≠ 他要这个 App 也暗。
         * 给一个明确的开/关，比给一个可能被系统左右的「自动」更不容易让人困惑。
         */
        final CheckBox darkOn = Ui.checkbox(this, "深色模式");
        darkOn.setChecked(sp.getBoolean(K_DARK, false));
        col.addView(darkOn);

        TextView darkNow = Ui.text(this,
                Ui.isDark() ? "现在是深色。夜里看屏幕不刺眼，跟手机深色很搭。" : "现在是浅色。",
                12f, Ui.DIM, false);
        darkNow.setLineSpacing(Ui.dp(this, 3), 1f);
        col.addView(darkNow);

        // ---- 分隔 ----
        View dhr = new View(this);
        dhr.setBackgroundColor(Ui.LINE);
        LinearLayout.LayoutParams dhrp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, Ui.dp(this, 0.7f)));
        dhrp.topMargin = Ui.dp(this, 14);
        dhrp.bottomMargin = Ui.dp(this, 4);
        col.addView(dhr, dhrp);

        // ---- 可选背景视频：默认关闭，图片背景已移除 ----
        /**
         * 【0.9.54 改·主人钦点】「启用本地视频背景」→「启动本地背景」。
         *
         * 原来的名字把功能说窄了：这一项现在接受**视频和图片**两种
         * （见 pickBackdrop），叫「视频背景」会让想放一张图的人以为自己走错了门。
         */
        final CheckBox cvOn = Ui.checkbox(this, "启动本地背景");
        cvOn.setChecked(sp.getBoolean(K_VIDEO_ON, false));
        col.addView(cvOn);

        TextView videoNow = Ui.text(this, "", 12f, Ui.DIM, false);
        videoNow.setLineSpacing(Ui.dp(this, 3), 1f);
        col.addView(videoNow);

        col.addView(label("自选视频暗度"));
        final SeekBar veilBar = Ui.seekBar(this);
        veilBar.setMax(100);
        veilBar.setProgress(sp.getInt(K_VEIL, 85));
        col.addView(veilBar);
        final TextView veilNote = Ui.text(this, "", 11.5f, Ui.DIM, false);
        col.addView(veilNote);

        LinearLayout vbtns = new LinearLayout(this);
        vbtns.setOrientation(LinearLayout.HORIZONTAL);

        /* 【0.9.54 改】「选本地视频」→「选本地背景」：图片也能选（见 pickBackdrop）。 */
        Button pickV = quietChip("选本地背景");
        pickV.setOnClickListener(v -> pickBackdrop());
        vbtns.addView(pickV);

        Button defV = quietChip("恢复默认");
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

        final CheckBox cOn = Ui.checkbox(this, "播背景音乐");
        cOn.setChecked(sp.getBoolean(K_MUSIC_ON, true));
        col.addView(cOn);

        TextView musicNow = Ui.text(this, "", 12f, Ui.DIM, false);
        musicNow.setLineSpacing(Ui.dp(this, 3), 1f);
        col.addView(musicNow);

        col.addView(label("音量"));
        final SeekBar vol = Ui.seekBar(this);
        vol.setMax(100);
        vol.setProgress(sp.getInt(K_MUSIC_VOL, 40));
        col.addView(vol);

        LinearLayout btns = new LinearLayout(this);
        btns.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bp.topMargin = Ui.dp(this, 10);

        Button pick = quietChip("选本地音乐");
        pick.setOnClickListener(v -> pickMusic());
        btns.addView(pick);

        Button def = quietChip("恢复默认");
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
                        + "想用自己的就点「选本地背景 / 选本地音乐」，会拷进 App 私有目录，之后离线也能放。\n"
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

        /**
         * 【0.9.54 改】系统弹窗换成自绘 sheet，跟模型设置同一套。
         * 这个面板比「模型设置」还长（视频开关 + 暗度滑杆 + 音乐开关 + 音量滑杆 + 说明），
         * 系统弹窗给的高度根本装不下，最下面的说明文字全被切掉。
         */
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        card.setPadding(0, Ui.dp(this, 14), 0, 0);

        card.addView(Ui.text(this, "外观 / 深色 / 背景音乐", 17, Ui.TEXT, true), padL(20));
        int maxFormH = (int) (getResources().getDisplayMetrics().heightPixels * 0.60f);
        card.addView(sv, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, maxFormH));

        LinearLayout buttons = Ui.row(this);
        buttons.setPadding(p, Ui.dp(this, 8), p, Ui.dp(this, 12));
        buttons.addView(Ui.flex(this));

        TextView cancel = Ui.text(this, "取消", 14, Ui.DIM, false);
        cancel.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 14), Ui.dp(this, 10));
        cancel.setOnClickListener(v -> closeSheet());
        buttons.addView(cancel);

        TextView save = Ui.text(this, "保存", 14.5f, Ui.ACCENT, true);
        save.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
        save.setOnClickListener(v -> {
            boolean wantVideo = cvOn.isChecked();
            boolean hadVideo = sp.getBoolean(K_VIDEO_ON, false);
            boolean wantDark = darkOn.isChecked();
            boolean hadDark = sp.getBoolean(K_DARK, false);
            sp.edit()
                    .putBoolean(K_VIDEO_ON, wantVideo)
                    .putInt(K_VEIL, veilBar.getProgress())
                    .putBoolean(K_MUSIC_ON, cOn.isChecked())
                    .putInt(K_MUSIC_VOL, vol.getProgress())
                    .putBoolean(K_DARK, wantDark)
                    .apply();
            /**
             * 【0.9.54·深色】换主题必须重画整屏，而且**不能顺手 closeSheet()**。
             *
             * 原因：Ui 里的颜色是静态变量，已经建好的控件都是拿旧色画的，
             * 只改变量等于什么都没发生（Ui.applyTheme 的注释里写了这个代价）。
             * recreate() 会把 Activity 整个重建 —— onCreate 重新读到新值 → 整屏新色。
             *
             * 重建之后这个 sheet 本来就跟着没了，所以那条分支直接 return：
             * 先 closeSheet() 再 recreate() 等于对着一个马上要销毁的 View 动画，
             * 有空指针风险，也没意义。
             */
            if (wantDark != hadDark) {
                Ui.applyTheme(wantDark);
                recreate();
                return;
            }
            // 开关状态变了才重铺视频；只是拖了暗度的话视频不用动
            if (wantVideo != hadVideo) startVideoBackdrop();
            else if (wantVideo) applyVeil();
            restartMusic();
            closeSheet();
        });
        buttons.addView(save);
        card.addView(buttons);

        showSheetLayer(card, true);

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
        /* 【0.9.54 改】现在背景可以是图片也可以是视频，文案别一律叫「视频」——
         * 主人选了一张 jpg，底下写「当前视频：xxx.jpg」看着就像出了错。 */
        String lower = name.toLowerCase();
        boolean isImg = lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".png")
                || lower.endsWith(".webp") || lower.endsWith(".bmp") || lower.endsWith(".gif");
        tv.setText(on ? ("当前" + (isImg ? "背景图：" : "背景视频：") + name) : "背景已关闭");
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

    /** 背景默认使用立绘，用户选过视频 / 图片时再铺那一层。 */
    private void startVideoBackdrop() {
        stopVideoBackdrop();
        if (!sp.getBoolean(K_VIDEO_ON, false)) return;

        try {
            final File vfile = pickVideoFile();
            if (vfile == null) return;   // 摊不出来就干脆不画，别留一块黑

            /**
             * 【0.9.54 加·背景也能是图片】
             *
             * 主人要求「实际既可以选视频也可以选背景」。这里按扩展名分派：
             * 图片走 ImageView（静态，不耗电、没有 MediaPlayer 那一堆生命周期坑），
             * 视频仍旧走 SurfaceView + MediaPlayer。
             *
             * 图片用 CENTER_CROP：铺满整屏、多出来的部分裁掉。
             * 为什么不用 FIT_XY：那会把图拉变形（一张竖屏自拍被拉成扁的）；
             * 也不能用 CENTER_INSIDE（四周留黑边，压暗层一盖就是一圈脏边）。
             * 背景本来就是「填满氛围」，裁掉边缘比变形或留边都自然。
             */
            String lower = vfile.getName().toLowerCase();
            boolean isImage = lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                    || lower.endsWith(".png") || lower.endsWith(".webp")
                    || lower.endsWith(".bmp") || lower.endsWith(".gif");

            if (isImage) {
                android.widget.ImageView iv = new android.widget.ImageView(this);
                iv.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);
                try {
                    android.graphics.Bitmap bmp = android.graphics.BitmapFactory.decodeFile(vfile.getAbsolutePath());
                    if (bmp != null) iv.setImageBitmap(bmp);
                    else return;   // 解不出来就当没有，别插一块空白层
                } catch (Throwable e) {
                    return;
                }
                videoSurface = iv;
                root.addView(iv, 0, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                installVeil();
                return;
            }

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

        // 压暗层：垫在背景和字之间。滑杆调的就是它的不透明度。
        installVeil();
    }

    /**
     * 【0.9.54 抽出】铺压暗层，并把 page 提回最前。
     *
     * 图片背景和视频背景都要这一层，逻辑一模一样（视频版里原来就写在这儿），
     * 所以抽出来给两条路共用 —— 免得以后改一处忘一处，又出现「换图片之后暗度滑杆失灵」。
     *
     * 直接 addView 就是加在最上面，所以加完必须把 page 提回最前：
     * 顺序是 background(0) → veil(1) → page(2)。
     */
    private void installVeil() {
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

    /**
     * 选一个本机背景（视频或图片都行），拷进 App 私有目录（卸载才没）。
     *
     * 【0.9.54 改·主人钦点】原来只认 video 这一种类型，名字叫「选本地视频」。
     * 主人要求「实际既可以选视频也可以选背景」—— 所以这里放开到
     * video 与 image 两类，落地时按真实扩展名存，绘制时再按类型分派
     * （见 startVideoBackdrop 里那段 image / video 分支）。
     *
     * 为什么用 EXTRA_MIME_TYPES 而不是把 setType 写成通配 ALL：
     * 后者会把压缩包、pdf、安装包全都列出来，主人在一堆东西里找图更费劲；
     * 只列这两类正好是他想要的那两种。
     *
     * 【写注释的坑】这一段原来把通配符原样写在注释里，通配符本身以斜杠加星号收尾，
     * 正好凑成「注释结束」那两个字面量 —— javac 当场把后半段当代码解析，
     * 报一串「非法字符」和「非法的类型开始」。注释里别写那两个字符连在一起。
     */
    private void pickBackdrop() {
        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"video/*", "image/*"});
        try {
            startActivityForResult(i, REQ_VIDEO);
        } catch (Exception e) {
            Toast.makeText(this, "这台手机没有可用的选文件界面", Toast.LENGTH_SHORT).show();
        }
    }

    private void onPickedVideo(Intent data) {
        /**
         * 【0.9.54 改】按真实 MIME 决定存成什么扩展名。
         *
         * 原来写死 `.mp4`。现在 guest 可能是图片，硬写成 .mp4 的话，
         * 后面按扩展名分派成「视频」去开 MediaPlayer，一张 jpg 必然解不了 ——
         * 画面层被 hide 掉，主人只会看到「选了没反应」。
         */
        String mime = "video/mp4";
        try {
            mime = String.valueOf(getContentResolver().getType(data.getData()));
        } catch (Throwable ignored) {
        }
        boolean isImage = mime.startsWith("image/");
        String ext = isImage ? (mime.contains("png") ? ".png" : mime.contains("webp") ? ".webp" : ".jpg") : ".mp4";
        try (InputStream in = getContentResolver().openInputStream(data.getData())) {
            File dir = new File(getFilesDir(), "video");
            if (!dir.exists()) dir.mkdirs();
            File dest = new File(dir, "bg-" + System.currentTimeMillis() + ext);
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
                    /* 【0.9.54 改】原来固定存 false —— 也就是「选完还得自己再勾一下开关才生效」。
                     * 主人选背景这个动作本身就是要用它，选完还是关的，等于白选一次。
                     * 现在直接打开；不想要了取消勾选就是。 */
                    .putBoolean(K_VIDEO_ON, true).apply();
            startVideoBackdrop();
            /* 面板这会儿已经关了（选文件必然离开页面），videoNow 那个 TextView 是
             * showLook 里的局部变量、拿不到，也不用刷 —— 下次打开外观面板时
             * 会走 refreshVideoNote 重算一次（见 showLook 末尾）。 */
            Toast.makeText(this, isImage ? "背景图换好了" : "背景视频换好了", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Toast.makeText(this, (isImage ? "这张图" : "这段视频") + "读不出来：" + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private static final int REQ_MUSIC = 4301;
    private static final int REQ_TEXT = 4303;
    /** 【0.9.54】导出记忆到用户选的位置（ACTION_CREATE_DOCUMENT） */
    private static final int REQ_MEMORY_EXPORT = 4307;
    /** 【0.9.52】相册选图 */
    private static final int REQ_GALLERY = 4304;
    /** 【0.9.52】拍照（结果落在 LocalFileProvider 给的 content:// 上） */
    private static final int REQ_CAMERA_SHOT = 4305;
    private static final int REQ_CAMERA_PERM = 4306;
    private static final int IMPORT_LIMIT_BYTES = 32 * 1024;
    private static final String STATE_TEXT_PICKER_SESSION = "textPickerSession";
    private Session textImportTarget;
    private boolean textPickerOpen;
    /**
     * 【0.9.54 加】这次的文件选择是为哪个记忆框服务的。
     *
     * 三条「导入」共用同一个 REQ_TEXT 与 textPickerOpen 状态：
     *   · 导入文件 → 把内容当一条消息发进会话（textImportTarget 非空）
     *   · 导入记忆 → 把内容读进记忆输入框（memoryImportNote 非空）
     * 靠这两个字段互斥判断，别让两条路串到一起（串了就会把记忆文件当成消息发出去）。
     */
    private EditText memoryImportNote;
    /** 【0.9.54 加】待写出的记忆正文（用户选完保存位置后由 onActivityResult 消费） */
    private String pendingExportText;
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

        /**
         * 【0.9.54 改】系统弹窗换成自绘 sheet。
         * 预览正文最长 600 字，系统弹窗的消息区会把它压成一坨小字还带省略，
         * 主人根本看不清导入的是不是对的 —— 而这个面板**唯一的作用**就是让人看清。
         */
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        int pad = Ui.dp(this, 20);
        card.setPadding(pad, Ui.dp(this, 16), pad, Ui.dp(this, 10));

        /* 【0.9.54 改】「导入文本预览」→「导入文件预览」：这里预览的是**文件内容**，
         * 跟着「导入文本 → 导入文件」一起改，不然一个功能两个叫法。 */
        card.addView(Ui.text(this, "导入文件预览", 17, Ui.TEXT, true));

        TextView body = Ui.text(this,
                text.substring(0, end) + (end < text.length() ? "\n…（仅显示开头）" : ""),
                13.5f, Ui.TEXT, false);
        body.setLineSpacing(Ui.dp(this, 3), 1f);
        body.setTextIsSelectable(true);
        ScrollView sv = new ScrollView(this);
        sv.addView(body);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                (int) (getResources().getDisplayMetrics().heightPixels * 0.44f));
        bp.topMargin = Ui.dp(this, 10);
        card.addView(sv, bp);

        TextView note = Ui.text(this,
                "插入后可以编辑。只有点发送，文本才会随消息发送给当前模型。",
                12, Ui.DIM, false);
        note.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams np = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        np.topMargin = Ui.dp(this, 10);
        card.addView(note, np);

        LinearLayout buttons = Ui.row(this);
        buttons.setPadding(0, Ui.dp(this, 12), 0, 0);
        buttons.addView(Ui.flex(this));

        TextView cancel = Ui.text(this, "取消", 14, Ui.DIM, false);
        cancel.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 14), Ui.dp(this, 10));
        cancel.setOnClickListener(v -> closeSheet());
        buttons.addView(cancel);

        TextView insert = Ui.text(this, "插入草稿", 14.5f, Ui.ACCENT, true);
        insert.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
        insert.setOnClickListener(v -> {
            closeSheet();
            if (target != activeSession || activeTurn != null) return;
            if (input.length() > 0) input.append("\n\n");
            input.append(text);
            input.setSelection(input.length());
        });
        buttons.addView(insert);
        card.addView(buttons);

        showSheetLayer(card, true);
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
            /**
             * 【0.9.54 加】先看这次是不是「导入到记忆框」。
             *
             * 两条路共用 REQ_TEXT：给记忆框选文件时 memoryImportNote 非空，
             * 此时绝不能往下走「把内容当成一条消息发出去」那条。
             */
            final EditText memTarget = memoryImportNote;
            if (memTarget != null) {
                memoryImportNote = null;
                if (res == RESULT_OK && data != null && data.getData() != null) {
                    readMemoryFile(data.getData(), memTarget);
                }
                return;
            }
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
        /**
         * 【0.9.54 加】导出记忆：ACTION_CREATE_DOCUMENT 回来的是「目标文件的 uri」，
         * 内容要我们自己写进去。取消（res != RESULT_OK）就把待写正文丢掉，别留着。
         */
        if (req == REQ_MEMORY_EXPORT) {
            final String body = pendingExportText;
            pendingExportText = null;
            if (res != RESULT_OK || data == null || data.getData() == null) return;
            if (body == null) return;
            try (java.io.OutputStream out = getContentResolver().openOutputStream(data.getData())) {
                if (out == null) throw new IOException("打不开这个位置");
                out.write(body.getBytes(StandardCharsets.UTF_8));
                out.flush();
                Toast.makeText(this, "导出好了", Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Toast.makeText(this, "没写成：" + e.getMessage(), Toast.LENGTH_LONG).show();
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
        String sys = sp.getString(K_SYS, DEFAULT_PERSONA).trim();
        /**
         * 【0.9.55 修·老存档 sys 是空串导致内置人设永远不生效】
         * getString 的默认值只在「键不存在」时才用 —— 老版本保存过一次设置后，
         * sys 键就存在了，值还是当年存进去的空串。结果内置人设对老用户完全是摆设。
         * 现在约定：sys 为空一律用内置人设；真不想要人设就在设置里填一个空格。
         */
        if (sys.isEmpty()) sys = DEFAULT_PERSONA;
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
                 * 发出去的 content 可能带 base64 图片数组，但**存档里不能存 base64**。
                 *
                 * 一开始写成「原样存进去」，等于把几百 KB 的 base64 写进 local-chat.json：
                 * 之后每按一次发送、切一次会话，save() 都要把整个档重写一遍，卡得明显；
                 * 而且存档体积失控。所以拆成两份：
                 *  · 请求用 contentOf()（带图，一次性）
                 *  · 存档用 flatText()（"[图片]" 占位，可读、可搜、体积不涨）
                 *
                 * 【0.9.55 改·主人问「为什么只显示 [图片] 不是真图」】
                 *
                 * 上面那套「存档只留占位」保证了体积，代价是**图片本体发完就没了** ——
                 * 临时文件在发完那一刻被删（见下面那行 delete），存档里只剩四个字，
                 * 于是界面上永远只能显示 "[图片]"。主人要的是看得见图。
                 *
                 * 现在改成：把图**落盘到应用私有目录**（不是 base64 进 json），
                 * 存档里多一个 images 数组，只记文件名。气泡按这个名字去加载真图。
                 * 体积代价只有一份图，而且不会让每次 save() 重写几百 KB。
                 */
                List<String> keptNames = saveImagesForArchive(images);
                JSONObject user = new JSONObject().put("role", "user")
                        .put("content", contentOf(userText, images));
                requestMessages.put(user);
                JSONObject archived = new JSONObject().put("role", "user")
                        .put("content", flatText(user.get("content")));
                if (!keptNames.isEmpty()) {
                    JSONArray arr = new JSONArray();
                    for (String n : keptNames) arr.put(n);
                    archived.put("images", arr);
                }
                target.messages.put(archived);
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
        /**
         * 【0.9.55 加】思考框插在这个气泡的父容器最上面 —— 于是「思考在上、回复在下」，
         * 跟 DeepSeek APK 的层级关系一致。一开始先藏起来，等真收到 reasoning 再露。
         */
        try {
            LinearLayout bubbleBox = (LinearLayout) turn.bubble.getParent();
            LinearLayout think = buildThinkBox(turn);
            think.setVisibility(View.GONE);
            LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            tlp.bottomMargin = Ui.dp(this, 6);
            bubbleBox.addView(think, 0, tlp);
        } catch (Exception e) {
            /* 拿不到父容器就退化成「没有思考框的老样子」，别让整轮对话挂在这儿 */
            turn.thinkBox = null;
        }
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
     * 【0.9.55 加】把要发的图落到应用私有目录，返回文件名列表。
     *
     * 存档里只放文件名，不放 base64（理由见 startTurn 里那段注释）。
     * 数据 URL 形如 `data:image/jpeg;base64,/9j/4AAQ...`。
     *
     * 为什么不解到原尺寸：手机拍的图动辄 4～8 MB，几十张就把私有目录塞满，
     * 而且气泡里最多也就显示 200dp 宽，原图纯属浪费内存（解码一张 4000px 的图
     * 要 60 MB 堆，滚动列表里连开几张就 OOM）。这里统一缩到长边 1280 再存。
     */
    private List<String> saveImagesForArchive(List<String> images) {
        List<String> names = new ArrayList<>();
        if (images == null || images.isEmpty()) return names;
        File dir = imagesDir();
        if (!dir.exists() && !dir.mkdirs()) return names;
        for (String url : images) {
            try {
                int comma = url.indexOf(',');
                if (comma < 0) continue;
                String head = url.substring(0, comma);
                if (!head.contains("base64")) continue;
                byte[] raw = Base64.decode(url.substring(comma + 1), Base64.DEFAULT);
                Bitmap bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length);
                if (bmp == null) continue;
                Bitmap scaled = scaleDown(bmp, 1280);
                String name = "img-" + System.currentTimeMillis() + "-" + names.size() + ".jpg";
                File out = new File(dir, name);
                try (java.io.FileOutputStream fos = new java.io.FileOutputStream(out)) {
                    scaled.compress(Bitmap.CompressFormat.JPEG, 86, fos);
                }
                if (scaled != bmp) scaled.recycle();
                bmp.recycle();
                names.add(name);
            } catch (Exception e) {
                /* 一张存不下不连累其余 —— 气泡那边发现文件不在就只显示占位符，跟旧行为一致 */
            }
        }
        return names;
    }

    private static Bitmap scaleDown(Bitmap src, int maxSide) {
        int w = src.getWidth();
        int h = src.getHeight();
        int big = Math.max(w, h);
        if (big <= maxSide) return src;
        float r = maxSide / (float) big;
        return Bitmap.createScaledBitmap(src, Math.max(1, Math.round(w * r)), Math.max(1, Math.round(h * r)), true);
    }

    /** 聊图放这儿：files/chat-images/。跟 cache 分开，清理缓存时不会把主人的图清掉。 */
    private File imagesDir() {
        File dir = new File(getFilesDir(), "chat-images");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private File imageFile(String name) {
        if (TextUtils.isEmpty(name)) return null;
        /* 只认裸文件名，挡掉 `../` 这种穿越（存档文件是可以被外部改的） */
        if (name.contains("/") || name.contains("\\") || name.contains("..")) return null;
        File f = new File(imagesDir(), name);
        return f.isFile() ? f : null;
    }

    /**
     * 从存档的一条消息里取出图片文件名（老存档没有这个字段，返回 null）。
     */
    private static List<String> namesOf(JSONObject m) {
        if (m == null) return null;
        JSONArray arr = m.optJSONArray("images");
        if (arr == null || arr.length() == 0) return null;
        List<String> out = new ArrayList<>();
        for (int i = 0; i < arr.length(); i++) {
            String n = arr.optString(i, "");
            if (!TextUtils.isEmpty(n)) out.add(n);
        }
        return out.isEmpty() ? null : out;
    }

    /**
     * 后台解码一张图塞进 ImageView，按目标宽度降采样。
     *
     * 为什么不用 Glide/Picasso：这个项目一个第三方依赖都没加（APK 才 2.2 MB），
     * 为了几张聊天截图引一个图片库不值当。inSampleSize 这十几行就够用了。
     */
    private void loadImageInto(ImageView iv, String path, int targetW) {
        iv.post(() -> {
            int w = Math.max(1, iv.getWidth() > 0 ? iv.getWidth() : targetW);
            new Thread(() -> {
                Bitmap bmp = null;
                try {
                    BitmapFactory.Options probe = new BitmapFactory.Options();
                    probe.inJustDecodeBounds = true;
                    BitmapFactory.decodeFile(path, probe);
                    int sample = 1;
                    while (probe.outWidth / (sample * 2) >= w && sample < 8) sample *= 2;
                    BitmapFactory.Options opts = new BitmapFactory.Options();
                    opts.inSampleSize = sample;
                    bmp = BitmapFactory.decodeFile(path, opts);
                } catch (Exception | OutOfMemoryError e) {
                    bmp = null;
                }
                final Bitmap done = bmp;
                ui.post(() -> {
                    if (done != null && !isFinishing()) iv.setImageBitmap(done);
                    else iv.setVisibility(View.GONE);
                });
            }, "thumb").start();
        });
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
        /**
         * 【0.9.55 修·主人报「发长消息时界面往上面滚」】
         *
         * 老写法：`atBottom = !scroll.canScrollVertically(1)`，然后在 post 里 fullScroll。
         * 两个坑叠在一起：
         *  1) 判断和滚动之间隔了一个 post —— 这期间 TextView 因为新文字变高了，
         *     「当时在底部」这个结论已经过期，滚下去的位置就不是真正的底部；
         *  2) fullScroll(FOCUS_DOWN) 是按**当前已测量**的高度算的，
         *     TextView 刚 setText、还没重新 measure，算出的是旧高度 ——
         *     长消息一次涌进来几百字，滚到的位置比真底部差一大截，
         *     下一帧又补一次，看起来就是「一直在往上跳」。
         *
         * 改成：只在「贴底」时跟随，且用 scrollTo 直接指定新高度（不依赖 fullScroll 的测量时机）。
         * 主人自己上翻了（atBottom=false）就一律不动 —— 那是他正在往回看，不许抢。
         * 【0.9.55 补·主人又报「每次滚动会小幅回滚一下」】光"不动"不够：
         * 之前挂出去的布局监听还活着，只要这轮还在流式，每长高一点它就把界面
         * 拽回底部一次 —— 主人往上看一眼就被拉回来。所以离开底部时要把监听摘掉。
         */
        boolean atBottom = !scroll.canScrollVertically(1);
        if (!atBottom && turn.followCleanup != null) {
            turn.followCleanup.run();     // 主人正在往回看，贴底跟随立刻收手
        }
        if (turn.reasoningDirty || turn.reasoning.length() > 0) {
            turn.reasoningDirty = false;
            updateThinkBox(turn);
        }
        if (!reply.isEmpty()) {
            turn.bubble.setText(reply);
        } else if (turn.reasoning.length() > 0) {
            /* 只有思考、正文还没开始：气泡先别显示「正在等待回复…」，
             * 不然上面一行思考框、下面一句「正在等待回复」看着像两个东西在抢话 */
            turn.bubble.setText("思考中…");
        }
        if (atBottom) followBottom(turn);
    }

    /**
     * 贴底跟随：等这一帧布局真的变了再滚，滚到「内容高度 - 可视高度」这个准确值。
     *
     * 用 OnLayoutChangeListener 而不是固定 post 一次：长消息一次长高可能要好几帧
     * （首行排版、换行重算、图片测量），只听第一帧仍然会滚不到位。
     * 一次监听只在「本轮还是当前 turn」时生效，然后自己摘掉。
     */
    private void followBottom(Turn turn) {
        if (turn.followPending) return;
        turn.followPending = true;
        final View.OnLayoutChangeListener listener = new View.OnLayoutChangeListener() {
            @Override
            public void onLayoutChange(View v, int l, int t, int r, int b,
                                       int ol, int ot, int orr, int ob) {
                if (b - t == ob - ot) return;          // 高度没变，白滚一次
                /* 每次高度变化都滚一次，然后**继续等**下一次：长消息会连着长好几帧。
                 * 只有这一轮结束（isCurrentTurn 变假）时才把自己摘掉。 */
                if (!isCurrentTurn(turn)) {
                    list.removeOnLayoutChangeListener(this);
                    turn.followPending = false;
                    return;
                }
                /**
                 * 【0.9.55 补·滚动抢夺】监听触发时再确认一次主人还在底部：
                 * 布局长高会触发这里，但主人可能刚在这两帧之间上翻了 ——
                 * 不检查的话，主人每次往上滑一点点都会被这一下拉回底部，
                 * 表现就是主人报的「每次滚动，上下文都会小幅回滚一下」。
                 * 容差 120px：底部 120px 以内的轻微抖动不算"主人主动离开"。
                 */
                if (scroll.canScrollVertically(1)
                        && list.getHeight() - scroll.getHeight() - scroll.getScrollY() > 120) {
                    list.removeOnLayoutChangeListener(this);
                    turn.followPending = false;
                    return;
                }
                scroll.post(() -> scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight())));
            }
        };
        list.addOnLayoutChangeListener(listener);
        /* 本轮结束时把监听摘干净，别留给下一轮拖累 */
        turn.followCleanup = () -> {
            list.removeOnLayoutChangeListener(listener);
            turn.followPending = false;
        };
        scroll.post(() -> scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight())));
    }

    private void scrollToBottomReliably() {
        list.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
            @Override
            public void onLayoutChange(View v, int l, int t, int r, int b,
                                       int ol, int ot, int orr, int ob) {
                list.removeOnLayoutChangeListener(this);
                scroll.post(() -> scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight())));
            }
        });
        /* 已经布局完、不会再有变化的那种情况，直接滚 */
        scroll.post(() -> scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight())));
    }

    private void removeReplyBubble(Turn turn) {
        View bubbleRow = (View) turn.bubble.getParent().getParent();
        list.removeView(bubbleRow);
    }

    /**
     * 【0.9.55 加】思考链的折叠框 —— 学 DeepSeek APK 那个「已深度思考（用时 x 秒）」，
     * 点一下展开看全文，再点收起。
     *
     * 为什么必须折叠、不能直接铺开：
     *  · 思考链动辄几千字，铺开就把真正的回复顶出屏幕了，主人每次都得一路往下划；
     *  · 思考是「过程」，回复才是「结果」，两者在视觉上必须分开层级。
     *
     * 用的是一个 LinearLayout（头 + 身子），不是系统的 ExpandableListView ——
     * 这里只有两层，自己控制显隐比套系统控件干净。
     */
    private LinearLayout buildThinkBox(Turn turn) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int p = Ui.dp(this, 10);
        box.setPadding(p, Ui.dp(this, 8), p, Ui.dp(this, 8));
        box.setBackground(Ui.roundStroke(Ui.PANEL, Ui.LINE, 10, this));

        TextView head = Ui.text(this, "已思考 ▾", 12.5f, Ui.DIM, true);
        head.setPadding(0, Ui.dp(this, 2), 0, Ui.dp(this, 2));
        /**
         * 【0.9.55 修·折叠框点不开】
         *
         * 实测 uiautomator：head 的 clickable 是 false，setOnClickListener 明明设了。
         * 原因是这个 TextView 被外面 WRAP_CONTENT 的气泡容器压得只有 120px 宽、
         * 高度也几乎等于字高 —— 手指点上去经常落在框的 padding 上而不是文字上，
         * 加上父容器 `box` 是 WRAP_CONTENT，整块可点区域小得可怜。
         *
         * 三件事一起做：
         *  · 显式 setClickable(true) + setFocusable(true)：别指望框架帮你推
         *  · 给 head 一个至少 32dp 高、MATCH_PARENT 宽 —— 整行都能点
         *  · 给外层 box 设一个最小宽度，别让它在短文本时缩成一个窄条
         */
        head.setClickable(true);
        head.setFocusable(true);
        LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hlp.bottomMargin = Ui.dp(this, 4);
        head.setLayoutParams(hlp);
        head.setMinHeight(Ui.dp(this, 32));
        head.setGravity(Gravity.CENTER_VERTICAL);
        box.addView(head);
        box.setMinimumWidth((int) (getResources().getDisplayMetrics().widthPixels * 0.55f));

        TextView body = Ui.text(this, "", 13f, Ui.DIM, false);
        body.setLineSpacing(Ui.dp(this, 2), 1f);
        body.setTextIsSelectable(true);
        body.setVisibility(View.GONE);
        LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blp.topMargin = Ui.dp(this, 6);
        body.setLayoutParams(blp);
        box.addView(body);

        head.setOnClickListener(v -> {
            boolean open = body.getVisibility() == View.VISIBLE;
            body.setVisibility(open ? View.GONE : View.VISIBLE);
            head.setText(open ? "已思考 ▾" : "已思考 ▴");
            if (!open) {
                scroll.post(() -> {
                    int y = box.getTop() - Ui.dp(this, 60);
                    scroll.smoothScrollTo(0, Math.max(0, y));
                });
            }
        });

        if (turn != null) {
            turn.thinkBox = box;
            turn.thinkHead = head;
            turn.thinkBody = body;
        }
        return box;
    }

    /** 把 turn.reasoning 的最新内容刷进折叠框（流式过程中反复调）。 */
    private void updateThinkBox(Turn turn) {
        if (turn.thinkBody == null) return;
        String text = turn.reasoning.toString();
        if (text.isEmpty()) {
            if (turn.thinkBox != null) turn.thinkBox.setVisibility(View.GONE);
            return;
        }
        if (turn.thinkBox != null) turn.thinkBox.setVisibility(View.VISIBLE);
        turn.thinkBody.setText(text);
        if (turn.thinkBody.getVisibility() != View.VISIBLE) {
            /* 不展开的时候也要让主人知道「它在想」，用字数当进度感 */
            int n = text.length();
            turn.thinkHead.setText("已思考 " + n + " 字 ▾");
        }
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
        if (turn.followCleanup != null) turn.followCleanup.run();
        setBusy(false);
        if (reply != null) {
            try {
                JSONObject keep = new JSONObject().put("role", "assistant").put("content", reply);
                /* 思考链也存档：重开这个会话时折叠框里还能点开看当时怎么想的。
                 * 只存纯文本，不含任何请求字段 —— 下次发给模型的是 content，不带 reasoning。 */
                if (turn.reasoning.length() > 0) {
                    keep.put("reasoning", turn.reasoning.toString());
                }
                turn.session.messages.put(keep);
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
        if (atBottom) scrollToBottomReliably();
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
        box.setBackground(Ui.roundStroke(Ui.ERR_BG, Ui.ERR_LINE, 12, this));

        TextView b = Ui.text(this, text, 15, Ui.ERR_TEXT, false);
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
        /**
         * 【0.9.55 改·思考链不再冒充正文】
         *
         * 老写法把 reasoning 直接喂给 progress，于是思考过程被当成回复画进气泡里 ——
         * 主人看到的是「她在想什么」跟「她说什么」糊成一片，而且思考完正文开始后
         * 前面那段思考就孤零零留在屏幕上，像说了一半的废话。
         *
         * 现在分成两路：
         *  · 正文 → progress（→ 气泡）
         *  · 思考 → turn.reasoning（→ 折叠框，DeepSeek 那种「已思考，点开看」）
         * reasoning 也第一次真正进了存档（见 finishTurn），重开这个会话还看得见。
         */
        while (true) {
            if (line == null || line.isEmpty()) {
                if (data.length() > 0) {
                    if ("[DONE]".equals(data.toString().trim())) break;
                    JSONObject choice = firstChoice(new JSONObject(data.toString()));
                    if (choice != null) {
                        JSONObject delta = choice.optJSONObject("delta");
                        String part = messageText(delta, "content");
                        String thought = messageText(delta, "reasoning_content");
                        if (!thought.isEmpty()) {
                            turn.reasoning.append(thought);
                            turn.reasoningDirty = true;
                        }
                        if (!part.isEmpty()) {
                            content.append(part);
                            progress.accept(content);
                        } else if (content.length() == 0 && turn.reasoningDirty) {
                            /* 还在思考、正文一个字都没有：也要刷一下，让折叠框的字跟着长 */
                            progress.accept(content);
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
        /* 只剩思考、一个字正文都没有的模型（有些中转站如此），把思考当正文兜住，别让主人收到空气泡 */
        if (content.length() == 0 && turn.reasoning.length() > 0) {
            return requireReply(turn.reasoning.toString());
        }
        return requireReply(content.toString());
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
