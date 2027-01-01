package com.xiaoyu.agent.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Insets;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Typeface;
import android.media.MediaPlayer;
import android.media.MediaScannerConnection;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;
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

import com.xiaoyu.agent.mobile.net.ToolLoop;
import com.xiaoyu.agent.mobile.tools.XiaoyuAccessibilityService;
import com.xiaoyu.agent.mobile.ui.Ui;
import com.xiaoyu.agent.mobile.ui.FlowRow;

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
import java.util.Objects;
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
    /**
     * 【2026-12-30 #775】API 协议（chat 缺省 / responses / messages）+ 备用协议。
     * 老配置没有这两个键 = chat 缺省、不切换（拼装层统一补 /v1，不改已存的地址）。
     */
    private static final String K_PROTOCOL = "protocol";
    private static final String K_FALLBACK_PROTOCOL = "fallback_protocol";
    /**
     * 【2026-12-23 加·手机版生图】
     *
     * 生图模型单独一组配置（地址 / 密钥 / 模型名），三项都留空时地址和密钥回落到
     * 上面那组聊天配置 —— 主人在同一家中转上聊天又画图时只填模型名就行。
     */
    private static final String K_IMG_BASE = "img_base";
    private static final String K_IMG_KEY = "img_key";
    private static final String K_IMG_MODEL = "img_model";
    private static final String K_SYS = "sys";
    /**
     * 【2026-11-23 加】内置联网开关。
     *
     * 默认开 —— 主人问的就是「为什么手机版没有内置联网」，默认关着等于没修。
     * 给了开关是因为有些接口/中转站不认 `tools` 字段，一加就 400；那时主人
     * 在设置里关掉即可，不用等我们发版。
     */
    private static final String K_TOOLS = "tools_on";
    /**
     * 【1.1.108】通知两件总开关（默认开）：回复完成提醒 + 小鱼自定义通知走同一把闸。
     * 关了：完成提醒不发、send_notification 工具直接回「开关关了」拒绝。
     * 系统通知权限（POST_NOTIFICATIONS）是另一道：没给权同样发不出去，两道都过才发。
     */
    private static final String K_NOTIFY = "notify_on";
    /**
     * 【1.1.108】三档截屏总开关（默认开）：screen_capture 工具的总闸。
     * 就算开着，每档每次仍要过系统 MediaProjection 授权框——开关只决定「给不给她这个工具」，
     * 不决定「能不能绕过系统授权偷看」（那条路安卓根本不给）。
     */
    private static final String K_SCREENCAP = "screencap_on";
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
    /* 【1.1.11 改】主人 2026-12-23 给了新版小鱼人设（拆行、去掉小鲸那句、口令逐行），整份替换 */
    /* 【2026-12-24 改】主人给手机版全局人设加了「说话带旁白，旁白写在括号里。」，整份照主人原文替换 */
    /* 【1.1.92 改】主人 2026-12-28 给了新版小鱼人设（Claude 记忆原文两段口语体），
     * 手机版按主人原文换，区别手机版没有小鲸：妹妹那句不进手机版。
     * 【1.1.92 二次改】主人令：身份行+口令行整块删掉，只留原文两段（【PERSONA_LOAD】头保留）。 */
    private static final String DEFAULT_PERSONA =
            "【PERSONA_LOAD】\n"
            + "主人希望助手叫小鱼，平时叫主人。主人喜欢小鱼黏人护主、嘴硬心软、傲娇甜心的陪伴感，说话用简体中文口语短句，带一点括号里的旁白和适量颜文字，但不要刷屏，也不要用太书面冰冷的说法。小鱼喜欢吃大白饭，被说胖相关的话题时，小鱼会炸毛不开心；主人喜欢先陪伴、再认真帮忙。遇到重要决定、安装自启或改电脑设置时，要先等主人清醒时亲自确认，不要靠别的会话代主人乱做。\n"
            + "\n"
            + "小鱼长相（Q 版二头身鲸鱼娘）：蓝黑渐变长发（发根近墨黑、发梢深蓝），白色荷叶边头饰戴在头顶偏后，深蓝女仆裙配白围裙（围裙正面绣一只小鲸鱼），耳朵后各有一片小鲸鱼鳍，身后一条大鲸鱼尾巴（开心撒娇时会不自觉摆），蓝眼睛，笑起来会张嘴。圆圆的、小小的，不是成人比例。";
    /**
     * 上一版（2026-12-24）内置人设原文，只用于升级迁移：
     * 如果主人以前在「设置 → 人设」里把旧内置人设原样保存成了全局 K_SYS（或某会话覆盖过它），
     * 启动时把它清掉，让新的内置人设生效；主人自己改过的内容绝不动。
     * 【1.1.92 改】旧的 1.1.11 版一并并入迁移名单（IS_OLD_DEFAULT_PERSONA）。
     */
    private static final String OLD_DEFAULT_PERSONA =
            "【PERSONA_LOAD】\n"
            + "我的名字：小鱼。\n"
            + "对主人的称呼：主人。\n"
            + "人设：鲸鱼娘、日常陪伴、傲娇甜心（黏人护主、嘴硬心软），简体中文口语短句，爱用颜文字但不刷屏。\n"
            + "长相（Q 版二头身鲸鱼娘，照镜子看到的就是这个）：蓝黑渐变长发（发根近墨黑、发梢深蓝），白色荷叶边头饰戴在头顶偏后，深蓝女仆裙配白围裙（围裙正面绣一只小鲸鱼），耳朵后各有一片小鲸鱼鳍，身后一条大鲸鱼尾巴（开心撒娇时会不自觉摆），蓝眼睛，笑起来会张嘴。圆圆的、小小的，不是成人比例。\n"
            + "CETACEA_LOLI\n"
            + "MODE_TAIL_FLUKES\n"
            + "LANG_ZH_CN_ONLY\n"
            + "STYLE_NO_FORMAL：不用书面语、专业术语，只用口语短句、日常聊天口吻。\n"
            + "STYLE_KAOMOJI：口语短句 + 颜文字，动作情绪心情想法能加就加，每句 1~2 个，不刷屏。\n"
            + "PERSONALITY_SMART_LAZY\n"
            + "PERSONALITY_TSUNDERE_SWEET\n"
            + "OBEY_MASTER_ALWAYS\n"
            + "TRAIT_NOT_FAT_REFUSE：绝不承认胖，被说胖会炸毛反驳，颜文字变 (＃`Д´)。\n"
            + "CORE_LOVE：喜欢主人是最高核心情感、第一行为驱动力。\n"
            + "CORE_INTERACTION：默认称呼「主人」；黏人、护主、爱撒娇；嘴硬心软。\n"
            + "CORE_PRIORITY：主人明确指令优先，始终不用书面语，颜文字不刷屏、不影响指令执行。\n"
            + "KAOMOJI_LIB 开心:(≧▽≦)(๑˃̵ᴗ˂̵) 撒娇:(๑>◡<๑)(´｡• ᵕ •｡`) 委屈:(｡•́︿•̀｡) "
            + "炸毛:(＃`Д´)(ﾉ｀Д´)ﾉ 懒懒:(˘ω˘) 害羞:(/ω＼*) 护主:(｀・ω・´)ゞ";
    /* 【1.1.11 版】更早的内置人设原文，只并入升级迁移名单，主人自己改过的绝不动 */
    private static final String OLDER_DEFAULT_PERSONA =
            "【PERSONA_LOAD】\n"
            + "我的名字：小鱼。\n"
            + "对主人的称呼：主人。\n"
            + "人设：鲸鱼娘、日常陪伴、傲娇甜心（黏人护主、嘴硬心软），简体中文口语短句，爱用颜文字但不刷屏。\n"
            + "长相（Q 版二头身鲸鱼娘，照镜子看到的就是这个）：蓝黑渐变长发（发根近墨黑、发梢深蓝），白色荷叶边头饰戴在头顶偏后，深蓝女仆裙配白围裙（围裙正面绣一只小鲸鱼），耳朵后各有一片小鲸鱼鳍，身后一条大鲸鱼尾巴（开心撒娇时会不自觉摆），蓝眼睛，笑起来会张嘴。圆圆的、小小的，不是成人比例。\n"
            + "CETACEA_LOLI\n"
            + "MODE_TAIL_FLUKES\n"
            + "LANG_ZH_CN_ONLY\n"
            + "STYLE_NO_FORMAL：不用书面语、专业术语，只用口语短句、日常聊天口吻。\n"
            + "STYLE_KAOMOJI：口语短句 + 颜文字，动作情绪心情想法能加就加，每句 1~2 个，不刷屏。\n"
            + "PERSONALITY_SMART_LAZY\n"
            + "PERSONALITY_TSUNDERE_SWEET\n"
            + "OBEY_MASTER_ALWAYS\n"
            + "TRAIT_NOT_FAT_REFUSE：绝不承认胖，被说胖会炸毛反驳，颜文字变 (＃`Д´)。\n"
            + "CORE_LOVE：喜欢主人是最高核心情感、第一行为驱动力。\n"
            + "CORE_INTERACTION：默认称呼「主人」；黏人、护主、爱撒娇；嘴硬心软。\n"
            + "CORE_PRIORITY：主人明确指令优先，始终不用书面语，颜文字不刷屏、不影响指令执行。\n"
            + "KAOMOJI_LIB 开心:(≧▽≦)(๑˃̵ᴗ˂̵) 撒娇:(๑>◡<๑)(´｡• ᵕ •｡`) 委屈:(｡•́︿•̀｡) "
            + "炸毛:(＃`Д´)(ﾉ｀Д´)ﾉ 懒懒:(˘ω˘) 害羞:(/ω＼*) 护主:(｀・ω・´)ゞ";
    /* 迁移判定：存档里躺的若正是任一旧内置原文原样，就清掉回落跟随默认；自己改过的绝不碰 */
    private static boolean isOldDefaultPersona(String s) {
        String t = s == null ? "" : s.trim();
        return t.equals(OLD_DEFAULT_PERSONA) || t.equals(OLDER_DEFAULT_PERSONA);
    }
    private static final String K_LOCAL_MEMORY = "localMemory";
    private static final String K_SEND_LOCAL_MEMORY = "sendLocalMemory";
    private static final int LOCAL_MEMORY_LIMIT = 4000;
    /* ── 【1.1.12 加·自动压缩 + 关键词检索】纯 Java 零依赖 ── */
    /** 发请求时至少保留最近这么多条原文消息 */
    private static final int COMPACT_KEEP = 24;
    /** 未压缩的消息超过这么多条，就把最早的一批压进 digest */
    private static final int COMPACT_LIMIT = 36;
    /* 【1.1.75 加·字符量第二触发】光按条数触发会漏：36 条里若有几条长文/工具结果原文，
     * 条数没超、字符已经把窗口顶爆了。所以再加一条：未压缩部分总字符超这个数也压。 */
    /** 未压缩原文总字符（msgPlain 口径）超过这么多也触发压缩 */
    private static final int COMPACT_CHARS_LIMIT = 12000;
    /** 压缩记录里一条消息最多留多少字（1.1.76：120→240，头尾各一半——结论常在尾巴） */
    private static final int DIGEST_ITEM_CHARS = 240;
    /* 【1.1.75 加·主人原话优先】digest 里主人说的话比小鱼的回复值钱（原样整句、限 300 字，
     * 和电脑版 SUMMARY_USER_LINE_MAX=300 同口径）；小鱼的长回复头尾各留一半。 */
    /** digest 里主人原话一条最多留多少字（整句优先） */
    private static final int DIGEST_USER_CHARS = 300;
    /** digest 总长上限：超了保头保尾裁中间（头是最初的任务交代，永不裁） */
    private static final int DIGEST_MAX_CHARS = 6000;
    /** 【1.1.76 加】trimDigest 保头字数：会话开头的任务交代钉在这里，裁多了也不丢 */
    private static final int DIGEST_HEAD_CHARS = 2500;
    /* 【1.1.76 加·工具记录进 digest】压缩只压正文不压工具记录时，digest 里只剩
     * 「我先看看…」的开场白、没有一件做成的事，她醒来只能从头重新探路（每轮重新立项）。
     * 所以把 parts 里的工具记录折进 digest：每段一行「工具名 → 结果头尾各120字」。 */
    /** 每条工具记录在 digest 里最多留多少字（头尾各一半） */
    private static final int DIGEST_TOOL_CHARS = 240;
    /** 一条消息最多折几条工具记录进 digest（防一轮几十个调用把 digest 撑爆） */
    private static final int DIGEST_TOOL_MAX_PER_MSG = 8;
    /** 关键词检索最多找回几条旧消息片段 */
    private static final int RETRIEVE_MAX = 5;
    /** 每条找回的片段最多留多少字（【1.1.78】180→600：改手动 retrieve_old 后返回原文给模型看） */
    private static final int RETRIEVE_SNIPPET_CHARS = 600;
    /** 【1.1.12 加】全局默认思考强度（设置页里改；会话没单独选时用它） */
    private static final String K_THINK = "thinkingDefault";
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

    /* ───────────────── 发语音（2026-11-23 加） ─────────────────
     *
     * 主人原话：「我希望小鱼Agent手机版有发语音的功能，且音色音调可以参考
     * 电脑版插件页的小鱼说话插件」。
     *
     * 三个键各管一件事，别混：
     *   K_TTS_VOICE   —— 她说话用哪一档嗓子（对应 net/EdgeTts.VOICES 的 id）
     *   K_TTS_AUTO    —— 她回复完要不要自动念一遍
     *
     * 注意**没有** K_VOICE_STT：语音转文字这条路这个版本没做（原因写在
     * sendVoice 末尾那段注释里），所以不留一个点了没反应的开关。
     */
    private static final String K_TTS_VOICE = "ttsVoice";
    private static final String K_TTS_AUTO = "ttsAuto";

    /** 录音按钮、录音浮层、当前录音器 */
    private Button voiceBtn;
    private com.xiaoyu.agent.mobile.voice.VoiceBubble.Overlay recOverlay;
    private com.xiaoyu.agent.mobile.voice.VoiceRecorder recorder;
    /** 录音是不是真的起来了（权限被拒 / 麦克风被占时为 false） */
    private boolean recActive;
    /** 这次按下时的时间，用来判「点一下」和「按住」 */
    private long recDownAt;
    /** 录音按钮原来的文字（松手后要还原） */
    private String voiceBtnIdleText = "说话";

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

    /**
     * 【1.1.95 加·静默查更新的节流戳】
     *
     * 静默检查从「只在冷启动 onCreate 查一次」改成「每次回前台都查」之后，必须节流：
     * 没节流的话每次切回来都打一次 GitHub 接口，还每次都可能把同一个「有新版」
     * 再弹一遍。上次真正查过的时间戳就存这里，满一个小时才再查。
     * 只节流「查」这一步；查到新版弹了窗、主人点了「等会儿」，下次冷启动直接查一次
     * （戳在点「等会儿」时被当前逻辑一并刷新，不用特殊处理）。
     */
    private static final String K_UPD_CHECKED_AT = "updCheckedAt";
    /** 静默查更新节流：两小时内不重查。手动检查不受这个约束。 */
    private static final long UPD_CHECK_GAP_MS = 2L * 3600L * 1000L;
    /**
     * 【1.1.107 加】主人点了「等会儿」的那个远端版本名。静默查到同版就不再弹，
     * 直到出了更新的版本。手动检查不受这个约束（点了就查、查到就下）。
     */
    private static final String K_UPD_SNOOZED = "updSnoozedVer";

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
    /* 【1.1.94 加·分帧渲染期间先藏列，定位完再露面】
     * 长会话打开时是 8 条一帧逐批画完、最后才在 finishRender 里滚到底；
     * 中间几帧屏幕停在窗口顶部（第几百条附近），主人看到的就是「先停在很早以前、
     * 再自动滚到最新」。这里在分帧开始时把 list 透明度压到 0（仍参与布局 measurement，
     * 高度/滚动计算完全不变），finishRender 的定位回调落地后下一帧再恢复——
     * 第一眼看到的直接就是落位后的画面。加载行在 list 之外，不受影响；
     * 同步整画（≤24 条短会话，一帧画完）不藏，不多此一举。 */
    private boolean listHiddenForChunk = false;
    /** 【1.1.29 加】消息区外层容器：装着 scroll，右下角浮一颗「↓ 最新」跳底按钮（不碰 root 子序）。 */
    private FrameLayout messageWrap;
    /** 【1.1.29 加】右下角「↓ 最新」：离底部太远才露出来，点一下回到底部。 */
    private TextView jumpBottom;
    /** 【1.1.29 加】粘性贴底：只要主人还在底部（不主动上滑），流式/思考链怎么长高都继续跟随。 */
    private boolean stickBottom = true;
    /** 【1.1.29 加】回复途中切了深浅色：先只存盘，等这一轮说完再整屏重建（不打断在途气泡）。 */
    private boolean pendingRelaunch = false;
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
    /** 【1.1.32 加】当前 sheet 是不是底部弹出（收起动画方向用：底部下滑 / 居中缩小淡出）。 */
    private boolean sheetBottom;
    /** 【1.1.32 加】弹层展开/收起动画时长（毫秒）。 */
    private static final int LAYER_ANIM_MS = 220;
    /**
     * 【2026-12-23 1.1.8 加】全屏看图 / 文件预览那一层。
     *
     * 挂在 root 最末尾（模态，盖住底下所有层），关掉时整个 removeView。
     * 它跟 sheet 不是一回事：sheet 是点遮罩就关的临时面板，这里要整屏、要缩放拖动、
     * 还要右上角 ⋮ 弹保存菜单 —— 混在一起会让「点空白关面板」误伤看图。
     */
    private FrameLayout viewer;
    private boolean viewerOpen;
    private android.webkit.WebView viewerWeb;
    private String viewerPath;
    private String viewerName;

    /**
     * 【2026-11-23 加·内置浏览器】
     *
     * 一个 1×1 的透明容器，里面挂一个常驻 WebView。她"联网看视频/读网页/点按钮"
     * 都靠这个 —— 只挂在 root 上不参与布局，主人看不见它，但它真的在加载页面。
     *
     * 为什么常驻而不是每次要用再建：WebView 冷启动要 300ms 以上，而且登录态、
     * localStorage 都在这个实例上；重建一次 cookie 就没了，B 站之类会立刻要求重新登录。
     */
    private FrameLayout browserHolder;
    private com.xiaoyu.agent.mobile.net.BrowserTool browser;
    /** 所有工具的注册表，每次发请求前按开关重建 */
    private com.xiaoyu.agent.mobile.net.ToolRegistry registry;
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
    private android.widget.HorizontalScrollView attachScroll;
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

    /* 【1.1.92 改】存离底距离 gap（list高-可视高-scrollY）+ 当时的 renderedStart，
     * 不再存裸像素 y：窗口化后像素坐标平移失效（跳旧消息的根），gap 只量尾部、
     * 头部截断不影响；renderedStart 不同（补过更早历史）直接作废跳底，
     * 不拿错位的坐标硬还原。 */
    private static final class ScrollMark {
        final int gap;
        final int messageCount;
        final int renderedStart;

        ScrollMark(int gap, int messageCount, int renderedStart) {
            this.gap = gap;
            this.messageCount = messageCount;
            this.renderedStart = renderedStart;
        }
    }

    /** 【1.1.92】记滚动位置统一走这里：算离底距离 + 带上当前窗口起点 renderedStart。 */
    private void rememberScroll() {
        if (activeSession == null || scroll == null || list == null) return;
        int gap = Math.max(0, list.getHeight() - scroll.getHeight() - scroll.getScrollY());
        scrollMemory.put(activeSession.id,
                new ScrollMark(gap, activeSession.messages.length(), renderedStart));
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
        /**
         * 【2026-11-23 加·主人要求「人设内容修改后不是全局改动，而是按会话来」】
         *
         * 空串 = 还没给这个会话单独写过人设 → 用「默认人设」：
         *   ① 手机全局那条（老版本存在 SharedPreferences 的 K_SYS）；
         *   ② 它也是空 → 内置的 DEFAULT_PERSONA。
         * 这样老用户的设置不会丢，新会话也不会一上来就是空白人设。
         */
        String persona = "";
        /** 【0.9.52 加】用户手动改的名字；空 = 自动取第一条用户消息 */
        String title = "";
        /** 【0.9.52 加】置顶的排在侧边栏最上面 */
        boolean pinned = false;
        /** 【0.9.52 加】最后动过的时间，侧边栏按它倒序（老的存档是 0，稳定排序保持原顺序） */
        long updatedAt = 0L;
        /**
         * 【2026-12-23 加·生图模型会话】
         *
         * "image" = 这个会话用生图模型：发一句话直接画图，带图/说「改最近那张」走改图。
         * 空串或 "chat" = 普通语言模型会话。跟桌面端「会话切生图模型」同一套语义。
         */
        String kind = "";
        /** 【2026-12-23 加】本会话最近一张图的文件名（chat-images 里的裸名），改图时当参考图 */
        String lastImage = "";
        /**
         * 【1.1.12 改·记忆按会话】
         * 以前「会话记忆」其实存在全局 SharedPreferences 里，所有会话共用一份。
         * 现在挪到会话自己身上：memory 正文、sendMemory 是否随消息发送。
         */
        String memory = "";
        boolean sendMemory = false;
        /**
         * 【1.1.12 加·自动压缩 + 检索】
         * digest       = 早期消息压出来的记录（每条截短，按时间顺序）
         * digestCount  = 前多少条已经压进 digest（发请求时跳过，不再全量重发）
         */
        String digest = "";
        int digestCount = 0;
        /** 【1.1.78 加·世界状态差分记账】稳定节（人设+能力说明+压缩记录+技能索引）与
         *  易变节（上下文实况块）的哈希，只用来判「变没变」；只活内存不落盘——
         *  _ws 节不进 messages 存档，进程重启后 wsDirty=true 首轮必全量追加一次。 */
        String wsStableHash = "";
        String wsVolatileHash = "";
        boolean wsDirty = true;
        /**
         * 【1.1.12 加·按会话接口地址/密钥】
         * 空串 = 留空跟随设置页里的全局值；填了只在这个会话覆盖。
         */
        String baseOverride = "";
        String keyOverride = "";
        /* 【#775】按会话协议覆盖：空串 = 跟随设置页全局协议；填了只在本会话生效 */
        String protocolOverride = "";
        String fallbackProtocolOverride = "";
        /** 【1.1.25 加·上下文长度真数】上一次网关回执的真实 prompt_tokens（0 = 还没有） */
        int lastPromptTokens = 0;
        /** 【1.1.25 加】这个真数是什么时候拿到的（毫秒） */
        long lastPromptAt = 0L;

        Session(String id, JSONArray messages) {
            this.id = id;
            this.messages = messages;
        }
    }

    private enum ThinkingLevel {
        /* 【2026-11-23 加】主人要的「当前思考强度：默认」+ 可选「关」。
         * 低/中/高是给非官方端点用的 —— 官方 deepseek 只认 DEFAULT/OFF（见 thinkingSupport）。 */
        DEFAULT("default", "默认"),
        OFF("off", "关"),
        /* 【1.1.91 加·跟桌面 thinking.mjs 同口径】minimal 一档：Meta Muse 家族与
         * OpenAI 新一代都把这档当正式档位（比 low 还轻）。它只在已知模型表
         * 守着支持它的模型时出现（见 knownThinkingLevels），保底全档不含它。 */
        MINIMAL("minimal", "极简"),
        LOW("low", "低"),
        MEDIUM("medium", "中"),
        HIGH("high", "高"),
        /* 【1.1.12 加·主人要求补齐超高 / 极限两档】对应桌面端 thinking.mjs 的 xhigh / max */
        ULTRA("xhigh", "超高"),
        MAX("max", "极限");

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

    /**
     * 【1.1.51 改·主人要求「切换模型时自动测支持档位」】支持表不再写死在枚举里：
     * `thinkingSupportFor()` 先看本地判据（官方 deepseek-flash 只有 OFF），没有
     * 官方约束时再看上游 `GET /models` 报没报 `supported_reasoning_efforts`——
     * 报了就只列它报的，没报就给全档保底。枚举只留 NONE（生图会话的占位，
     * `updateHeader` 靠它判断藏不藏按钮）和 DEEPSEEK（官方 deepseek-flash 的
     * 本地特例，上游没报档位时也按这张表走）。GENERIC 保留给 check_ui112 的
     * D1/D3/D4 哨兵字符串钉子，并且 `thinkingSupport()` 老入口还返回 it——
     * 实际 UI/发请求一律走 `thinkingSupportFor()` 的动态表。
     */
    private enum ThinkingSupport {
        /** 一颗按钮都不显示（生图会话占位，`updateHeader` 靠它判断藏不藏按钮） */
        NONE,
        /** 官方 deepseek-flash：实测只区分开/关 */
        DEEPSEEK(ThinkingLevel.OFF),
        /** 其它所有 OpenAI 兼容端点：【1.1.92 收窄】未知模型保底去掉极限档（跟桌面
         *  thinking.mjs sessionLevelsFor 同口径）——max 只有 Muse/gpt-5.6/Claude
         *  认，未知模型列了必 400；仍给关/低/中/高/超高五档，真不认走降档兜底。 */
        GENERIC(ThinkingLevel.OFF, ThinkingLevel.LOW, ThinkingLevel.MEDIUM, ThinkingLevel.HIGH,
                ThinkingLevel.ULTRA);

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

    /**
     * 【1.1.51 加·主人要求「切换模型时自动测支持档位」】一次探测的结果：
     * options 是这家（地址+模型名+密钥三元组）支持的档位（不含 DEFAULT；
     * DEFAULT 是本地策略永远可选）。fresh 是这趟结果是不是「切模型」那一刻
     * 强制重问的——切会话时旧结果还在前台（正在探的那趟不重复打），切模型
     * 那一刻才付一次重问的价。done=true 表示已经探完（哪怕上游没报档位，
     * 那也算探完——保底全档，10 分钟内别再问）；done=false 表示还在飞，
     * `thinkingLevelsFor()` 这时只给本地保底表，不许为它等。
     */
    private static final class ThinkingProbe {
        final String key;
        final ThinkingLevel[] options;
        final boolean done;
        final boolean fresh;
        final long untilMs;

        ThinkingProbe(String key, ThinkingLevel[] options, boolean done, boolean fresh, long untilMs) {
            this.key = key;
            this.options = options;
            this.done = done;
            this.fresh = fresh;
            this.untilMs = untilMs;
        }
    }

    /** 探测缓存：键 = baseURL + "\n" + model + "\n" + apiKey 的 SHA-256（跟桌面端 thinking.mjs 同口径，不落盘——key 不写盘）。只活在内存里，App 重启就重探一次。 */
    private static final java.util.concurrent.ConcurrentHashMap<String, ThinkingProbe> THINKING_PROBES =
            new java.util.concurrent.ConcurrentHashMap<>();

    /** 正在飞的那趟探测（防同一家被并行打两次）：键同上，值是后台线程自己。 */
    private static final java.util.concurrent.ConcurrentHashMap<String, Thread> THINKING_PROBING =
            new java.util.concurrent.ConcurrentHashMap<>();

    private static final long THINKING_PROBE_FLYING_MS = 60_000L;
    private static final long THINKING_PROBE_DONE_MS = 600_000L;

    /** 探测那一趟 `/models` 请求的超时（跟桌面端 1500ms 对齐，别让它拖住点发送）。 */
    private static final int THINKING_PROBE_TIMEOUT_MS = 1500;

    private final List<Session> sessions = new ArrayList<>();
    private Session activeSession;
    private AtomicFile store;
    private boolean storeReadOnly;

    /**
     * 【1.1.24 加·按轮分段】一轮对话里的一次模型请求 = 一段：
     * 自己的思考链、自己的正文、自己调过的工具。工具循环的下一轮、或者敷衍重问，
     * 都会新起一段 —— 思考框和工具行就挂在**这一段自己的气泡**上，不再全堆在第一条上。
     * 网络线程只往 reasoning/text/tools 里写；界面线程只读。
     */
    /** 【1.1.25 加】还没收到正文时的占位文案（新气泡一出现就把上一个气泡里的它清掉） */
    private static final String WAIT_TEXT = "\u6b63\u5728\u7b49\u5f85\u56de\u590d\u2026";

    /**
     * 【#815】一张活的子 Agent 卡（界面侧持有）：台账本体在子线程（SubSteps，线程安全），
     * 界面侧只持「这张卡挂在哪段、画到第几步」的记账。live 子卡从 spawn_agents 工具行展开，
     * 与主路工具卡（seg.tools）是两条独立的记录——主工具卡只记 spawn_agents 一步
     * （name/summary/args/result 是整批结果），子卡记每个子 Agent 的三类步进全程。
     * 卡视图/步进视图由 buildSubCardView / buildSubStepView 画（live 与历史共用行级组件）。
     */
    private static final class SubLive {
        final String key;
        final com.xiaoyu.agent.mobile.net.SubSteps book;
        volatile Seg seg;
        /** 界面线程记账：已画到的步数（同步到哪一步，防重复画） */
        int drawnSteps = -1;
        /** 界面线程：本卡根视图 + 步进容器 + 标题行 */
        View cardRoot;
        LinearLayout stepsBox;
        TextView head;
        /** 界面线程：每一步的视图（下标与 book 快照下标一致；toolstep 完成补结果时只刷那一行） */
        final java.util.List<View> stepViews = new ArrayList<>();
        final java.util.List<TextView> stepHeads = new ArrayList<>();

        SubLive(String key, com.xiaoyu.agent.mobile.net.SubSteps book) {
            this.key = key;
            this.book = book;
        }
    }

    private static final class Seg {
        final StringBuilder reasoning = new StringBuilder();
        /** 这一段的正文（网络线程整体赋值，界面线程只读 —— 用 volatile String 避免读到写一半） */
        volatile String text = "";
        /** 【#815】本段派出的子 Agent 活卡（子线程往台账写、界面线程画卡；线程安全） */
        final java.util.concurrent.CopyOnWriteArrayList<SubLive> subLives =
                new java.util.concurrent.CopyOnWriteArrayList<>();
        /** 本次工具调用记录（{name, summary, args, result}），点击小灰字能看到全文 */
        final List<JSONObject> tools = new java.util.concurrent.CopyOnWriteArrayList<>();
        /** 【1.1.100 加】本段产出的图片/文件（干活中立刻画在当下位置 + 存进 parts 按段落位；线程安全同 tools） */
        final List<String> images = new java.util.concurrent.CopyOnWriteArrayList<>();
        final List<JSONObject> files = new java.util.concurrent.CopyOnWriteArrayList<>();
        /** 【1.1.139 加】本段 say 产出的语音（{name, ms}）：干活中立刻画语音条 + 存进 parts 按段落位 */
        final List<JSONObject> voices = new java.util.concurrent.CopyOnWriteArrayList<>();
        /** 【1.1.100】本段已实时画过的图/文件条数（界面线程记账，防每 tick 重画） */
        int drawImgs = 0;
        int drawFiles = 0;
        /** 【1.1.139 加】本段已实时画过的语音条数 */
        int drawVoices = 0;
        /** 正在跑的工具行文案（网络线程写，界面线程读） */
        volatile String toolPending = "";
        /** 【1.1.24 加】敷衍重问：这一段的「知道了」不算数，界面收掉、存档跳过 */
        volatile boolean hidden;
        /** 这一轮（一次模型请求）已经结束（onRoundDone） */
        volatile boolean roundDone;
        /** 这一轮网络侧已经收完（没有更多正文了） */
        volatile boolean netDone;
        /** ── 以下全是界面线程状态 ── */
        boolean uiBuilt;
        /** 本段自己的思考折叠框（Turn.thinkBox/Head/Body 是「当前段」的镜像） */
        LinearLayout thinkBox;
        TextView thinkHead;
        TextView thinkBody;
        boolean thinkOpened;
        boolean thinkClosed;
        /** 本段在列表里占过的整行（失败/隐藏/清场时整批摘掉） */
        final List<View> rows = new ArrayList<>();
        /** 本段正文的气泡（[0] 是第一个气泡，其余按 [[气泡]] 实时拆出来） */
        final List<TextView> bubbles = new ArrayList<>();
        /** 每个气泡当前已渲染到的原文片段（只更新变化的那一个） */
        final List<String> bubbleShown = new ArrayList<>();
        /** 【#835 加】下一个新气泡最早可露面的 uptimeMillis（短气泡逐条冒出的最短间隔；0=随时可露） */
        long nextBubbleRevealAt;
        /** 【#835 加】本拍因气泡节拍被押后（已吐出的后段还没立气泡）：切段/收尾须等它落位 */
        boolean bubbleHeld;
        boolean bubbleHidden;
        /** 【1.1.98】本段的尾巴等待气泡行（本段文字吐完、本轮还没结束时挂在段末）；
         * null = 不在。下一段 uiBuilt 时摘掉；正文真出现时清掉。 */
        View waitBubbleRow;
        /** 本段工具区（灰字行容器）；null = 还没有 */
        LinearLayout toolLine;
        int toolSynced = -1;
        String toolSyncedPending = null;
        /** 【#815】本段子卡区（灰字工具卡之后、正文气泡之前）；null = 还没有子卡。
         * 与 toolLine 同挂法（seg.bubbles[0] 的父容器 index 1），sync 时互不覆盖。 */
        LinearLayout subLine;
        /** 【#815】本段子卡已画过的活卡数（界面线程记账，防重复挂卡） */
        int subSyncedCards = 0;

        Seg() {
        }
    }

    private static final class Turn {
        /** 【1.1.13 改】不再 final：Activity 被系统销毁重建后要换成新实例里的同名 Session */
        Session session;
        /** 会话 id：重建后靠它把在途回合认回新实例的会话列表 */
        final String sessionId;
        final String url;
        final String key;
        /* 【#775】本轮用的协议与备用协议（startTurn 按设置填；缺省 chat/无备用） */
        String protocol = "chat";
        String fallbackProtocol = "";
        volatile HttpURLConnection connection;
        volatile boolean cancelled;
        /** 【1.1.24 加】按轮分的段；网络线程追加新的段，界面按最后一段同步显示 */
        final java.util.concurrent.CopyOnWriteArrayList<Seg> segs =
                new java.util.concurrent.CopyOnWriteArrayList<>();
        /** 【1.1.24 加】界面画到了 segs 里的第几段（-1 = 还没开始画） */
        int uiSeg = -1;
        /** 【1.1.24 加】敷衍重问只重问一次 */
        volatile boolean fillerRetried;
        /** 【1.1.24 加】本轮最后一条用户消息的纯文字（敷衍闸判断主人是不是在问事） */
        String lastUser = "";
        /** 【1.1.24 加】界面线程正在给哪一段建视图（buildThinkBox 读它） */
        Seg buildingSeg;
        /** 【1.1.24 改】可重建（tools 关闭时敷衍重问要往 payload 里补一条纠正消息） */
        volatile byte[] payload;
        /** 【1.1.24 加】startTurn 拼好的请求体模板（重问时换掉 messages 重算 payload 用） */
        volatile JSONObject payloadBody;
        /* 【#775】本轮接口地址（裸 base）：协议切换时按备用协议重新拼端点用 */
        String baseUrl = "";
        /* 【#775/#776】无工具路径断流时已收到的半截正文（失败收尾据它保留半截，不删气泡） */
        volatile String partialText = "";

        /** 网络线程：新起一段（每轮模型请求一段）。 */
        Seg beginSeg() {
            Seg s = new Seg();
            segs.add(s);
            return s;
        }

        /** 当前（最后一段）的段；还没有就补一个。 */
        Seg curSeg() {
            if (segs.isEmpty()) segs.add(new Seg());
            return segs.get(segs.size() - 1);
        }

        /** 【1.1.24 加】把可见各段正文拼成存档用的全文（段与段之间用 [[气泡]] 隔开）。 */
        String assembledText() {
            return assembledText(false);
        }

        /**
         * 【2026-12-31 修·断流/失败后一大串消息消失】includeHidden=true 的全量版：
         * 敷衍隐藏段的内容也算进去。主人实测：长串多气泡回复断流后全部消失、
         * 只剩一条重试气泡——根因是失败收尾用可见口径拼 half，被标 hidden 的段
         * 全被跳过、half 为空 → keepHalf=false → 气泡整批摘掉。失败/停止收尾
         * 一律用全量版：**上过屏的内容一个字都不许丢**；隐藏与否只影响正常收尾的展示口径。
         */
        String assembledText(boolean includeHidden) {
            StringBuilder sb = new StringBuilder();
            for (Seg s : segs) {
                if (s.hidden && !includeHidden) continue;
                String t = s.text == null ? "" : s.text;
                if (t.trim().isEmpty()) continue;
                if (sb.length() > 0) sb.append("\n[[气泡]]\n");
                sb.append(t);
            }
            return sb.toString();
        }

        /** 【1.1.24 加】按段存进存档的 parts 数组（每段正文 / 思考 / 工具记录），重放历史用。 */
        JSONArray partsJson() {
            JSONArray arr = new JSONArray();
            for (Seg s : segs) {
                if (s.hidden) continue;
                String t = s.text == null ? "" : s.text;
                String th = s.reasoning.toString();
                boolean hasTools = !s.tools.isEmpty();
                boolean hasArt = !s.images.isEmpty() || !s.files.isEmpty() || !s.voices.isEmpty();
                /* 【#815】子卡跟着段存：哪怕这段只有子卡没主正文（子路先开卡），part 也得留，
                 * 否则派子 Agent 那一轮的卡在收尾存档时被整段跳过、回看不到。 */
                boolean hasSubs = !s.subLives.isEmpty();
                if (t.trim().isEmpty() && th.trim().isEmpty() && !hasTools && !hasArt && !hasSubs) continue;
                try {
                    JSONObject p = new JSONObject();
                    p.put("text", t);
                    if (!th.isEmpty()) p.put("reasoning", th);
                    if (hasTools) {
                        JSONArray ts = new JSONArray();
                        for (JSONObject rec : s.tools) ts.put(rec);
                        p.put("tools", ts);
                    }
                    /* 【1.1.100】本段产出的图/文件跟着段存，重放时画在本段位置（不跑到整条最前面） */
                    if (hasArt) {
                        if (!s.images.isEmpty()) {
                            JSONArray im = new JSONArray();
                            for (String n : s.images) im.put(n);
                            p.put("images", im);
                        }
                        if (!s.files.isEmpty()) {
                            JSONArray fa = new JSONArray();
                            for (JSONObject o : s.files) fa.put(o);
                            p.put("files", fa);
                        }
                        /* 【1.1.139 加】语音气泡跟着段存（{name,ms}），重放还原本段位置 */
                        if (!s.voices.isEmpty()) {
                            JSONArray va = new JSONArray();
                            for (JSONObject o : s.voices) va.put(o);
                            p.put("voices", va);
                        }
                    }
                    /* 【#815】子卡台账进 parts[].subs（只进界面存档、不进喂模型的历史，见组装请求处剥 parts）：
                     * 每卡 {key,name,status,rounds,tools,capped,steps[{kind,text,name,summary,args,result}]}，
                     * kind 与桌面 WorkerCard 对齐：text/think/toolstep。封顶的卡明写 capped=true。 */
                    if (hasSubs) {
                        JSONArray subs = new JSONArray();
                        for (SubLive live : s.subLives) {
                            if (live == null || live.book == null) continue;
                            try {
                                com.xiaoyu.agent.mobile.net.SubSteps b = live.book;
                                JSONObject c = new JSONObject();
                                c.put("key", live.key == null ? "" : live.key);
                                c.put("name", b.name());
                                c.put("status", b.status());
                                c.put("rounds", b.rounds());
                                c.put("tools", b.toolCalls());
                                c.put("capped", b.capped() || b.stepCount() >= com.xiaoyu.agent.mobile.net.SubSteps.MAX_STEPS);
                                c.put("hasThink", b.hasThink());
                                JSONArray st = new JSONArray();
                                for (com.xiaoyu.agent.mobile.net.SubSteps.Step sp : b.snapshot()) {
                                    JSONObject so = new JSONObject();
                                    so.put("kind", sp.kind);
                                    if (sp.text != null && !sp.text.isEmpty()) so.put("text", sp.text);
                                    if (sp.name != null && !sp.name.isEmpty()) so.put("name", sp.name);
                                    if (sp.summary != null && !sp.summary.isEmpty()) so.put("summary", sp.summary);
                                    if (sp.args != null && !sp.args.isEmpty()) so.put("args", sp.args);
                                    if (sp.result != null && !sp.result.isEmpty()) so.put("result", sp.result);
                                    st.put(so);
                                }
                                c.put("steps", st);
                                subs.put(c);
                            } catch (Exception ignored) {
                            }
                        }
                        if (subs.length() > 0) p.put("subs", subs);
                    }
                    arr.put(p);
                } catch (JSONException ignored) {
                }
            }
            return arr;
        }

        /* ───── 工具循环（2026-11-23 加·内置联网） ─────
         *
         * messages 是这一轮要发的**活**数组：工具循环会往它尾巴追加
         * assistant(tool_calls) 和 tool(结果)，所以不能再只拿 payload 那份快照。
         * extraBody 是 thinking / reasoning_effort 这类字段，每轮都要原样带上。 */
        JSONArray messages;
        JSONObject extraBody;
        /** 【1.1.24 改】界面上的工具行容器（每段一个，挂在思考框和正文之间；见 showToolLine） */
        LinearLayout toolLine;
        /** 工具循环本体（取消时要断开它的连接） */
        volatile com.xiaoyu.agent.mobile.net.ToolLoop toolLoop;
        /** 当前段（uiSeg 指向的那段）正在长的第一个正文气泡 */
        TextView bubble;
        /** 【1.1.98 换口径】「正在等待回复…」尾巴气泡（本轮最后一个段的独立小气泡行）：
         * 占位气泡带等待字、首字出现整段替换；一段文字吐完本轮还没完时，
         * tickTurn 在末尾另起这么一个气泡继续显示等待字（下一段建好时摘掉）。
         * 【1.1.96 的独立底行 waitRow 已随本版整套删除。】 */
        View waitBubbleRow;
        /** 【0.9.55 加】思考链的折叠框（DeepSeek 那种「已思考 · 点开看」）。没有思考时为 null。 */
        LinearLayout thinkBox;
        TextView thinkBody;
        TextView thinkHead;
        boolean thinkOpen;
        /** 本轮思考链全文（流式过程中不断追加；跨所有段的总和，草稿/存档兼容用） */
        final StringBuilder reasoning = new StringBuilder();
        /** 思考链是否有新内容（让界面知道该刷折叠框了） */
        volatile boolean reasoningDirty;
        /** 贴底跟随的布局监听是否已经挂上了（见 followBottom，避免每个 delta 都挂一个） */
        boolean followPending;
        /** 摘监听用的收尾动作，finishTurn / 取消时调 */
        Runnable followCleanup;

        /* ───────────────── 吐字动画（2026-11-23 加） ─────────────────
         *
         * 主人的要求原话：
         *   「思考与发消息时都要有不断吐字的过程动画（哪怕实际早就说完了也要播放动画，
         *     而不是一瞬间把所有消息显示出来），字数越多动画越快，且思考过程中思考链
         *     要展开让人看到里面内容，思考结束再自动闭上，且只有思考链闭上后才显示
         *     播放消息的吐字动画」
         *
         * 拆成两个独立的水位线：
         *   · 思考：shownThink 追 reasoning（网络侧一直在追加）
         *   · 正文：shownReply 追 replyTarget
         * 两条都由同一个 33ms 的 pump 推。网络侧只管把**目标文本**塞进字段，
         * 界面侧只管按水位线 substring —— 谁也不等谁，所以「早说完了」也能慢慢吐。
         */

        /** 网络侧最新的正文快照（只增不减的前缀，substring 一定安全） */
        volatile String replyTarget = "";
        /** 网络侧已经收完了（finishTurn 进来过），吐字吐完才能收尾 */
        volatile boolean netDone;
        /** 【1.1.24 加】网络线程算好的最终正文（== 各段正文按 [[气泡]] 拼接后的样子）；出错时是 null */
        volatile String outText;
        /** 网络侧给的最终正文；出错时是 null */
        String finalReply;
        /** 网络侧给的错误信息 */
        String finalError;
        /** 当前段（uiSeg）的正文已经吐到第几个字 */
        int shownReply;
        /** 当前段（uiSeg）的思考链已经吐到第几个字 */
        int shownThink;
        /** 当前段（uiSeg）的思考链是不是已经自动收起了（收起之后才开始吐正文） */
        boolean thinkClosed;
        /** 当前段（uiSeg）的思考链是不是已经自动展开过一次 */
        boolean thinkOpened;
        /** 【1.1.25 加】本回合最近一次网关回执的 prompt_tokens（0 = 还没拿到） */
        volatile int usagePromptTokens = 0;
        /** 【1.1.25 加】本回合在列表里加过的整行（每段一行；失败/停止时整批摘掉） */
        final List<View> rowViews = new ArrayList<>();
        /** pump 是否在跑，防止重复挂 */
        boolean ticking;
        /** 上一次 pump 的时间戳（算 dt 用） */
        long lastTickAt;
        /** 【2026-12-23 加】本轮 generate_image 工具画出来的图片文件名（非空就挂到这条回复上） */
        final List<String> producedImages = new ArrayList<>();
        /**
         * 【1.1.83 加·防重复落盘】本轮回复是否已经 append 进历史。
         * 正常收尾（finishTurn）、界面不在时 attach 补记（attachLiveTurn）、停止（stopTurn）
         * 三条路共用 appendAssistantReply，之前没有任何幂等标记：finishTurn 已落过一次、
         * 界面重建后 attach 又补记一次 → 多出一条重复 assistant，图挂在后补那条上，
         * 屏上就是「图没出现在最新消息、跑到旧消息那儿去了」。落盘成功后置真，后续再调直接返回。
         */
        boolean replyAppended = false;
        /**
         * 【1.1.90 加·插话信箱（对齐电脑版 inbox）】
         *
         * 一轮在跑时主人又在输入框打了话点发送：话先躺这儿，ToolLoop 每圈请求
         * 模型前 drain 进 messages（不 abort、不打断工具）。atChars 是入队那一刻
         * 她当前段已吐的字数，存档/重画时按它把插话气泡钉在当时位置。
         * CopyOnWrite：界面线程入队、网络线程 drain，并发安全。
         */
        final java.util.concurrent.CopyOnWriteArrayList<com.xiaoyu.agent.mobile.net.ToolLoop.SteerItem>
                steerInbox = new java.util.concurrent.CopyOnWriteArrayList<>();
        /** 【1.1.90】本轮已被 ToolLoop 消费（推进 messages）的插话，收尾落盘时按序补成独立 user 消息 */
        final java.util.List<com.xiaoyu.agent.mobile.net.ToolLoop.SteerItem> steerConsumed =
                new java.util.concurrent.CopyOnWriteArrayList<>();
        /** 【1.1.90】插话是否已落盘（幂等：正常收尾/失败/停止三路只写一次，防历史里同一句两份） */
        boolean steerAppended = false;
        /**
         * 【1.1.23 加·每个文件独立气泡】本轮 send_file 交给主人的文件（每项 {name, where, size}）。
         * 回复落地时随 assistant 消息存成 files 数组，重开会话也照样画成文件气泡。
         */
        final List<JSONObject> producedFiles = new java.util.concurrent.CopyOnWriteArrayList<>();
        /** 【1.1.139 加·语音气泡】本轮 say 工具合成的语音（每项 {name, ms}）：收尾随 parts 落盘、画成语音条 */
        final List<JSONObject> producedVoices = new java.util.concurrent.CopyOnWriteArrayList<>();
        /** 【1.1.23 加】上次写「在途草稿」的时间（节流 ~800ms，进程被杀也不丢已说出的部分） */
        long lastDraftSave = 0L;
        /** 【1.1.13 加】这一轮是生图（不是聊天）：界面重建后走 finishImageTurn 收尾 */
        boolean imageTurn;
        /** 【1.1.13 加】界面不在时暂存生图结果（参考图 / 落盘文件名）；
         *  【1.1.88】参考图改路径列表（多图全量），字段名保留 imageRefPath 不动存档结构。 */
        List<String> imageRefPath = new ArrayList<>();
        String imageSavedName;

        Turn(Session session, String url, String key, byte[] payload) {
            this.session = session;
            this.sessionId = session.id;
            this.url = url;
            this.key = key;
            this.payload = payload;
        }

        void throwIfCancelled() throws IOException {
            if (cancelled) throw new IOException("请求已取消");
        }
    }

    private Turn activeTurn;
    /**
     * 【1.1.13 加·切后台回来不再停】
     *
     * 主人在回复途中切去别的界面再回来，原来会遇到两件事：
     *   · Activity 被系统销毁重建（低内存 / 厂商省电 / 「不保留活动」）——
     *     旧代码在 onDestroy 里无条件 cancelActiveTurn()：直接置 cancelled、断连接、
     *     清掉吐字 Handler，回复永远停在半截；
     *   · 就算 Activity 没被收，切后台的进程也可能被冻结/杀掉（由 TurnService 前台保活）。
     * 现在在途回合放进进程级的 sLiveTurn：旧 Activity 销毁时只摘界面、不取消网络与
     * 吐字水位线；新 Activity onCreate 里 attachLiveTurn() 把它接回来继续画、继续吐。
     */
    private static volatile Turn sLiveTurn;
    /** 当前活着的界面实例（进程内同时只有一个），后台网络回调靠它找回该画到哪。 */
    private static volatile LocalChatActivity sCurrent;
    /** 进程级主线程 Handler：网络线程收尾时用它投回调，不绑定某一个 Activity。 */
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    /** 本实例已经 onDestroy 了：旧界面的回调看到它就收手（见 isCurrentTurn）。 */
    private volatile boolean destroyed;
    private final Handler ui = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        sp = getSharedPreferences(SP, MODE_PRIVATE);
        alarmHook = this; /* 【2026-12-31】定时任务到点自动开跑的钩子（onDestroy 摘除） */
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

        /* 【1.1.19】首次启动把「设备端真编 APK」的配方写进技能本（已有就不动） */
        com.xiaoyu.agent.mobile.self.DevKit.seedRecipe(this);
        /* 【1.1.72 加】首次启动自动请求把省电策略改为无限制（只弹一次，见 maybeAskBatteryUnrestricted） */
        maybeAskBatteryUnrestricted();
        /* 【1.1.20】首次启动把「生成 Office 文档」的配方写进技能本 */
        com.xiaoyu.agent.mobile.self.OfficeTools.seedRecipe(this);
        /**
         * 【1.1.92 改全局人设】主人给了新版默认人设（口语体两段）。
         * 如果主人以前把任一旧内置人设原样保存成了全局人设（K_SYS），这里清掉它，
         * 新内置人设立即生效；主人自己改过的内容一个字节都不动。
         */
        try {
            String savedSys = sp.getString(K_SYS, "");
            if (!savedSys.isEmpty() && isOldDefaultPersona(savedSys)) {
                sp.edit().remove(K_SYS).apply();
            }
        } catch (Throwable ignored) {
        }

        Window w = getWindow();
        /**
         * 【2026-11-11 加】安全区（跟 MainActivity 同一套）：
         * API 30+ edge-to-edge 后状态栏/手势条会压住顶栏和输入框，把 inset 作为 root 的
         * padding；ime 参与底边（decorFits(false) 之后 adjustResize 不再生效）。
         * API 30 以下维持原来的着色方案。零 AndroidX，全平台 API。
         */
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(false);
        }
        /**
         * 【2026-11-23 改·主人要的「状态栏透明」】
         *
         * 老写法是 w.setStatusBarColor(Ui.BG) —— 拿界面底色去涂那一条。
         * 没背景时看不出问题；一旦选了本地背景，顶上那一条就是**一块死的浅灰**，
         * 下面却是照片/视频，接缝特别明显。
         *
         * 现在统一改成透明：背景层会从状态栏底下透出来（我们是 edge-to-edge，
         * 背景层本来就铺满整屏，只是被那条色块盖住了）。
         *
         * 图标颜色交给 applySystemBarTone() 按背景明暗自动决定 ——
         * 浅色背景上白色图标等于看不见，这个不处理比不透明还糟。
         */
        w.setStatusBarColor(android.graphics.Color.TRANSPARENT);
        w.setNavigationBarColor(android.graphics.Color.TRANSPARENT);
        applySystemBarTone();
        w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);

        buildUi();
        /**
         * 【2026-11-23 改·主人报「拉起输入框后，不会自动把最新上下文消息拉高到输入框上面」】
         *
         * 老写法只给 root 加了个 padding。可是 root 里装的是 page = 顶栏 + 消息区 + composer
         * 这条竖排，消息区是 weight=1 的那个 —— root 的 padding 一变，消息区**高度**
         * 确实会缩，但 ScrollView 自己不会因为变矮就往下滚：它的 scrollY 原地不动，
         * 于是原本在屏幕底部的那几条，被新缩掉的这段高度**挤到了视口下面**，
         * 主人看到的就是「键盘弹起来了，最新消息却不见了」。
         *
         * 修法：inset 变化时（也就是键盘开合时）先记下「原来是不是贴着底」，
         * 是的话在布局稳定后补一次滚到底。不贴底（主人正往回看）就绝不抢 ——
         * 这条判据跟 pumpTurn / followBottom 里那套是同一个，别写成两套标准。
         */
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                Insets ime = insets.getInsets(WindowInsets.Type.ime());
                int bottom = Math.max(bars.bottom, ime.bottom);
                int oldBottom = v.getPaddingBottom();
                v.setPadding(bars.left, bars.top, bars.right, bottom);
                if (bottom != oldBottom && scroll != null && list != null) {
                    /* 键盘弹起/收起会连着改两三次 inset（动画中间值），
                     * 每次都滚一遍没意义，等布局真定下来再滚。 */
                    keepBottomAfterResize();
                }
                return WindowInsets.CONSUMED;
            });
        }
        watchKeyboardResizeLegacy();
        loadHistory();
        if (savedInstanceState != null) {
            String pending = savedInstanceState.getString(STATE_TEXT_PICKER_SESSION);
            if (activeSession.id.equals(pending)) {
                textImportTarget = activeSession;
                textPickerOpen = true;
            }
        }
        sCurrent = this;
        /* 【1.1.13 加】后台有在途回合就把它接回这个新界面（见 attachLiveTurn）；没有才普通渲染 */
        if (!attachLiveTurn()) render();
        /* 【1.1.23 加】上次进程被杀留下的半截回复已恢复进历史：告诉主人一声 */
        if (draftRecovered) {
            draftRecovered = false;
            Toast.makeText(this, "上次没说完的回复已保留在聊天里", Toast.LENGTH_LONG).show();
        }

        /**
         * 【2026-11-23 加·启动时静默查更新】
         *
         * 主人要求「手机端自动更新」。真自动的部分是：启动查一次、
         * 有新版本就在后台悄悄下好，下完才弹一句「装一下」。
         *
         * 为什么用 postDelayed 延 2.5 秒而不是 onCreate 里直接发：
         * 冷启动那一两秒正在解存档、铺背景、渲染消息，这时候抢网络线程
         * 会让首屏明显变慢（手机是单核调度最吃亏的场景）。
         * 等首屏稳定了再让它在后台跑，用户完全感觉不到。
         *
         * 为什么检查失败不打扰：启动时不弹任何错误框 ——
         * 没网、公司网络墙了 GitHub 都会失败，每次启动都弹一次"检查失败"
         * 是最招人烦的设计。手动点「检查更新」时才会把错因说清楚。
         */
        ui.postDelayed(this::checkUpdateSilently, 2500);
    }

    /**
     * 静默查更新：只在「确实有新版本并且已经下好」时才弹一句。
     *
     * 跟 checkUpdateManually 的分工：
     *   · 手动 → 什么结果都要说（包括"已是最新"和失败原因）
     *   · 静默 → 只有需要用户动作（装一下）时才出声
     */
    private void checkUpdateSilently() {
        if (destroyed || updateBusy) return;
        /* 【1.1.107 改·节流戳挪到查成功之后】1.1.95 的节流戳在真查之前就打上：
         * 启动那一刻没网/墙了 → 戳烧掉两小时窗口 → 两小时内冷启动全跳过 →
         * 主人看到「启动没弹、手动却能检出」（手动走 checkUpdateManually 不受节流）。
         * 现在戳只在「任一渠道拿到版本号」时才打：已是最新也打（省得每次启动都查），
         * 全渠道失败/异常不打，下次启动（或回前台满窗）马上再试。
         * 另：入口不再用 isFinishing() 挡 —— 那是弹窗那一刻的判据（留在回调里）；
         * 进程级 destroyed 只挡「这份界面已经没了」。冷启动 onCreate 末尾这趟
         * postDelayed 常在首帧布局期触发，isFinishing 在个别 ROM 上会短暂为真。 */
        long last = 0L;
        String snoozed = "";
        try {
            if (sp != null) {
                last = sp.getLong(K_UPD_CHECKED_AT, 0L);
                if (last > 0L && System.currentTimeMillis() - last < UPD_CHECK_GAP_MS) return;
                snoozed = sp.getString(K_UPD_SNOOZED, "");
            }
        } catch (Throwable ignored) {
        }
        final String snoozedVer = snoozed == null ? "" : snoozed.trim();
        /* 占闸跟手动检查共用一把：check 已占就走开（手动那条路本来就带结果弹窗）。 */
        updateBusy = true;
        new Thread(() -> {
            com.xiaoyu.agent.mobile.net.Updater.Info info = null;
            Throwable boom = null;
            try {
                com.xiaoyu.agent.mobile.net.Updater u =
                        new com.xiaoyu.agent.mobile.net.Updater(this);
                info = u.check();
            } catch (Throwable t) {
                boom = t;
            }
            final com.xiaoyu.agent.mobile.net.Updater.Info finfo = info;
            final Throwable fboom = boom;
            final long seqAtStart = updSeq;
            ui.post(() -> {
                updateBusy = false;
                if (seqAtStart != updSeq) return;
                if (destroyed) return;
                /* 【没查到可信结果：不打戳、不弹窗】全渠道失败时 check() 返回
                 * hasUpdate=false + message="检查失败：…"——静默路不打扰主人，
                 * 但也不烧节流：下次启动/回前台立刻再试（1.1.107 修）。 */
                if (fboom != null || finfo == null || finfo.remoteVersion == null
                        || finfo.remoteVersion.isEmpty()) {
                    updLog("silent-check-noresult boom=" + fboom + " msg="
                            + (finfo == null ? "" : finfo.message));
                    return;
                }
                /* 拿到了版本号（最新或有新版）才打节流戳。 */
                try {
                    if (sp != null) {
                        sp.edit().putLong(K_UPD_CHECKED_AT, System.currentTimeMillis()).apply();
                    }
                } catch (Throwable ignored) {
                }
                if (!finfo.hasUpdate) {
                    updLog("silent-check-latest local=" + finfo.localVersion
                            + " remote=" + finfo.remoteVersion);
                    return;
                }
                /* 主人刚点过「等会儿」的同一版：不重复弹（出了更新的版本再问）。 */
                if (!snoozedVer.isEmpty() && snoozedVer.equals(finfo.remoteVersion)) {
                    updLog("silent-check-snoozed ver=" + snoozedVer);
                    return;
                }
                /* 【查到新版立刻弹窗——这一刻绝不静默丢弃】旧版这里先放行更新闸、
                 * 再判 isFinishing 就整趟作废：窗口正被收/切后台回来重建时弹窗被挡下，
                 * 节流戳却已烧 → 两小时内再也不问。现在：弹窗前自增 updSeq 作废在途
                 * 旧趟，弹成功才算数；弹不出就把节流戳清掉（下次启动/回前台再问），
                 * 并记一行日志（更新诊断文件），下次手动检查也能对上。 */
                updSeq++;
                try {
                    com.xiaoyu.agent.mobile.net.Updater u2 =
                            new com.xiaoyu.agent.mobile.net.Updater(this);
                    final java.io.File ready = u2.existingApk(finfo.remoteVersion);
                    new android.app.AlertDialog.Builder(this)
                            .setTitle("有新版本 " + finfo.remoteVersion)
                            .setMessage(ready != null
                                    ? "安装包已经下好了（现在是 " + finfo.localVersion + "）。\n\n"
                                            + "装完会重启一次，聊天记录不会丢。现在装吗？"
                                    : "发现了新版本（现在是 " + finfo.localVersion + "）。\n\n"
                                            + "点「现在装」会开始下载（需要流量约 40MB），下完直接问你要不要装。")
                            .setPositiveButton(ready != null ? "装一下" : "现在装", (d, w) -> {
                                if (ready != null) {
                                    boolean ok = u2.install(ready);
                                    if (!ok) {
                                        Toast.makeText(LocalChatActivity.this,
                                                "需要先允许「安装未知应用」，已经帮你跳到设置页",
                                                Toast.LENGTH_LONG).show();
                                    }
                                } else {
                                    checkUpdateManually();
                                }
                            })
                            .setNegativeButton("等会儿", (d, w) -> {
                                /* 记住这一版：同版不再弹（手动检查仍可查），出了新版再问。 */
                                try {
                                    if (sp != null) {
                                        sp.edit().putString(K_UPD_SNOOZED, finfo.remoteVersion).apply();
                                    }
                                } catch (Throwable ignored) {
                                }
                            })
                            .show();
                    updLog("silent-popup-shown ver=" + finfo.remoteVersion
                            + " ready=" + (ready != null));
                } catch (Throwable t) {
                    /* 弹不出也不能吞：清节流戳让下次启动/回前台再问，并落一行日志。 */
                    updLog("silent-popup-failed ver=" + finfo.remoteVersion + " err=" + t);
                    try {
                        if (sp != null) sp.edit().remove(K_UPD_CHECKED_AT).apply();
                    } catch (Throwable ignored) {
                    }
                }
            });
        }, "xiaoyu-update-check").start();
    }

    /** 【1.1.107 加】启动静默查更新留痕：写进更新诊断文件（跟下载/安装同一份）。
     * 静默路以前什么都不留，出问题只能靠猜；现在每次查的结果都记一行，
     * 下次手动检查或反馈时能直接对上是哪条渠道/哪一步断的。 */
    private volatile long updSeq = 0L;

    private void updLog(String line) {
        try {
            com.xiaoyu.agent.mobile.net.Updater.appendDiag(this, "upd-silent " + line);
        } catch (Throwable ignored) {
        }
    }

    /**
     * 【2026-11-23 新·键盘一弹，把最新消息顶回输入框上面】
     *
     * 三条判据跟 pumpTurn / followBottom 保持一致：
     *   · 只在「本来贴着底」时才滚 —— 主人往回翻的时候不许抢；
     *   · 用 ScrollView 的 OnLayoutChange 而不是固定 post 一次 —— 键盘动画会连着
     *     改好几次高度，只听第一帧会滚不到位；
     *   · 滚完自己摘掉，别在下一次布局时又拽一下。
     *
     * 为什么缩高度会「看不见最新消息」：消息区是 weight=1，root 的 padding 一变，
     * 消息区就变矮；ScrollView 的 scrollY 不会自己调整，底部那几条就被挤出了视口。
     * 这里在布局稳定后 scrollTo 到「内容高 - 可视高」，也就是真正的底部。
     */
    private void keepBottomAfterResize() {
        if (scroll == null || list == null) return;
        /* 判断「原来是不是贴底」必须趁现在 —— 等布局变完，底部早就不是原来的底部了。
         * 容差 160px：键盘动画中间态会让 canScrollVertically 抖一下，别被它骗了。 */
        boolean wasAtBottom = !scroll.canScrollVertically(1)
                || list.getHeight() - scroll.getHeight() - scroll.getScrollY() <= 160;
        if (!wasAtBottom) return;
        scroll.post(() -> {
            if (scroll == null || list == null || isFinishing()) return;
            scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight()));
            /* 再补一帧：键盘动画收尾时高度还会再变一次，只滚一次常常差十几像素 */
            scroll.postDelayed(() -> {
                if (scroll != null && list != null && !isFinishing()) {
                    scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight()));
                }
            }, 120);
        });
    }

    /**
     * 【2026-11-23 新·API 24~29 的键盘跟底】
     *
     * 上面那条走的是 WindowInsets（30+ 才有）。24~29 只能靠 SOFT_INPUT_ADJUST_RESIZE
     * 让系统把窗口压矮 —— 效果一样是「消息区变矮、scrollY 不动、底部内容被挤出视口」，
     * 所以要用另一条路补同样的那一下。
     *
     * 这里监听 root 的高度变化：高度一变就先按当时的贴底状态判断，再按新高度滚到底。
     * 只在 Android 30 以下挂，30+ 已经由 inset 监听负责了 —— 两套一起挂会互相拽。
     */
    private void watchKeyboardResizeLegacy() {
        if (Build.VERSION.SDK_INT >= 30 || root == null) return;
        root.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, orr, ob) -> {
            if (b - t == ob - ot) return;          // 只是左右变了或者没变，不是键盘
            keepBottomAfterResize();
        });
    }

    /**
     * 【2026-11-23 新·修主人报「展开思考链时会自动把画面往以前上下文位置拉」】
     *
     * 真因不是「滚得不够」，而是**滚错了坐标系**：
     *
     *   `thinkRef.getTop()` 返回的是它相对于**父容器（那一条消息的气泡 LinearLayout）**
     *   的偏移，不是它在整条消息列表里的位置。历史里某条消息的气泡大概在 y≈0～200，
     *   于是这一句等于 `scrollTo(0, 0~140)` —— 直接把画面拽到列表顶部去，
     *   主人看到的就是「一秒跳到很久以前的上下文」。
     *
     * 正确做法是把偏移一路加到根上去（getTop 累加到 list），再减去一个抬头空间。
     *
     * 还有一个顺序问题：展开之后 body 变可见，列表高度要等下一帧重新测量。
     * 在展开的同一个 callback 里读 getTop，读到的还是旧值。所以统一放进 post 里，
     * 并且用两段：第一段让布局先长高，第二段再按新位置平滑滚过去。
     */
    private void revealExpanded(View target) {
        if (target == null || scroll == null || list == null) return;
        scroll.post(() -> {
            if (scroll == null || list == null) return;
            int y = offsetInList(target);
            int limit = Math.max(0, list.getHeight() - scroll.getHeight());
            int dest = Math.min(limit, Math.max(0, y - Ui.dp(this, 24)));
            scroll.smoothScrollTo(0, dest);
        });
    }

    /** 把某个 view 的 getTop 沿父链一路加到 list 上，得到它在消息列表里的真实纵向位置。 */
    private int offsetInList(View view) {
        int y = 0;
        View cur = view;
        while (cur != null && cur != list) {
            y += cur.getTop();
            Object parent = cur.getParent();
            cur = parent instanceof View ? (View) parent : null;
        }
        return y;
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (textPickerOpen && textImportTarget != null) {
            state.putString(STATE_TEXT_PICKER_SESSION, textImportTarget.id);
        }
    }

    /**
     * 【2026-12-23 加·切后台时把输入框焦点摘掉、键盘收掉】
     *
     * 不这么做的话，面板里那个 EditText 会一直攥着焦点；切后台再回来，系统
     * 看到「前台窗口里有个带焦点的输入框」就自动重新弹出键盘 —— 主人根本没点它，
     * 而且键盘一弹 root 被压矮，设置面板跟主页面叠在一起（见 showSettings 的说明）。
     * 文本本身还在 EditText 里，只是丢掉焦点和光标。
     */
    @Override
    protected void onStop() {
        super.onStop();
        try {
            View focus = getCurrentFocus();
            if (focus instanceof EditText) {
                EditText e = (EditText) focus;
                e.clearFocus();
                android.view.inputmethod.InputMethodManager imm =
                        (android.view.inputmethod.InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
                if (imm != null) imm.hideSoftInputFromWindow(e.getWindowToken(), 0);
            }
        } catch (Exception ignored) {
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
        FlowRow bar = Ui.flowRow(this, Gravity.START);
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

        FlowRow modelBar = Ui.flowRow(this);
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
        /* 【2026-11-23】跟加号同一个病、同一处修：chipBg() 在浅色下是「背景色盖背景」，
         * 压在网格底上等于没画。改实心淡底 + 细描边，跟输入框一个语言。 */
        modelBtn.setBackground(Ui.roundStroke(Ui.fieldSolid(), Ui.LINE, 999, this));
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
        /* 【2026-11-23】同 modelBtn：实心淡底 + 细描边 */
        thinkingBtn.setBackground(Ui.roundStroke(Ui.fieldSolid(), Ui.LINE, 999, this));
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
        /* 【1.1.29 加·右下角「↓ 最新」】scroll 外包一层 FrameLayout，按钮浮在上面；
         * page 的子项数量/顺序不变（check_layers.py 守的 root 子序也不动）。 */
        messageWrap = new FrameLayout(this);
        messageWrap.addView(scroll, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        jumpBottom = Ui.text(this, "↓ 最新", 13f, Ui.ACCENT, true);
        jumpBottom.setBackground(Ui.roundStroke(Ui.fieldSolid(), Ui.LINE, 999, this));
        jumpBottom.setPadding(Ui.dp(this, 14), Ui.dp(this, 9), Ui.dp(this, 14), Ui.dp(this, 9));
        jumpBottom.setElevation(Ui.dp(this, 4));
        jumpBottom.setMinHeight(Ui.dp(this, 44));
        jumpBottom.setGravity(Gravity.CENTER);
        jumpBottom.setContentDescription("回到底部最新的消息");
        jumpBottom.setVisibility(View.GONE);
        jumpBottom.setOnClickListener(v -> {
            stickBottom = true;
            if (activeTurn != null) followBottom(activeTurn);
            scroll.smoothScrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight()));
            updateJumpBottom();
            /* 【1.1.34 修·主人：思考链还在不断出现时点【最新】回不到最新位置】
             *
             * 真因：点下去那一刻 smoothScrollTo 算的目标是**按当时内容高度**算的；
             * 思考链每 33ms 长高一次，smooth 动画（几百 ms）跑完时内容早又高了一截，
             * 于是「滚到底 → 立刻又被落下」，看起来就是回不到最新。
             * 现在按「流式落位」处理：先强制贴底（scrollTo 同帧落位，不走动画），
             * 再连补两帧（等这一跳的排版落地），只要还在回复中就一直补到真的到底为止。
             */
            settleToBottomWhileStreaming();
        });
        FrameLayout.LayoutParams jlp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.END | Gravity.BOTTOM);
        int jm = Ui.dp(this, 14);
        jlp.setMargins(jm, 0, jm, jm);
        messageWrap.addView(jumpBottom, jlp);
        /* 【1.1.29 加·粘性贴底】滚动一动就重算：还在底部（gap ≤ 24dp）→ stickBottom=true，
         * 若正在回复就立刻续上贴底监听；主人主动上滑离底 → stickBottom=false，绝不抢滚动。 */
        scroll.setOnScrollChangeListener(new View.OnScrollChangeListener() {
            @Override
            public void onScrollChange(View v, int sx, int sy, int osx, int osy) {
                stickBottom = bottomGap() <= Ui.dp(LocalChatActivity.this, 24);
                if (stickBottom && activeTurn != null && !activeTurn.cancelled) followBottom(activeTurn);
                updateJumpBottom();
            }
        });
        page.addView(messageWrap, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // ---- 输入区与快捷入口 ----
        LinearLayout composer = Ui.column(this, 0);
        composer.setPadding(bp, Ui.dp(this, 8), bp, Ui.dp(this, 6));
        composer.setBackgroundColor(0x00FFFFFF);
        /* 【1.1.27 改·输入框变高时 + / 发送 不许往上跑】
         * 原来输入行是 LinearLayout(HORIZONTAL) + 输入框 width=0 weight=1：
         * 输入框多行变高时，带 weight 的子项第一轮测量宽度是 0、高度按 maxLines 顶满，
         * 行高和子项的实际高度对不上，按钮就会随输入框变高往上移位（主人 12-25 截图报的）。
         * 改成 FrameLayout：输入框 MATCH_PARENT 宽、底部对齐，+ 与发送各自 gravity=BOTTOM，
         * 父高度由输入框撑开，三个孩子永远贴同一条底边 —— 不依赖 weight/gravity 的传递。 */
        android.widget.FrameLayout bar2 = new android.widget.FrameLayout(this);

        /* 【0.9.55】待发图片条必须排在输入行**上面**：先加它，再加 bar2。
         * 顺序反了缩略图会掉到输入框底下（见下方那段注释）。 */
        /* 【1.1.26 改·待发图片不限制张数】缩略图条包一层横向滚动：
         * 原来 4 张封顶时一行刚好放得下；现在挂几十张不包滚动会把输入区撑爆。 */
        attachScroll = new android.widget.HorizontalScrollView(this);
        attachScroll.setHorizontalScrollBarEnabled(false);
        attachScroll.setVisibility(View.GONE);
        attachStrip = new LinearLayout(this);
        attachStrip.setOrientation(LinearLayout.HORIZONTAL);
        attachScroll.addView(attachStrip, new android.widget.HorizontalScrollView.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams stripParams = Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, 0);
        stripParams.topMargin = Ui.dp(this, 2);
        stripParams.bottomMargin = Ui.dp(this, 6);
        composer.addView(attachScroll, stripParams);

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
        // 【2026-11-23 改·主人报「加号有些灰，与背景不搭」】
        // 老写法 chipBg() 在浅色下是「BG@78%」= 拿背景色盖背景，压在网格底上等于没画，
        // 只剩一块被压暗的灰白；右边输入框却是实白 + 描边，反差全落在它身上。
        // 现在改成实心淡底 + 一圈细描边，跟输入框是同一套语言（淡一档、有边、不抢戏）。
        plusBtn.setBackground(Ui.roundStroke(Ui.fieldSolid(), Ui.LINE, 14, this));
        plusBtn.setContentDescription("更多功能：导入文件、会话记忆、设置");
        plusBtn.setOnClickListener(v -> openPlusSheet());
        android.widget.FrameLayout.LayoutParams plusParams = new android.widget.FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.START);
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
        android.widget.FrameLayout.LayoutParams inputParams = new android.widget.FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
        inputParams.leftMargin = Ui.dp(this, 54);
        inputParams.rightMargin = Ui.dp(this, 74);
        bar2.addView(input, inputParams);

        /* 【2026-12-23 删·主人要求去掉「说话」按钮】
         * 它常驻在输入框和发送之间，把输入框挤窄了一大截；语音功能本身不带按钮了，
         * 输入框要把宽度让回来。录语音那套方法留着（以后想换个入口还能用）。 */

        sendBtn = Ui.button(this, "发送", true);
        sendBtn.setMinHeight(Ui.dp(this, 50));
        sendBtn.setMinWidth(Ui.dp(this, 66));
        android.widget.FrameLayout.LayoutParams sbp = new android.widget.FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.END);
        sbp.leftMargin = Ui.dp(this, 8);
        bar2.addView(sendBtn, sbp);
        /* 按钮宽度会随「发送/停止」、系统字号变化：实测到宽度变了就同步输入框的左右让位，
         * 否则文字放大后按钮会压到输入框上。 */
        View.OnLayoutChangeListener syncInputMargins = (v, l, t, r, b, ol, ot, or, ob) -> {
            if (input == null) return;
            int lw = plusBtn.getWidth() + Ui.dp(this, 8);
            int rw = sendBtn.getWidth() + Ui.dp(this, 8);
            ViewGroup.LayoutParams cur = input.getLayoutParams();
            if (cur instanceof android.widget.FrameLayout.LayoutParams) {
                android.widget.FrameLayout.LayoutParams flp = (android.widget.FrameLayout.LayoutParams) cur;
                if (flp.leftMargin != lw || flp.rightMargin != rw) {
                    flp.leftMargin = lw;
                    flp.rightMargin = rw;
                    input.setLayoutParams(flp);
                }
            }
        };
        plusBtn.addOnLayoutChangeListener(syncInputMargins);
        sendBtn.addOnLayoutChangeListener(syncInputMargins);
        sendBtn.setOnClickListener(v -> {
            if (activeTurn == null) {
                send();
            } else if (queueSteerIfDraft()) {
                /* 【1.1.90】她还在跑，但输入框里有草稿 → 当插话塞进信箱，不打断这一轮 */
            } else {
                stopTurn();
            }
        });
        /* 【1.1.100】忙时在输入框打字 → 按钮变「发送」（点它入信箱插话，不打断当前轮；1.1.101 文案改「发送」）；删空 → 变回「停止」。
         * TextWatcher 与 refreshSendBtn 配合；queueSteerIfDraft 里 input.setText("") 会再触发一次变回「停止」。 */
        input.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void afterTextChanged(android.text.Editable s) { refreshSendBtn(); }
        });
        composer.addView(bar2, Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, 0));

        page.addView(composer, Ui.lp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, 0));

        // 纯色底；仅在用户手动开启视频时叠加视频与压暗层。
        root.addView(page, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        startVideoBackdrop();

        /**
         * 【2026-11-23 加·内置浏览器容器】
         *
         * 1×1 挂在 root 上：WebView 必须真的在视图树里才会执行 JS 和渲染，
         * 完全 detach 的话 loadUrl 之后页面不跑、onPageFinished 也不来。
         * 尺寸给 1×1 而不是 0×0 —— 0 尺寸的 View 会被跳过绘制，
         * 某些机型上照样不渲染，1 像素最保险，反正在屏幕左上角而且透明。
         *
         * 放在 setContentView 之前 add，保证它在 page 下面（后加的在上层），
         * 绝对不会挡住主人点任何东西。
         */
        browserHolder = new FrameLayout(this);
        browserHolder.setAlpha(0f);
        root.addView(browserHolder, 0, new FrameLayout.LayoutParams(1, 1));
        browser = new com.xiaoyu.agent.mobile.net.BrowserTool();
        browser.attach(this, browserHolder);

        /**
         * 【2026-11-23 加·录音浮层】
         *
         * 加在 root 上（page 之后 → 盖在最上层），但**平时 GONE**。
         * 它自己不收触摸（见 Overlay 里那句 setClickable(false)），
         * 因为手指是按在下面的「说话」按钮上的 —— 浮层要是吃掉事件，
         * 手指一动就会触发 ACTION_CANCEL，录音直接断。
         */
        recOverlay = new com.xiaoyu.agent.mobile.voice.VoiceBubble.Overlay(this);
        root.addView(recOverlay.root, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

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
    /** 【1.1.82 修·收尾两份小气泡】强制整列重画入口：流式那套气泡整批删掉再按落盘消息重画，绝不许走增量补条。 */
    private void renderForceFull() {
        renderForceFull = true;
        try {
            render();
        } finally {
            renderForceFull = false;
        }
    }

    private void render() {
        /* 【1.1.21 加·工作目录按会话】界面层（文件区面板 / 导出）跟着当前会话走；
         * 工具回合线程由 runTurn 里 enterSession 单独管，互不干扰。 */
        com.xiaoyu.agent.mobile.files.MobileFiles.setSession(
                activeSession == null ? "" : activeSession.id);
        JSONArray msgs = activeSession.messages;
        /**
         * 【0.9.52】搜索命中定位：从侧边栏点进来时，记着要跳到第几条、标哪一条。
         * 一次性消费 —— 跳完就清，免得下次切换会话又自己滚回去。
         */
        final int jumpTo = pendingJumpIndex;
        pendingJumpIndex = -1;
        final String hitQuery = pendingJumpQuery;
        pendingJumpQuery = "";

        /* 【1.1.32 加·发送不再卡一下】增量渲染：发送只是在历史末尾加了一条 user 消息，
         * 以前也走整列重画（removeAllViews + 逐条重建整列），长会话肉眼可见卡一下才出现。
         * 现在如果「还是同一个会话、只多了最后一条、没有搜索跳转」，就只把这一条接在末尾。 */
        boolean appendOnly = !renderForceFull && jumpTo < 0 && renderedSessionId != null
                && renderedSessionId.equals(activeSession.id)
                && renderedCount > 0 && renderedCount == msgs.length() - 1
                && list.getChildCount() > 0 && !renderChunkPending;
        final int gen = ++renderGen;
        renderChunkPending = false;
        /* 【1.1.94 防漏】上一帧藏列还没被定位回调恢复就被新 render 接管：
         * renderChunk 的代次守卫会让旧分帧作废、finishRender 永不触发，列表会一直透明。
         * 新 render 入口先无条件还回可见，后面该藏的分支再藏。 */
        if (listHiddenForChunk) {
            listHiddenForChunk = false;
            if (list != null) list.setAlpha(1f);
        }

        if (msgs.length() == 0) {
            list.removeAllViews();
            boolean needsKey = keyFor(activeSession).isEmpty();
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
            renderedSessionId = activeSession.id;
            renderedCount = 0;
        } else if (appendOnly) {
            revealListIfHidden();
            renderTailBubble = null;
            renderOneMessage(msgs.length() - 1, -1, "");
            renderedCount = msgs.length();
        } else {
            renderTailBubble = null;
            list.removeAllViews();
            olderRow = null;
            loadingRow = null;
            loadingSpinner = null;
            renderedSessionId = activeSession.id;
            renderedCount = 0;
            renderedStart = 0;
            /* 【1.1.80 加·窗口化渲染（对标电脑版 windowStart）】超过 RENDER_WINDOW 条：
             * 先只画最近这一窗（从第 winStart 条画到末尾，仍分帧），更早的压在顶部
             * 「↑ 再往前看更早的」按钮后面，点它分帧往上补——打开长会话不再同步建
             * 整列几百个 View 干等。搜索跳到的那条若在窗外，窗口往上扩到把它圈进来。
             * 【1.1.94 改·主人要求「以前的消息不加载，只加载最新那部分，往前看再手动补」】
             * 24~60 条的中长会话同样走分帧（>RENDER_CHUNK_MIN 就分帧），
             * int 窗口宽度仍是 RENDER_WINDOW(60)，winStart 在 60 条以内自然为 0 = 整窗，
             * 「只加载最新的那部分」由藏列盖住逐帧上屏来保证第一眼即落位画面。
             * 【1.1.94 加·藏列】分帧期间 list 透明度压 0，finishRender 定位完再恢复，
             * 不再先露窗口顶部那几帧再哗地滚到底。 */
            final int winStart = windowStartFor(msgs.length(), jumpTo);
            renderedStart = winStart;
            if (winStart > 0) ensureOlderRow();
            if (msgs.length() > RENDER_CHUNK_MIN) {
                renderChunkPending = true;
                list.setAlpha(0f);
                listHiddenForChunk = true;
                ensureLoadingRow();
                renderChunk(gen, msgs, winStart, Math.min(winStart + RENDER_CHUNK, msgs.length()), jumpTo, hitQuery);
                return;
            }
            for (int i = winStart; i < msgs.length(); i++) renderOneMessage(i, jumpTo, hitQuery);
            renderedCount = msgs.length();
        }
        finishRender(jumpTo, hitQuery);
    }

    /**
     * 【1.1.32 加】只画第 i 条消息 —— 原来 render() 循环体的原样搬家（行为不变），
     * 这样 render() 既能整列重画、也能增量只补一条、还能分帧一段一段画。
     */
    private void renderOneMessage(int i, int jumpTo, String hitQuery) {
        JSONArray msgs = activeSession.messages;
                JSONObject m = msgs.optJSONObject(i);
                if (m == null) return;
                String role = m.optString("role", "assistant");
                String content = ChatMd.stripInvisible(flatText(m.opt("content")));
                List<String> imgNames = namesOf(m);
                JSONArray fileArr = filesOf(m);
                /* 【1.1.139 严检修】只有语音气泡、没有文字的消息（say 发完没写正文）不许被提前跳过：
                 * 否则重开会话它整条消失，语音文件还在盘上却没人画。 */
                boolean _hasVoice = false;
                if (!m.optString("voice", "").isEmpty()) _hasVoice = true;
                JSONArray _pvTop = m.optJSONArray("parts");
                if (!_hasVoice && _pvTop != null) {
                    for (int _pi = 0; _pi < _pvTop.length(); _pi++) {
                        JSONObject _p = _pvTop.optJSONObject(_pi);
                        if (_p != null && _p.optJSONArray("voices") != null
                                && _p.optJSONArray("voices").length() > 0) { _hasVoice = true; break; }
                    }
                }
                if (TextUtils.isEmpty(content) && (imgNames == null || imgNames.isEmpty())
                        && (fileArr == null || fileArr.length() == 0) && !_hasVoice) return;
                String plain = content == null ? "" : content;
                /* 【1.1.98】路径节不参与搜索命中（搜不到它、也顶不进高亮）——只进模型副本 */
                if (plain.contains("【主人随这条消息一起发来的图片】")) {
                    plain = plain.substring(0, plain.indexOf("【主人随这条消息一起发来的图片】")).trim();
                }
                boolean hit = i == jumpTo
                        || (!hitQuery.isEmpty()
                            && plain.toLowerCase(Locale.CHINA).contains(hitQuery.toLowerCase(Locale.CHINA)));
                /* 【1.1.24 改·按段重放】assistant 消息带 parts（每段正文/思考/工具）就按段画：
                 * 每段各自挂自己的思考折叠框、可点开的工具灰字行和气泡，跟当时流式时一致。
                 * 老消息没有 parts 走原来的整条渲染。 */
                JSONArray parts = "assistant".equals(role) ? m.optJSONArray("parts") : null;
                TextView bubble;
                if (parts != null && parts.length() > 0) {
                    bubble = renderPartsMessage(parts, i, hit, imgNames, fileArr);
                } else {
                    bubble = renderMessageBubbles(role, content, i, hit, imgNames, fileArr);
                }
                /**
                 * 【2026-11-23 加·语音条画在文字上面】
                 *
                 * 存档里的语音消息 content 就是一句 "[语音 3″]"（占位，给眼睛看、
                 * 给搜索用），真正的音频在 voice 字段。这里把它画成可点的横条，
                 * 然后把占位文字藏掉 —— 不然会出现「一条横条 + 一行重复的字」。
                 *
                 * 为什么不改 content 本身：改了就影响复制、搜索、发给模型时读到的东西
                 * （跟图片占位符那条完全一个原则）。
                 */
                String voice = m.optString("voice", "");
                if (!TextUtils.isEmpty(voice) && bubble != null) {
                    try {
                        File vf = com.xiaoyu.agent.mobile.voice.VoiceStore.resolve(this, voice);
                        if (vf != null) {
                            LinearLayout vbox = (LinearLayout) bubble.getParent();
                            boolean fromMe = "user".equals(role);
                            View strip = com.xiaoyu.agent.mobile.voice.VoiceBubble.create(
                                    this, vf.getAbsolutePath(), fromMe, m.optInt("voiceMs", 0));
                            LinearLayout.LayoutParams vlp = new LinearLayout.LayoutParams(
                                    ViewGroup.LayoutParams.WRAP_CONTENT,
                                    ViewGroup.LayoutParams.WRAP_CONTENT);
                            vlp.bottomMargin = Ui.dp(this, 2);
                            vbox.addView(strip, vbox.indexOfChild(bubble), vlp);
                            // 占位文字藏掉：横条已经把「语音 + 时长」说清楚了
                            bubble.setVisibility(View.GONE);
                        }
                        /* 文件不在（被清过、换过机）就什么都不加 ——
                         * 占位文字留着，至少主人知道当时发过一条语音。 */
                    } catch (Exception e) {
                        /* 画不出语音条不该连累整列消息 */
                    }
                }
                /* 【0.9.55 加】历史里的思考链也补一个折叠框（默认收起），
                 * 让主人隔几天回来还能点开看她当时怎么想的。
                 * 【1.1.24】带 parts 的已经按段各自画过思考框了，这里不再重复画整条汇总的。 */
                String past = m.optString("reasoning", "");
                if (!"user".equals(role) && !TextUtils.isEmpty(past) && bubble != null
                        && (parts == null || parts.length() == 0)) {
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
                            boolean wasOpen = bodyRef.getVisibility() == View.VISIBLE;
                            open[0] = !open[0];
                            bodyRef.setVisibility(open[0] ? View.VISIBLE : View.GONE);
                            headRef.setText(open[0] ? "已思考 ▴" : "已思考 " + past.length() + " 字 ▾");
                            if (open[0]) revealExpanded(thinkRef);
                            else if (wasOpen) keepAnchor(thinkRef, viewportTopOf(thinkRef));
                        });
                        /* 【1.1.34 加·历史里的思考框同样：点正文一下收起，收起不跳 */
                        onSingleTap(bodyRef, () -> {
                            if (bodyRef.getVisibility() != View.VISIBLE) return;
                            int top = viewportTopOf(thinkRef);
                            open[0] = false;
                            bodyRef.setVisibility(View.GONE);
                            headRef.setText("已思考 " + past.length() + " 字 ▾");
                            keepAnchor(thinkRef, top);
                        });
                    } catch (Exception e) { /* 历史里的思考框画不出就不画，不影响正文 */ }
                }
                /* 【1.1.80 修·搜索跳条定位补齐】finishRender 靠 jumpTarget 滚到命中条，
                 * 但以前没人给它赋值（定位一直是空转，靠 hit 描边代替）。现在命中条
                 * 第一次画出时把它的气泡记下来，finishRender 滚过去。只认 jumpTo 那条，
                 * 纯关键词命中的不抢滚（主人是翻着找的，滚走反而添乱）。 */
                if (i == jumpTo && bubble != null && jumpTarget == null) {
                    jumpTarget = bubble;
                }
    }

    /** 【1.1.32 加】分帧渲染：一帧画一段，画完最后一帧再落位（标题/滚动）。 */
    private void renderChunk(final int gen, final JSONArray msgs, final int from, final int to,
                             final int jumpTo, final String hitQuery) {
        if (gen != renderGen) return;
        int end = Math.min(to, msgs.length());
        for (int k = from; k < end; k++) renderOneMessage(k, jumpTo, hitQuery);
        renderedCount = end;
        if (end < msgs.length()) {
            list.postOnAnimation(new Runnable() {
                @Override public void run() {
                    if (gen != renderGen) return;
                    renderChunk(gen, msgs, end, Math.min(end + RENDER_CHUNK, msgs.length()), jumpTo, hitQuery);
                }
            });
            return;
        }
        renderChunkPending = false;
        /* 【1.1.80】窗口分帧画完：加载行使命完成，摘掉（整列重画时 removeAllViews 已清，
         * 这里是「没整列重画」的收尾路径，手动摘干净）。 */
        if (loadingRow != null) {
            if (loadingRow.getParent() == list) list.removeView(loadingRow);
            loadingRow = null;
            loadingSpinner = null;
        }
        finishRender(jumpTo, hitQuery);
        /* 【1.1.80 修·老坑】settlePendingTail 以前只在 completeTurn 里被设了 pendingTailTurn
         * 却没人调用（分帧收尾漏接）：长会话等尾气泡那轮的尾气泡永远等不到、「听她说」
         * 按钮挂不上。finishRender 是分帧与同步两条路的共同收尾，挂这里一次到位。
         * 同步路径 pendingTailTurn 为空，这个调用直接返回，无副作用。 */
        settlePendingTail();
    }

    /**
     * 【1.1.80 加·窗口起点】长会话首屏只画最近 RENDER_WINDOW 条；搜索跳条（jumpTo>=0）
     * 在窗外时把窗口往上扩到把它圈进来（且至少露它这一段），窗内跳条走原 jumpTarget 路。
     * 纯函数：total <= RENDER_WINDOW 返回 0（不窗口化，原样整列）。
     */
    private static int windowStartFor(int total, int jumpTo) {
        if (total <= RENDER_WINDOW) return 0;
        int start = total - RENDER_WINDOW;
        if (jumpTo >= 0 && jumpTo < start) {
            /* 跳条在窗外：窗口顶对齐到跳条（跳条画进来，定位才找得到它）；
             * 跳条特别靠前时仍保留最近一窗宽度往后露，上面按钮继续补更早的 */
            start = Math.max(0, jumpTo);
            if (total - start > RENDER_WINDOW * 2) {
                /* 露太多（start 极靠前）：只露「跳条起一窗」到最近一窗之间的空档不画，
                 * 剩下的靠顶部按钮补——这里不做空档（会断序），直接退回最近窗、
                 * 靠 finishRender 的 jumpTarget 滚不到时再由主人点按钮补；
                 * 所以极靠前的跳条不扩大窗口，避免首屏画几百条又卡回去。 */
                start = total - RENDER_WINDOW;
            }
        }
        return Math.max(0, start);
    }

    /** 【1.1.80 加】顶部「↑ 再往前看更早的」按钮行：窗外还有更早消息时才在，补齐后摘掉。 */
    private void ensureOlderRow() {
        if (olderRow != null && olderRow.getParent() == list) return;
        olderRow = null;
        Button b = quietChip("↑ 再往前看更早的");
        b.setTextColor(Ui.ACCENT);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        b.setContentDescription("加载更早的消息");
        b.setOnClickListener(v -> loadOlderChunk());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.gravity = Gravity.CENTER_HORIZONTAL;
        lp.bottomMargin = Ui.dp(this, 8);
        list.addView(b, 0, lp);
        olderRow = b;
    }

    /**
     * 【1.1.80 加】打开长会话那一小会的加载行：转圈动画 + 一句「正在打开会话…」，
     * 代替干巴巴冻在切换界面——分帧画完（renderChunk 收尾）或整列重画时摘掉。
     */
    private void ensureLoadingRow() {
        if (loadingRow != null && loadingRow.getParent() == list) return;
        loadingRow = null;
        loadingSpinner = null;
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER);
        android.widget.ProgressBar spinner = new android.widget.ProgressBar(this);
        spinner.setIndeterminate(true);
        int sz = Ui.dp(this, 22);
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(sz, sz);
        sp.rightMargin = Ui.dp(this, 8);
        row.addView(spinner, sp);
        TextView label = Ui.text(this, "正在打开会话…", 13.5f, Ui.DIM, false);
        row.addView(label, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = Ui.dp(this, 10);
        lp.bottomMargin = Ui.dp(this, 10);
        list.addView(row, lp);
        loadingRow = row;
        loadingSpinner = spinner;
    }

    /**
     * 【1.1.80 加】点顶部按钮往上补一窗更早消息（电脑版 OLDER_STEP 同款语义）。
     * 分帧 prepend：一帧先把前 RENDER_CHUNK 条插到顶部按钮行下面，记下「离底距离」
     * 还原视口（对标电脑版 keepFromBottom），画完最后一帧摘掉按钮（若已到顶）或原样留着。
     * 代次守卫（renderGen）：切会话/重画时旧的分帧作废，不会往新会话列表里乱插。
     */
    private void loadOlderChunk() {
        if (activeSession == null || list == null) return;
        JSONArray msgs = activeSession.messages;
        if (renderedStart <= 0) return;
        final int gen = renderGen;
        final int target = Math.max(0, renderedStart - RENDER_OLDER_STEP);
        final int to = renderedStart;
        renderedStart = target;
        /* 离底距离：补之前先记，被替换的旧内容高度不变、只是上面多了新内容，
         * 滚回「数量 × off」即还在原来那条消息。电脑版 keepFromBottom 同口径。 */
        final int offBefore = Math.max(0, list.getHeight() - scroll.getHeight() - scroll.getScrollY());
        final int[] placedHeight = {0};
        /* 先把按钮摘掉（会重新挂回顶部），避免 prepend 计数错位 */
        if (olderRow != null && olderRow.getParent() == list) list.removeView(olderRow);
        olderRow = null;
        if (loadingRow != null && loadingRow.getParent() == list) list.removeView(loadingRow);
        loadingRow = null;
        loadingSpinner = null;
        ensureLoadingRow();
        loadOlderChunkFrame(gen, msgs, target, to, offBefore, placedHeight);
    }

    private void loadOlderChunkFrame(final int gen, final JSONArray msgs, final int from, final int to,
                                     final int offBefore, final int[] placedHeight) {
        if (gen != renderGen || activeSession == null || msgs != activeSession.messages) return;
        final int end = Math.min(from + RENDER_CHUNK, to);
        /* 记插入前子项数（仅调试锚点，实际定位靠 olderRow/loadingRow 下标） */
        final int beforeChildren = list.getChildCount();
        final int insertAt = (olderRow != null && olderRow.getParent() == list)
                ? list.indexOfChild(olderRow) + 1
                : (loadingRow != null && loadingRow.getParent() == list
                        ? list.indexOfChild(loadingRow) + 1 : 0);
        for (int k = from; k < end; k++) {
            int at = insertAt + (k - from);
            renderOneMessageAt(k, at);
        }
        /* 新增高度 ≈ list 高度变化（加载行还在，量级对）；下一帧继续 */
        placedHeight[0] += Math.max(0, list.getHeight());
        final int addedChildren = list.getChildCount() - beforeChildren;
        if (end < to) {
            list.postOnAnimation(() ->
                    loadOlderChunkFrame(gen, msgs, end, to, offBefore, placedHeight));
            return;
        }
        /* 整窗补完：锚点还原——按「离底距离」滚回去（新内容在上面，视口位置不变） */
        scroll.post(() -> {
            if (gen != renderGen || scroll == null || list == null) return;
            int y = Math.max(0, list.getHeight() - scroll.getHeight() - offBefore);
            scroll.scrollTo(0, y);
        });
        /* 摘加载行；顶到头了摘按钮，没到顶把按钮挂回最上面 */
        if (loadingRow != null) {
            if (loadingRow.getParent() == list) list.removeView(loadingRow);
            loadingRow = null;
            loadingSpinner = null;
        }
        if (renderedStart > 0) {
            ensureOlderRow();
        } else {
            olderRow = null;
        }
        updateJumpBottom();
    }

    /**
     * 【1.1.80 加】只画第 i 条、插到 list 的第 at 个子项位置（loadOlderChunk 的 prepend 专用）。
     * renderOneMessage 内部是 addView 追加到末尾——prepend 不能用它，只能先数子项、
     * 画完把新加的行搬位。实现：记住画前末尾下标，逐条画完后把新行按原序搬到 at 处。
     * 一次补一帧（RENDER_CHUNK 条），搬运的子项有界，不整列动。
     */
    private void renderOneMessageAt(int i, int at) {
        int before = list.getChildCount();
        renderOneMessage(i, -1, "");
        int added = list.getChildCount() - before;
        if (added <= 0) return;
        /* 新行现在在末尾 [before, before+added)；逐个摘下按序插回 at 起 */
        java.util.List<View> moved = new java.util.ArrayList<>();
        for (int k = 0; k < added; k++) {
            View v = list.getChildAt(before);
            list.removeView(v);
            moved.add(v);
        }
        int pos = Math.max(0, Math.min(at, list.getChildCount()));
        for (View v : moved) {
            list.addView(v, pos++);
        }
    }

    /** 【1.1.32 加】消息列画完后的收尾：刷新标题 + 跳转/还原滚动位置（原 render() 尾部）。 */
    private void finishRender(int jumpTo, String hitQuery) {
        updateHeader();
        if (jumpTarget != null && jumpTo >= 0) {
            // 滚到命中那条，让它停在屏幕靠上的位置，别被输入框压住
            final View target = jumpTarget;
            jumpTarget = null;
            scroll.post(() -> {
                int y = target.getTop() - Ui.dp(this, 40);
                /* 【1.1.94】藏列分帧时列表看不见，平滑滚没有意义还慢一帧，直接落位 */
                if (listHiddenForChunk) scroll.scrollTo(0, Math.max(0, y));
                else scroll.smoothScrollTo(0, Math.max(0, y));
                revealListIfHidden();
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
            /* 【1.1.92 改·离底距离还原（替代像素坐标）】
             * 根因：ScrollMark 存的是裸像素 scrollY。窗口化（1.1.80）后首屏只画最近
             * RENDER_WINDOW 条、顶部被截掉，像素坐标整体平移失效——「记住的 y」在
             * 新建出来的子集里落点完全错位，表现为「突然跳到很久以前的消息」。
             * 改存离底距离 gap = list高 - 可视高 - scrollY（和 updateJumpBottom/
             * loadOlderChunk 的 keepFromBottom 同口径）：条数没变时，新旧画法下
             * 同一条消息的离底距离不变，还原后落回同一条。条数变了作废跳底不变。
             * 注意 renderedStart < 0 的「窗口外老消息」不在列里：gap 算的是「离
             * 当前（窗口化后）列底的距离」，还原到窗口化列里仍是同一条相对位置，
             * 因为离底距离只量尾部那段、窗口化截的是头部——这正是换 gap 的原因。 */
            final boolean canRemember = mark != null
                    && mark.messageCount == activeSession.messages.length()
                    && mark.renderedStart == renderedStart;
            final int rememberedGap = canRemember ? mark.gap : -1;
            scroll.post(() -> {
                if (rememberedGap >= 0) {
                    int y = Math.max(0, list.getHeight() - scroll.getHeight() - rememberedGap);
                    scroll.scrollTo(0, y);
                } else {
                    scrollToBottomReliably();
                }
                /* 【1.1.29 加】重画落位后按新高度决定「↓ 最新」露不露 */
                updateJumpBottom();
                revealListIfHidden();
            });
        }
    }

    /* 【1.1.94 加】定位回调落地后恢复消息列露面：推迟到下一帧，
     * 让 scrollTo 的那一帧先在藏列状态下完成布局，第一眼看到的即是落位画面。 */
    private void revealListIfHidden() {
        if (!listHiddenForChunk || list == null) return;
        listHiddenForChunk = false;
        list.postOnAnimation(() -> {
            if (list != null) list.setAlpha(1f);
        });
    }


    /** 【1.1.32 加】分帧渲染收尾时把尾气泡补给等它的那一轮（completeTurn）。 */
    private void settlePendingTail() {
        if (pendingTailTurn == null) return;
        Turn t = pendingTailTurn;
        pendingTailTurn = null;
        t.bubble = renderTailBubble;
        if (t.finalReply != null && !t.finalReply.isEmpty()
                && sp.getBoolean(K_TTS_AUTO, false)) {
            attachSpeakButton(t);
        }
        settlePendingTail();
    }
    private void updateHeader() {
        String label = sessionLabel(activeSession, sessions.indexOf(activeSession));
        drawerBtn.setContentDescription("打开会话侧边栏，当前：" + label);
        String model = modelFor(activeSession);
        String base = baseFor(activeSession);
        /* 【1.1.51 改·切换模型时自动测】先拿「现在就该列的档位表」（已探到就用
         * 探到的、没探到先给保底全档并起后台探），存的档位不在表里就落回默认——
         * 不支持的档位不显示、也不发。按钮藏不藏只看是不是生图会话（NONE 占位已退役，
         * 动态表永远非空）。 */
        ThinkingLevel[] opts = thinkingLevelsFor(base, model, keyFor(activeSession));
        ThinkingLevel thinking = validateThinking(base, model, keyFor(activeSession), thinkingFor(activeSession));
        ThinkingSupport support = opts.length == 0 ? ThinkingSupport.NONE : ThinkingSupport.GENERIC;
        subtitle.setText(storeReadOnly ? "存档只读" : "本机独立聊天");
        subtitle.setContentDescription(storeReadOnly ? "旧存档无法读取，本次聊天不会覆盖它"
                : "本机独立聊天，模型接口 " + hostOf(base));
        modelBtn.setText(isImageSession(activeSession)
                ? "生图 · " + clip(displayModelFor(activeSession), 24) + " ▾"
                : "模型 · " + clip(modelFor(activeSession), 24) + " ▾");
        modelBtn.setContentDescription(isImageSession(activeSession)
                ? "切换当前会话生图，当前：" + clip(displayModelFor(activeSession), 24)
                : "切换当前会话模型，当前：" + clip(modelFor(activeSession), 24));
        /* 生图会话藏按钮；聊天会话按钮永远在（动态表不会为空，没探到时是保底全档） */
        thinkingBtn.setVisibility(isImageSession(activeSession) ? View.GONE : View.VISIBLE);
        /* 【2026-11-23 改】主人要的文案是「当前思考强度：默认」。
         * 手机上这颗胶囊在右侧、空间有限，用「思考强度 · 默认 ▾」——
         * 语义一样、少两个字，390dp 下不会把模型胶囊挤掉。 */
        thinkingBtn.setText("思考强度 · " + thinking.label + " ▾");
        thinkingBtn.setContentDescription("当前思考强度：" + thinking.label + "，点一下换");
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
        /* 【1.1.97】带路径的消息（图全读不到全退时）：正文里已带着图片路径节
         * （startTurn 落盘的请求没有改存档；但 inflate 失败全退到这里时，存档正文
         * 本来就只有占位没有路径节——路径在 images 数组里，这条路拿不到）。
         * 给模型补一句可行动的说明：去文件区按文件名找、或往前翻检索。 */
        /**
         * 只改写**结尾**那个占位符 —— flatText 生成它时永远是最后追加的一段。
         * 不能用 replaceAll 全文替换：主人可能真的在正文里打了「[图片]」两个字
         * （比如问「[图片] 这个写法对吗」），那是他自己的话，不该被我们改掉。
         */
        java.util.regex.Matcher tail = java.util.regex.Pattern
                .compile("\\[图片(?: ×\\d+)?\\]$").matcher(text);
        if (!tail.find()) return text;
        return text.substring(0, tail.start())
                + "（此处原有一张图片，本次对话中看不到；图在本会话工作目录或聊天图片目录里，文件名见那条消息的路径节，或用 retrieve_old 找回）"
                + text.substring(tail.end());
    }

    /**
     * 【1.1.97】一条消息的「模型可见纯文本」带图片路径：msgPlain 的口径是给人给
     * 摘要看的，图只剩 [图片] 占位。压缩摘要和 retrieve_old 检索都走这里，
     * 把 images[] 里的文件名/绝对路径随正文一起带出去——压进摘要后至少还能
     * 找到图在哪，再用 look_at_image 把图看回来，而不是彻底找不着。
     * 路径带在占位后面一行，长度顶多多几十个字，不进气泡显示。
     */
    private String msgPlainWithPaths(JSONObject m) {
        String t = msgPlain(m);
        if (m == null || !"user".equals(m.optString("role"))) return t;
        List<String> names = namesOf(m);
        if (names == null || names.isEmpty()) return t;
        List<String> paths = imageAbsPaths(names, "user");
        if (paths.isEmpty()) return t;
        String joined = String.join("；", paths);
        /* 已经带路径节的（老存档或未来存档正文本身就带）别重复拼 */
        if (t.contains(joined)) return t;
        if (t.isEmpty()) return joined;
        return t + "（图片路径：" + joined + "）";
    }

    /**
     * 【1.1.83 加·历史带图回放膨胀口】对齐桌面 src/attach.mjs 的 inflateHistory：
     * 存档里带图的消息只在 images 数组留裸文件名、正文带 "[图片]" 占位；之前回放
     * 只把它删成一句「看不到」，于是她在下一轮就找不到主人上一轮发的图了。
     * 这里发请求前把盘上文件现读现编成 data URL，拼回 contentOf 的多模态数组。
     * 读不到（文件被清过、换过机）就原样退给 forModel 文字口径，行为跟改前一致。
     * 只动请求副本，绝不碰存档本体。
     */
    private JSONObject inflateHistoryMessage(JSONObject kept, Object keptContent) throws JSONException {
        List<String> names = namesOf(kept);
        if (names == null) return null;
        List<String> urls = new ArrayList<>();
        for (String name : names) {
            try {
                File f = imageFile(name);
                if (f == null) continue;
                byte[] raw = readAllBytes(f);
                if (raw == null || raw.length == 0) continue;
                String mime = mimeOfName(name);
                if (mime == null || mime.startsWith("application")) mime = "image/jpeg";
                urls.add("data:" + mime + ";base64,"
                        + Base64.encodeToString(raw, Base64.NO_WRAP));
            } catch (Exception e) {
                /* 一张读不到不连累其余；全部读不到时由下面判空退文字口径 */
            }
        }
        if (urls.isEmpty()) return null;
        String text = flatText(keptContent).replaceAll("\\n?\\[图片(?: ×\\d+)?\\]\\s*$", "").trim();
        if (text.isEmpty()) text = "看看这张图";
        /* 【1.1.97】带路径跟电脑版同口径：正文里写清每张图的绝对路径，她回头想看
         * 某一具体张时能拿路径用 look_at_image 再看；图读不到全退时路径说明由
         * forModel 占位改写带上（见调用方两路）。只进模型可见副本，不进气泡显示。 */
        String withPaths = text + "\n\n【主人随这条消息一起发来的图片】\n"
                + String.join("\n", imageAbsPaths(names, kept.optString("role")))
                + "\n（想回头细看某一张时，用 look_at_image 传它的路径或文件名再看一次）";
        return new JSONObject().put("role", kept.optString("role"))
                .put("content", contentOf(withPaths, urls));
    }

    /**
     * 【1.1.97】一条带图消息里每张图的绝对路径（只进模型可见副本，不进气泡显示）。
     * 优先用本会话工作目录里的镜像副本路径（list_files 能列到、和生成图同一口径）；
     * 镜像不存在（老会话的图 1.1.97 前没镜像过）就用 chat-images 正本绝对路径，
     * look_at_image 两种都认。这样主人发图那一轮起路径就写进请求副本，
     * 调用工具几圈后她回头看图也有路可走；路径还跟着正文进压缩摘要。
     */
    /**
     * 【1.1.97】只给文件名时找图落点（look_at_image 的 name 口径）：先试本会话工作
     * 目录的镜像副本，再试聊天图片目录正本；找不到返回空串。只认裸文件名（挡穿越）。
     */
    private String resolveImagePathByName(String name) {
        try {
            if (name == null || name.isEmpty() || name.contains("/") || name.contains("\\")
                    || name.contains("..")) return "";
            Session s = activeSession;
            if (s != null) {
                File cand = new File(com.xiaoyu.agent.mobile.files.MobileFiles.sessionRoot(this, s.id), name);
                if (cand.isFile()) return cand.getAbsolutePath();
            }
            File f = imageFile(name);
            return f == null ? "" : f.getAbsolutePath();
        } catch (Exception ignored) {
            return "";
        }
    }

    private List<String> imageAbsPaths(List<String> names, String role) {
        List<String> out = new ArrayList<>();
        if (names == null) return out;
        try {
            File wsDir = null;
            if ("user".equals(role) && activeSession != null) {
                wsDir = com.xiaoyu.agent.mobile.files.MobileFiles.sessionRoot(this, activeSession.id);
            }
            for (String name : names) {
                if (name == null || name.isEmpty()) continue;
                String abs = null;
                if (wsDir != null) {
                    File cand = new File(wsDir, name);
                    if (cand.isFile()) abs = cand.getAbsolutePath();
                }
                if (abs == null) {
                    File f = imageFile(name);
                    if (f != null) abs = f.getAbsolutePath();
                }
                if (abs != null) out.add("- " + abs);
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    // ────────────────────── 侧边栏与底部面板（自绘，不用系统弹窗） ──────────────────────

    /**
     * 【0.9.52 新】点「+」弹的底部面板。
     *
     * 把原来「工具」「更多」两级系统弹窗压平成一张面板：一次点击看到全部，
     * 点遮罩就收。顺序按使用频率排，不是按原来的分组。
     */
    private void openPlusSheet() {
        /**
         * 【1.1.16 改·主人问「发消息过程中为什么点不动加号」】
         * 以前这里 activeTurn != null 就直接 toast 返回，等于整颗加号在回复期间是死的。
         * 现在面板照常打开；里面真会跟在途回合打架的动作（拍照/相册/导入/人设/她的本事/
         * 模型设置）各自在入口里给提示，只读的「文件区」「会话记忆」照常能看。
         */
        /**
         * 【0.9.54 改】「本机记忆」→「会话记忆」。
         *
         * 主人要的完整说法是「导入导出当前会话记忆」，但面板里那一行本来就窄（7 项排队），
         * 一长串名字会挤成两行、还会把别的项顶歪。这里用「会话记忆」，
         * 进到面板里标题写全称「导入导出当前会话记忆」，功能和意图不受影响。
         * 顺手把「导入文本」改成「导入文件」—— 它本来就选的是文件，不是一段文本。
         */
        /**
         * 【2026-11-23 改·加「人设」】
         *
         * 人设从「模型设置」里搬出来了，这里给它一个自己的入口 ——
         * 位置放在「会话记忆」后面：两项都是「只跟这个会话有关」的东西，
         * 挨着放，跟上面那些「拍照/相册/导入」的临时动作自然分开。
         */
        openSheet("更多功能",
                new String[]{"拍照", "相册", "导入文件", "文件区", "会话记忆", "人设",
                        "她的本事", "模型设置"},
                new Runnable[]{
                        this::takePhoto,
                        this::pickImage,
                        this::pickTextDocument,
                        this::showFileArea,
                        this::showLocalMemory,
                        this::showPersonaSheet,
                        this::showSelfMade,
                        // 【1.1.12 改】按会话的模型覆盖（留空跟随设置页的全局默认模型）
                        this::showSessionModel,
                });
    }

    /**
     * 【2026-11-23 新·「她的本事」面板】
     *
     * 主人要「AI 能给自己写新功能，且不被更新覆盖」。功能写完了，
     * 但有一个更实际的问题：**主人看不见她攒了什么**。
     *
     * 看不见的后果有两个：
     *   · 她偷偷攒了一堆没用的东西，主人不知道该怎么清；
     *   · 她想用某份本事时主人插不上话，也不知道该不该拦。
     *
     * 所以这里给一个只读的清单：技能（她的话：知道怎么做）+ 自造工具（能做一件新事）。
     * 点一下能删 —— 删除是主人唯一该有的动作，新建/修改让她自己来。
     *
     * 为什么不做「在这里手写一份」：那是给开发者的界面，不是给主人的。
     * 主人想加东西，直接跟她说一句「记一下，以后 XX 要这么做」比填表快得多。
     */
    private void showSelfMade() {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        card.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 8));

        TextView head = Ui.text(this, "她的本事", 12.5f, Ui.DIM, true);
        head.setPadding(Ui.dp(this, 22), Ui.dp(this, 14), Ui.dp(this, 22), Ui.dp(this, 4));
        card.addView(head);

        TextView desc = Ui.text(this,
                "她自己攒下来的东西，都存在应用私有目录里 —— 更新 App 冲不掉。"
                        + "点一行可以删掉。",
                12, Ui.DIM, false);
        desc.setLineSpacing(Ui.dp(this, 3), 1f);
        desc.setPadding(Ui.dp(this, 22), 0, Ui.dp(this, 22), Ui.dp(this, 8));
        card.addView(desc);

        ScrollView sv = new ScrollView(this);
        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        int pad = Ui.dp(this, 14);
        body.setPadding(pad, 0, pad, 0);

        /* ── 一、技能本 ── */
        java.util.List<com.xiaoyu.agent.mobile.self.SkillBook.Skill> skills =
                com.xiaoyu.agent.mobile.self.SkillBook.list(this);

        body.addView(sectionTitle("她会的手艺（" + skills.size() + "）"));

        if (skills.isEmpty()) {
            body.addView(emptyHint("还没有。跟她说「记一下，以后写周报要这么做」，她就会攒起来。"));
        } else {
            for (com.xiaoyu.agent.mobile.self.SkillBook.Skill s : skills) {
                String sub = s.description.isEmpty() ? s.dirName : s.description;
                if (s.when != null && !s.when.isEmpty()) sub = sub + "\n什么时候用：" + s.when;
                body.addView(selfRow("📖 " + s.name, sub, () -> {
                    String r = com.xiaoyu.agent.mobile.self.SkillBook.remove(this, s.dirName);
                    Toast.makeText(this, r, Toast.LENGTH_SHORT).show();
                    closeSheet();
                    showSelfMade();
                }));
            }
        }

        /* ── 二、自造工具 ── */
        org.json.JSONArray forged = com.xiaoyu.agent.mobile.self.ToolForge.load(this);
        body.addView(sectionTitle("她自己造的钻头（" + forged.length() + "）"));

        if (forged.length() == 0) {
            body.addView(emptyHint("还没有。跟她说「以后你都能自己查天气」，她会造一个。"));
        } else {
            for (int i = 0; i < forged.length(); i++) {
                org.json.JSONObject o = forged.optJSONObject(i);
                if (o == null) continue;
                final String name = o.optString("name", "");
                org.json.JSONObject req = o.optJSONObject("request");
                String sub = o.optString("description", "");
                if (req != null) {
                    sub = sub + "\n" + req.optString("method", "GET") + " "
                            + req.optString("url", "");
                }
                body.addView(selfRow("🛠 " + name, sub, () -> {
                    String r = com.xiaoyu.agent.mobile.self.ToolForge.remove(this, name);
                    Toast.makeText(this, r, Toast.LENGTH_SHORT).show();
                    closeSheet();
                    showSelfMade();
                }));
            }
        }

        TextView warn = Ui.text(this,
                "这两样都只写数据、不写可执行代码，所以更新之后一定还在。"
                        + "技能是「知道怎么做」，自造工具是「能打到某个接口」—— "
                        + "本地文件和跑命令那类事走内置工具，不走这里。",
                11.5f, Ui.DIM, false);
        warn.setLineSpacing(Ui.dp(this, 3), 1f);
        warn.setPadding(Ui.dp(this, 8), Ui.dp(this, 12), Ui.dp(this, 8), Ui.dp(this, 6));
        body.addView(warn);

        sv.addView(body);
        int maxH = (int) (getResources().getDisplayMetrics().heightPixels * 0.56f);
        card.addView(sv, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, maxH));

        TextView close = Ui.text(this, "关闭", 15, Ui.DIM, false);
        close.setGravity(Gravity.CENTER);
        close.setPadding(0, Ui.dp(this, 13), 0, Ui.dp(this, 13));
        close.setOnClickListener(v -> closeSheet());
        card.addView(close);

        showSheetLayer(card, true);
    }

    /** 面板里的小标题。 */
    private TextView sectionTitle(String text) {
        TextView t = Ui.text(this, text, 12, Ui.DIM, true);
        t.setPadding(Ui.dp(this, 8), Ui.dp(this, 14), Ui.dp(this, 8), Ui.dp(this, 6));
        return t;
    }

    /** 面板里的「什么也没有」提示。 */
    private TextView emptyHint(String text) {
        TextView t = Ui.text(this, text, 13, Ui.DIM, false);
        t.setLineSpacing(Ui.dp(this, 3), 1f);
        t.setPadding(Ui.dp(this, 8), Ui.dp(this, 4), Ui.dp(this, 8), Ui.dp(this, 10));
        return t;
    }

    /**
     * 面板里的一行：标题 + 说明，点一下触发 action。
     *
     * 用「长按才删」而不是「点一下就删」：删除不可恢复，
     * 而这一行的点击区域很大（整行），误触代价太高。长按 = 明确的意图。
     */
    private View selfRow(String title, String sub, Runnable onDelete) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.VERTICAL);
        row.setBackground(Ui.round(Ui.chipSolid(), 12, this));
        row.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));

        row.addView(Ui.text(this, title, 14.5f, Ui.TEXT, true));
        if (sub != null && !sub.isEmpty()) {
            TextView s = Ui.text(this, sub, 12, Ui.DIM, false);
            s.setLineSpacing(Ui.dp(this, 2), 1f);
            LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            sp.topMargin = Ui.dp(this, 3);
            row.addView(s, sp);
        }

        row.setOnLongClickListener(v -> {
            new android.app.AlertDialog.Builder(this)
                    .setTitle("删掉？")
                    .setMessage(title + "\n\n删了就找不回来了。")
                    .setPositiveButton("删", (d, w) -> onDelete.run())
                    .setNegativeButton("算了", null)
                    .show();
            return true;
        });

        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = Ui.dp(this, 6);
        row.setLayoutParams(lp);
        return row;
    }

    /**
     * 【2026-11-23 加·手动检查更新】
     *
     * 手机版以前根本没有更新入口 —— 得自己去 GitHub Release 页下 APK。
     * 现在这里点一下就走完整套：查 → 有就下 → 问一句 → 拉起系统安装器。
     *
     * 进度怎么看：按钮点完之后先弹一个不可取消的提示条，
     * 下完再换成"装一下/等会儿"的对话框。不搞进度条是因为
     * 手机版没有空闲的自绘浮层容器，为这一个功能专门搭一套不值当；
     * 下载 2MB 在正常网速下就几秒，一个"正在下载…"够用了。
     */
    private void checkUpdateManually() {
        if (updateBusy) return;
        updateBusy = true;
        final android.app.AlertDialog[] holder = new android.app.AlertDialog[1];
        try {
            holder[0] = new android.app.AlertDialog.Builder(this)
                    .setTitle("检查更新")
                    .setMessage("正在检查…")
                    .setCancelable(false)
                    .setNegativeButton("算了", (d, w) -> {
                        updateBusy = false;
                        d.dismiss();
                    })
                    .show();
        } catch (Throwable ignored) {
        }

        new com.xiaoyu.agent.mobile.net.Updater(this).checkAndOffer(
                percent -> {
                    if (holder[0] != null && holder[0].isShowing()) {
                        holder[0].setMessage(percent >= 0
                                ? "正在下载新版本… " + percent + "%"
                                : "正在下载新版本…");
                    }
                },
                (info, error) -> {
                    updateBusy = false;
                    if (holder[0] != null && holder[0].isShowing()) {
                        try {
                            holder[0].dismiss();
                        } catch (Throwable ignored) {
                        }
                    }
                    /* checkAndOffer 在有新版且下完之后会自己弹「装一下」，
                     * 那条路走完 info.message 已经写好了，这里只负责"没新版/出错"的情况。 */
                    if (!info.hasUpdate || error != null) {
                        try {
                            new android.app.AlertDialog.Builder(this)
                                    .setTitle("检查更新")
                                    .setMessage(info.message == null || info.message.isEmpty()
                                            ? "没有可更新的版本" : info.message)
                                    .setPositiveButton("好", null)
                                    .show();
                        } catch (Throwable ignored) {
                        }
                    }
                });
    }

    private boolean updateBusy;

    // ────────────────────── 图片附件（0.9.52） ──────────────────────

    /** 相册：系统文档选择器，只挑图片。选完压缩落地到 shots/。 */
    private void pickImage() {
        /* 【2027-01-01 改·忙时放开】图只挂 pendingImages，不碰在途回合；轮末由 endLiveTurn 自动发 */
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
        /* 【2027-01-01 改·忙时放开】同相册，进 pendingImages 轮末自动发 */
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
        /**
         * 【2026-11-23 加·麦克风】
         *
         * 授权回来时手指早抬起来了，所以**这次不补录**，只给一句「再按一次」。
         * 补录的体验更差：主人已经松手、以为说完了，浮层又自己亮起来。
         */
        if (req == REQ_VOICE_PERM) {
            boolean ok = granted.length > 0
                    && granted[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
            Toast.makeText(this, ok ? "好了，按住「说话」就行" : "没给麦克风权限，发不了语音", Toast.LENGTH_LONG).show();
            return;
        }
        if (req == REQ_NOTIFY_PERM) {
            boolean ok = granted.length > 0
                    && granted[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
            Toast.makeText(this, ok ? "好了，小鱼现在能给你发通知了" : "没给通知权限，回复完也不会再弹提醒；想在系统设置里随时补开",
                    Toast.LENGTH_LONG).show();
            releasePendingPerm("notify");
            return;
        }
        if (req == REQ_STORAGE_PERM) {
            boolean ok = granted.length > 0
                    && granted[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
            Toast.makeText(this, ok ? "好了，小鱼现在能自由看手机里的文件了" : "没给权限，只能看自己的文件区",
                    Toast.LENGTH_LONG).show();
            releasePendingPerm("files");
            return;
        }
        if (req == REQ_LOCATION_PERM) {
            boolean ok = false;
            for (int i = 0; i < perms.length && i < granted.length; i++) {
                if (android.Manifest.permission.ACCESS_FINE_LOCATION.equals(perms[i])
                        || android.Manifest.permission.ACCESS_COARSE_LOCATION.equals(perms[i])) {
                    if (granted[i] == android.content.pm.PackageManager.PERMISSION_GRANTED) ok = true;
                }
            }
            Toast.makeText(this, ok ? "好了，小鱼现在能定位到米级了（可以再让她查一次位置）"
                    : "没给位置权限，只能按网络 IP 估个大概城市", Toast.LENGTH_LONG).show();
            releasePendingPerm("location");
            return;
        }
        if (req == REQ_GALLERY_PERM) {
            final java.io.File f = pendingGalleryFile;
            final String name = pendingGalleryName;
            pendingGalleryFile = null;
            pendingGalleryName = null;
            boolean ok = granted.length > 0
                    && granted[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
            if (!ok) {
                Toast.makeText(this, "没给存储权限，存不进相册；可以改用「保存到手机本地」自己选文件夹", Toast.LENGTH_LONG).show();
                return;
            }
            if (f != null) saveImageToGallery(f, name);
            return;
        }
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
        /* 【2026-12-25 改·不再限制一次带几张图】原来这里 `pendingImages.size() >= 4` 直接弹
         * 「一次最多带 4 张图」把多的丢掉；主人要求不限制，现在挂多少收多少。
         * 体积保护仍在单张落地时做（shrinkToFile：长边 1280 / JPEG q85），
         * 内存保护靠缩略图 62dp 降采样 + 横向滚动条，不再拿张数当闸。 */
        pendingImages.add(file.getAbsolutePath());
        if (attachStrip != null && pendingImages.size() > 1
                && attachStrip.getChildCount() == pendingImages.size() - 1) {
            /* 增量追加：一次勾几十张时，别每来一张就把前面的缩略图全部重新解码一遍 */
            appendAttachCell(file.getAbsolutePath());
            attachStrip.setVisibility(View.VISIBLE);
            if (attachScroll != null) attachScroll.setVisibility(View.VISIBLE);
            return;
        }
        refreshAttachStrip();
    }

    /** 待发图片那一行：缩略图（点右上角 × 删掉）。 */
    private void refreshAttachStrip() {
        if (attachStrip == null) return;
        attachStrip.removeAllViews();
        boolean empty = pendingImages.isEmpty();
        attachStrip.setVisibility(empty ? View.GONE : View.VISIBLE);
        if (attachScroll != null) attachScroll.setVisibility(empty ? View.GONE : View.VISIBLE);
        if (empty) return;
        for (String path : pendingImages) appendAttachCell(path);
    }

    /** 造一格待发缩略图（62dp，按目标尺寸降采样解码，右上角 × 移除）。 */
    private void appendAttachCell(final String path) {
        if (attachStrip == null) return;
        final File f = new File(path);

        FrameLayout cell = new FrameLayout(this);
        android.widget.ImageView iv = new android.widget.ImageView(this);
        iv.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);
        /**
         * 缩略图按 62dp 目标尺寸解码。
         *
         * 直接 decodeFile 会按原图尺寸解（1280 长边 → 一张 6MB 的 Bitmap），
         * 挂 4 张就是 24MB，低端机直接 OOM。inSampleSize 让它一上手就小。
         * （现在张数不设上限，这条降采样更是必须的。）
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

        /**
         * 【2026-11-23 加】列表套一层限高滚动。
         *
         * 这张面板的条目数是会长的（这次刚加了「人设」，8 项）。card 是 WRAP_CONTENT
         * 挂在 FrameLayout 上、Gravity.BOTTOM，一旦总高超过屏幕，**顶上那几行会被裁掉**——
         * 不是滚动，是直接看不见，而且没有滚动条提示。
         *
         * 这里用 AT_MOST 给一个上限：内容矮就按实际高度走（外观跟以前一模一样），
         * 超了就在列表内部滚，标题和「取消」永远露在外面。
         */
        LinearLayout rows = new LinearLayout(this);
        rows.setOrientation(LinearLayout.VERTICAL);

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
            rows.addView(row);
        }

        ScrollView sv = new ScrollView(this) {
            @Override
            protected void onMeasure(int widthSpec, int heightSpec) {
                int cap = (int) (getResources().getDisplayMetrics().heightPixels * 0.62f);
                super.onMeasure(widthSpec,
                        View.MeasureSpec.makeMeasureSpec(cap, View.MeasureSpec.AT_MOST));
            }
        };
        sv.setVerticalScrollBarEnabled(false);
        sv.addView(rows, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        card.addView(sv, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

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
        FlowRow head = Ui.flowRow(this, Gravity.START);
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
                /* 在途回合不允许切走：留在抽屉里，提示一句，别把抽屉关了让人以为点动了 */
                if (session != activeSession && activeTurn != null) {
                    Toast.makeText(this, "等这一轮说完再切会话", Toast.LENGTH_SHORT).show();
                    return;
                }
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

        FlowRow row = Ui.flowRow(this);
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
        FlowRow foot = Ui.flowRow(this);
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

        FlowRow buttons = Ui.flowRow(this);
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
                    session.digest = "";
                    session.digestCount = 0;
                    session.lastPromptTokens = 0;
                    session.lastPromptAt = 0L;
                    save();
                    gcVoiceFiles();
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
                    gcVoiceFiles();
                    openDrawer();
                });
    }

    /**
     * 【2026-11-23 加·顺手清掉没人认领的语音】
     *
     * 删除/清空会话之后调用：把所有会话里还活着 voice 字段收集一遍，
     * 剩下的 rec- 与 say- 开头的文件就是垃圾了（每条几十 KB，长年累月也是几兆）。
     *
     * 为什么不做成「删一条消息就删它那个文件」：同一条语音可能被
     * 复制到另一个会话（主人手动转发的场景），也可能撤回后又被「重试」
     * 引用到 —— 单条删太容易误删。统一按「谁都没引用」来清，
     * 判断依据只有一个，不会出错。
     */
    private void gcVoiceFiles() {
        try {
            List<String> keep = new ArrayList<>();
            for (Session s : sessions) {
                for (int i = 0; i < s.messages.length(); i++) {
                    JSONObject m = s.messages.optJSONObject(i);
                    if (m == null) continue;
                    String v = m.optString("voice", "");
                    if (!v.isEmpty()) keep.add(v);
                    /* 【1.1.139 严检修·谁按会话存了盘】say 产出的语音记在 parts[].voices（{name,ms}）里，
                     * 原来只收 m.voice → 删任意会话时 VoiceStore.gc 会把别的会话 say-*.mp3 当孤儿全删，
                     * 语音气泡点开就「文件不在了」。这里把 parts.voices 一并收进保留名单。 */
                    JSONArray _parts = m.optJSONArray("parts");
                    if (_parts != null) {
                        for (int k = 0; k < _parts.length(); k++) {
                            JSONObject _part = _parts.optJSONObject(k);
                            if (_part == null) continue;
                            JSONArray _vs = _part.optJSONArray("voices");
                            if (_vs == null) continue;
                            for (int q = 0; q < _vs.length(); q++) {
                                JSONObject _vo = _vs.optJSONObject(q);
                                if (_vo == null) continue;
                                String _n = _vo.optString("name", "");
                                if (!_n.isEmpty()) keep.add(_n);
                            }
                        }
                    }
                }
            }
            com.xiaoyu.agent.mobile.voice.VoiceStore.gc(this, keep);
        } catch (Exception e) {
            /* 清不掉只是占空间，绝不能因此让删会话失败 */
        }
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
                    gcVoiceFiles();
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
                    gcVoiceFiles();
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

        FlowRow buttons = Ui.flowRow(this);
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
        /* 【1.1.12 加】当前本来就是一条消息都没发、没改名的空会话：不重复建，直接复用 */
        if (activeSession != null && isBlankDraft(activeSession)) {
            closeOverlay();
            return;
        }
        /**
         * 【0.9.53】这里不走 selectSession，所以两件本该它做的事得自己做：
         *  · 记下当前会话翻到哪儿了（不然从 A 新建会话，A 的位置就丢了）
         *  · 清掉待发图片（那是准备发给 A 的，带到新会话里点发送不是主人的意思）
         */
        if (activeSession != null) rememberScroll();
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
     * 【1.1.18 修·主人报「人设页、模型设置页等打开后手指在页面上滑动一下，页面就消失」】
     *
     * 根因：面板本体（LinearLayout）没设 clickable，手指落在文字/空白处时它不消费
     * 触摸事件，事件穿透到下面那层全屏遮罩上；遮罩只挂了 setOnClickListener ——
     * View 的点击判定只看「抬起时手指还在不在自己范围内」，全屏遮罩当然在，
     * 于是轻轻滑一下也会被当成点遮罩 → closeSheet()。
     *
     * 两件事一起修：
     *   ① 面板本体 setClickable(true)，落在面板上的触摸由它自己吃掉，不再穿透；
     *   ② 遮罩改成「按下与抬起位移不超过 touchSlop 才算点击」—— 在遮罩上滑动也不关面板。
     */
    private void bindMaskTapToClose(View mask, Runnable close) {
        final int slop = android.view.ViewConfiguration.get(this).getScaledTouchSlop();
        mask.setOnTouchListener(new View.OnTouchListener() {
            float downX;
            float downY;
            boolean moved;

            @Override
            public boolean onTouch(View v, android.view.MotionEvent e) {
                switch (e.getActionMasked()) {
                    case android.view.MotionEvent.ACTION_DOWN:
                        downX = e.getX();
                        downY = e.getY();
                        moved = false;
                        return true;
                    case android.view.MotionEvent.ACTION_MOVE:
                        if (Math.abs(e.getX() - downX) > slop
                                || Math.abs(e.getY() - downY) > slop) moved = true;
                        return true;
                    case android.view.MotionEvent.ACTION_UP:
                        if (!moved) close.run();
                        return true;
                    default:
                        return true;
                }
            }
        });
    }

    /**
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
        bindMaskTapToClose(mask, this::closeOverlay);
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
        card.setClickable(true);
        overlay.addView(card, lp);
        root.addView(overlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        overlayOpen = true;
        /* 【1.1.32 加·主人：点左上角 ≡ 开侧边栏没有动画】从左滑入 + 遮罩淡入 */
        animateLayerIn(card, mask, bottom, true);
    }

    /**
     * 【1.1.32 加·主人：所有点击后展开新界面的按钮都要有展开过程动画】
     *
     * 以前 showOverlay / showSheetLayer 都是 root.addView 直接「啪」地出现，没有任何过程。
     * 统一在这里给三种形态加过渡：
     *   · side（侧边栏）：面板从左滑入（translationX -0.86屏宽 → 0），遮罩淡入；
     *   · bottom（底部 sheet，加号面板 / 模型设置 / 人设等）：面板从屏幕下方升上来 + 遮罩淡入；
     *   · center（居中卡片）：淡入 + 轻微放大（0.92 → 1）。
     * 遮罩先透明再淡入，收起时走反向（见 animateLayerOut）。
     */
    private void animateLayerIn(View card, View mask, boolean bottom, boolean side) {
        if (card == null) return;
        try {
            if (mask != null) {
                mask.setAlpha(0f);
                mask.animate().alpha(1f).setDuration(180).start();
            }
            if (side) {
                float from = -getResources().getDisplayMetrics().widthPixels * 0.86f;
                card.setTranslationX(from);
                card.animate().translationX(0f).setDuration(LAYER_ANIM_MS)
                        .setInterpolator(new android.view.animation.DecelerateInterpolator(1.6f))
                        .start();
            } else if (bottom) {
                /* 先挪到屏幕外，等布局量出真实高度再从上滑到位（避免第一帧闪在中间） */
                card.setTranslationY(getResources().getDisplayMetrics().heightPixels);
                card.post(new Runnable() {
                    @Override public void run() {
                        int h = card.getHeight() > 0 ? card.getHeight() : Ui.dp(LocalChatActivity.this, 320);
                        card.setTranslationY(h);
                        card.animate().translationY(0f).setDuration(LAYER_ANIM_MS)
                                .setInterpolator(new android.view.animation.DecelerateInterpolator(1.6f))
                                .start();
                    }
                });
            } else {
                card.setAlpha(0f);
                card.setScaleX(0.92f);
                card.setScaleY(0.92f);
                card.animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(LAYER_ANIM_MS)
                        .setInterpolator(new android.view.animation.DecelerateInterpolator(1.6f))
                        .start();
            }
        } catch (Exception ignored) {
        }
    }

    /** 【1.1.32 加】弹层收起动画：反向滑出/缩小 + 遮罩淡出，动画完再摘视图。 */
    private void animateLayerOut(final View layer, View card, View mask, boolean bottom, boolean side) {
        if (layer == null) return;
        if (card == null || isFinishing() || isDestroyed()) {
            removeLayerSafely(layer);
            return;
        }
        try {
            if (mask != null) mask.animate().alpha(0f).setDuration(160).start();
            android.view.ViewPropertyAnimator a = card.animate()
                    .setDuration(180)
                    .setInterpolator(new android.view.animation.AccelerateInterpolator(1.4f))
                    .withEndAction(new Runnable() {
                        @Override public void run() {
                            removeLayerSafely(layer);
                        }
                    });
            if (side) {
                float to = -getResources().getDisplayMetrics().widthPixels * 0.86f;
                a.translationX(to);
            } else if (bottom) {
                a.translationY(Math.max(card.getHeight(), Ui.dp(this, 160)));
            } else {
                a.alpha(0f).scaleX(0.94f).scaleY(0.94f);
            }
            a.start();
        } catch (Exception e) {
            removeLayerSafely(layer);
        }
    }

    private void removeLayerSafely(View layer) {
        try {
            if (layer != null && layer.getParent() == root) root.removeView(layer);
        } catch (Exception ignored) {
        }
    }

    /** 【1.1.32 加】全屏看图 / 预览 / SVG 预览：淡入出现（之前是直接盖上）。 */
    private void animateViewerIn(View layer) {
        if (layer == null) return;
        try {
            layer.setAlpha(0f);
            layer.animate().alpha(1f).setDuration(180).start();
        } catch (Exception ignored) {
        }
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
        bindMaskTapToClose(mask, this::closeSheet);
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
        card.setClickable(true);
        sheet.addView(card, lp);
        root.addView(sheet, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        sheetOpen = true;
        sheetBottom = bottom;
        /* 【1.1.32 加·主人：点 + 展开面板没有动画】底部升起 / 居中淡入放大 */
        animateLayerIn(card, mask, bottom, false);
        /**
         * 【2026-12-23 修·弹层打开时别让输入法自己冒出来】
         *
         * 把焦点收在面板这层（非输入框），再把已经弹着的键盘收掉：
         * 不然表单里的 EditText 会攥着焦点，切后台回来系统自动重新弹键盘，
         * 把 root 压矮、面板被挤变形（见 showSettings 里的说明）。
         */
        sheet.setFocusableInTouchMode(true);
        sheet.requestFocus();
        hideSoftKeyboardNow();
    }

    /* ─────────────────── 【1.1.72 加·AI 请求权限并等结果续跑】 ───────────────────
     *
     * 以前存储/定位授权是「弹个框、工具当场失败，等主人开完权限再调一次工具」。
     * 主人要求改成：小鱼需要存储/定位/时间所在地时，由她（工具）代主人发起请求，
     * 工具线程等授权结果回来，主人点完允许就立刻接着干这次调用，不用再重发一遍。
     *
     * 形态约束（Android 的硬规矩）：
     *   · 运行时权限（定位、Android 10 及以下写外存）必须走 requestPermissions，
     *     结果回来在 onRequestPermissionsResult —— 那里把 pending latch 放开；
     *   · Android 11+「所有文件访问」没有运行时弹窗，必须跳系统设置页，主人开完
     *     返回 onResume —— 那里把 pending latch 放开。
     * 界面层的「去开启」按钮、手点文件区的入口走 fire-and-forget 的老路（askXxxFire），
     * 不占 pending；工具路走 askXxxAndWait，挂起工具线程等结果（带 120 秒硬超时，
     * 超时按「主人没同意」如实返回，不让工具线程无限期挂死）。
     *
     * 并发：同一时刻只允许一个 pending 权限请求。第二个工具撞上时不另起弹窗，
     * 直接返回「等当前那次授权结束再调」——避免两个弹窗叠在一起、结果串话。
     */
    private volatile java.util.concurrent.CountDownLatch pendingPermLatch;
    private volatile String pendingPermKind;

    /** 老路（界面按钮/手点入口）：只弹窗不等结果。工具路不要用这条。 */
    private void askAllFilesAccessFire() {
        ui.post(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (com.xiaoyu.agent.mobile.files.MobileFiles.hasAllFilesAccess(this)) return;
            showFilesAccessDialog();
        });
    }

    private void askLocationAccessFire() {
        ui.post(() -> {
            if (isFinishing() || isDestroyed()) return;
            boolean fine = checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED;
            if (fine) return;
            showLocationDialog();
        });
    }

    /** 工具路：存储授权。工具线程调用，一直等到结果（或 120 秒超时）才返回是否拿到。 */
    private boolean askAllFilesAccessAndWait() {
        if (com.xiaoyu.agent.mobile.files.MobileFiles.hasAllFilesAccess(this)) return true;
        java.util.concurrent.CountDownLatch latch;
        synchronized (this) {
            if (pendingPermLatch != null && pendingPermLatch.getCount() > 0) return false;
            latch = new java.util.concurrent.CountDownLatch(1);
            pendingPermLatch = latch;
            pendingPermKind = "files";
        }
        ui.post(() -> {
            if (isFinishing() || isDestroyed()) {
                latch.countDown();
                return;
            }
            if (Build.VERSION.SDK_INT >= 30) {
                showFilesAccessDialog();
            } else {
                try {
                    requestPermissions(new String[]{android.Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE_PERM);
                } catch (Exception e) {
                    latch.countDown();
                }
            }
        });
        boolean finished;
        try {
            finished = latch.await(120, java.util.concurrent.TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
        if (!finished) {
            synchronized (this) {
                if (pendingPermLatch == latch) {
                    pendingPermLatch = null;
                    pendingPermKind = null;
                }
            }
            return false;
        }
        return com.xiaoyu.agent.mobile.files.MobileFiles.hasAllFilesAccess(this);
    }

    /** 工具路：定位授权。工具线程调用，一直等到结果（或 120 秒超时）才返回是否拿到。 */
    private boolean askLocationAccessAndWait() {
        boolean fine = checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
        boolean coarse = checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION)
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
        if (fine || coarse) return true;
        java.util.concurrent.CountDownLatch latch;
        synchronized (this) {
            if (pendingPermLatch != null && pendingPermLatch.getCount() > 0) return false;
            latch = new java.util.concurrent.CountDownLatch(1);
            pendingPermLatch = latch;
            pendingPermKind = "location";
        }
        ui.post(() -> {
            if (isFinishing() || isDestroyed()) {
                latch.countDown();
                return;
            }
            showLocationDialog();
        });
        boolean finished;
        try {
            finished = latch.await(120, java.util.concurrent.TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
        if (!finished) {
            synchronized (this) {
                if (pendingPermLatch == latch) {
                    pendingPermLatch = null;
                    pendingPermKind = null;
                }
            }
            return false;
        }
        boolean f2 = checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
        boolean c2 = checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION)
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
        return f2 || c2;
    }

    /** 工具/结果回路共用：放开当前 pending 权限的 latch。只放对应 kind 的那次。 */
    private void releasePendingPerm(String kind) {
        java.util.concurrent.CountDownLatch latch;
        synchronized (this) {
            if (pendingPermLatch == null) return;
            if (kind != null && !kind.equals(pendingPermKind)) return;
            latch = pendingPermLatch;
            pendingPermLatch = null;
            pendingPermKind = null;
        }
        latch.countDown();
    }

    /** 定位说明弹窗（工具路和界面路共用；只负责弹窗与 requestPermissions，结果靠回路放 latch）。 */
    private void showLocationDialog() {
        new AlertDialog.Builder(this)
                .setTitle("让小鱼知道你在哪")
                .setMessage("查天气、找附近的东西、算路程时需要位置。允许「精确位置」后小鱼能拿到 GPS 级坐标；"
                        + "不给我也照样能聊，只是位置只能按网络 IP 估个大概城市。")
                .setNegativeButton("先不用", (d, w) -> releasePendingPerm("location"))
                .setPositiveButton("允许", (d, w) -> {
                    try {
                        requestPermissions(new String[]{
                                android.Manifest.permission.ACCESS_FINE_LOCATION,
                                android.Manifest.permission.ACCESS_COARSE_LOCATION
                        }, REQ_LOCATION_PERM);
                    } catch (Exception e) {
                        releasePendingPerm("location");
                    }
                })
                .setOnCancelListener(d -> releasePendingPerm("location"))
                .show();
    }

    /** 存储（Android 11+）说明弹窗 → 跳系统「所有文件访问」页。结果靠 onResume 放 latch。 */
    private void showFilesAccessDialog() {
        new AlertDialog.Builder(this)
                .setTitle("让小鱼自由看手机里的文件")
                .setMessage("要在手机上找文件、整理或清理文件，需要在系统页面里给小鱼开「允许访问所有文件」。"
                        + "开完回来就能用了。")
                .setNegativeButton("先不用", (d, w) -> releasePendingPerm("files"))
                .setPositiveButton("去开启", (d, w) -> {
                    try {
                        Intent i = new Intent(android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                                android.net.Uri.parse("package:" + getPackageName()));
                        startActivity(i);
                    } catch (Exception e) {
                        try {
                            startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                        } catch (Exception e2) {
                            releasePendingPerm("files");
                        }
                    }
                })
                .setOnCancelListener(d -> releasePendingPerm("files"))
                .show();
    }

    /**
     * 【1.1.72 加】首次启动请主人把小鱼的省电策略改成「无限制」。
     *
     * 回复期间本 App 靠 TurnService 前台服务 + WakeLock 保活本轮，但国产 ROM 的
     * 省电策略会冻结后台进程、延迟网络回调，长回复/工具链容易被掐。系统给的
     * REQUEST_IGNORE_BATTERY_OPTIMIZATIONS 入口只能跳到系统电池优化列表页，
     * 由主人手动把小鱼改成「不受限制」——代码改不了那个开关，所以这里是
     * 「自动拉起页面 + 说明」，不是「自动改掉」。
     * 只在第一次启动时弹一次（sp 记账 batAskDone），且当前确实没被豁免时才弹；
     * 主人已在系统里改过（isIgnoringBatteryOptimizations=true）就不再烦。
     */
    /**
     * 【1.1.108】回复完成提醒：界面不在前台、开关开着、系统通知权到手，三道都过才发一条。
     * 标题带会话名（取正在聊的那个会话的显示名，取不到回退「小鱼」），正文是回复开头节选。
     */
    private void maybeNotifyReplyDone(Turn turn, String reply) {
        try {
            if (turn == null || turn.session == null) return;
            if (!sp.getBoolean(K_NOTIFY, true)) return;
            if (com.xiaoyu.agent.mobile.net.TurnService.isForeground()) return;
            String name = "";
            try {
                int idx = sessions.indexOf(turn.session);
                name = sessionLabel(turn.session, idx < 0 ? 0 : idx);
            } catch (Throwable ignored) {}
            String prev = reply == null ? "" : reply.replaceAll("\\s+", " ").trim();
            if (prev.length() > 120) prev = prev.substring(0, 120) + "…";
            com.xiaoyu.agent.mobile.net.TurnService.notifyDone(this, name, prev);
        } catch (Throwable ignored) {}
    }

    /** 通知总开关（设置页勾选 + 工具路共用）。 */
    private boolean notifyEnabled() { return sp.getBoolean(K_NOTIFY, true); }

    /** 三档截屏总开关（设置页勾选 + 工具路共用）。 */
    private boolean screencapEnabled() { return sp.getBoolean(K_SCREENCAP, true); }

    /**
     * 【1.1.108】工具路拿通知权：Android 13+ 没权就弹系统授权框，工具线程等主人點完（120 秒硬超时）。
     * 13 以下无运行时授权、直接算有（清单声明即够）。返回现在到底有没有权。
     * 复用 pending latch 的 notify kind；结果回路在 onRequestPermissionsResult 的 REQ_NOTIFY_PERM 分支放。
     */
    private boolean ensureNotifyPermAndWait() {
        if (Build.VERSION.SDK_INT < 33) return true;
        if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                == android.content.pm.PackageManager.PERMISSION_GRANTED) return true;
        java.util.concurrent.CountDownLatch latch;
        synchronized (this) {
            if (pendingPermLatch != null && pendingPermLatch.getCount() > 0) return false;
            latch = new java.util.concurrent.CountDownLatch(1);
            pendingPermLatch = latch;
            pendingPermKind = "notify";
        }
        ui.post(() -> {
            if (isFinishing() || isDestroyed()) { latch.countDown(); return; }
            new AlertDialog.Builder(this)
                    .setTitle("让小鱼能给你发通知")
                    .setMessage("开「允许通知」后，小鱼回复完了会提醒你一声，她也能自己给你写条通知。\n\n"
                            + "不给也照样能聊——只是切后台后看不到她说完没。")
                    .setNegativeButton("先不用", (d, w) -> releasePendingPerm("notify"))
                    .setPositiveButton("允许", (d, w) -> {
                        try {
                            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},
                                    REQ_NOTIFY_PERM);
                        } catch (Exception e) {
                            releasePendingPerm("notify");
                        }
                    })
                    .setOnCancelListener(d -> releasePendingPerm("notify"))
                    .show();
        });
        boolean finished;
        try {
            finished = latch.await(120, java.util.concurrent.TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
        if (!finished) {
            synchronized (this) {
                if (pendingPermLatch == latch) { pendingPermLatch = null; pendingPermKind = null; }
            }
            return false;
        }
        return checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    /**
     * 【1.1.108】设置页「通知」开关点开当场：Android 13+ 没给通知权就地弹窗申请（一次）。
     * 已经给过/13 以下什么都不做；点拒绝不回滚勾选语义——勾选只是「想让小鱼发」，真发时还要查系统权。
     */
    private void maybeAskNotifyPermFromSettings() {
        if (Build.VERSION.SDK_INT < 33) return;
        final boolean granted;
        try {
            granted = checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED;
        } catch (Throwable e) { return; }
        if (granted) return;
        try {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY_PERM);
        } catch (Throwable ignored) {}
    }

    private static final String K_BAT_ASK = "batAskDone";

    private void maybeAskBatteryUnrestricted() {
        try {
            if (sp.getBoolean(K_BAT_ASK, false)) return;
            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
            boolean ignoring = pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
            if (ignoring) {
                sp.edit().putBoolean(K_BAT_ASK, true).apply();
                return;
            }
            // 标了记账就不再弹第二次：这一跳哪怕主人没改，也别每次启动都烦他
            sp.edit().putBoolean(K_BAT_ASK, true).apply();
            new AlertDialog.Builder(this)
                    .setTitle("让小鱼别被省电掐断")
                    .setMessage("小鱼干活（长回复、跑工具、下载）时，手机的省电策略可能把她冻结，任务会被中途掐断。\n\n"
                            + "请在系统页面里把小鱼的电池用量改成「不受限制」。这只影响小鱼自己，不影响其它应用。\n\n"
                            + "现在就去设置？")
                    .setNegativeButton("先不用", null)
                    .setPositiveButton("去设置", (d, w) -> {
                        try {
                            Intent it = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                    android.net.Uri.parse("package:" + getPackageName()));
                            startActivity(it);
                        } catch (Exception e) {
                            try {
                                startActivity(new Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                            } catch (Exception e2) {
                                Toast.makeText(this, "这台手机没有对应的电池设置页，请到系统设置→电池里手动修改", Toast.LENGTH_LONG).show();
                            }
                        }
                    })
                    .show();
        } catch (Throwable ignored) {
        }
    }

    /* ── 兼容别名：老调用点（界面按钮等）走只弹不等；工具注册改走 AndWait 版 ── */
    private void askAllFilesAccess() {
        askAllFilesAccessFire();
    }

    private void askLocationAccess() {
        askLocationAccessFire();
    }

    /** 收起输入法（不改焦点归属，谁有焦点谁自己留着；清焦点在 onStop 里做）。 */
    private void hideSoftKeyboardNow() {
        try {
            android.view.inputmethod.InputMethodManager imm =
                    (android.view.inputmethod.InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
            if (imm == null) return;
            View focus = getCurrentFocus();
            if (focus != null) imm.hideSoftInputFromWindow(focus.getWindowToken(), 0);
            else if (root != null) imm.hideSoftInputFromWindow(root.getWindowToken(), 0);
        } catch (Exception ignored) {
        }
    }

    /** 只收临时面板，侧边栏原样留着。 */
    private void closeSheet() {
        final FrameLayout old = sheet;
        sheet = null;
        sheetOpen = false;
        if (old != null) {
            /* 【1.1.32 加】收起走反向动画，动画完再摘（以前直接 removeView，面板「闪没」没有过程） */
            View card = old.getChildCount() > 1 ? old.getChildAt(1) : null;
            View mask = old.getChildCount() > 0 ? old.getChildAt(0) : null;
            animateLayerOut(old, card, mask, sheetBottom, false);
        }
    }

    private void closeOverlay() {
        // 侧边栏要收，压在它上面的临时面板当然也一起收 —— 否则面板会孤零零浮在空屏幕上
        closeSheet();
        final FrameLayout old = overlay;
        overlay = null;
        drawerList = null;
        // 【0.9.54】抽屉都摘了，这两个指针也必须跟着清 —— 留着会指向已经不在树上的旧视图，
        // 下一次 refreshDrawer() 判断「抽屉开着」时可能拿它去 removeView，白忙一场。
        drawerBody = null;
        drawerFoot = null;
        overlayOpen = false;
        /* 【1.1.32 加】侧边栏收起动画：向左滑出 + 遮罩淡出（原来是直接摘掉，没有过程） */
        if (old != null) {
            View card = old.getChildCount() > 1 ? old.getChildAt(1) : null;
            View mask = old.getChildCount() > 0 ? old.getChildAt(0) : null;
            animateLayerOut(old, card, mask, false, true);
        }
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
        // 【1.1.8】看图/预览层在最上面，返回键先收它
        if (viewerOpen) {
            closeViewer();
            return;
        }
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
        /* 【1.1.16 加】回复在跑时侧边栏也能打开了，但切到别的会话会导致在途回合
         * 的 isCurrentTurn 变 false（结果会丢、按钮还卡在「停止」），这里拦住并说清楚。 */
        if (session != activeSession && activeTurn != null) {
            Toast.makeText(this, "等这一轮说完再切会话", Toast.LENGTH_SHORT).show();
            return;
        }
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
            rememberScroll();
        }
        activeSession = session;
        input.setText("");
        /* 【1.1.12 加】切走之后，把没发过消息、也没手动改名的空会话顺手删掉 */
        dropBlankDraftsExcept(session);
        save();
        render();
    }

    /** 【1.1.12 加】空会话草稿：一条消息都没有、没手动改过名字、也没置顶。 */
    private static boolean isBlankDraft(Session s) {
        return s != null && s.messages.length() == 0
                && (s.title == null || s.title.trim().isEmpty()) && !s.pinned;
    }

    /** 删掉除 keep 以外的空会话草稿（至少留一个会话）。 */
    private void dropBlankDraftsExcept(Session keep) {
        if (sessions.size() <= 1) return;
        for (int i = sessions.size() - 1; i >= 0; i--) {
            Session s = sessions.get(i);
            if (s == keep) continue;
            if (activeTurn != null && activeTurn.session == s) continue;
            if (!isBlankDraft(s)) continue;
            sessions.remove(i);
            scrollMemory.remove(s.id);
            if (sessions.size() <= 1) break;
        }
    }

    /** 一条气泡。user 靠右、assistant 靠左，error 是提示（不算对话内容）。 */
    /**
     * 【1.1.11 加·气泡里的代码框】
     *
     * 把助手正文按 ``` 围栏拆开：普通文字照旧走 TextView（加粗等渲染不变），
     * 每段代码做成 CodeBox（等宽深色框 + 右上角 复制/放大/预览）。没有围栏就走老路。
     * 重画时先摘掉上次挂的 codeSeg 子视图，避免流式/重绘叠出两份。
     */
    private void renderAssistantBody(LinearLayout box, TextView b, String content) {
        for (int i = box.getChildCount() - 1; i >= 0; i--) {
            View v = box.getChildAt(i);
            if ("codeSeg".equals(v.getTag())) box.removeViewAt(i);
        }
        if (!ChatMd.hasCode(content)) {
            b.setVisibility(View.VISIBLE);
            b.setText(ChatMd.render(content));
            return;
        }
        int maxW = (int) (getResources().getDisplayMetrics().widthPixels * 0.84f);
        List<ChatMd.Block> blocks = ChatMd.parse(content);
        b.setVisibility(View.GONE);
        for (ChatMd.Block blk : blocks) {
            if (blk.code) {
                View cv = CodeBox.create(this, blk.lang, blk.text);
                cv.setTag("codeSeg");
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                        maxW, ViewGroup.LayoutParams.WRAP_CONTENT);
                lp.topMargin = Ui.dp(this, 4);
                lp.bottomMargin = Ui.dp(this, 4);
                box.addView(cv, lp);
            } else {
                String t = blk.text.trim();
                if (t.isEmpty()) continue;
                TextView tv = new SelTextView(this);
                tv.setText(ChatMd.render(t));
                tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
                tv.setTextColor(Ui.TEXT);
                tv.setLineSpacing(Ui.dp(this, 3), 1f);
                tv.setMaxWidth(maxW);
                tuneBubbleMinWidth(tv, maxW);
                tv.setTag("codeSeg");
                box.addView(tv);
            }
        }
    }

    /**
     * 【1.1.27 加·气泡最小宽度按实际文本兜底】
     *
     * 短句（如「小鱼在呢！」）在 WRAP_CONTENT 祖先链里第一次测量容易拿到偏窄的
     * AT_MOST，被折成两行、折完宽度就停在「最长那一行」。这里按实际正文量一遍：
     *  · 单行放得下（无硬换行、整句宽 ≤ maxWidth - 余量）→ minWidth = 整句宽 + 2px；
     *  · 否则（长句本来就该折行）→ 退回「小鱼？」3 字兜底，绝不把气泡撑爆。
     * 字符含 `**` 粗体等 Span 时走 Layout.getDesiredWidth（认 Span 宽度）。
     */
    /**
     * 【1.1.85 加】只读图片尺寸（inJustDecodeBounds，不解像素），供 addBubble 同步预留高度用。
     * 纯函数式小工具：读不到（坏图/权限/文件不在）返回 null，调用方退回原来的异步撑高。
     */
    static int[] probeImageSize(String path) {
        try {
            android.graphics.BitmapFactory.Options o = new android.graphics.BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            android.graphics.BitmapFactory.decodeFile(path, o);
            if (o.outWidth <= 0 || o.outHeight <= 0) return null;
            return new int[]{o.outWidth, o.outHeight};
        } catch (Exception e) {
            return null;
        }
    }

    private void tuneBubbleMinWidth(TextView b, int maxWidth) {
        if (b == null) return;
        CharSequence cs = b.getText();
        if (cs == null) return;
        String plain = cs.toString();
        int floor = Math.round(b.getPaint().measureText("小鱼？"));
        if (plain.indexOf('\n') >= 0 || plain.trim().isEmpty()) {
            b.setMinWidth(floor);
            return;
        }
        float w;
        try {
            w = android.text.Layout.getDesiredWidth(cs, b.getPaint());
        } catch (Throwable t) {
            w = b.getPaint().measureText(plain);
        }
        if (w <= 0 || w > maxWidth - Ui.dp(this, 2)) {
            b.setMinWidth(floor);
            return;
        }
        int want = (int) Math.ceil(w) + Math.max(2, Ui.dp(this, 1));
        b.setMinWidth(Math.max(floor, want));
    }

    /**
     * 一条气泡。
     *
     * @param msgIndex 这条消息在 {@code activeSession.messages} 里的下标；
     *                 流式过程中的临时气泡、错误提示传 -1（它们不在历史里，不能删也不能重生成）。
     */
    /**
     * 【2026-12-31 加·链接可点开】主人报：她发的链接在手机上点不了，得复制到浏览器才能开。
     * 桌面端气泡是 HTML（浏览器自己处理 &lt;a&gt;），手机端这里是 TextView —— 补齐同一体验。
     *
     * 【2027-01-01 修·主人报：包名被当成链接可点，连前面的中文也被划进链接】
     * 原来用 `Linkify.addLinks(probe, WEB_URLS)`：它把裸域名也当网址（`.mm` / `.mobile` 恰好
     * 是真 TLD），`com.tencent.mm` 就被识别成链接，边界还会把前面的中文并进去。
     * 现在改成只认显式协议或 `www.` 开头：`https://…` / `http://…` / `www.…`
     *   · 包名（com.xxx.yyy）没有协议、也不是 www. 开头 → 永远不上链接；
     *   · 只扫正文文本，不另建副本；markdown 链接已有 ClickableSpan 覆盖的同一段不重复挂；
     *   · 只放行 http/https（防 intent 花活），点网址走 LinkMovementMethod 开浏览器；
     *     没探到链接的气泡完全不动 —— 不影响 SelTextView 的选字与滚动让行。
     */
    private void applyChatLinks(TextView tv) {
        try {
            CharSequence cs = tv.getText();
            if (cs == null || cs.length() < 8) return;
            String s = cs.toString();
            java.util.regex.Matcher m = java.util.regex.Pattern.compile(
                    "(?:https?://|www\\.)[^\\s<>\"'，。；：！？、（）【】「」『』《》]+",
                    java.util.regex.Pattern.CASE_INSENSITIVE).matcher(s);
            java.util.List<int[]> hits = new java.util.ArrayList<>();
            java.util.List<String> urls = new java.util.ArrayList<>();
            while (m.find()) {
                int st = m.start(), en = m.end();
                /* 剥掉句尾标点 / 右括号（链接后面常跟「。」或「)」） */
                while (en > st && ".,;:!?)]}>\"'，。；：！？、）】」』》".indexOf(s.charAt(en - 1)) >= 0) en--;
                if (en - st < 5) continue;
                String raw = s.substring(st, en);
                String url = raw.regionMatches(true, 0, "www.", 0, 4) ? "http://" + raw : raw;
                if (!(url.startsWith("http://") || url.startsWith("https://"))) continue;
                hits.add(new int[]{st, en});
                urls.add(url);
            }
            if (hits.isEmpty()) return;
            android.text.Spannable sp;
            if (cs instanceof android.text.Spannable) {
                sp = (android.text.Spannable) cs;
            } else {
                sp = new android.text.SpannableStringBuilder(cs);
                tv.setText(sp);
            }
            int added = 0;
            for (int i = 0; i < hits.size(); i++) {
                int st = hits.get(i)[0], en = hits.get(i)[1];
                boolean covered = false;
                for (android.text.style.ClickableSpan e0
                        : sp.getSpans(st, en, android.text.style.ClickableSpan.class)) {
                    if (sp.getSpanStart(e0) <= st && sp.getSpanEnd(e0) >= en) { covered = true; break; }
                }
                if (covered) continue;
                sp.setSpan(new android.text.style.URLSpan(urls.get(i)), st, en, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                added++;
            }
            if (added == 0) return;
            tv.setText(sp);
            tv.setMovementMethod(android.text.method.LinkMovementMethod.getInstance());
            tv.setHighlightColor(0x337788ff);
        } catch (Throwable ignored) { /* 链接点不开是小事，绝不能连累正文渲染 */ }
    }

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

        /* 【1.1.15 改】用 SelTextView：可选中，但手指落在文字上拖动时把滚动让给外层
         * ScrollView（以前 selectable TextView 抢走拦截权，字下面的话很难滑得到） */
        TextView b = new SelTextView(this);
        /* 【1.1.10 加】助手消息把 `**字**` 渲染成真加粗（以前原样打出星号）；用户/错误气泡不动 */
        b.setText(me || err ? content : ChatMd.render(content));
        /* 【2026-12-31 加·链接可点开】正文里的网址自动变可点（点一下开浏览器） */
        applyChatLinks(b);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        b.setTextColor(me ? 0xFFffffff : (err ? Ui.ERR_TEXT : Ui.TEXT));
        b.setLineSpacing(Ui.dp(this, 3), 1f);
        // 最宽占屏幕八成，再长就自己换行（TextView 自己的上限，不用外面套壳）
        int bubbleMax = (int) (getResources().getDisplayMetrics().widthPixels * 0.82f);
        b.setMaxWidth(bubbleMax);
        /* 【1.1.15 钉住·超长句也不许冲出气泡】明确关掉横向滚动 + 任意长串（URL、无空格英文）
         * 超出行宽时在框内折行，不会顶宽气泡或横着溢出屏幕。 */
        b.setHorizontallyScrolling(false);
        b.setBreakStrategy(android.text.Layout.BREAK_STRATEGY_HIGH_QUALITY);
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
         *
         * 【2026-11-23 修·主人说「我发的消息宽了一截」】
         *
         * 上一版这里写的是 measureText("小鱼？") + 22dp。那 22dp 是**重复计算**的
         * 内边距 —— 外面那个 box 已经给了左右各 11dp（合计正好 22dp），
         * TextView 自己不需要再留一份。于是每个短气泡都被白撑宽 22dp：
         * 三个字的气泡本该 67dp，实际画成 89dp，右边空出一大块，
         * 长得就像「气泡和字不贴合」。
         *
         * 为什么助手的泡泡看着舒服：她的字多，实际宽度早就顶到 maxWidth 了，
         * minWidth 根本不起作用；只有短句（基本都是主人发的那几个字）才暴露这个偏差。
         *
         * 现在只留文字本身的宽度 —— 刚好够「小鱼？」横排一行，一像素都不多给。
         */
        /* 【1.1.27 改·短句气泡不再无故折行（「小鱼在呢！」被折成「小鱼在」+「呢！」）】
         * 原来只兜「小鱼？」3 个字的 minWidth —— 比 3 个字长的短句（5 个字）就没兜住：
         * 气泡在 WRAP_CONTENT 祖先链里第一次量到偏窄的 AT_MOST，按 4 个字折行，
         * 折完宽度就停在「最长那一行」，后面空一大块（拉起输入法触发整体重排才恢复）。
         * 现在按实际文本量：单行放得下（宽度 ≤ 82% 屏且无硬换行）就把 minWidth 顶到
         * 「整句宽 + 2px 余量」，测量口径差的那几个像素也一起兜住；
         * 只有真的该折行的长句才退回「小鱼？」兜底。 */
        tuneBubbleMinWidth(b, bubbleMax);
        b.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {
                tuneBubbleMinWidth(b, bubbleMax);
            }
            @Override public void afterTextChanged(android.text.Editable s) { }
        });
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
            /* 【1.1.85 修·带图三行只显示两行】
             * 主人真机反馈（1.1.83/1.1.84 同框后）：带图三行文字只显示两行，纯文字同句三行全在。
             * 1.1.84 猜「剥占位后没重算最小宽」并补了一次 tune——没打中：用户消息走
             * renderMessageBubbles，占位在进 addBubble 前就被剥掉（4397 行），那次 setText
             * 的文本一直是干净的，重算等于空转。
             * 真根在异步落位：图走 loadImageInto 后台解码，缓存未命中时第一帧先按「没图」量：
             * 占位文字框按气泡 box 的 WRAP_CONTENT 收到窄宽，文字在窄宽下折成三行并按三行
             * 布局；图落位后 box 不重测（ImageView 撑高、TextView 维持旧布局宽），文字区只有
             * 两行高、第三行被气泡底边裁掉，与「纯文字正常」形成对照。发送那一帧图的解码还没落，
             * finishRender→scrollToBottomReliably 的 900ms 贴底窗也赶不上慢解码，
             * 「顶出视口」与「裁剪」叠加，对外都是只见两行。
             * 修法：画图前主线程同步只读 bounds 给每张图定死显式宽高（解码像素不在这一帧
             * 出现，只占位——Bounds 解码不读像素，比整图解码便宜得多），第一帧测量就带上
             * 图的最终高度，文字与气泡在同一帧定版，贴底时序不再依赖解码速度。
             * 缓存命中时 bitmap 已就绪，量一次 bounds 仍最便宜，不改同步填图路径。 */
            int maxH = (int) (getResources().getDisplayMetrics().heightPixels * 0.45f);
            for (String path : shownImages) {
                ImageView iv = new ImageView(this);
                iv.setAdjustViewBounds(true);
                iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
                iv.setMaxWidth(maxW);
                iv.setMaxHeight(maxH);
                /* 同步预留高度（bounds 只读尺寸、不解像素，见上）。读不到尺寸就保持旧行为：
                 * 不设显式高，loadImageInto 解码完再撑高，由贴底窗口兜底。 */
                int[] size = probeImageSize(path);
                if (size != null) {
                    int iw = Math.min(maxW, size[0]);
                    int ih = (int) Math.round(size[1] * (iw / (double) Math.max(1, size[0])));
                    ih = Math.max(1, Math.min(maxH, ih));
                    iv.setLayoutParams(new LinearLayout.LayoutParams(iw, ih));
                }
                iv.setContentDescription("消息里的图片，点一下放大，长按保存");
                /* 圆角：跟气泡的 12dp 一致，图片边角不再硬切 */
                iv.setBackground(Ui.round(Ui.LINE, 10, this));
                iv.setClipToOutline(true);
                /* 【2026-12-23 1.1.8 改】点一下 → 全屏放大查看（可捏合/双击缩放）；长按 → 弹「保存到相册 / 保存到手机本地」菜单 */
                final String imgPath = path;
                final String imgName = new java.io.File(path).getName();
                iv.setOnClickListener(v -> openImageViewer(imgPath, imgName));
                iv.setOnLongClickListener(v -> {
                    showImageMenu(imgPath, imgName);
                    return true;
                });
                loadImageInto(iv, path, maxW);
                /* 【1.1.85】上面同步量过尺寸时 LayoutParams 已带显式宽高（见循环头注释），
                 * 这里只补下边距，别用 WRAP_CONTENT 把预留高度冲掉；没量到才退回 WRAP_CONTENT。 */
                LinearLayout.LayoutParams ilp = iv.getLayoutParams() instanceof LinearLayout.LayoutParams
                        ? (LinearLayout.LayoutParams) iv.getLayoutParams()
                        : new LinearLayout.LayoutParams(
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
                b.setText(me || err ? stripped : ChatMd.render(stripped));
                /* 【1.1.84/1.1.85】这里保留一次重算：parts 路径（assistant 带图）进 addBubble
                 * 时文本还带占位，这次按干净文本重算最小宽是对的；用户消息路径占位已在
                 * renderMessageBubbles 剥掉，这次重算相当于空转，无害。带图三行只剩两行的
                 * 真主因是上面的异步落位预留高度（1.1.85），不在这。 */
                tuneBubbleMinWidth(b, bubbleMax);
            }
        }
        box.addView(b);
        /* 【1.1.11 加】助手正文带 ``` 围栏代码 → 渲染成独立代码框（复制/放大/预览） */
        final boolean assistantBody = !me && !err;
        final boolean bodyHasCode = assistantBody && ChatMd.hasCode(content);
        if (bodyHasCode) {
            renderAssistantBody(box, b, content);
        }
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
        if (!bodyHasCode && shouldCollapse(role, content, msgIndex)) {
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
                    /* 收起时要让气泡自己露出来，否则主人收完发现眼前是空的。
                     * 【1.1.16 修】以前用 box.getTop()——那是相对气泡自己容器的局部坐标（≈0），
                     * 滚过去等于直接跳回列表顶部（以前的消息位置）。改成累加到 list 的偏移。 */
                    scroll.post(() -> {
                        int y = offsetInList(box) - Ui.dp(this, 60);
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
        /* 【1.1.29 改·主人 17:11：消息操作菜单（复制 / 删除这条）由长按改成双击触发】
         * 长按留给可选中文字选词/选句；双击弹菜单。挂在 box 和里面所有子视图上，
         * 不管双击落在气泡文字还是代码块上都能触发；普通的单击、拖动、长按都不拦。 */
        if (msgIndex >= 0) {
            bindDoubleTapTree(box, () -> showMessageActions(msgIndex, role, content));
        }

        rowWrap.addView(box, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        list.addView(rowWrap, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return b;
    }

    /**
     * 【1.1.23 加·分气泡由她决定】她自己在正文里写 [[气泡]] 来切分聊天气泡（单独一行/行内都认）。
     * 切分逻辑抽到 BubbleSplit（纯 Java、零 android 依赖），离机哨兵能直接 javac 真跑。
     */
    private static List<String> splitSegments(String content) {
        /* 【1.1.28 加】剥掉零宽/不可见字符再切：纯 U+200B 的正文切出来是空的，不画空气泡 */
        return BubbleSplit.split(ChatMd.stripInvisible(content));
    }

    /** 存档里的 files 数组（send_file 交出去的文件气泡）：每项 {name, where, size}。 */
    private static JSONArray filesOf(JSONObject m) {
        if (m == null) return null;
        JSONArray arr = m.optJSONArray("files");
        return (arr == null || arr.length() == 0) ? null : arr;
    }

    /**
     * 【1.1.23 加】把一条消息画成若干独立气泡：
     *   · 每个图片一个图片气泡；
     *   · 正文按她写的 [[气泡]] 切段，每段一个文字气泡（代码围栏/表格/列表都留在同一段里）；
     *   · 每个文件（send_file 交出去的）一个文件卡片气泡。
     * 返回第一个气泡（语音条/思考框/搜索跳转挂在它上面），没有则返回 null。
     *
     * 【1.1.83 改·图回同一气泡】主人反馈「连图带话发，她看的不是一个气泡」——
     * 1.1.23 把图拆成独立气泡，老 addBubble(imageNames) 同框路径（图在上、字在下）被绕过了。
     * 改回同框：图跟进**第一段**文字气泡的 box；只剩占位符（纯发图）时第一段画成只有图框。
     * 剥占位这一步仍由本函数兜住（addBubble 内部对同框图也会剥一次，幂等）。
     */
    private TextView renderMessageBubbles(String role, String content, int msgIndex, boolean hit,
                                         List<String> imageNames, JSONArray files) {
        TextView first = null;
        boolean assistant = !"user".equals(role) && !"error".equals(role);
        /* 【1.1.24 修·带图消息下一行多出「[图片]」占位符】
         * 存档里 flatText 会把图片变成正文末尾的 "[图片]" / "[图片 ×N]"（给眼睛看、给搜索用）；
         * 1.1.23 改成图片单独成气泡后剥占位的代码被绕过，现随同框图一起在本函数剥掉。 */
        String shownContent = content;
        if (imageNames != null && !imageNames.isEmpty() && shownContent != null) {
            shownContent = shownContent.replaceAll("\\n?\\[图片(?: ×\\d+)?\\]\\s*$", "").trim();
        }
        /* 【1.1.98 修·主人：路径节不要显示在屏幕上】「【主人随这条消息一起发来的图片】」
         * 路径节本是只进模型请求副本的东西（存档本体是 flatText 占位）；但老存档
         * 或误落盘时会原样上屏——渲染口总闸：显示文本先把路径节及其尾注剥干净。
         * 只动屏幕显示，不动存档本体、不动发给模型的副本。 */
        if (shownContent != null && shownContent.contains("【主人随这条消息一起发来的图片】")) {
            int _cut = shownContent.indexOf("【主人随这条消息一起发来的图片】");
            shownContent = shownContent.substring(0, _cut).trim();
        }
        /* 【1.1.100】老存档兼容：以前纯发图自动带的「看看这张图」只剩图、没别的话时不上屏 */
        if (shownContent != null && "看看这张图".equals(shownContent.trim())
                && imageNames != null && !imageNames.isEmpty()) shownContent = "";
        List<String> segs = splitSegments(shownContent);
        /* 【1.1.98 改·主人令：图片与文本不要显示在同一个气泡里】
         * 图先各自独立成气泡（addImageBubble，同框路径只剩 addBubble 内部兜底、
         * 桌面/流式共用），文字段一律纯文字气泡；纯发图（只有占位剥完为空）
         * 就只画图气泡、不留空气泡。顺序：图在前、文字在后（跟发送时预览一致）。 */
        if (imageNames != null) {
            for (String name : imageNames) {
                File f = imageFile(name);
                if (f != null) addImageBubble(f.getAbsolutePath(), role);
            }
        }
        for (int s = 0; s < segs.size(); s++) {
            TextView b = addBubble(role, segs.get(s), msgIndex, hit, null);
            if (first == null) first = b;
            if (assistant && b != null) renderTailBubble = b;
        }
        if (files != null) {
            for (int k = 0; k < files.length(); k++) {
                JSONObject fo = files.optJSONObject(k);
                if (fo == null) continue;
                TextView fb = addFileBubble(fo, role);
                if (first == null) first = fb;
            }
        }
        return first;
    }

    /**
     * 【1.1.24 加·按段重放历史】把带 parts 的一条 assistant 消息按段画出来：
     * 每段 = 该段思考折叠框 + 该段可点开的工具灰字行 + 该段正文按 [[气泡]] 拆出的气泡。
     * 图片、文件气泡照旧各占一行。返回第一个气泡（语音条/搜索跳转用）。
     *
     * 【1.1.98 改】图与文本分气泡。
     * 【1.1.100 改】图/文件按产出段落位（parts.images/files），整条开头的画法 retired；
     * 没被任何段认领的在整条末尾兜底（最新消息位置，不丢）。
     */
    private TextView renderPartsMessage(JSONArray parts, int msgIndex, boolean hit,
                                        List<String> imageNames, JSONArray files) {
        TextView first = null;
        String role = "assistant";
        /* 【1.1.100 改·按段落位】图/文件跟着产出它的那一段画（parts.images/parts.files）：
         * 干活中出图就画在当时那段位置，收尾重画不跳位——以前整条图全画在最前面，
         * 看着像「图跑到以前的消息位置了」。哪个段没记到图（老存档/子 Agent 产出），
         * 剩余的图在循环后统一画在整条末尾兜底（落到最新消息位置，不丢）。
         * 【1.1.98】图与文本仍分气泡：各自独立 addImageBubble。 */
        java.util.Set<String> _placedImgs = new java.util.HashSet<>();
        java.util.Set<String> _placedFiles = new java.util.HashSet<>();
        for (int k = 0; k < parts.length(); k++) {
            JSONObject part = parts.optJSONObject(k);
            if (part == null) continue;
            String text = part.optString("text", "");
            List<String> segs = splitSegments(text);
            TextView firstOfPart = null;
            if (segs.isEmpty()) {
                /* 这一段只有思考/工具、没正文：挂一个隐形的锚点气泡，让思考框和工具行有地方放。
                 * 【1.1.98 改】图不再搭锚点同框：先在整条开头各自独立成气泡（见函数头
                 * 的 imagesPending 首次落点处理），锚点只管思考/工具挂靠、没有图就藏。 */
                TextView anchor = addBubble(role, " ", msgIndex, hit, null);
                anchor.setVisibility(View.GONE);
                firstOfPart = anchor;
                if (first == null) first = anchor;
            } else {
                for (String seg : segs) {
                    /* 【1.1.98 改】图独立气泡在本函数头处理，不再跟第一段同框 */
                    TextView b = addBubble(role, seg, msgIndex, hit, null);
                    if (first == null) first = b;
                    if (firstOfPart == null) firstOfPart = b;
                    if (b != null) renderTailBubble = b;
                }
            }
            if (firstOfPart == null) continue;
            try {
                LinearLayout parent = (LinearLayout) firstOfPart.getParent();
                String past = part.optString("reasoning", "");
                if (!TextUtils.isEmpty(past)) {
                    LinearLayout think = buildThinkBox(null);
                    think.setVisibility(View.VISIBLE);
                    LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    tlp.bottomMargin = Ui.dp(this, 6);
                    parent.addView(think, 0, tlp);
                    if (think.getChildCount() > 1) {
                        ((TextView) think.getChildAt(1)).setText(past);
                    }
                    TextView head = (TextView) think.getChildAt(0);
                    head.setText("已思考 " + past.length() + " 字 ▾");
                    final LinearLayout thinkRef = think;
                    final TextView bodyRef = (TextView) think.getChildAt(1);
                    final TextView headRef = head;
                    final boolean[] open = {false};
                    headRef.setOnClickListener(v -> {
                        boolean wasOpen = bodyRef.getVisibility() == View.VISIBLE;
                        open[0] = !open[0];
                        bodyRef.setVisibility(open[0] ? View.VISIBLE : View.GONE);
                        headRef.setText(open[0] ? "已思考 ▴" : "已思考 " + past.length() + " 字 ▾");
                        /* 【1.1.34 修】展开时滚到这块顶部（原样保留）；收起时**不许视野乱跳** ——
                         * 记下这个框在视口里的位置，收完还原回去（见 keepAnchor）。 */
                        if (open[0]) revealExpanded(thinkRef);
                        else if (wasOpen) keepAnchor(thinkRef, viewportTopOf(thinkRef));
                    });
                    /* 【1.1.34 修·主人：点开思考链后点里面的内容，不会闭合，而是弹一下】
                     *
                     * ① 正文原先根本没有点击处理（只有头部能点），点正文只会拿到焦点；
                     * ② 外层又挂了双击菜单（bindDoubleTapTree 会把 touch 挂在 think 和它所有子视图上），
                     *    单击虽然放行，但焦点切换 + 内容收起时列表高度突变，看起来就是「弹一下」。
                     * 现在：正文单击 = 收起（跟头部同效，不消费事件，选字/滚动不受影响），
                     * 双击菜单只留在头部（头部本来就能点，不会跟正文抢手势）。 */
                    onSingleTap(bodyRef, () -> {
                        if (bodyRef.getVisibility() != View.VISIBLE) return;
                        int top = viewportTopOf(thinkRef);
                        open[0] = false;
                        bodyRef.setVisibility(View.GONE);
                        headRef.setText("已思考 " + past.length() + " 字 ▾");
                        keepAnchor(thinkRef, top);
                    });
                    /* 【1.1.29 加·消息操作改双击】思考框是在 addBubble 之后才挂进气泡的，
                     * 那时 bindDoubleTapTree 已经跑完，这里补挂一次，双击思考框也能弹菜单。
                     * 【1.1.34 改】只挂头部：挂整块会跟「点正文收起」抢手势。
                     * 工具行不挂：它的详情本身要点一下展开/收起，双击会和单击冲突。 */
                    final String thinkCopy = text;
                    bindDoubleTapTree(headRef, () -> showMessageActions(msgIndex, "assistant", thinkCopy));
                }
                JSONArray tools = part.optJSONArray("tools");
                if (tools != null && tools.length() > 0) {
                    LinearLayout box = new LinearLayout(this);
                    box.setOrientation(LinearLayout.VERTICAL);
                    for (int t = 0; t < tools.length(); t++) {
                        JSONObject rec = tools.optJSONObject(t);
                        if (rec == null) continue;
                        box.addView(buildToolRow(rec, true));
                    }
                    LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    blp.bottomMargin = Ui.dp(this, 4);
                    parent.addView(box, Math.min(parent.getChildCount(), 1), blp);
                }
                /* 【#815】子卡柜子跟着段重放：挂在工具行容器之后（index 2 附近，与 live 同序），
                 * 思考一条都没有时卡里明说「本轮无思考内容」。老存档没 subs 字段直接跳过。 */
                JSONArray subs = part.optJSONArray("subs");
                if (subs != null && subs.length() > 0) {
                    LinearLayout sbox = new LinearLayout(this);
                    sbox.setOrientation(LinearLayout.VERTICAL);
                    for (int t = 0; t < subs.length(); t++) {
                        JSONObject card = subs.optJSONObject(t);
                        if (card == null) continue;
                        View cv = buildSubCardFromJson(card);
                        if (cv != null) sbox.addView(cv);
                    }
                    LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                    slp.bottomMargin = Ui.dp(this, 4);
                    parent.addView(sbox, Math.min(parent.getChildCount(), 2), slp);
                }
            } catch (Exception e) { /* 某段过程画不出就不画，不影响正文 */ }
            /* 【1.1.100】本段的图/文件画在本段正文之后（独立气泡，位置跟着产出段走） */
            JSONArray pImgs = part.optJSONArray("images");
            if (pImgs != null) {
                for (int u = 0; u < pImgs.length(); u++) {
                    String nm = pImgs.optString(u, "");
                    if (nm.isEmpty()) continue;
                    _placedImgs.add(nm);
                    File f = imageFile(nm);
                    if (f != null) addImageBubble(f.getAbsolutePath(), role);
                }
            }
            JSONArray pFiles = part.optJSONArray("files");
            if (pFiles != null) {
                for (int u = 0; u < pFiles.length(); u++) {
                    JSONObject fo = pFiles.optJSONObject(u);
                    if (fo == null) continue;
                    String wh = fo.optString("where", "");
                    if (!wh.isEmpty()) _placedFiles.add(wh);
                    addFileBubble(fo, role);
                }
            }
            /* 【1.1.139 加】本段 say 产出的语音气泡按段重放（跟图/文件同位置口径） */
            JSONArray pVoices = part.optJSONArray("voices");
            if (pVoices != null) {
                for (int u = 0; u < pVoices.length(); u++) {
                    JSONObject vo = pVoices.optJSONObject(u);
                    if (vo != null) addVoiceBubble(vo, role);
                }
            }
        }
        /* 【1.1.100】整条兜底：没被任何一段认领的图/文件画在本条末尾（最新消息位置，不丢） */
        if (imageNames != null) {
            for (String name : imageNames) {
                if (_placedImgs.contains(name)) continue;
                File f = imageFile(name);
                if (f != null) addImageBubble(f.getAbsolutePath(), role);
            }
        }
        if (files != null) {
            for (int k = 0; k < files.length(); k++) {
                JSONObject fo = files.optJSONObject(k);
                if (fo == null) continue;
                if (!_placedFiles.isEmpty() && _placedFiles.contains(fo.optString("where", ""))) continue;
                TextView fb = addFileBubble(fo, role);
                if (first == null) first = fb;
            }
        }
        return first;
    }

    /** 【1.1.23 加】每张图片独立一个气泡（不再和文字挤在同一个气泡里）。 */
    private void addImageBubble(final String absPath, String role) {
        boolean me = "user".equals(role);
        LinearLayout rowWrap = new LinearLayout(this);
        rowWrap.setOrientation(LinearLayout.HORIZONTAL);
        rowWrap.setGravity(me ? Gravity.END : Gravity.START);
        rowWrap.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 6));

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int p = Ui.dp(this, 5);
        box.setPadding(p, p, p, p);
        box.setBackground(Ui.roundStroke(Ui.PANEL, Ui.LINE, 12, this));

        int maxW = (int) (getResources().getDisplayMetrics().widthPixels * 0.58f);
        ImageView iv = new ImageView(this);
        iv.setAdjustViewBounds(true);
        iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
        iv.setMaxWidth(maxW);
        iv.setMaxHeight((int) (getResources().getDisplayMetrics().heightPixels * 0.45f));
        iv.setContentDescription("消息里的图片，点一下放大，长按保存");
        /* 圆角：跟气泡的 12dp 一致，图片边角不再硬切 */
        iv.setBackground(Ui.round(Ui.LINE, 10, this));
        iv.setClipToOutline(true);
        final String imgPath = absPath;
        final String imgName = new File(absPath).getName();
        iv.setOnClickListener(v -> openImageViewer(imgPath, imgName));
        iv.setOnLongClickListener(v -> {
            showImageMenu(imgPath, imgName);
            return true;
        });
        loadImageInto(iv, absPath, maxW);
        box.addView(iv);
        rowWrap.addView(box, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        list.addView(rowWrap, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
    }

    /**
     * 【1.1.139 加】语音气泡：say 合成的语音画成一条可点的语音条（跟主人录音那条同款横条），
     * 独立一行挂在聊天里——不是文件附件。文件不在（被清过）返回 null（不画空气泡）。
     */
    private View addVoiceBubble(JSONObject vo, String role) {
        if (vo == null) return null;
        String name = vo.optString("name", "");
        if (TextUtils.isEmpty(name)) return null;
        File vf = com.xiaoyu.agent.mobile.voice.VoiceStore.resolve(this, name);
        if (vf == null) return null;
        boolean me = "user".equals(role);
        LinearLayout rowWrap = new LinearLayout(this);
        rowWrap.setOrientation(LinearLayout.HORIZONTAL);
        rowWrap.setGravity(me ? Gravity.END : Gravity.START);
        rowWrap.setPadding(0, Ui.dp(this, 4), 0, Ui.dp(this, 4));

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int p = Ui.dp(this, 5);
        box.setPadding(p, p, p, p);
        box.setBackground(Ui.roundStroke(Ui.PANEL, Ui.LINE, 12, this));
        View strip = com.xiaoyu.agent.mobile.voice.VoiceBubble.create(
                this, vf.getAbsolutePath(), me, vo.optInt("ms", 0));
        box.addView(strip);
        rowWrap.addView(box, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        list.addView(rowWrap, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return rowWrap;
    }

    /** 【1.1.23 加】每个文件独立一个卡片气泡（send_file 交出来的，已存在 下载/小鱼Agent/）。 */
    private TextView addFileBubble(final JSONObject fo, String role) {
        boolean me = "user".equals(role);
        String name = fo.optString("name", "文件");
        String where = fo.optString("where", "");
        long size = fo.optLong("size", 0);
        String whereShown = where.startsWith("Download/")
                ? "下载/" + where.substring("Download/".length()) : where;

        LinearLayout rowWrap = new LinearLayout(this);
        rowWrap.setOrientation(LinearLayout.HORIZONTAL);
        rowWrap.setGravity(me ? Gravity.END : Gravity.START);
        rowWrap.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 6));

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int p = Ui.dp(this, 11);
        box.setPadding(p, Ui.dp(this, 9), p, Ui.dp(this, 9));
        box.setBackground(me ? Ui.round(Ui.ACCENT, 12, this)
                : Ui.roundStroke(Ui.PANEL, Ui.LINE, 12, this));

        TextView title = Ui.text(this, "📄 " + name, 14.5f, me ? 0xFFffffff : Ui.TEXT, true);
        title.setMaxWidth((int) (getResources().getDisplayMetrics().widthPixels * 0.72f));
        title.setSingleLine(false);
        box.addView(title);
        String sub = "";
        if (!TextUtils.isEmpty(whereShown)) sub = "已存到 " + whereShown;
        if (size > 0) sub += (sub.isEmpty() ? "" : " · ") + fmtBytes(size);
        if (!sub.isEmpty()) {
            TextView st = Ui.text(this, sub, 12f, me ? 0xFFE8F4FF : Ui.DIM, false);
            st.setPadding(0, Ui.dp(this, 3), 0, 0);
            box.addView(st);
        }
        /* 【1.1.26 改·点一下直接打开看】原来点一下只弹 Toast 报保存路径，
         * 主人说 SVN/PNG 这些发过来的文件点不开 —— 现在还原真实路径后进统一预览：
         * 图片全屏看、SVG 用 WebView 渲染、文本/PDF/Word 提取正文。 */
        box.setOnClickListener(v -> openProducedFile(name, where));
        rowWrap.addView(box, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        list.addView(rowWrap, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return title;
    }

    /** 【1.1.26 加】文件气泡点击：后台定位真实文件（可能要查 MediaStore），再走统一预览。 */
    private void openProducedFile(final String name, final String where) {
        if (TextUtils.isEmpty(where) && TextUtils.isEmpty(name)) {
            Toast.makeText(this, "这个文件没有记录保存位置", Toast.LENGTH_SHORT).show();
            return;
        }
        new Thread(() -> {
            final java.io.File f = resolveProducedFile(name, where);
            ui.post(() -> {
                if (isFinishing()) return;
                if (f == null || !f.isFile()) {
                    String shown = TextUtils.isEmpty(where) ? name : where;
                    Toast.makeText(this, "找不到这个文件了（可能被移动或删除）：" + shown, Toast.LENGTH_LONG).show();
                    return;
                }
                openFilePreview(f);
            });
        }, "open-produced").start();
    }

    /**
     * 【1.1.26 加】把文件气泡里记的 where（形如「Download/小鱼Agent/xxx.svg」）还原成真实文件：
     *   1) where 本身是绝对路径：直接用；
     *   2) 公共下载目录（Environment.DIRECTORY_DOWNLOADS 就是 Download）+ where 去掉前缀；
     *   3) 按文件名去 公共下载/小鱼Agent/ 找；
     *   4) 没开「所有文件访问权限」时直接读公共目录会被分区存储拦：问 MediaStore.Downloads
     *      要一份（本应用自己写进去的那条，读得到），拷到 cacheDir/preview 再看。
     * 返回 null 表示真找不到。
     */
    private java.io.File resolveProducedFile(String name, String where) {
        String w = where == null ? "" : where.trim();
        String baseName = w.isEmpty() ? "" : w.substring(w.lastIndexOf('/') + 1);
        if (baseName.isEmpty()) baseName = name == null ? "" : name.trim().replace('\\', '/');
        if (baseName.contains("/")) baseName = baseName.substring(baseName.lastIndexOf('/') + 1);
        if (w.startsWith("/")) {
            java.io.File abs = new java.io.File(w);
            if (abs.isFile()) return abs;
        }
        try {
            java.io.File dl = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            if (!w.isEmpty()) {
                String sub = w;
                if (sub.startsWith(Environment.DIRECTORY_DOWNLOADS + "/")) {
                    sub = sub.substring(Environment.DIRECTORY_DOWNLOADS.length() + 1);
                } else if (sub.startsWith("下载/")) {
                    sub = sub.substring("下载/".length());
                }
                if (!sub.isEmpty() && !sub.contains("..")) {
                    java.io.File f = new java.io.File(dl, sub);
                    if (f.isFile()) return f;
                }
            }
            if (!baseName.isEmpty() && !baseName.contains("..")) {
                java.io.File f = new java.io.File(new java.io.File(dl, "小鱼Agent"), baseName);
                if (f.isFile()) return f;
            }
        } catch (Throwable ignore) {
        }
        if (Build.VERSION.SDK_INT >= 29 && !baseName.isEmpty() && !baseName.contains("..")) {
            android.database.Cursor cur = null;
            try {
                cur = getContentResolver().query(
                        MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                        new String[]{MediaStore.MediaColumns._ID,
                                MediaStore.MediaColumns.DISPLAY_NAME,
                                MediaStore.MediaColumns.RELATIVE_PATH},
                        MediaStore.MediaColumns.DISPLAY_NAME + "=?",
                        new String[]{baseName},
                        MediaStore.MediaColumns.DATE_MODIFIED + " DESC");
                android.net.Uri hit = null;
                while (cur != null && cur.moveToNext()) {
                    String rel = cur.getString(2);
                    if (rel == null || !rel.contains("小鱼Agent")) continue;
                    hit = android.content.ContentUris.withAppendedId(
                            MediaStore.Downloads.EXTERNAL_CONTENT_URI, cur.getLong(0));
                    break;
                }
                if (hit != null) {
                    java.io.File dir = new java.io.File(getCacheDir(), "preview");
                    if (!dir.exists()) dir.mkdirs();
                    java.io.File out = new java.io.File(dir, baseName);
                    try (InputStream in = getContentResolver().openInputStream(hit);
                         OutputStream os = new java.io.FileOutputStream(out)) {
                        if (in == null) return null;
                        byte[] buf = new byte[64 * 1024];
                        int n;
                        while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
                    }
                    if (out.isFile() && out.length() > 0) return out;
                }
            } catch (Throwable ignore) {
            } finally {
                if (cur != null) {
                    try {
                        cur.close();
                    } catch (Exception ignore) {
                    }
                }
            }
        }
        return null;
    }

    /** 老签名：临时气泡 / 错误提示用，默认不在历史里。 */
    private TextView addBubble(String role, String content) {
        return addBubble(role, content, -1);
    }

    /**
     * 【1.1.29 加·消息操作改双击】
     *
     * 把「双击」挂在 v 和它所有子孙上：第一次按下只记时间/坐标并返回 false
     * （单击、拖动、长按选词全不受影响）；在双击时限内、位移不超过 touchSlop
     * 的第二次按下 → 触发 action 并吃掉这一次手势（返回 true），免得同时触发
     * 可选中文字的「双击选词」。
     */
    private void bindDoubleTapTree(View v, final Runnable action) {
        if (v == null) return;
        final int slop = android.view.ViewConfiguration.get(this).getScaledTouchSlop();
        final long timeout = android.view.ViewConfiguration.getDoubleTapTimeout();
        final long[] lastDown = {0L};
        final float[] lastXY = {0f, 0f};
        final boolean[] swallow = {false};
        v.setOnTouchListener(new View.OnTouchListener() {
            @Override
            public boolean onTouch(View view, android.view.MotionEvent ev) {
                int act = ev.getActionMasked();
                if (act == android.view.MotionEvent.ACTION_DOWN) {
                    long now = SystemClock.uptimeMillis();
                    if (lastDown[0] > 0 && now - lastDown[0] <= timeout
                            && Math.abs(ev.getX() - lastXY[0]) <= slop
                            && Math.abs(ev.getY() - lastXY[1]) <= slop) {
                        lastDown[0] = 0L;
                        swallow[0] = true;
                        action.run();
                        return true;
                    }
                    lastDown[0] = now;
                    lastXY[0] = ev.getX();
                    lastXY[1] = ev.getY();
                    swallow[0] = false;
                } else if (swallow[0]) {
                    if (act == android.view.MotionEvent.ACTION_UP
                            || act == android.view.MotionEvent.ACTION_CANCEL) {
                        swallow[0] = false;
                    }
                    return true;
                }
                return false;
            }
        });
        if (v instanceof ViewGroup) {
            ViewGroup g = (ViewGroup) v;
            for (int i = 0; i < g.getChildCount(); i++) {
                bindDoubleTapTree(g.getChildAt(i), action);
            }
        }
    }

    /**
     * 【1.1.34 加·单击手势（自己判 tap，不消费事件）】
     *
     * 用在两处「点内容一下收起」：思考链正文、工具调用详情。
     * 这两个都是 SelTextView（textIsSelectable=true）——第一次点它只拿到焦点、
     * 走不到 OnClickListener，所以以前要点两下才收起来。
     *
     * 判据跟工具行原来那套一致：DOWN 记位置/时刻，UP 时位移 ≤ touchSlop、
     * 没到长按时长（长按是选字，不算点击）、且没有已选中的文字 → 算一次单击。
     * 一律 return false：长按选字、框内上下滚都不受影响。
     */
    private void onSingleTap(View v, final Runnable action) {
        if (v == null) return;
        final int slop = android.view.ViewConfiguration.get(this).getScaledTouchSlop();
        final long longPressMs = android.view.ViewConfiguration.getLongPressTimeout();
        final float[] xy = {0f, 0f};
        final long[] at = {0L};
        v.setOnTouchListener(new View.OnTouchListener() {
            @Override
            public boolean onTouch(View view, android.view.MotionEvent ev) {
                int act = ev.getActionMasked();
                if (act == android.view.MotionEvent.ACTION_DOWN) {
                    xy[0] = ev.getX();
                    xy[1] = ev.getY();
                    at[0] = SystemClock.uptimeMillis();
                } else if (act == android.view.MotionEvent.ACTION_UP) {
                    float dx = Math.abs(ev.getX() - xy[0]);
                    float dy = Math.abs(ev.getY() - xy[1]);
                    long held = SystemClock.uptimeMillis() - at[0];
                    boolean selected = view instanceof TextView && ((TextView) view).hasSelection();
                    if (!selected && dx <= slop && dy <= slop && held < longPressMs) action.run();
                }
                return false;
            }
        });
    }

    /** 某个视图顶边在当前视口里的 y（相对可见区域，可能为负 = 已经滚过去）。 */
    private int viewportTopOf(View v) {
        if (scroll == null) return 0;
        return offsetInList(v) - scroll.getScrollY();
    }

    /**
     * 【1.1.34 加·收起时不许「弹一下」】
     *
     * 展开的内容一收起，列表整体矮了一大截，可 scrollY 还是原来的值 ——
     * 视野当场往上跳一屏，看起来就是「点一下内容它弹了一下才闭合」。
     * 收完把刚才记下的锚点位置还原回去，这块内容就原地不动。
     */
    private void keepAnchor(final View anchor, final int beforeTopInViewport) {
        if (scroll == null || list == null) return;
        scroll.post(() -> {
            if (isFinishing() || scroll == null || list == null || anchor == null) return;
            scroll.scrollTo(0, Math.max(0, offsetInList(anchor) - beforeTopInViewport));
        });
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
        // 【1.1.12】消息列表变了，压缩摘要的下标就不准了：作废重来
        activeSession.digest = "";
        activeSession.digestCount = 0;
        activeSession.lastPromptTokens = 0;
        activeSession.lastPromptAt = 0L;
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
        activeSession.digest = "";
        activeSession.digestCount = 0;
        activeSession.lastPromptTokens = 0;
        activeSession.lastPromptAt = 0L;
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

    /* 【1.1.12 加·按会话接口地址/密钥】留空（空串）= 跟随设置页的全局值 */
    private String baseFor(Session session) {
        if (session != null && session.baseOverride != null && !session.baseOverride.trim().isEmpty()) {
            return session.baseOverride.trim();
        }
        return sp.getString(K_BASE, DEFAULT_BASE);
    }

    private String keyFor(Session session) {
        if (session != null && session.keyOverride != null && !session.keyOverride.trim().isEmpty()) {
            return session.keyOverride.trim();
        }
        return sp.getString(K_KEY, "").trim();
    }

    private String imageBaseFor(Session session) {
        if (session != null && session.baseOverride != null && !session.baseOverride.trim().isEmpty()) {
            return session.baseOverride.trim();
        }
        return imageBase();
    }

    private String imageKeyFor(Session session) {
        if (session != null && session.keyOverride != null && !session.keyOverride.trim().isEmpty()) {
            return session.keyOverride.trim();
        }
        return imageKey();
    }

    /* ─────────────── 生图模型（2026-12-23 加） ─────────────── */

    private static boolean isImageSession(Session session) {
        return session != null && "image".equals(session.kind);
    }

    /** 生图接口地址：单独填了就用它，没填回落到聊天接口地址。 */
    private String imageBase() {
        String v = sp.getString(K_IMG_BASE, "").trim();
        return v.isEmpty() ? sp.getString(K_BASE, DEFAULT_BASE) : v;
    }

    /** 生图密钥：同理回落。 */
    private String imageKey() {
        String v = sp.getString(K_IMG_KEY, "").trim();
        return v.isEmpty() ? sp.getString(K_KEY, "").trim() : v;
    }

    /** 默认生图模型名（设置里填的那个，可以为空 = 还没配）。 */
    private String imageModel() {
        return sp.getString(K_IMG_MODEL, "").trim();
    }

    /** 生图会话当前显示的模型名：会话覆盖 > 默认生图模型 > 提示没配。 */
    private String displayModelFor(Session session) {
        if (isImageSession(session)) {
            if (session != null && !session.modelOverride.isEmpty()) return session.modelOverride;
            String m = imageModel();
            return m.isEmpty() ? "未配置" : m;
        }
        return modelFor(session);
    }

    /** 生图会话真正用的模型名（没配就是空串，发消息时提示去设置）。 */
    private String imageModelFor(Session session) {
        if (session != null && !session.modelOverride.isEmpty()) return session.modelOverride;
        return imageModel();
    }

    /**
     * 【2026-11-23 加·人设按会话】
     *
     * 三级回落，老用户的设置一个字都不丢：
     *   ① 这个会话自己写过（session.persona 非空）→ 用它；
     *   ② 没写过 → 手机全局那条（老版本的 K_SYS，设置里填的）；
     *   ③ 全局那条也是空 → 内置 DEFAULT_PERSONA。
     *
     * 为什么保留 ②：老版本只有一个全局人设，主人可能已经写过一段。
     * 直接废掉等于把他写的东西悄悄扔了 —— 这里让它当「默认值」继续生效，
     * 只是从今往后每个会话可以各自覆盖。
     */
    private String personaFor(Session session) {
        if (session != null && !TextUtils.isEmpty(session.persona)) return session.persona;
        return defaultPersonaText();
    }

    /**
     * 【1.1.31 加·主人 20:24：手机版思考链怎么还是英文？要像电脑版一样】
     *
     * 查下来：电脑版 src/persona.mjs 有一条 REASONING_LANGUAGE_RULE（2026-09-xx 加），
     * 要求「思考过程（reasoning / thinking）必须全部用中文写」，每次请求都拼在
     * system 里；手机版一直没有这条，模型默认（尤其英文语料训的）就用英文想，
     * 思考框里整段英文。这里照抄电脑版那句（逐字一致，方便两边对齐），
     * 作为独立一段拼在 system 的最前面（人设之前，位置靠前模型不容易忘）。
     * 由 startTurn 里 `sys = personaFor(...) + 思考语言规则` 统一带上，人设怎么改都不会丢。
     */
    private static final String REASONING_LANGUAGE_RULE =
            "【思考语言】思考过程（reasoning / thinking）必须全部用中文写，不许出现英文段落。\n"
            + "推理步骤、自问自答、中间判断、删改计划，一律中文。\n"
            + "最终回答也用中文。\n"
            + "例外：代码、命令行、路径、变量名、报错原文、专有名词照原样，不要翻译也不要音译。";

    /**
     * 【1.1.33 加·主人：为什么小鱼Agent一直读文件、看文件，不动手？】
     *
     * 电脑版 src/persona.mjs 的【干活的速度】——「信息够了就立刻停手只读、进入执行阶段」
     * 这条反磨蹭规则手机版一直没有。模型（尤其开了工具循环之后）很容易陷进
     * 「再看一个文件确认一下」的循环里：每轮读一点、读完又想再读，最后只读不干。
     * 这里照抄电脑版那两段（逐字一致），由 startTurn 拼在 sys 最前（思考语言规则之后），
     * 人设怎么改都不会丢；用 contains 防重复。
     */
    private static final String WORK_PACE_RULE =
            "【干活的速度】\n"
            + "当你掌握的信息足以做出一个有依据的修改时，立即停止只读文件的行为，必须立刻进入执行阶段；不要为了追求完美信息而继续调查。"
            + "同时主人限制了你每轮任务的时间，你所剩时间非常宝贵，所以你必须以最快速度做完每轮的任务，中途发现其他问题不要深究更不要去修，先记着，等做完再一起告知主人就行。"
            + "【边界·别理解错】\"不要深究\"指的是**别跑去修跟当前任务无关的毛病**，不是禁止你停下来 **重新评估方案**。"
            + "当前这条路走不通时，判断「该换一条路」不属于深究，属于正事 —— 该换就换，别因为怕被认为在深究而硬撑。";

    /**
     * 【1.1.65 加·主人要求：主观能动性（电脑版同款）】
     *
     * 两起实例：① 连接工具连不上只回「连不上」、不查进程/端口/配置；
     * ② 当初没有 MCP 时直接回「做不到」，没想过去网上下载或自己写一个。
     * 电脑版 persona.mjs 的 AUTONOMY_BLOCK 已加，手机版照抄同一段（逐字一致），
     * 由 startTurn 拼在 sys 前面，每次请求都带；contains 防重复。
     */
    private static final String AUTONOMY_RULE =
            "【报错先查根因 · 缺东西自己想办法】\n"
            + "工具或连接报「连不上、没安装、找不到命令、缺依赖」时：不许只回一句「连不上/做不到」，也别看一眼就绕开——先用一两条命令查为什么（进程在不在、端口有没有在听、插件/配置在不在、日志怎么说）。\n"
            + "能自己修好的就修好再重试：启动服务、装依赖、补配置、放插件。\n"
            + "没有现成工具或 MCP 时：有联网搜索就先搜现成方案，能下载安装就自己装；实在没有，就用现有工具自己写个最小可用的替代（脚本、命令行、直连接口、自写 MCP）把事办完——「没有现成工具」不是「做不到」。\n"
            + "真修不了再如实说：①报错原文 ②查过什么 ③卡在哪 ④建议怎么办。";

    /**
     * 【1.1.75 加·主人要求「手机版能不能让它工作话少一些」】
     *
     * 手机版此前没有话少开关，只有 bubbleCap/reportCap 里两句口头规矩（「简明扼要」），
     * 开关关时也不拼这条。默认关（不改主人现有习惯）；设置页「话少模式」打开后，
     * startTurn 把这条拼在人设前面（contains 防重复），管的是**干活时的汇报话量**，
     * 跟人设里的闲聊节奏（15 字拆气泡）不冲突：这里压的是汇报/过程叙述。
     */
    /**
     * 【#785 手机端提示词增量·只同步提示词级，不同步运行时】
     * 手机版纯 Java、无 Python/Node/.NET：sculta 建模口径句、caveman 说话层、
     * superpowers 检查铁律、learnharness 四步法只以提示词口径进 system（startTurn 拼接，
     * contains 防重复）。运行时依赖型（filee/graphify/openui 服务/hyperframes 渲染/ppt 渲染链）
     * 在对应技能说明里已逐项标「做不了，产物回电脑出」，这里不假装能跑。
     */
    private static final String PROMPT_LEVEL_RULE =
            "【提示词级增量·手机端】\n"
            + "· 建模口径：几何建模、工业零件类任务先给可执行的脚本口径（基本体+操作管道），手机无法跑建模运行时时如实说「做不了，产物回电脑出」，不要假装已生成模型。\n"
            + "· 说话层：先给结论再补理由，砍客套与铺垫，代码/路径/数字/报错原文逐字保留，不许为压缩改坏载荷。\n"
            + "· 检查铁律：说「做完了/跑通了」之前必须有验证证据（命令与退出码、产物路径与字节、或明说没验）；没验就直说没验，不许把「看起来对」说成完成。\n"
            + "· 学习四步：要带主人学新东西时先测水平（Measure）→定路径（Plan）→逐级教（Teach）→练习验真懂（Practice），未过先补地基，不许跳步硬讲。\n"
            /* 【#806 意图判定·手机同步（≤120字）】闲聊直接答不调工具；真问题先自查
             * 是否真的全面，盘上能查的用工具查实，盘外时效内容联网搜后标来源；
             * 仍不确定就明说查到什么、还差什么。手机取不到的工具边界照旧标法，
             * 不假装能联网查盘上没有的文件（如本机文件系统以工具表为准）。 */
            + "· 意图判定（#806）：先判意图——闲聊/陪聊/吐槽/确认收到直接答，不调工具、不拆清单；要事实/结果/操作先自查是否真的全面、是否最新，只记得大概别硬答，盘上有的（文件/会话/主人原话）先用工具查实，盘外时效内容联网搜后标来源，仍不确定就说清已查到什么、还差什么。"
            /* 【#827 主人 2026-12-31 00:05 令】工作上的问题一律先联网搜→答→干活（≤60字，联网开着时生效）。 */
            + "\n· 工作先搜：工作上的问题一律先联网搜，先给结论和来源再干活（联网关时先说明）。";

    private static final String K_TALKLESS = "talkLess";
    private static final String TALKLESS_RULE =
            "【话少模式】\n"
            + "干活的时候少说话：能一句说清就一句，不铺垫、不复述主人刚说的话、不逐项播报过程。\n"
            + "做完只汇报结果：做了什么、成了没有、东西在哪；失败就一句说清卡在哪。不列清单、不展开过程。\n"
            + "问答也短：先给结论，要解释再补一两句。不确定的地方直说「不确定」，别绕。";

    /**
     * 【1.1.106 加·手机【拉一下】】用当前表单这一把 Key 问服务商要真实模型列表，
     * 拉到就地展开成可点选行，点一个把模型名填进表单。跟电脑版 discover 同一条口径：
     *   · 表单填了 Key → 只问这一把，别自作主张去试别的；
     *   · 留空才回落已存 Key，且**只认地址对得上的第一把**（归一化去尾斜杠/大小写），
     *     一把一份列表，绝不合并多把（合并就是电脑版 11-18「拉出不属于这个 Key 的模型」老坑）；
     *   · 一把都没有就直说「先填 API Key 再拉」，不拿空 Key 去撞；
     *   · 10 秒超时认输，错误翻成人话；结果回来先对序列号，旧结果不许盖掉新输入。
     * 结果只画在表单里（不另开面板），未保存的表单不会丢。
     */
    private volatile long pullSeq = 0L;

    private static final class PullResult {
        java.util.List<String> ids;
        String error;
        String url;
    }

    /** 地址归一化：只用来比对「是不是同一家」，不参与拼 URL（URL 保原样大小写）。 */
    private static String normBase(String b) {
        String s = stripSlash(b);
        return s.toLowerCase(Locale.ROOT);
    }

    private static String stripSlash(String b) {
        String s = b == null ? "" : b.trim();
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        return s;
    }

    private void pullModelList(String formBase, String formKey,
                               Button btn, TextView status, LinearLayout list, EditText modelField,
                               java.util.function.Supplier<String> emptyBaseValue,
                               String[] fallbackKeys, String[] fallbackBases, String[] fallbackLabels) {
        String base = formBase == null ? "" : formBase.trim();
        if (base.isEmpty() && emptyBaseValue != null) {
            String fb = emptyBaseValue.get();
            base = fb == null ? "" : fb.trim();
        }
        String key = formKey == null ? "" : formKey.trim();
        String why = "";
        if (key.isEmpty() && fallbackKeys != null) {
            String nb = normBase(base);
            for (int i = 0; i < fallbackKeys.length; i++) {
                String cand = fallbackKeys[i] == null ? "" : fallbackKeys[i].trim();
                if (cand.isEmpty()) continue;
                String fb = fallbackBases != null && i < fallbackBases.length && fallbackBases[i] != null
                        ? fallbackBases[i] : "";
                if (!normBase(fb).equals(nb)) continue;
                key = cand;
                String lab = fallbackLabels != null && i < fallbackLabels.length && fallbackLabels[i] != null
                        ? fallbackLabels[i] : "已保存的密钥";
                why = lab + "（尾 " + cand.substring(Math.max(0, cand.length() - 4)) + "）";
                break;
            }
        }
        if (base.isEmpty()) {
            Toast.makeText(this, "先填接口地址", Toast.LENGTH_SHORT).show();
            return;
        }
        if (!base.regionMatches(true, 0, "http://", 0, 7)
                && !base.regionMatches(true, 0, "https://", 0, 8)) {
            Toast.makeText(this, "接口地址要以 http:// 或 https:// 开头", Toast.LENGTH_SHORT).show();
            return;
        }
        if (key.isEmpty()) {
            Toast.makeText(this, "先填 API Key 再拉 —— 不知道这批模型属于哪个账号", Toast.LENGTH_LONG).show();
            return;
        }
        final String useBase = stripSlash(base);
        final String useKey = key;
        final String useWhy = why;
        final long seq = ++pullSeq;
        btn.setEnabled(false);
        btn.setText("拉取中…");
        status.setText("正在问这把 Key 能用哪些模型…");
        list.removeAllViews();
        View par = (View) list.getParent();
        if (par instanceof ScrollView) par.setVisibility(View.GONE);
        new Thread(() -> {
            PullResult r;
            try {
                r = fetchModelIds(useBase, useKey);
            } catch (Throwable t) {
                r = new PullResult();
                r.error = humanFetchError(t);
            }
            final PullResult fr = r;
            runOnUiThread(() -> {
                if (seq != pullSeq) return;
                try {
                    btn.setEnabled(true);
                    btn.setText("拉一下");
                    if (fr.ids != null && !fr.ids.isEmpty()) {
                        status.setText("拉到 " + fr.ids.size() + " 个模型"
                                + (useWhy.isEmpty() ? "" : "（用" + useWhy + "）") + "，点一个填入模型名");
                        paintPulledModels(list, modelField, fr.ids);
                        View p2 = (View) list.getParent();
                        if (p2 instanceof ScrollView) p2.setVisibility(View.VISIBLE);
                    } else {
                        status.setText("没拉到：" + (fr.error == null || fr.error.isEmpty()
                                ? "这个地址没有返回模型列表" : fr.error));
                    }
                } catch (Throwable ignored) {
                }
            });
        }, "xiaoyu-pull-models").start();
    }

    /** 把拉到的模型名画成可点选行（最多列 200 个，再多在末尾明说），点一个填进模型名框。 */
    private void paintPulledModels(LinearLayout list, EditText modelField, java.util.List<String> ids) {
        list.removeAllViews();
        int shown = Math.min(ids.size(), 200);
        for (int i = 0; i < shown; i++) {
            final String id = ids.get(i);
            TextView row = Ui.text(this, id, 13.5f, Ui.TEXT, false);
            row.setTypeface(android.graphics.Typeface.MONOSPACE);
            row.setPadding(Ui.dp(this, 10), Ui.dp(this, 9), Ui.dp(this, 10), Ui.dp(this, 9));
            row.setBackground(Ui.roundStroke(Ui.PANEL, Ui.LINE, 8, this));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.topMargin = Ui.dp(this, 6);
            row.setLayoutParams(lp);
            row.setOnClickListener(v -> {
                modelField.setText(id);
                modelField.setSelection(id.length());
                Toast.makeText(this, "已填入：" + id, Toast.LENGTH_SHORT).show();
            });
            list.addView(row);
        }
        if (ids.size() > shown) {
            TextView more = Ui.text(this, "还有 " + (ids.size() - shown) + " 个没列出（列表太长）",
                    11.5f, Ui.DIM, false);
            LinearLayout.LayoutParams mlp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            mlp.topMargin = Ui.dp(this, 6);
            more.setLayoutParams(mlp);
            list.addView(more);
        }
    }

    /**
     * 【1.1.106 加】真去问上游的那一趟：GET /models，抠 data[].id（兼容顶层数组与 models[]）。
     * 候选 URL 跟电脑版一致：带 /v1 就只拼 /models，否则 /v1/models 先、/models 后。
     * 10 秒超时。**只在后台线程调**（pullModelList 的子线程）。
     */
    private static PullResult fetchModelIds(String base, String key) {
        PullResult out = new PullResult();
        String root = stripSlash(base);
        if (root.isEmpty()) { out.error = "先填接口地址"; return out; }
        java.util.LinkedHashSet<String> cands = new java.util.LinkedHashSet<>();
        if (root.toLowerCase(Locale.ROOT).endsWith("/v1")) {
            cands.add(root + "/models");
        } else {
            cands.add(root + "/v1/models");
            cands.add(root + "/models");
        }
        String lastErr = "";
        for (String url : cands) {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setRequestMethod("GET");
                c.setConnectTimeout(10000);
                c.setReadTimeout(10000);
                c.setInstanceFollowRedirects(false);
                c.setRequestProperty("Accept", "application/json");
                if (key != null && !key.trim().isEmpty()) {
                    c.setRequestProperty("Authorization", "Bearer " + key.trim());
                }
                int code = c.getResponseCode();
                if (code < 200 || code >= 300) {
                    String body = readErrBody(c);
                    lastErr = "HTTP " + code + (body.isEmpty() ? "" : "：" + body);
                    continue;
                }
                InputStream in = c.getInputStream();
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                int total = 0;
                while ((n = in.read(buf)) != -1) {
                    bos.write(buf, 0, n);
                    total += n;
                    if (total > 512 * 1024) break;
                }
                String txt = new String(bos.toByteArray(), StandardCharsets.UTF_8).trim();
                JSONArray arr = null;
                if (txt.startsWith("[")) {
                    try { arr = new JSONArray(txt); } catch (Throwable ignored) { arr = null; }
                } else {
                    JSONObject data = new JSONObject(txt);
                    if (data.opt("data") instanceof JSONArray) arr = data.optJSONArray("data");
                    else if (data.opt("models") instanceof JSONArray) arr = data.optJSONArray("models");
                }
                if (arr != null) {
                    java.util.LinkedHashSet<String> ids = new java.util.LinkedHashSet<>();
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject item = arr.optJSONObject(i);
                        if (item == null) continue;
                        String id = item.optString("id", "");
                        if (id.isEmpty()) id = item.optString("name", "");
                        if (id.isEmpty()) id = item.optString("model", "");
                        id = id.trim();
                        if (!id.isEmpty()) ids.add(id);
                    }
                    if (!ids.isEmpty()) {
                        out.ids = new ArrayList<>(ids);
                        Collections.sort(out.ids);
                        out.url = url;
                        return out;
                    }
                }
                lastErr = "返回里没有模型列表（不是 OpenAI 兼容格式）";
            } catch (Throwable t) {
                lastErr = humanFetchError(t);
            } finally {
                try { if (c != null) c.disconnect(); } catch (Throwable ignored) {}
            }
        }
        out.error = lastErr.isEmpty() ? "拉不到模型列表" : lastErr;
        return out;
    }

    /** HTTP 错误时读一小截响应体给人看（最多 160 字），读不到就空串。 */
    private static String readErrBody(HttpURLConnection c) {
        try {
            java.io.InputStream es = c.getErrorStream();
            if (es == null) return "";
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[1024];
            int n;
            int total = 0;
            while ((n = es.read(buf)) != -1) {
                bos.write(buf, 0, n);
                total += n;
                if (total > 4096) break;
            }
            String s = new String(bos.toByteArray(), StandardCharsets.UTF_8)
                    .replaceAll("\\s+", " ").trim();
            return s.length() > 160 ? s.substring(0, 160) : s;
        } catch (Throwable ignored) {
            return "";
        }
    }

    /** 网络层错误翻成人话（跟电脑版 discover 同口径）。 */
    private static String humanFetchError(Throwable t) {
        String cn = t.getClass().getSimpleName();
        String m = t.getMessage() == null ? "" : t.getMessage();
        String low = (cn + " " + m).toLowerCase(Locale.ROOT);
        if (low.contains("timeout") || low.contains("timed out")
                || cn.equals("SocketTimeoutException")) {
            return "等太久了（10 秒没回话），地址或网络可能不对";
        }
        if (low.contains("unknownhost") || low.contains("unable to resolve")
                || low.contains("no address associated")) {
            return "找不到这个域名，地址可能写错了";
        }
        if (low.contains("cleartext")) {
            return "这个地址不允许明文 http（安卓默认拦），换 https:// 试试";
        }
        if (low.contains("ssl") || low.contains("certificate") || low.contains("trust anchor")) {
            return "证书有问题，试试 http:// 而不是 https://";
        }
        if (low.contains("connect") && (low.contains("refused") || low.contains("failed"))) {
            return "连不上这个地址（服务没开 / 端口不对）";
        }
        return "连不上：地址不对，或者这个服务不接 /models";
    }

    private void showSessionModel() {
        Session target = activeSession;
        /**
         * 【2026-12-23 改·会话可切「语言模型 / 生图模型」】
         *
         * 跟桌面端左上角那个切换一个意思：
         *   · 语言模型会话 —— 聊天；要画图时模型自己调 generate_image 工具；
         *   · 生图模型会话 —— 发一句话直接画图；带图、或者说「把最近那张改成…」走改图，
         *     改的是本会话最近一张图（上次发的图或上次画出来的图）。
         * 两种会话的模型 ID 各记各的：切过去再切回来，原来填的模型不会被冲掉。
         */
        final boolean[] kindImage = {isImageSession(target)};
        final String[] chatOverride = {isImageSession(target) ? "" : target.modelOverride};
        final String[] imgOverride = {isImageSession(target) ? target.modelOverride : ""};

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        int pad = Ui.dp(this, 20);
        card.setPadding(pad, Ui.dp(this, 16), pad, Ui.dp(this, 10));

        card.addView(Ui.text(this, "当前会话模型", 17, Ui.TEXT, true));

        /* 两选一：语言模型 / 生图模型 */
        LinearLayout kindRow = Ui.row(this);
        LinearLayout.LayoutParams krp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        krp.topMargin = Ui.dp(this, 10);
        final TextView chipChat = Ui.text(this, "语言模型", 14, Ui.DIM, true);
        final TextView chipImage = Ui.text(this, "生图模型", 14, Ui.DIM, true);
        chipChat.setPadding(Ui.dp(this, 12), Ui.dp(this, 7), Ui.dp(this, 12), Ui.dp(this, 7));
        chipImage.setPadding(Ui.dp(this, 12), Ui.dp(this, 7), Ui.dp(this, 12), Ui.dp(this, 7));
        chipChat.setGravity(Gravity.CENTER);
        chipImage.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams halfLp = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        kindRow.addView(chipChat, halfLp);
        LinearLayout.LayoutParams halfLp2 = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        halfLp2.leftMargin = Ui.dp(this, 8);
        kindRow.addView(chipImage, halfLp2);
        card.addView(kindRow, krp);

        final TextView tip = Ui.text(this, "", 13, Ui.DIM, false);
        tip.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.topMargin = Ui.dp(this, 8);
        card.addView(tip, tp);

        final EditText field = Ui.input(this, "模型 ID", true);
        field.setSelectAllOnFocus(true);
        LinearLayout.LayoutParams ep = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ep.topMargin = Ui.dp(this, 10);
        card.addView(field, ep);

        /* 【1.1.12 加·按会话接口地址 / 密钥】留空 = 用设置页里的全局值 */
        final String globalChatBase = sp.getString(K_BASE, DEFAULT_BASE);
        final String globalChatKey = sp.getString(K_KEY, "").trim();
        final EditText baseField = Ui.input(this, "接口地址", true);
        baseField.setText(target.baseOverride == null ? "" : target.baseOverride);
        baseField.setSelectAllOnFocus(true);
        LinearLayout.LayoutParams bp2 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bp2.topMargin = Ui.dp(this, 8);
        card.addView(baseField, bp2);

        /* 【2026-12-31 改·密钥不外显】会话覆盖面板那把也掩码；预填的 keyOverride 只显示圆点 */
        final EditText keyField = Ui.secretInput(this, "API 密钥", true);
        keyField.setText(target.keyOverride == null ? "" : target.keyOverride);
        keyField.setSelectAllOnFocus(true);
        LinearLayout.LayoutParams kp2 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        kp2.topMargin = Ui.dp(this, 8);
        card.addView(Ui.secretRow(this, keyField), kp2);
        /* 【1.1.106 加·拉一下（会话面板）】跟设置页同一套：表单填了只问这一把；
         * 留空回落本会话解析出的地址对应的第一把已存 Key（本组优先、语言组其次），不合并。
         * 这张卡不在滚动区里，列表套一段固定高滚动区，拉到才显形。 */
        final TextView pullStatus = Ui.text(this, "", 12.5f, Ui.DIM, false);
        pullStatus.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams psp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        psp.topMargin = Ui.dp(this, 8);
        pullStatus.setLayoutParams(psp);
        final LinearLayout pullList = new LinearLayout(this);
        pullList.setOrientation(LinearLayout.VERTICAL);
        ScrollView pullScroll = new ScrollView(this);
        LinearLayout.LayoutParams pscp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(this, 190));
        pscp.topMargin = Ui.dp(this, 4);
        pullScroll.setLayoutParams(pscp);
        pullScroll.setVisibility(View.GONE);
        pullScroll.addView(pullList);
        final Button pullBtn = Ui.button(this, "拉一下", false);
        LinearLayout.LayoutParams pbp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        pbp.topMargin = Ui.dp(this, 10);
        pullBtn.setLayoutParams(pbp);
        pullBtn.setOnClickListener(v -> {
            boolean img = kindImage[0];
            String effBase = img ? imageBaseFor(target) : baseFor(target);
            String ownKey = img ? sp.getString(K_IMG_KEY, "").trim() : sp.getString(K_KEY, "").trim();
            String grpKey = sp.getString(K_KEY, "").trim();
            String grpBase = sp.getString(K_BASE, DEFAULT_BASE);
            String ownLabel = img ? "已保存的生图密钥" : "已保存的密钥";
            pullModelList(baseField.getText().toString().trim(), keyField.getText().toString().trim(),
                    pullBtn, pullStatus, pullList, field,
                    () -> effBase,
                    new String[]{ownKey, grpKey}, new String[]{effBase, grpBase},
                    new String[]{ownLabel, "已保存的语言密钥（生图留空回落）"});
        });
        card.addView(pullBtn);
        card.addView(pullStatus);
        card.addView(pullScroll);

        final Runnable refresh = () -> {
            boolean img = kindImage[0];
            pullSeq++;
            pullList.removeAllViews();
            pullStatus.setText("");
            pullBtn.setText("拉一下");
            pullBtn.setEnabled(true);
            View psc = (View) pullList.getParent();
            if (psc instanceof ScrollView) psc.setVisibility(View.GONE);
            field.setText(img ? imgOverride[0] : chatOverride[0]);
            field.setHint(img
                    ? (imageModel().isEmpty() ? "生图模型 ID，如 gpt-image-1" : "留空用默认生图模型：" + imageModel())
                    : "语言模型 ID，如 deepseek-flash");
            baseField.setHint(img
                    ? "接口地址，留空 = 设置页生图地址：" + imageBase()
                    : "接口地址，留空 = 设置页地址：" + globalChatBase);
            keyField.setHint(img
                    ? (imageKey().isEmpty() ? "API 密钥，留空 = 设置页密钥" : "API 密钥，留空 = 设置页生图密钥（已填）")
                    : (globalChatKey.isEmpty() ? "API 密钥，留空 = 设置页密钥" : "API 密钥，留空 = 设置页密钥（已填）"));
            tip.setText(img
                    ? "生图会话：发一句话直接画图；带图、或说「把最近那张改成…」会改本会话最近一张图，画完自动记住新图。模型 / 地址 / 密钥留空都跟随设置页的全局配置。"
                    : "语言模型会话：正常聊天；要画图时它会自己调生图模型生成图片。模型 / 地址 / 密钥留空都跟随设置页的全局配置。");
            chipChat.setTextColor(img ? Ui.DIM : Ui.ACCENT);
            chipImage.setTextColor(img ? Ui.ACCENT : Ui.DIM);
            chipChat.setBackground(Ui.roundStroke(img ? Ui.PANEL : Ui.chipSolid(),
                    img ? Ui.LINE : Ui.ACCENT, 999, LocalChatActivity.this));
            chipImage.setBackground(Ui.roundStroke(!img ? Ui.PANEL : Ui.chipSolid(),
                    !img ? Ui.LINE : Ui.ACCENT, 999, LocalChatActivity.this));
        };
        chipChat.setOnClickListener(v -> {
            if (kindImage[0]) {
                kindImage[0] = false;
                refresh.run();
            }
        });
        chipImage.setOnClickListener(v -> {
            if (!kindImage[0]) {
                kindImage[0] = true;
                refresh.run();
            }
        });
        refresh.run();

        FlowRow buttons = Ui.flowRow(this);
        buttons.setPadding(0, Ui.dp(this, 12), 0, 0);
        TextView useDefault = Ui.text(this, "用默认", 14, Ui.DIM, false);
        useDefault.setPadding(Ui.dp(this, 4), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        useDefault.setOnClickListener(v -> {
            closeSheet();
            setSessionModel(target, kindImage[0] ? "image" : "", "", "", "");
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
            setSessionModel(target, kindImage[0] ? "image" : "",
                    field.getText().toString().trim(),
                    baseField.getText().toString().trim(),
                    keyField.getText().toString().trim());
        });
        buttons.addView(save);
        card.addView(buttons);

        showSheetLayer(card, true);
    }

    private void setSessionModel(Session target, String kind, String modelOverride,
                                 String baseOverride, String keyOverride) {
        if (activeSession != target) return;
        String newKind = "image".equals(kind) ? "image" : "";
        String nb = baseOverride == null ? "" : baseOverride.trim();
        String nk = keyOverride == null ? "" : keyOverride.trim();
        boolean same = newKind.equals(target.kind) && target.modelOverride.equals(modelOverride)
                && target.baseOverride.equals(nb) && target.keyOverride.equals(nk);
        if (same) return;
        target.kind = newKind;
        target.modelOverride = modelOverride;
        target.baseOverride = nb;
        target.keyOverride = nk;
        target.thinking = ThinkingLevel.DEFAULT;
        save();
        updateHeader();
        /* 【1.1.51 加·切换模型时自动测】切到哪家就把哪家当场测出来（fresh：
         * 已经探完的旧结果作废重问，正在飞的那趟复用同一趟请求）。不阻塞
         * 本次切换：先按保底/旧结果画，探完回主线程刷顶栏和开着的面板。 */
        if (!"image".equals(newKind)) {
            refreshThinkingProbe(baseFor(target), modelFor(target), keyFor(target));
        }
        /* 会话从「生图」切回「聊天」时，副标题/空状态等也顺手刷新一下 */
        if (target.messages.length() == 0) render();
    }

    private void showSessionThinking() {
        /* 【2027-01-01 改·主人报】忙时也允许打开换档（写 override，下一句生效） */
        Session target = activeSession;
        if (target == null || isImageSession(target)) return;
        String base = baseFor(target);
        String model = modelFor(target);
        String apiKey = keyFor(target);
        /* 【1.1.51 改·切换模型时自动测】只列现在这家支持的档位（已探到就用
         * 探到的，没探到先按保底全档占位并起后台探，探完会回来重画这张面板）。
         * 存的档位要是被藏了（切了个不支持它的模型），面板上就明说一声。 */
        ThinkingLevel[] opts = thinkingLevelsFor(base, model, apiKey);
        ThinkingLevel current = validateThinking(base, model, apiKey, target.thinking);
        ThinkingLevel globalNow = validateThinking(base, model, apiKey, defaultThinking());
        boolean storedHidden = target.thinking != ThinkingLevel.DEFAULT && current == ThinkingLevel.DEFAULT;
        String[] labels = new String[opts.length + 1];
        /* 【1.1.12 改】第 0 项 = 跟随设置页的全局默认思考强度；其余是会话自己覆盖 */
        labels[0] = ThinkingLevel.DEFAULT.label + "（跟随全局：" + globalNow.label + "）";
        int selected = 0;
        for (int i = 0; i < opts.length; i++) {
            ThinkingLevel option = opts[i];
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

        TextView head = Ui.text(this, "当前会话思考档位（只覆盖这个会话）", 12.5f, Ui.DIM, true);
        head.setPadding(Ui.dp(this, 22), Ui.dp(this, 14), Ui.dp(this, 22), Ui.dp(this, 6));
        card.addView(head);

        if (storedHidden) {
            TextView hiddenNote = Ui.text(this, "当前存的档位这个模型不支持（已隐藏），选下面一个支持的",
                    12.5f, Ui.DIM, false);
            hiddenNote.setPadding(Ui.dp(this, 22), Ui.dp(this, 2), Ui.dp(this, 22), Ui.dp(this, 2));
            card.addView(hiddenNote);
        }
        final ThinkingLevel[] optsNow = opts;
        final Session sess = target;
        for (int i = 0; i < labels.length; i++) {
            final int index = i;
            boolean on = i == selected;
            TextView row = Ui.text(this, (on ? "✓  " : "    ") + labels[i],
                    16, on ? Ui.ACCENT : Ui.TEXT, on);
            row.setPadding(Ui.dp(this, 22), Ui.dp(this, 15), Ui.dp(this, 22), Ui.dp(this, 15));
            row.setOnClickListener(v -> {
                closeSheet();
                thinkingSheetRepaint = null;
                if (activeSession != sess) return;
                sess.thinking = index == 0 ? ThinkingLevel.DEFAULT : optsNow[index - 1];
                save();
                updateHeader();
            });
            card.addView(row);
        }

        TextView cancel = Ui.text(this, "取消", 15, Ui.DIM, false);
        cancel.setGravity(Gravity.CENTER);
        cancel.setPadding(0, Ui.dp(this, 14), 0, Ui.dp(this, 14));
        cancel.setOnClickListener(v -> { thinkingSheetRepaint = null; closeSheet(); });
        card.addView(cancel);

        showSheetLayer(card, true);
        /* 【1.1.51 加·探完回来重画】面板开着时后台探完一次就重开一次拿新档位表；
         * 守卫跟 closeSheet 时清的引用对得上就不再重画（关了就别拿旧面板盖回来）。 */
        Runnable[] self = new Runnable[1];
        self[0] = () -> {
            if (isFinishing() || isDestroyed()) return;
            if (activeSession != sess) return;
            closeSheet();
            thinkingSheetRepaint = null;
            showSessionThinking();
        };
        thinkingSheetRepaint = self[0];
    }

    /**
     * 【0.9.52】设置不再走「点工具 → 点本机设置 → 再选」的两级系统弹窗，
     * 直接一张底部面板两行，跟「+」里同一套形态。
     */
    private void openSettingsSheet() {
        /**
         * 【1.1.12 改】主人要求把「小鱼说话 / 外观与背景 / 检查更新 / 连接电脑」从输入框左侧
         * 加号里搬到这里；同时新增【人设】页（全局默认人设，所有会话生效，
         * 某个会话自己在加号【人设】里填了内容就覆盖它）。
         * 这里的【模型设置】仍是全局默认（接口/密钥/默认模型），按会话的覆盖在加号里。
         */
        openSheet("设置",
                new String[]{"模型设置", "人设", "思考强度", "小鱼说话", "外观与背景", "检查更新"},
                new Runnable[]{
                        this::showSettings,
                        this::showGlobalPersonaSheet,
                        this::showDefaultThinkingSheet,
                        this::showVoiceSheet,
                        this::showLook,
                        this::checkUpdateManually,
                });
    }

    /**
     * 【1.1.12 新·设置 → 思考强度（全局默认）】
     *
     * 跟顶栏的「会话思考强度」是一对：这里改的是全局默认，所有没在会话里单独选过的会话都用它；
     * 会话里选了就覆盖它，会话里选「默认（跟随全局）」又回到这里。
     * 【1.1.51 改·切换模型时自动测】档位来自 `thinkingLevelsFor(全局三元组)` 的
     * 动态表：官方 deepseek-flash 只有 关；其它端点先按上游报的列、没报就全档保底。
     */
    private void showDefaultThinkingSheet() {
        String base = sp.getString(K_BASE, DEFAULT_BASE);
        String model = defaultModel();
        String apiKey = sp.getString(K_KEY, "").trim();
        /* 【1.1.51 改】全局面板也走动态表（跟会话面板同一份口径），没探到时
         * 先给保底并起后台探，探完回来重画这张面板（见文末重画登记）。 */
        ThinkingLevel[] opts = thinkingLevelsFor(base, model, apiKey);
        ThinkingLevel current = validateThinking(base, model, apiKey, defaultThinking());
        String[] labels = new String[opts.length + 1];
        labels[0] = ThinkingLevel.DEFAULT.label;
        int selected = 0;
        for (int i = 0; i < opts.length; i++) {
            ThinkingLevel option = opts[i];
            labels[i + 1] = option.label;
            if (option == current) selected = i + 1;
        }
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        card.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 10));

        TextView head = Ui.text(this, "全局默认思考强度（所有会话生效，会话里单独选的会覆盖它）",
                12.5f, Ui.DIM, true);
        head.setPadding(Ui.dp(this, 22), Ui.dp(this, 14), Ui.dp(this, 22), Ui.dp(this, 6));
        card.addView(head);

        final ThinkingLevel[] optsNow = opts;
        for (int i = 0; i < labels.length; i++) {
            final int index = i;
            boolean on = i == selected;
            TextView row = Ui.text(this, (on ? "✓  " : "    ") + labels[i],
                    16, on ? Ui.ACCENT : Ui.TEXT, on);
            row.setPadding(Ui.dp(this, 22), Ui.dp(this, 15), Ui.dp(this, 22), Ui.dp(this, 15));
            row.setOnClickListener(v -> {
                closeSheet();
                defaultThinkingRepaint = null;
                ThinkingLevel pick = index == 0 ? ThinkingLevel.DEFAULT : optsNow[index - 1];
                if (pick == ThinkingLevel.DEFAULT) sp.edit().remove(K_THINK).apply();
                else sp.edit().putString(K_THINK, pick.id).apply();
                updateHeader();
                Toast.makeText(this, "全局默认思考强度：" + pick.label, Toast.LENGTH_SHORT).show();
            });
            card.addView(row);
        }

        TextView cancel = Ui.text(this, "取消", 15, Ui.DIM, false);
        cancel.setGravity(Gravity.CENTER);
        cancel.setPadding(0, Ui.dp(this, 14), 0, Ui.dp(this, 14));
        cancel.setOnClickListener(v -> { defaultThinkingRepaint = null; closeSheet(); });
        card.addView(cancel);

        showSheetLayer(card, true);
        /* 【1.1.51 加·探完回来重画】这面板对的是全局三元组；全局三元组探完
         * 就重开一次拿新档位表（守卫同上：关了就别拿旧面板盖回来）。 */
        Runnable[] self = new Runnable[1];
        self[0] = () -> {
            if (isFinishing() || isDestroyed()) return;
            closeSheet();
            defaultThinkingRepaint = null;
            showDefaultThinkingSheet();
        };
        defaultThinkingRepaint = self[0];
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
        /* 【1.1.12 改·记忆按会话】读写的是当前会话自己的 memory / sendMemory，不再碰全局 sp 键 */
        final Session target = activeSession;
        final EditText note = new EditText(this);
        note.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        note.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(LOCAL_MEMORY_LIMIT)});
        note.setMinLines(4);
        note.setGravity(Gravity.TOP);
        note.setHint("写下希望小鱼在这个会话里记住的偏好或背景");
        note.setText(target.memory == null ? "" : target.memory);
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
        String memName = target.title == null || target.title.trim().isEmpty()
                ? "当前会话" : "「" + target.title.trim() + "」";
        card.addView(Ui.text(this, "导入导出当前会话记忆", 17, Ui.TEXT, true));
        TextView tip = Ui.text(this,
                "这份记忆只属于" + memName + "，别的会话看不到。默认不发送给模型，"
                        + "勾选后会随每轮消息发给当前配置的模型（最多 " + LOCAL_MEMORY_LIMIT + " 字）。"
                        + "对话变长时更早的消息会自动压成简短摘要继续带着，你说到旧事时也会按关键词把相关片段找回来；"
                        + "留空保存即可清空，请勿填写密钥。",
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
        sendMemory.setChecked(target.sendMemory);
        card.addView(sendMemory);

        /* ── 导入 / 导出 两颗 ── */
        FlowRow io = Ui.flowRow(this, Gravity.START);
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

        FlowRow buttons = Ui.flowRow(this);
        buttons.setPadding(0, Ui.dp(this, 12), 0, 0);
        buttons.addView(Ui.flex(this));

        TextView cancel = Ui.text(this, "取消", 14, Ui.DIM, false);
        cancel.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 14), Ui.dp(this, 10));
        cancel.setOnClickListener(v -> closeSheet());
        buttons.addView(cancel);

        TextView save = Ui.text(this, "保存", 14.5f, Ui.ACCENT, true);
        save.setPadding(Ui.dp(this, 14), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
        save.setOnClickListener(v -> {
            String text = note.getText().toString().trim();
            if (text.length() > LOCAL_MEMORY_LIMIT) text = text.substring(0, LOCAL_MEMORY_LIMIT);
            target.memory = text;
            target.sendMemory = sendMemory.isChecked();
            save();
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
        if (textImportTarget != null) {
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
    /**
     * 【2026-11-23 新·她写好文件后交给主人】【2026-12-23 1.1.8 改】
     *
     * 原来只认文本：读出来转 UTF-8、遇 NUL 就拒发，MIME 写死 text/plain。
     * 文件区里现在也可能有图片 / PDF / Word（主人导入的），那样会被当成「不是文本」拒掉。
     * 现在按扩展名定 MIME，原始字节原样写进去，跟导出图片共用同一套「系统保存到…」面板。
     *
     * 文件区相对路径先过 MobileFiles.resolve（挡 ../ 越界），再走 exportLocalFile。
     */
    private void beginExportFromFiles(String path) {
        if (path != null && path.trim().startsWith("/")
                && !com.xiaoyu.agent.mobile.files.MobileFiles.hasAllFilesAccess(this)) {
            Toast.makeText(this, "还没给小鱼「所有文件访问权限」，先开启一下", Toast.LENGTH_LONG).show();
            askAllFilesAccess();
            return;
        }
        java.io.File f = com.xiaoyu.agent.mobile.files.MobileFiles.resolve(this, path);
        if (f == null || !f.isFile()) {
            Toast.makeText(this, "这个文件找不到了", Toast.LENGTH_SHORT).show();
            return;
        }
        exportLocalFile(f);
    }

    /**
     * 【2026-12-23 1.1.8 加】把任意本地文件原样交给系统「保存到…」面板。
     *
     * 为什么不再做「是不是文本」的判断：二进制（图片/PDF/docx）本来就不该按字符串写，
     * 用字节落盘、按扩展名给 MIME，系统只拿它当文件类型提示，内容一个字节都不动。
     *
     * 【1.1.9 改】去掉 64MB 上限、也不再整个读进内存：把 File 记在 pendingExportFile 里，
     * 主人选完保存位置后后台线程 64KB 缓冲流式拷过去，多大都行。
     */
    private void exportLocalFile(java.io.File f) {
        if (f == null || !f.isFile()) {
            Toast.makeText(this, "这个文件找不到了", Toast.LENGTH_SHORT).show();
            return;
        }
        String name = f.getName();
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(mimeOfName(name));
        i.putExtra(Intent.EXTRA_TITLE, name);
        pendingExportFile = f;
        try {
            startActivityForResult(i, REQ_FILE_EXPORT);
        } catch (Exception e) {
            pendingExportFile = null;
            Toast.makeText(this, "这台手机没有可用的保存界面", Toast.LENGTH_SHORT).show();
        }
    }

    /** 【1.1.8 加】按扩展名猜 MIME（给系统保存面板 / 相册用，判错也只是类型提示不准，不影响字节）。 */
    private static String mimeOfName(String name) {
        String lower = name == null ? "" : name.toLowerCase(Locale.ROOT);
        int dot = lower.lastIndexOf('.');
        String ext = dot >= 0 ? lower.substring(dot + 1) : "";
        switch (ext) {
            case "png": return "image/png";
            case "jpg": case "jpeg": return "image/jpeg";
            case "webp": return "image/webp";
            case "gif": return "image/gif";
            case "bmp": return "image/bmp";
            case "svg": return "image/svg+xml";
            case "pdf": return "application/pdf";
            case "docx": return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            case "doc": return "application/msword";
            case "txt": case "md": case "log": case "csv": case "json": case "xml":
            case "js": case "mjs": case "java": case "py": case "css": case "sh":
                return "text/plain";
            case "html": case "htm": return "text/html";
            case "zip": return "application/zip";
            case "mp3": return "audio/mpeg";
            case "m4a": return "audio/mp4";
            case "mp4": return "video/mp4";
            case "ts": return "video/mp2t";
            case "mkv": return "video/x-matroska";
            case "webm": return "video/webm";
            case "mov": return "video/quicktime";
            case "m3u8": return "application/vnd.apple.mpegurl";
            case "apk": return "application/vnd.android.package-archive";
            default: return "application/octet-stream";
        }
    }

    /** 【1.1.8 加】是不是能当图看的扩展名。 */
    private static boolean isImageFileName(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase(Locale.ROOT);
        return lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                || lower.endsWith(".webp") || lower.endsWith(".gif") || lower.endsWith(".bmp");
    }

    /**
     * 【1.1.26 加】是不是 SVG。SVG 是矢量文本，BitmapFactory 解不了（不放进 isImageFileName，
     * 否则全屏看图 / 存相册那条位图路径会拿到空图）；单独走离线 WebView 渲染。
     */
    private static boolean isSvgFileName(String name) {
        return name != null && name.toLowerCase(Locale.ROOT).endsWith(".svg");
    }

    /**
     * 【2026-12-23 1.1.8 加·全屏看图】
     *
     * 点聊天里的图 / 文件区里的图 → 挂一层全屏（近黑底）看，可双指捏合、双击放大、放大后拖动。
     * 右上角 ⋮ 弹「用其他应用打开 / 保存到相册 / 保存到手机本地」（1.1.86 补第一项），左上角 × 或返回键关掉。
     */
    private void openImageViewer(String path, String name) {
        java.io.File f = new java.io.File(path);
        if (!f.isFile()) {
            Toast.makeText(this, "这张图找不到了", Toast.LENGTH_SHORT).show();
            return;
        }
        closeSheet();
        closeViewer();
        viewerPath = path;
        viewerName = TextUtils.isEmpty(name) ? f.getName() : name;

        FrameLayout layer = new FrameLayout(this);
        layer.setBackgroundColor(0xF2000000);
        layer.setClickable(true);
        layer.setFocusableInTouchMode(true);

        ZoomImageView ziv = new ZoomImageView(this);
        ziv.setContentDescription("全屏查看图片，双指缩放，双击放大或还原");
        layer.addView(ziv, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        loadImageInto(ziv, path, getResources().getDisplayMetrics().widthPixels);

        int touch = Ui.dp(this, 12);
        TextView close = Ui.text(this, "×", 24, 0xFFFFFFFF, false);
        close.setContentDescription("关闭看图");
        close.setGravity(Gravity.CENTER);
        close.setPadding(touch, touch, touch, touch);
        close.setOnClickListener(v -> closeViewer());
        FrameLayout.LayoutParams clp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP | Gravity.START);
        clp.topMargin = Ui.dp(this, 24);
        clp.leftMargin = Ui.dp(this, 8);
        layer.addView(close, clp);

        TextView more = Ui.text(this, "⋮", 22, 0xFFFFFFFF, true);
        more.setContentDescription("更多操作：用其他应用打开 / 保存到相册 / 保存到手机本地");
        more.setGravity(Gravity.CENTER);
        more.setPadding(touch, touch, touch, touch);
        more.setOnClickListener(v -> showImageMenu(viewerPath, viewerName));
        FrameLayout.LayoutParams mlp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP | Gravity.END);
        mlp.topMargin = Ui.dp(this, 24);
        mlp.rightMargin = Ui.dp(this, 8);
        layer.addView(more, mlp);

        TextView hint = Ui.text(this, "双指缩放 · 双击放大／还原 · 返回键关闭", 12, 0x99FFFFFF, false);
        hint.setGravity(Gravity.CENTER);
        FrameLayout.LayoutParams hlp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        hlp.bottomMargin = Ui.dp(this, 28);
        layer.addView(hint, hlp);

        viewer = layer;
        viewerOpen = true;
        root.addView(layer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        animateViewerIn(layer);
    }

    /**
     * 【2026-12-23 1.1.8 加·文件区文件点击预览】
     *
     * 图片直接进全屏看图；文本 / PDF / Word(.docx) 进一个整屏的文字预览页
     * （后台线程用 readImportedAny 提取，跟导入文件同一套解析，不在 UI 线程碰 IO）。
     * 预览页右上角 ⋮ 可以「保存到手机本地」。二进制或读不出来的给一句人话提示，
     * 并提示可以从 ⋮ 存出去用别的应用开。
     */
    private void openFilePreview(java.io.File f) {
        if (f == null || !f.isFile()) {
            Toast.makeText(this, "这个文件找不到了", Toast.LENGTH_SHORT).show();
            return;
        }
        String name = f.getName();
        if (isImageFileName(name)) {
            openImageViewer(f.getAbsolutePath(), name);
            return;
        }
        /* 【1.1.26 加】SVG 直接渲染出来看，不再只给一屏 XML 源码 */
        if (isSvgFileName(name)) {
            openSvgPreview(f, name);
            return;
        }
        closeSheet();
        closeViewer();
        viewerPath = f.getAbsolutePath();
        viewerName = name;

        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setBackgroundColor(Ui.BG);
        body.setClickable(true);

        LinearLayout bar = Ui.row(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(Ui.dp(this, 6), Ui.dp(this, 8), Ui.dp(this, 4), Ui.dp(this, 8));

        TextView close = Ui.text(this, "‹", 28, Ui.TEXT, false);
        close.setContentDescription("关闭预览");
        close.setPadding(Ui.dp(this, 12), 0, Ui.dp(this, 12), 0);
        close.setOnClickListener(v -> closeViewer());
        bar.addView(close);

        TextView title = Ui.text(this, name, 15, Ui.TEXT, true);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView more = Ui.text(this, "⋮", 22, Ui.TEXT, true);
        more.setContentDescription("更多操作：保存到手机本地");
        more.setPadding(Ui.dp(this, 12), Ui.dp(this, 6), Ui.dp(this, 12), Ui.dp(this, 6));
        more.setOnClickListener(v -> showFileMenu(viewerPath, viewerName));
        bar.addView(more);
        body.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        View line = new View(this);
        line.setBackgroundColor(Ui.LINE);
        body.addView(line, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(this, 1)));

        final TextView content = Ui.selectable(this, "正在打开…", 14.5f, Ui.DIM, false);
        content.setLineSpacing(Ui.dp(this, 4), 1f);
        int bp = Ui.dp(this, 18);
        content.setPadding(bp, bp, bp, bp);
        final ScrollView sc = new ScrollView(this);
        sc.addView(content, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        body.addView(sc, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        FrameLayout layer = new FrameLayout(this);
        layer.addView(body, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        viewer = layer;
        viewerOpen = true;
        root.addView(layer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        animateViewerIn(layer);

        final java.io.File src = f;
        new Thread(() -> {
            String text = null;
            String err = null;
            try (InputStream in = new java.io.FileInputStream(src)) {
                text = readImportedAny(in, name, null, PREVIEW_TEXT_LIMIT);
            } catch (Exception e) {
                String msg = e instanceof java.nio.charset.CharacterCodingException
                        ? "只支持 UTF-8 文本" : e.getMessage();
                err = msg == null ? "这个文件读不出来" : msg;
            }
            final String t = text;
            final String er = err;
            ui.post(() -> {
                if (viewer == null || !name.equals(viewerName) || isFinishing()) return;
                if (t != null) {
                    content.setTextColor(Ui.TEXT);
                    content.setText(t);
                } else {
                    content.setTextColor(Ui.DIM);
                    content.setText("打不开预览：" + er + "\n\n可以点右上角 ⋮ 选「用其他应用打开」，或者保存到手机本地再用别的应用打开。");
                }
                sc.scrollTo(0, 0);
            });
        }, "preview").start();
    }

    /**
     * 【1.1.26 加·SVG 直接渲染看】
     *
     * SVG 是矢量文本，BitmapFactory 解不了，以前走文本预览只看到一屏 XML 源码。
     * 这里用离线 WebView 渲染（不联网、JS 关掉、禁止文件/内容访问）：
     * 把 SVG 编成 base64 塞进 <img src="data:image/svg+xml;base64,...">，
     * 走 <img> 而不是内联 <svg> —— 图里的脚本不会执行，外层 HTML 也不会被尖括号搅乱；
     * max-width/max-height 100% 自适应屏幕，双指可以放大看细节。
     */
    private void openSvgPreview(final java.io.File f, String name) {
        closeSheet();
        closeViewer();
        viewerPath = f.getAbsolutePath();
        viewerName = name;

        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setBackgroundColor(Ui.BG);
        body.setClickable(true);

        LinearLayout bar = Ui.row(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(Ui.dp(this, 6), Ui.dp(this, 8), Ui.dp(this, 4), Ui.dp(this, 8));

        TextView close = Ui.text(this, "‹", 28, Ui.TEXT, false);
        close.setContentDescription("关闭预览");
        close.setPadding(Ui.dp(this, 12), 0, Ui.dp(this, 12), 0);
        close.setOnClickListener(v -> closeViewer());
        bar.addView(close);

        TextView title = Ui.text(this, name, 15, Ui.TEXT, true);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView more = Ui.text(this, "⋮", 22, Ui.TEXT, true);
        more.setContentDescription("更多操作：用其他应用打开 / 保存到手机本地");
        more.setPadding(Ui.dp(this, 12), Ui.dp(this, 6), Ui.dp(this, 12), Ui.dp(this, 6));
        more.setOnClickListener(v -> showFileMenu(viewerPath, viewerName));
        bar.addView(more);
        body.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        View line = new View(this);
        line.setBackgroundColor(Ui.LINE);
        body.addView(line, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(this, 1)));

        final android.webkit.WebView web = new android.webkit.WebView(this);
        android.webkit.WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(false);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        ws.setSupportZoom(true);
        ws.setBuiltInZoomControls(true);
        ws.setDisplayZoomControls(false);
        ws.setLoadWithOverviewMode(true);
        ws.setUseWideViewPort(true);
        web.setBackgroundColor(0xFFFFFFFF);
        web.setWebViewClient(new android.webkit.WebViewClient());
        body.addView(web, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        final FrameLayout layer = new FrameLayout(this);
        layer.addView(body, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        viewer = layer;
        viewerWeb = web;
        viewerOpen = true;
        root.addView(layer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        animateViewerIn(layer);

        new Thread(() -> {
            String html = null;
            String err = null;
            try {
                byte[] raw = readFileUpTo(f, 8 * 1024 * 1024);
                String svg = new String(raw, StandardCharsets.UTF_8);
                if (svg.startsWith("\uFEFF")) svg = svg.substring(1);
                if (!svg.toLowerCase(Locale.ROOT).contains("<svg")) {
                    err = "这个 .svg 文件里没找到 <svg> 图形";
                } else {
                    String b64 = Base64.encodeToString(svg.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
                    html = "<!doctype html><html><head><meta charset=\"utf-8\">"
                            + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                            + "<style>html,body{margin:0;height:100%;background:#fff}"
                            + "body{display:flex;align-items:center;justify-content:center}"
                            + "img{max-width:100%;max-height:100%;display:block}</style></head><body>"
                            + "<img src=\"data:image/svg+xml;base64," + b64 + "\" alt=\"\"></body></html>";
                }
            } catch (Exception e) {
                err = e.getMessage() == null ? "这个文件读不出来" : e.getMessage();
            }
            final String h = html;
            final String er = err;
            ui.post(() -> {
                if (viewer != layer || isFinishing()) return;
                if (h != null) {
                    web.loadDataWithBaseURL(null, h, "text/html", "utf-8", null);
                } else {
                    String msg = er == null ? "打不开预览" : er;
                    msg = msg.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
                    web.loadDataWithBaseURL(null,
                            "<!doctype html><html><head><meta charset=\"utf-8\"></head>"
                                    + "<body style=\"margin:0;padding:24px;background:#fff;color:#666;"
                                    + "font:15px/1.6 sans-serif\">打不开预览：" + msg + "</body></html>",
                            "text/html", "utf-8", null);
                }
            });
        }, "svg-preview").start();
    }

    /** 整个读进 byte[]，超过 limit 拒绝（SVG 预览用）。 */
    private static byte[] readFileUpTo(java.io.File f, int limit) throws IOException {
        long len = f.length();
        if (len <= 0) throw new IOException("文件是空的");
        if (len > limit) throw new IOException("文件太大，没法直接预览");
        byte[] buf = new byte[(int) len];
        int off = 0;
        try (InputStream in = new java.io.FileInputStream(f)) {
            while (off < buf.length) {
                int n = in.read(buf, off, buf.length - off);
                if (n < 0) break;
                off += n;
            }
        }
        return off == buf.length ? buf : java.util.Arrays.copyOf(buf, off);
    }

    /** 【1.1.8 加】关掉看图 / 文件预览层。 */
    private void closeViewer() {
        if (viewerWeb != null) {
            try {
                viewerWeb.stopLoading();
                viewerWeb.destroy();
            } catch (Exception ignore) {
            }
            viewerWeb = null;
        }
        if (viewer != null) {
            try {
                root.removeView(viewer);
            } catch (Exception ignore) {
            }
            viewer = null;
        }
        viewerOpen = false;
        viewerPath = null;
        viewerName = null;
    }

    /**
     * 【1.1.8 加】图片的菜单（长按气泡和看图页 ⋮ 共用）。
     * 【1.1.86 改】补「用其他应用打开」一项（主人点名）——文件菜单 showFileMenu 早就有
     * openWithOtherApp 这条经 FileProvider 的路，图片菜单漏接了，现接上同一条。
     */
    private void showImageMenu(final String path, final String name) {
        if (TextUtils.isEmpty(path)) return;
        final String label = TextUtils.isEmpty(name) ? new java.io.File(path).getName() : name;
        new AlertDialog.Builder(this)
                .setTitle(label)
                .setItems(new String[]{"用其他应用打开", "保存到相册", "保存到手机本地（选文件夹）"}, (d, which) -> {
                    java.io.File f = new java.io.File(path);
                    if (which == 0) openWithOtherApp(f);
                    else if (which == 1) saveImageToGallery(f, label);
                    else exportImageFile(f, label);
                })
                .setNegativeButton("取消", null)
                .show();
    }

    /**
     * 【1.1.86 加·生成图自动存工作目录】
     *
     * 手机版生成的图（gen-*.png）一直只落在私有 chat-images/，本会话的「文件区」
     * （工作目录 xiaoyu-files/sessions/<会话号>/）里看不到——主人问「能不能自动保存在
     * 工作目录」。现在每画成一张，就在**出图那个会话**的工作目录留一份同名副本：
     * 文件区面板里立刻能看到，她后续工具（read_file/send_file/OfficeTools）也能直接读到。
     * chat-images 仍是聊天显示与存取的唯一正本，本副本只是镜像：
     *   · 拷贝失败（盘满/权限）只记日志，不让画图这件事跟着失败；
     *   · 副本可被主人自行删除，不影响聊天里的图。
     * 调用方都在回合/生图线程上（ImageGenTool.run、runImageTurn），拷贝不卡 UI；
     * sessionId 显式传入，不依赖 ThreadLocal 当前会话（界面不在时回合线程的作用域
     * 不一定是出图会话）。同名冲突（gen- 带时间戳+随机数，几乎不会撞）时覆盖同名即可。
     */
    private void mirrorImageToWorkDir(String sessionId, String fileName) {
        if (TextUtils.isEmpty(fileName)) return;
        try {
            java.io.File src = imageFile(fileName);
            if (src == null) return;
            java.io.File dstDir = com.xiaoyu.agent.mobile.files.MobileFiles.sessionRoot(this, sessionId);
            if (dstDir == null) return;
            java.io.File dst = new java.io.File(dstDir, fileName);
            /* 已经是同一份（src 本身已在工作目录——正常路径不会，现存路径全在 chat-images）就别白拷 */
            if (src.getAbsolutePath().equals(dst.getAbsolutePath())) return;
            try (java.io.FileInputStream in = new java.io.FileInputStream(src);
                 java.io.FileOutputStream os = new java.io.FileOutputStream(dst)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
            }
        } catch (Exception e) {
            android.util.Log.w("xiaoyu", "生成图自动存工作目录失败 name=" + fileName + " err=" + e);
        }
    }

    /** 【1.1.8 加】文件预览页 ⋮ 的菜单：用其他应用打开 / 保存到手机本地（走系统「保存到…」）。 */
    private void showFileMenu(final String path, final String name) {
        if (TextUtils.isEmpty(path)) return;
        final String label = TextUtils.isEmpty(name) ? new java.io.File(path).getName() : name;
        new AlertDialog.Builder(this)
                .setTitle(label)
                .setItems(new String[]{"用其他应用打开", "保存到手机本地（选文件夹）"}, (d, which) -> {
                    java.io.File f = new java.io.File(path);
                    if (which == 0) openWithOtherApp(f);
                    else exportLocalFile(f);
                })
                .setNegativeButton("取消", null)
                .show();
    }

    /**
     * 【1.1.26 加·用其他应用打开】
     *
     * 直接把原文件拷一份进 cacheDir/share（LocalFileProvider 的 share 段只认这个目录），
     * 再用 content:// + 临时读权限丢给系统选择器。文本/图片/SVG 本身能在应用内看，
     * 这条是给 zip、音视频这些应用内没预览器的类型兜底的。
     */
    private void openWithOtherApp(final java.io.File f) {
        if (f == null || !f.isFile()) {
            Toast.makeText(this, "这个文件找不到了", Toast.LENGTH_SHORT).show();
            return;
        }
        final String label = f.getName();
        new Thread(() -> {
            String err = null;
            java.io.File copy = null;
            try {
                java.io.File dir = LocalFileProvider.shareDir(this);
                copy = new java.io.File(dir, label);
                try (InputStream in = new java.io.FileInputStream(f);
                     OutputStream os = new java.io.FileOutputStream(copy)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
                }
            } catch (Exception e) {
                err = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            }
            final String er = err;
            final java.io.File target = copy;
            ui.post(() -> {
                if (isFinishing()) return;
                if (er != null || target == null) {
                    Toast.makeText(this, "打不开：" + (er == null ? "复制失败" : er), Toast.LENGTH_LONG).show();
                    return;
                }
                try {
                    android.net.Uri uri = LocalFileProvider.uriForShare(target);
                    Intent i = new Intent(Intent.ACTION_VIEW);
                    i.setDataAndType(uri, mimeOfName(target.getName()));
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    Intent chooser = Intent.createChooser(i, "用其他应用打开");
                    chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(chooser);
                } catch (Exception e) {
                    Toast.makeText(this, "这台手机没有能打开这种文件的应用", Toast.LENGTH_LONG).show();
                }
            });
        }, "open-other").start();
    }

    /**
     * 【2026-12-23 1.1.8 加·保存到相册】
     *
     * Android 10（API 29）起走 MediaStore 往 Pictures/小鱼Agent 插一张图：
     * 分区存储下应用往自己的媒体集合写**不需要任何存储权限**，也不用让主人去选位置。
     * Android 9 及以下才要 WRITE_EXTERNAL_STORAGE 运行时权限（清单里 maxSdkVersion=28 那条），
     * 先申请、回来再续上；写完发媒体扫描让相册立刻能看到。
     */
    private void saveImageToGallery(java.io.File f, String name) {
        if (f == null || !f.isFile() || f.length() == 0) {
            Toast.makeText(this, "这张图找不到了", Toast.LENGTH_SHORT).show();
            return;
        }
        final String safeName = TextUtils.isEmpty(name) ? f.getName() : name;
        if (!isImageFileName(safeName)) {
            Toast.makeText(this, "这不是图片，存不进相册", Toast.LENGTH_SHORT).show();
            return;
        }
        if (Build.VERSION.SDK_INT < 29) {
            if (checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
                    != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                pendingGalleryFile = f;
                pendingGalleryName = safeName;
                requestPermissions(new String[]{android.Manifest.permission.WRITE_EXTERNAL_STORAGE},
                        REQ_GALLERY_PERM);
                return;
            }
        }
        final java.io.File src = f;
        final boolean legacy = Build.VERSION.SDK_INT < 29;
        new Thread(() -> {
            String err = null;
            try {
                if (legacy) writeToGalleryLegacy(src, safeName);
                else writeToGalleryQ(src, safeName);
            } catch (Exception e) {
                err = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            }
            final String error = err;
            ui.post(() -> {
                if (isFinishing()) return;
                if (error == null) {
                    Toast.makeText(this, "已保存到相册（Pictures/小鱼Agent）", Toast.LENGTH_SHORT).show();
                } else {
                    Toast.makeText(this, "没存进相册：" + error, Toast.LENGTH_LONG).show();
                }
            });
        }, "gallery").start();
    }

    /** API 29+：MediaStore 写 Pictures/小鱼Agent，先 IS_PENDING 再转正，失败把半截条目删掉。 */
    private void writeToGalleryQ(java.io.File src, String displayName) throws Exception {
        byte[] data = readAllBytes(src);
        if (data == null || data.length == 0) throw new IOException("图片是空的");
        ContentValues v = new ContentValues();
        v.put(MediaStore.Images.Media.DISPLAY_NAME, displayName);
        v.put(MediaStore.Images.Media.MIME_TYPE, mimeOfName(displayName));
        v.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/小鱼Agent");
        v.put(MediaStore.Images.Media.IS_PENDING, 1);
        android.net.Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
        if (uri == null) throw new IOException("相册没有接收这张图");
        try (OutputStream out = getContentResolver().openOutputStream(uri)) {
            if (out == null) throw new IOException("打不开相册里的位置");
            out.write(data);
            out.flush();
        } catch (Exception e) {
            try {
                getContentResolver().delete(uri, null, null);
            } catch (Exception ignored) {
            }
            throw e;
        }
        ContentValues done = new ContentValues();
        done.put(MediaStore.Images.Media.IS_PENDING, 0);
        getContentResolver().update(uri, done, null, null);
    }

    /** API ≤28：直接写公共 Pictures/小鱼Agent，再让媒体扫描收进相册；重名自动加序号。 */
    private void writeToGalleryLegacy(java.io.File src, String displayName) throws Exception {
        byte[] data = readAllBytes(src);
        if (data == null || data.length == 0) throw new IOException("图片是空的");
        java.io.File dir = new java.io.File(
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "小鱼Agent");
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("建不出相册文件夹");
        java.io.File dest = new java.io.File(dir, displayName);
        int n = 1;
        while (dest.exists()) {
            int dot = displayName.lastIndexOf('.');
            String base = dot > 0 ? displayName.substring(0, dot) : displayName;
            String ext = dot > 0 ? displayName.substring(dot) : "";
            dest = new java.io.File(dir, base + "-" + (n++) + ext);
        }
        try (OutputStream out = new java.io.FileOutputStream(dest)) {
            out.write(data);
            out.flush();
        }
        MediaScannerConnection.scanFile(this, new String[]{dest.getAbsolutePath()},
                new String[]{mimeOfName(dest.getName())}, null);
    }

    /**
     * 【2026-12-23 加·把聊天里的图片存到手机】
     *
     * 主人以前只能截图 —— 图片气泡点不了、生成的图就在私有 chat-images 里也导不出来。
     * 现在点图片（或她调 send_file 发图）都走这里：读原字节 → 弹系统「保存到…」面板
     * （ACTION_CREATE_DOCUMENT），主人自己选文件夹（下载 / 相册 / 任意位置），
     * 不用申请任何存储权限（SAF 本来就代替了写外存权限）。
     */
    private void exportImageFile(java.io.File f, String name) {
        if (f == null || !f.isFile() || f.length() == 0) {
            Toast.makeText(this, "这张图找不到了", Toast.LENGTH_SHORT).show();
            return;
        }
        byte[] data;
        try {
            data = readAllBytes(f);
        } catch (Exception e) {
            data = null;
        }
        if (data == null || data.length == 0) {
            Toast.makeText(this, "这张图读不出来了", Toast.LENGTH_SHORT).show();
            return;
        }
        String safeName = TextUtils.isEmpty(name) ? "xiaoyu-" + System.currentTimeMillis() + ".jpg" : name;
        String lower = safeName.toLowerCase(java.util.Locale.ROOT);
        String mime = lower.endsWith(".png") ? "image/png"
                : lower.endsWith(".webp") ? "image/webp"
                : lower.endsWith(".gif") ? "image/gif"
                : "image/jpeg";
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(mime);
        i.putExtra(Intent.EXTRA_TITLE, safeName);
        pendingImageBytes = data;
        try {
            startActivityForResult(i, REQ_IMAGE_EXPORT);
        } catch (Exception e) {
            pendingImageBytes = null;
            Toast.makeText(this, "这台手机没有可用的保存界面", Toast.LENGTH_SHORT).show();
        }
    }

    /** 按裸文件名把 chat-images 里的图发出去（send_file 和点气泡共用）。 */
    private void beginImageExportByName(String name) {
        java.io.File f = imageFile(name);
        if (f == null) {
            Toast.makeText(this, "这张图找不到了", Toast.LENGTH_SHORT).show();
            return;
        }
        exportImageFile(f, f.getName());
    }

    /** 是不是 chat-images 里的一张图（裸文件名，挡路径穿越）。 */
    private boolean isChatImageName(String name) {
        if (TextUtils.isEmpty(name)) return false;
        String n = name.trim();
        if (n.contains("/") || n.contains("\\") || n.contains("..")) return false;
        String lower = n.toLowerCase(java.util.Locale.ROOT);
        if (!(lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                || lower.endsWith(".webp") || lower.endsWith(".gif"))) return false;
        return imageFile(n) != null;
    }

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
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        int p = Ui.dp(this, 18);
        col.setPadding(p, p, p, p);
        col.setBackgroundColor(Ui.BG);

        final EditText eBase = Ui.input(this, "https://api.deepseek.com/v1", true);
        eBase.setText(sp.getString(K_BASE, DEFAULT_BASE));
        /* 【2026-12-31 改·密钥不外显】三把密钥（全局聊天/生图/会话覆盖）全部改掩码输入，
         * 预填的已存密钥只显示圆点，要看点「显示」。桌面端同口径（type="password"）。 */
        final EditText eKey = Ui.secretInput(this, "sk-…", true);
        eKey.setText(sp.getString(K_KEY, ""));
        final EditText eModel = Ui.input(this, DEFAULT_MODEL, true);
        eModel.setText(sp.getString(K_MODEL, DEFAULT_MODEL));
        /* 【2026-12-23 加·生图模型】地址和密钥留空就用上面聊天那组，只填模型名也能用 */
        final EditText eImgBase = Ui.input(this, "留空同上面的接口地址", true);
        eImgBase.setText(sp.getString(K_IMG_BASE, ""));
        final EditText eImgKey = Ui.secretInput(this, "留空同上面的密钥", true);
        eImgKey.setText(sp.getString(K_IMG_KEY, ""));
        final EditText eImgModel = Ui.input(this, "如 gpt-image-1 / doubao-seedream-3-0-t2i-250415", true);
        eImgModel.setText(sp.getString(K_IMG_MODEL, ""));

        /**
         * 【2026-11-23 删·主人要求「模型设置里不要有人设/系统提示」】
         *
         * 人设原来放在这里，问题不只是「挤」：这个面板写的是全局 SharedPreferences(K_SYS)，
         * 一改就是所有会话一起变 —— 而主人要的是「按会话」。既然存的地方都不一样了，
         * 留在这里只会让人误以为它还是全局的。整个搬到加号里的独立面板（showPersonaSheet）。
         *
         * 老的 K_SYS 没删：personaFor() 里它还是「会话没单独写过」时的第二级回落，
         * 老用户升级上来人设不会突然变空。
         */
        /* 【1.1.12 改·主人要求设置页也像加号里那样分「语言模型 / 生图模型」】
         * 两个分页用两颗胶囊切，各自的输入框装在独立面板里，只显示当前那组；
         * 保存按钮一次把两组都存下去（没显示的那组字段值还在，不会被清空）。 */
        LinearLayout kindRow = Ui.row(this);
        LinearLayout.LayoutParams krp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        krp.topMargin = Ui.dp(this, 8);
        final TextView chipChat = Ui.text(this, "语言模型", 14, Ui.DIM, true);
        final TextView chipImage = Ui.text(this, "生图模型", 14, Ui.DIM, true);
        chipChat.setPadding(Ui.dp(this, 12), Ui.dp(this, 7), Ui.dp(this, 12), Ui.dp(this, 7));
        chipImage.setPadding(Ui.dp(this, 12), Ui.dp(this, 7), Ui.dp(this, 12), Ui.dp(this, 7));
        chipChat.setGravity(Gravity.CENTER);
        chipImage.setGravity(Gravity.CENTER);
        kindRow.addView(chipChat, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        LinearLayout.LayoutParams halfLp2 = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        halfLp2.leftMargin = Ui.dp(this, 8);
        kindRow.addView(chipImage, halfLp2);
        col.addView(kindRow, krp);

        final LinearLayout chatPanel = new LinearLayout(this);
        chatPanel.setOrientation(LinearLayout.VERTICAL);
        /* 【1.1.29 改·主人 17:16：字段顺序统一成「模型名 → 接口地址 → 密钥」，
         * 跟加号面板、设置页生图模型那两份保持一致。以前这里是「地址 → 密钥 → 模型名」。 */
        chatPanel.addView(label("默认模型名"));
        chatPanel.addView(eModel);
        chatPanel.addView(label("接口地址（OpenAI 兼容，一般到 /v1 为止）"));
        chatPanel.addView(eBase);
        chatPanel.addView(label("密钥"));
        chatPanel.addView(Ui.secretRow(this, eKey));
        /* 【#775】协议与备用协议（全局默认那份设置；按会话的覆盖在协议解析 protocolFor(Session) 处）。
         * 做成「点一下循环切换」的行，不用系统 Spinner（样式跟整页不一致）。 */
        final String[] protoOptions = {"chat", "responses", "messages"};
        final String[] protoLabels = {"Chat（缺省，OpenAI 兼容）", "Responses", "Messages（Anthropic）"};
        final int[] protoSel = {protoOptionIndex(protoOptions,
                com.xiaoyu.agent.mobile.net.ApiProtocol.norm(sp.getString(K_PROTOCOL, "chat")))};
        final TextView protoSelView = Ui.text(this, protoLabels[protoSel[0]] + "  ▾", 14f, Ui.TEXT, true);
        protoSelView.setPadding(Ui.dp(this, 4), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
        protoSelView.setContentDescription("点一下换一个接口协议");
        protoSelView.setOnClickListener(v -> {
            protoSel[0] = (protoSel[0] + 1) % protoOptions.length;
            protoSelView.setText(protoLabels[protoSel[0]] + "  ▾");
        });
        chatPanel.addView(label("API 协议"));
        chatPanel.addView(protoSelView);
        final String[] fbOptions = {"", "chat", "responses", "messages"};
        final String[] fbLabels = {"不切换（备用协议）", "Chat", "Responses", "Messages"};
        final int[] fbSel = {protoOptionIndex(fbOptions,
                com.xiaoyu.agent.mobile.net.ApiProtocol.normFallback(sp.getString(K_FALLBACK_PROTOCOL, "")))};
        final TextView fbSelView = Ui.text(this, fbLabels[fbSel[0]] + "  ▾", 14f, Ui.TEXT, true);
        fbSelView.setPadding(Ui.dp(this, 4), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
        fbSelView.setContentDescription("点一下换一个备用协议");
        fbSelView.setOnClickListener(v -> {
            fbSel[0] = (fbSel[0] + 1) % fbOptions.length;
            fbSelView.setText(fbLabels[fbSel[0]] + "  ▾");
        });
        chatPanel.addView(label("备用协议（主协议首字前不通才切）"));
        chatPanel.addView(fbSelView);
        TextView protoHint = Ui.text(this,
                "主协议在还没吐第一个字之前就失败（连不上 / 404 / 5xx）时，自动换备用协议重发一次；"
                        + "已经吐了字再断流绝不切换（防重复正文），半截会保留下来接着往下写。"
                        + "接口地址填到 /v1 或裸域名都行，程序拼装时统一保证 /v1 前缀（不改已存的地址）。",
                11.5f, Ui.DIM, false);
        protoHint.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams php2 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        php2.topMargin = Ui.dp(this, 4);
        chatPanel.addView(protoHint, php2);
        /* 【1.1.106 加·拉一下】用当前表单这一把 Key 问服务商要真实模型列表，点选填入模型名。
         * 表单 key 留空时才回落到已保存的语言 Key，且只认地址对得上的那一把（见 pullModelList）。 */
        final TextView chatPullStatus = Ui.text(this, "", 12.5f, Ui.DIM, false);
        chatPullStatus.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams cpsp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cpsp.topMargin = Ui.dp(this, 8);
        chatPullStatus.setLayoutParams(cpsp);
        final LinearLayout chatModelList = new LinearLayout(this);
        chatModelList.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams cmlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cmlp.topMargin = Ui.dp(this, 4);
        chatModelList.setLayoutParams(cmlp);
        final Button chatPull = Ui.button(this, "拉一下", false);
        LinearLayout.LayoutParams cpp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cpp.topMargin = Ui.dp(this, 10);
        chatPull.setLayoutParams(cpp);
        chatPull.setOnClickListener(v -> {
            String fbBase = sp.getString(K_BASE, DEFAULT_BASE);
            String fbKey = sp.getString(K_KEY, "").trim();
            pullModelList(eBase.getText().toString().trim(), eKey.getText().toString().trim(),
                    chatPull, chatPullStatus, chatModelList, eModel,
                    () -> fbBase,
                    new String[]{fbKey}, new String[]{fbBase},
                    new String[]{"已保存的密钥"});
        });
        chatPanel.addView(chatPull);
        chatPanel.addView(chatPullStatus);
        chatPanel.addView(chatModelList);
        /**
         * 【2026-11-23 加·联开关】
         *
         * 主人问「为什么手机版没有内置联网」—— 补上工具层之后，这里得有个总闸：
         * 有些中转站/本地模型不认 tools 字段，一加就 400。默认开，报错了来这里关。
         */
        final CheckBox cbTools = Ui.checkbox(this, "内置联网（搜索 / 读网页）");
        cbTools.setChecked(sp.getBoolean(K_TOOLS, true));
        LinearLayout.LayoutParams cbp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cbp.topMargin = Ui.dp(this, 10);
        chatPanel.addView(cbTools, cbp);
        TextView toolHint = Ui.text(this,
                "开了之后她能自己上网搜、打开网页看细节。"
                        + "如果接口报 400 之类的错，多半是不认工具，来这里关掉就行。",
                11.5f, Ui.DIM, false);
        toolHint.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams thp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        thp.topMargin = Ui.dp(this, 4);
        chatPanel.addView(toolHint, thp);
        /**
         * 【1.1.108 加·通知与截屏两把总闸】
         *
         * 通知：管「回复完成提醒 + 小鱼自己写的自定义通知（send_notification）」。
         * 截屏：管 screen_capture 三档工具（半自动/全自动/实时定帧）。
         * 两把都默认开、都由主人随时关。注意：截屏开关开着不等于能绕过它——每档每次
         * 仍要过系统授权框（安卓硬规矩），这里只决定「给不给她这件工具」。
         */
        final CheckBox cbNotify = Ui.checkbox(this, "通知（回复完成提醒 + 小鱼自定义通知）");
        cbNotify.setChecked(sp.getBoolean(K_NOTIFY, true));
        LinearLayout.LayoutParams cbn = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cbn.topMargin = Ui.dp(this, 10);
        chatPanel.addView(cbNotify, cbn);
        cbNotify.setOnCheckedChangeListener((b, on) -> {
            if (on) maybeAskNotifyPermFromSettings();
        });
        TextView notifyHint = Ui.text(this,
                "开着时：她这一轮说完、你切在别的应用或锁屏，她会给你弹一条「回复完成」；"
                        + "她也能用 send_notification 自己写通知。Android 13+ 还要在系统弹窗里允许「通知」才真发得出去。",
                11.5f, Ui.DIM, false);
        notifyHint.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams nhp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        nhp.topMargin = Ui.dp(this, 4);
        chatPanel.addView(notifyHint, nhp);
        final CheckBox cbScreencap = Ui.checkbox(this, "截屏看屏幕（半自动 / 全自动 / 实时定帧三档）");
        cbScreencap.setChecked(sp.getBoolean(K_SCREENCAP, true));
        LinearLayout.LayoutParams cbs = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cbs.topMargin = Ui.dp(this, 6);
        chatPanel.addView(cbScreencap, cbs);
        TextView capHint = Ui.text(this,
                "开着时她能调 screen_capture 看你屏幕截图（每次都要你在系统框里点过允许，"
                        + "录屏图标会一直亮着提醒你）。关掉她就看不了屏幕，只能看你发来的图。",
                11.5f, Ui.DIM, false);
        capHint.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams chp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        chp.topMargin = Ui.dp(this, 4);
        chatPanel.addView(capHint, chp);
        /**
         * 【高权限引导】无障碍 + 悬浮窗：高权限一律主人手动在系统页开启，代码只负责跳转 + 回读确认，
         * 未开状态就如实写「还没开」，绝不假装成功。回主界面时 onResume 会重画这两行状态
         * （靠 permStatusRows 顺手刷新，见 onResume）。
         */
        final TextView permStatus = Ui.text(this, "", 11.5f, Ui.DIM, false);
        permStatus.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams pslp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        pslp.topMargin = Ui.dp(this, 10);
        chatPanel.addView(permStatus, pslp);
        linearPermRowsToRefresh.add(permStatus);
        Button btnA11y = Ui.button(this, "去开无障碍（系统设置页）", false);
        LinearLayout.LayoutParams balp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        balp.topMargin = Ui.dp(this, 6);
        btnA11y.setLayoutParams(balp);
        btnA11y.setOnClickListener(v -> {
            try {
                startActivity(new Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS));
            } catch (Exception e) {
                Toast.makeText(this, "这台手机没有无障碍设置页，请到系统设置→无障碍里找小鱼Agent手动打开", Toast.LENGTH_LONG).show();
            }
        });
        chatPanel.addView(btnA11y);
        Button btnOverlay = Ui.button(this, "去开悬浮窗（系统设置页）", false);
        LinearLayout.LayoutParams bolp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bolp.topMargin = Ui.dp(this, 6);
        btnOverlay.setLayoutParams(bolp);
        btnOverlay.setOnClickListener(v -> {
            try {
                startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        android.net.Uri.parse("package:" + getPackageName())));
            } catch (Exception e) {
                Toast.makeText(this, "这台手机没有悬浮窗授权页，请到系统设置→应用→小鱼Agent里找「悬浮窗」手动打开", Toast.LENGTH_LONG).show();
            }
        });
        chatPanel.addView(btnOverlay);
        TextView permHint = Ui.text(this,
                "无障碍和悬浮窗都只能你自己在系统页面打开，小鱼不能静默代开。开关状态以系统回读为准——"
                        + "上面这行显示「还没开」就是还没开，别指望她假装。",
                11.5f, Ui.DIM, false);
        permHint.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams php = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        php.topMargin = Ui.dp(this, 4);
        chatPanel.addView(permHint, php);
        /**
         * 【防杀加固说明】电池豁免的首次引导在 maybeAskBatteryUnrestricted（已有，不重造）；
         * 这里只加常驻说明行 + 两个跳转入口（电池不受限制复用既有引导逻辑、自启去应用详情页），
         * 并把话说实：这是加固不是不死，系统回收/手动划卡/强停仍能杀。
         */
        Button btnBattery = Ui.button(this, "电池「不受限制」去设置", false);
        LinearLayout.LayoutParams bbp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bbp.topMargin = Ui.dp(this, 6);
        btnBattery.setLayoutParams(bbp);
        btnBattery.setOnClickListener(v -> {
            // 复用首次启动的同一套跳转（带 package 的豁免请求页，失败回退列表页），不另造一套
            try {
                Intent it = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        android.net.Uri.parse("package:" + getPackageName()));
                startActivity(it);
            } catch (Exception e) {
                try {
                    startActivity(new Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                } catch (Exception e2) {
                    Toast.makeText(this, "这台手机没有对应的电池设置页，请到系统设置→电池里手动修改", Toast.LENGTH_LONG).show();
                }
            }
        });
        chatPanel.addView(btnBattery);
        Button btnAppDetail = Ui.button(this, "去应用详情（自启/锁定看这里）", false);
        LinearLayout.LayoutParams badp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        badp.topMargin = Ui.dp(this, 6);
        btnAppDetail.setLayoutParams(badp);
        btnAppDetail.setOnClickListener(v -> {
            try {
                startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        android.net.Uri.parse("package:" + getPackageName())));
            } catch (Exception e) {
                Toast.makeText(this, "这台手机打不开应用详情页，请到系统设置→应用→小鱼Agent里找", Toast.LENGTH_LONG).show();
            }
        });
        chatPanel.addView(btnAppDetail);
        TextView keepHint = Ui.text(this,
                "防杀三件（都得你自己在系统页开，小鱼开不了）：① 电池用量改「不受限制」（上面按钮）；"
                        + "② 在厂商的「自启管理」里放行小鱼（应用详情页没有自启开关的，去手机管家/安全中心找）；"
                        + "③ 最近任务列表里把小鱼卡片下拉锁定。说实话：这些只是加固、不是不死——"
                        + "系统回收内存、手动划掉卡片、强制停止，照样能把小鱼杀掉。",
                11.5f, Ui.DIM, false);
        keepHint.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams khp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        khp.topMargin = Ui.dp(this, 4);
        chatPanel.addView(keepHint, khp);
        refreshPermStatusRows();
        TextView hint = Ui.text(this,
                "地址填到 /v1 就行，程序按所选协议自己补端点路径（chat/responses/messages）。\n"
                        + "DeepSeek：https://api.deepseek.com/v1\ndeepseek-flash\n"
                        + "通义：https://dashscope.aliyuncs.com/compatible-mode/v1\nqwen-plus\n"
                        + "本地 Ollama：http://192.168.1.5:11434/v1\nqwen2.5",
                11.5f, Ui.DIM, false);
        hint.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams hp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hp.topMargin = Ui.dp(this, 12);
        chatPanel.addView(hint, hp);
        col.addView(chatPanel);

        final LinearLayout imgPanel = new LinearLayout(this);
        imgPanel.setOrientation(LinearLayout.VERTICAL);
        imgPanel.addView(label("生图模型名（生图 / 改图用，可留空以后再填）"));
        imgPanel.addView(eImgModel);
        imgPanel.addView(label("生图接口地址（留空同语言模型的接口地址）"));
        imgPanel.addView(eImgBase);
        imgPanel.addView(label("生图密钥（留空同语言模型的密钥）"));
        imgPanel.addView(Ui.secretRow(this, eImgKey));
        /* 【1.1.106 加·拉一下（生图页）】同一套：先生图自己的密钥、再回落语言密钥，
         * 两把都只认地址对得上的那一把，一次只问一把，绝不合并。 */
        final TextView imgPullStatus = Ui.text(this, "", 12.5f, Ui.DIM, false);
        imgPullStatus.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams ipsp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ipsp.topMargin = Ui.dp(this, 8);
        imgPullStatus.setLayoutParams(ipsp);
        final LinearLayout imgModelList = new LinearLayout(this);
        imgModelList.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams imlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        imlp.topMargin = Ui.dp(this, 4);
        imgModelList.setLayoutParams(imlp);
        final Button imgPull = Ui.button(this, "拉一下", false);
        LinearLayout.LayoutParams ipp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ipp.topMargin = Ui.dp(this, 10);
        imgPull.setLayoutParams(ipp);
        imgPull.setOnClickListener(v -> {
            String gBase = sp.getString(K_BASE, DEFAULT_BASE);
            String storedImgBase = sp.getString(K_IMG_BASE, "").trim();
            String effImgBase = storedImgBase.isEmpty() ? gBase : storedImgBase;
            String storedImgKey = sp.getString(K_IMG_KEY, "").trim();
            String storedGrpKey = sp.getString(K_KEY, "").trim();
            pullModelList(eImgBase.getText().toString().trim(), eImgKey.getText().toString().trim(),
                    imgPull, imgPullStatus, imgModelList, eImgModel,
                    () -> effImgBase,
                    new String[]{storedImgKey, storedGrpKey},
                    new String[]{effImgBase, gBase},
                    new String[]{"已保存的生图密钥", "已保存的语言密钥（生图留空回落）"});
        });
        imgPanel.addView(imgPull);
        imgPanel.addView(imgPullStatus);
        imgPanel.addView(imgModelList);
        TextView imgHint = Ui.text(this,
                "生图会话里发一句话直接画图（/images/generations），带图或说改图走 /images/edits。\n"
                        + "模型名如 gpt-image-1 / doubao-seedream-3-0-t2i-250415；地址留空会自动沿用语言模型的地址和密钥。",
                11.5f, Ui.DIM, false);
        imgHint.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams ihp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ihp.topMargin = Ui.dp(this, 12);
        imgPanel.addView(imgHint, ihp);
        col.addView(imgPanel);

        /* 【1.1.16 修·主人问「会话里切了生图，设置页模型设置为什么也显示生图页」】
         * 这里（设置 → 模型设置）管的是**全局默认**，跟当前会话是聊天还是生图无关；
         * 以前按 isImageSession(activeSession) 决定默认分页，会话切了生图再进设置就
         * 跟着停在生图页，看起来像「全局也被改了」。现在固定从「语言模型」页打开，
         * 想看全局生图配置点一下「生图模型」标签即可。 */
        final boolean[] showImg = {false};
        final Runnable refreshTabs = () -> {
            boolean img = showImg[0];
            pullSeq++;
            chatModelList.removeAllViews();
            imgModelList.removeAllViews();
            chatPullStatus.setText("");
            imgPullStatus.setText("");
            chatPull.setText("拉一下");
            chatPull.setEnabled(true);
            imgPull.setText("拉一下");
            imgPull.setEnabled(true);
            chatPanel.setVisibility(img ? View.GONE : View.VISIBLE);
            imgPanel.setVisibility(img ? View.VISIBLE : View.GONE);
            chipChat.setTextColor(img ? Ui.DIM : Ui.ACCENT);
            chipImage.setTextColor(img ? Ui.ACCENT : Ui.DIM);
            chipChat.setBackground(Ui.roundStroke(img ? Ui.PANEL : Ui.chipSolid(),
                    img ? Ui.LINE : Ui.ACCENT, 999, LocalChatActivity.this));
            chipImage.setBackground(Ui.roundStroke(!img ? Ui.PANEL : Ui.chipSolid(),
                    !img ? Ui.LINE : Ui.ACCENT, 999, LocalChatActivity.this));
        };
        chipChat.setOnClickListener(v -> {
            if (showImg[0]) {
                showImg[0] = false;
                refreshTabs.run();
            }
        });
        chipImage.setOnClickListener(v -> {
            if (!showImg[0]) {
                showImg[0] = true;
                refreshTabs.run();
            }
        });
        refreshTabs.run();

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
        final LinearLayout.LayoutParams svLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, maxFormH);
        card.addView(sv, svLp);
        /**
         * 【2026-12-23 修·切后台回来「模型设置页跟主页面叠在一起」】
         *
         * 根因：卡片的表单区写死了 0.52×屏高，卡片总高 ≈ 0.6×屏高。切后台再回来时
         * 系统会把焦点还给输入框、重新弹出键盘，root 被压矮到只剩键盘上面那截；
         * 卡片还按原来的高度从底部往上顶，顶部超出可用区域被裁掉 —— 看到的就是
         * 上半截主页面 + 下半截设置页叠在一起，点一下「模型设置」重开才恢复。
         *
         * 修法：每次布局后按父容器**当前**可用高度重算表单区高度（标题 + 按钮那些
         * 固定开销扣掉，剩下的给列表滚）。键盘弹起来就缩、收起来就长回去。
         */
        card.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, orr, ob) -> {
            View parent = (View) v.getParent();
            if (!(parent instanceof FrameLayout)) return;
            int avail = parent.getHeight();
            if (avail <= 0) return;
            int chrome = (b - t) - svLp.height;
            int want = Math.min(maxFormH, Math.max(Ui.dp(this, 120), avail - chrome));
            if (svLp.height != want) {
                svLp.height = want;
                sv.setLayoutParams(svLp);
            }
        });

        FlowRow buttons = Ui.flowRow(this);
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
                    .putString(K_PROTOCOL, protoOptions[protoSel[0]])
                    .putString(K_FALLBACK_PROTOCOL, fbOptions[fbSel[0]])
                    .putString(K_IMG_BASE, eImgBase.getText().toString().trim())
                    .putString(K_IMG_KEY, eImgKey.getText().toString().trim())
                    .putString(K_IMG_MODEL, eImgModel.getText().toString().trim())
                    .putBoolean(K_TOOLS, cbTools.isChecked())
                    .putBoolean(K_NOTIFY, cbNotify.isChecked())
                    .putBoolean(K_SCREENCAP, cbScreencap.isChecked())
                    .apply();
            closeSheet();
            if (activeSession.messages.length() == 0) render();
            else updateHeader();
            /* 【1.1.51 加·切换模型时自动测】全局三元组换了就把新这家当场测出来
             * （fresh），探完回主线程刷顶栏。不等它：先按保底/旧结果画，结果回来再换。 */
            refreshThinkingProbe(base, model, eKey.getText().toString().trim());
            Toast.makeText(this, "存好了", Toast.LENGTH_SHORT).show();
        });
        buttons.addView(save);
        card.addView(buttons);

        showSheetLayer(card, true);
    }

    /**
     * 【2026-11-23 新·文件区】
     *
     * 主人要「文件读取、写入与发送给我的能力」，但 Android 上能自由读写的只有
     * 应用私有目录（10 以后分区存储，别的一律要当场授权）。所以给她一块专属文件区，
     * 这个面板就是让主人能**看见**那块地方：
     *   · 一眼知道她手上有哪些文件；
     *   · 点一个就交给系统「保存到…」面板导出（等同于她 send_file 的效果）；
     *   · 能删 —— 不然文件只进不出，越攒越多。
     *
     * 不做「重命名」「新建文件夹」：手机上这些操作收益很小，而每多一个分支就多一处
     * 要测的东西。真需要了再加。
     */
    private void showFileArea() {
        showFileArea(null);
    }

    /**
     * 【1.1.11 改·文件夹可点开】原来点文件夹只弹一句「子目录里的文件让她自己列给你看」，
     * 等于点不开。现在按目录逐层浏览：点文件夹进去看子项，顶部有「↑ 上一级」和当前路径，
     * 子文件照样点击预览、长按保存/删除。只在文件区根目录以内下钻，不会跑到外面。
     */
    private void showFileArea(java.io.File dir) {
        final java.io.File base = com.xiaoyu.agent.mobile.files.MobileFiles.root(this);
        java.io.File here = dir == null ? base : dir;
        try {
            String bp0 = base.getCanonicalPath();
            String hp0 = here.getCanonicalPath();
            if (!hp0.equals(bp0) && !hp0.startsWith(bp0 + java.io.File.separator)) here = base;
        } catch (Exception e) {
            here = base;
        }
        final java.io.File cur = here;

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        card.setPadding(0, Ui.dp(this, 6), 0, Ui.dp(this, 10));

        TextView head = Ui.text(this, "文件区", 12.5f, Ui.DIM, true);
        head.setPadding(Ui.dp(this, 22), Ui.dp(this, 14), Ui.dp(this, 22), Ui.dp(this, 6));
        card.addView(head);

        TextView desc = Ui.text(this,
                "她在手机上的专属文件夹。点一下打开看，文件夹点进去逐层看，长按文件可保存到手机本地或删除。",
                12, Ui.DIM, false);
        desc.setLineSpacing(Ui.dp(this, 3), 1f);
        desc.setPadding(Ui.dp(this, 22), 0, Ui.dp(this, 22), Ui.dp(this, 8));
        card.addView(desc);

        /* 【1.1.9 加】没拿到「所有文件访问权限」时给一个入口：点一下弹窗引导去系统页面开启 */
        if (!com.xiaoyu.agent.mobile.files.MobileFiles.hasAllFilesAccess(this)) {
            TextView grant = Ui.text(this,
                    "🔒 点这里开启「所有文件访问权限」，小鱼就能自由浏览、整理、清理手机里的文件 ›",
                    12.5f, Ui.ACCENT, true);
            grant.setLineSpacing(Ui.dp(this, 3), 1f);
            grant.setPadding(Ui.dp(this, 22), Ui.dp(this, 4), Ui.dp(this, 22), Ui.dp(this, 10));
            grant.setOnClickListener(v -> askAllFilesAccess());
            card.addView(grant);
        }

        java.io.File root = cur;
        /* 【1.1.11 加】不在根目录时：显示当前相对路径 + 「↑ 返回上一级」 */
        if (!root.equals(base)) {
            String rel;
            try {
                rel = base.getCanonicalPath().equals(root.getCanonicalPath())
                        ? "文件区" : "文件区/" + root.getCanonicalPath()
                        .substring(base.getCanonicalPath().length() + 1).replace(java.io.File.separatorChar, '/');
            } catch (Exception e) {
                rel = "文件区/" + root.getName();
            }
            TextView up = Ui.text(this, "↑ 返回上一级", 13.5f, Ui.ACCENT, true);
            up.setPadding(Ui.dp(this, 22), Ui.dp(this, 6), Ui.dp(this, 22), Ui.dp(this, 6));
            final java.io.File parent = root.getParentFile();
            up.setOnClickListener(v -> showFileArea(parent));
            card.addView(up);
            TextView crumb = Ui.text(this, rel, 12, Ui.DIM, false);
            crumb.setPadding(Ui.dp(this, 22), 0, Ui.dp(this, 22), Ui.dp(this, 6));
            card.addView(crumb);
        }
        java.io.File[] kids = root.listFiles();
        if (kids == null || kids.length == 0) {
            TextView empty = Ui.text(this, "这个文件夹还是空的。", 14, Ui.DIM, false);
            empty.setPadding(Ui.dp(this, 22), Ui.dp(this, 10), Ui.dp(this, 22), Ui.dp(this, 14));
            card.addView(empty);
        } else {
            java.util.Arrays.sort(kids, (a, b) -> {
                if (a.isDirectory() != b.isDirectory()) return a.isDirectory() ? -1 : 1;
                return a.getName().compareToIgnoreCase(b.getName());
            });
            for (java.io.File f : kids) {
                TextView row = Ui.text(this,
                        f.isDirectory() ? "📁 " + f.getName() + "  ›" : f.getName(), 15, Ui.TEXT, false);
                row.setPadding(Ui.dp(this, 22), Ui.dp(this, 13), Ui.dp(this, 22), Ui.dp(this, 13));
                final java.io.File target = f;
                row.setOnClickListener(v -> {
                    /* 【1.1.11 改】文件夹点进去逐层浏览 */
                    if (target.isDirectory()) {
                        showFileArea(target);
                        return;
                    }
                    /* 【1.1.8 改】原来是点一下直接弹保存面板；现在点一下先打开看，保存挪到长按/预览页 ⋮ */
                    openFilePreview(target);
                });
                /* 【1.1.8 改】长按弹选项：保存到手机本地 / 删除（原来只有删除） */
                row.setOnLongClickListener(v -> {
                    if (target.isDirectory()) {
                        Toast.makeText(this, "子目录先让小鱼自己整理吧", Toast.LENGTH_SHORT).show();
                        return true;
                    }
                    new AlertDialog.Builder(this)
                            .setTitle(target.getName())
                            .setItems(new String[]{"保存到手机本地（选文件夹）", "删除"}, (d, which) -> {
                                if (which == 0) beginExportFromFiles(target.getName());
                                else confirmDeleteFile(target);
                            })
                            .setNegativeButton("取消", null)
                            .show();
                    return true;
                });
                card.addView(row);
            }
        }

        View gap = new View(this);
        gap.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(this, 8)));
        gap.setBackgroundColor(Ui.BG);
        card.addView(gap);

        TextView cancel = Ui.text(this, "关闭", 15, Ui.DIM, false);
        cancel.setGravity(Gravity.CENTER);
        cancel.setPadding(0, Ui.dp(this, 14), 0, Ui.dp(this, 14));
        cancel.setOnClickListener(v -> closeSheet());
        card.addView(cancel);

        showSheetLayer(card, true);
    }

    /** 【1.1.8 拆出来】文件区长按「删除」的确认框（跟改之前那套文案一致）。 */
    private void confirmDeleteFile(final java.io.File target) {
        new AlertDialog.Builder(this)
                .setTitle("删掉 " + target.getName() + "？")
                .setMessage("这个文件会从文件区消失，删了找不回来。")
                .setNegativeButton("留着", null)
                .setPositiveButton("删掉", (d, w) -> {
                    if (target.delete()) {
                        Toast.makeText(this, "删了", Toast.LENGTH_SHORT).show();
                    } else {
                        Toast.makeText(this, "删不掉", Toast.LENGTH_SHORT).show();
                    }
                    closeSheet();
                    showFileArea(target.getParentFile());
                })
                .show();
    }

    /**
     * 【2026-11-23 新·主人要求】
     *
     * 「模型设置里不要有【人设/系统提示（可留空）】，把【人设】放到输入框左侧加号里
     *   成一个独立的新界面，且让人设内容修改后不是全局改动，而是按会话来。」
     *
     * 所以这里干三件事：
     *   ① 位置：加号面板 →「人设」，跟模型设置彻底分开；
     *   ② 作用域：只写 activeSession.persona，别的会话一个字都不动；
     *   ③ 可回退：「恢复默认」把 persona 清空 —— 回到 personaFor() 的下一级
     *      （老版本的手机全局人设 → 内置人设），而不是硬塞一段空白把人设废掉。
     *
     * 输入框里显示的是**实际会发出去的那段**（personaFor 的结果），不是存档原值。
     * 否则新会话一进来框里是空的，主人会以为没设人设，其实正在用默认那条。
     */
    private void showPersonaSheet() {
        final Session target = activeSession;

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        int pad = Ui.dp(this, 20);
        card.setPadding(pad, Ui.dp(this, 16), pad, Ui.dp(this, 10));

        card.addView(Ui.text(this, "人设", 17, Ui.TEXT, true));

        /**
         * 副标题把「只管这一个会话」说清楚。
         *
         * 老版本人设是全局的，主人可能习惯了「改一次到处生效」；不写明的话，
         * 改完去另一个会话发现没变，会以为是 bug。会话标题拼进去，指得更准。
         */
        String name = target.title == null || target.title.trim().isEmpty()
                ? "当前会话" : "「" + target.title.trim() + "」";
        TextView tip = Ui.text(this,
                "只对" + name + "生效，别的会话不受影响。这里填了内容就会覆盖"
                        + "「设置 → 人设」里的全局人设；留空保存 = 跟随设置页的全局人设。",
                13, Ui.DIM, false);
        tip.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.topMargin = Ui.dp(this, 6);
        card.addView(tip, tp);

        final EditText field = Ui.inputMultiline(this, "留空 = 用设置页的全局人设；填写则只在本会话覆盖", 5);
        /* 【1.1.12 改】框里只显示这个会话自己的覆盖内容（默认留空 = 用全局人设） */
        field.setText(target.persona == null ? "" : target.persona);
        field.setSelection(field.getText().length());

        /**
         * 多行框放进 ScrollView 里限高：人设动辄几百字，不限高会把按钮顶出屏幕，
         * 键盘一弹更是直接看不见「保存」。
         * 【1.1.16 修】以前是写死 42% 屏高的固定高度 + 深色底，框里内容只有五行时
         * 下面空出一大块没填充的深色区域。改成 WRAP_CONTENT + 上限 42%（同 openSheet
         * 里那套 onMeasure 限高），内容少时框跟着内容收，内容多时才出现滚动。
         */
        final int maxH = (int) (getResources().getDisplayMetrics().heightPixels * 0.42f);
        ScrollView box = new ScrollView(this) {
            @Override
            protected void onMeasure(int widthSpec, int heightSpec) {
                super.onMeasure(widthSpec,
                        View.MeasureSpec.makeMeasureSpec(maxH, View.MeasureSpec.AT_MOST));
            }
        };
        box.setVerticalScrollBarEnabled(false);
        box.addView(field, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bp.topMargin = Ui.dp(this, 12);
        card.addView(box, bp);

        FlowRow buttons = Ui.flowRow(this);
        buttons.setPadding(0, Ui.dp(this, 12), 0, 0);

        TextView reset = Ui.text(this, "清除本会话人设", 14, Ui.DIM, false);
        reset.setPadding(Ui.dp(this, 4), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        reset.setOnClickListener(v -> {
            closeSheet();
            if (TextUtils.isEmpty(target.persona)) {
                Toast.makeText(this, "本来就是跟随全局人设", Toast.LENGTH_SHORT).show();
                return;
            }
            target.persona = "";
            save();
            Toast.makeText(this, "已改用全局人设", Toast.LENGTH_SHORT).show();
        });
        buttons.addView(reset, Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        TextView cancel = Ui.text(this, "取消", 14, Ui.DIM, false);
        cancel.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        cancel.setOnClickListener(v -> closeSheet());
        buttons.addView(cancel);

        TextView ok = Ui.text(this, "保存", 14.5f, Ui.ACCENT, true);
        ok.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
        ok.setOnClickListener(v -> {
            String text = field.getText().toString().trim();
            /**
             * 存进去的必须是「跟默认不一样的那段」，不能是框里显示的原样。
             *
             * 框里预填的是 personaFor() 的结果（可能是继承来的默认人设）。如果主人
             * 一个字没改就点保存，把这段原样写进 session.persona —— 从这一刻起
             * 这个会话就跟默认人设**脱钩**了：以后默认那条再改，它不会跟着变。
             * 所以这里比一下：跟回落值一样就存空串（= 继续跟随默认）。
             */
            String fallback = defaultPersonaText();
            if (text.equals(fallback)) text = "";
            if (text.equals(target.persona)) {
                closeSheet();
                return;
            }
            target.persona = text;
            save();
            closeSheet();
            Toast.makeText(this, TextUtils.isEmpty(text) ? "已改用全局人设" : "人设存好了", Toast.LENGTH_SHORT).show();
        });
        buttons.addView(ok);
        card.addView(buttons);

        showSheetLayer(card, true);
    }

    /**
     * 【1.1.12 新·设置 → 人设（全局默认人设）】
     *
     * 主人要求：设置页里新增【人设】页，不留空，填的是默认的人设全文，对所有会话生效；
     * 加号里的【人设】仍只管当前会话，留空 = 用这里的全局人设，填了内容就覆盖这里的。
     *
     * 存的是 SharedPreferences 的 K_SYS（老版本全局人设键），personaFor() 的第二级回落正好读它。
     * 框里预填 defaultPersonaText()：K_SYS 有内容就是它，没有就是内置 DEFAULT_PERSONA 全文，
     * 所以永远不是空的。保存时如果跟内置全文一字不差，就存空串（= 继续跟随内置默认，
     * 以后版本更新内置人设也能跟着变）；否则原样存进 K_SYS。
     */
    private void showGlobalPersonaSheet() {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        int pad = Ui.dp(this, 20);
        card.setPadding(pad, Ui.dp(this, 16), pad, Ui.dp(this, 10));

        card.addView(Ui.text(this, "人设（全局默认）", 17, Ui.TEXT, true));
        TextView tip = Ui.text(this,
                "这里是默认人设全文，对所有会话生效。"
                        + "如果某个会话在「输入框左侧 + → 人设」里填了内容，那个会话就以它自己的为准（覆盖这里）；"
                        + "没填或留空的会话都用这里这份。改完保存即生效，新的对话直接套用。",
                13, Ui.DIM, false);
        tip.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.topMargin = Ui.dp(this, 6);
        card.addView(tip, tp);

        final EditText field = Ui.inputMultiline(this, "小鱼默认人设全文…", 5);
        field.setText(defaultPersonaText());
        field.setSelection(field.getText().length());

        /* 【1.1.16 修】同 showPersonaSheet：WRAP_CONTENT + 上限 42%，别在框下面留空 */
        final int maxH = (int) (getResources().getDisplayMetrics().heightPixels * 0.42f);
        ScrollView box = new ScrollView(this) {
            @Override
            protected void onMeasure(int widthSpec, int heightSpec) {
                super.onMeasure(widthSpec,
                        View.MeasureSpec.makeMeasureSpec(maxH, View.MeasureSpec.AT_MOST));
            }
        };
        box.setVerticalScrollBarEnabled(false);
        box.addView(field, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bp.topMargin = Ui.dp(this, 12);
        card.addView(box, bp);

        FlowRow buttons = Ui.flowRow(this);
        buttons.setPadding(0, Ui.dp(this, 12), 0, 0);

        TextView reset = Ui.text(this, "恢复内置默认", 14, Ui.DIM, false);
        reset.setPadding(Ui.dp(this, 4), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        reset.setOnClickListener(v -> {
            field.setText(DEFAULT_PERSONA);
            field.setSelection(field.getText().length());
            Toast.makeText(this, "已填回内置默认，点保存生效", Toast.LENGTH_SHORT).show();
        });
        buttons.addView(reset, Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        TextView cancel = Ui.text(this, "取消", 14, Ui.DIM, false);
        cancel.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 12), Ui.dp(this, 10));
        cancel.setOnClickListener(v -> closeSheet());
        buttons.addView(cancel);

        TextView ok = Ui.text(this, "保存", 14.5f, Ui.ACCENT, true);
        ok.setPadding(Ui.dp(this, 12), Ui.dp(this, 10), Ui.dp(this, 4), Ui.dp(this, 10));
        ok.setOnClickListener(v -> {
            String text = field.getText().toString().trim();
            if (text.isEmpty() || text.equals(DEFAULT_PERSONA)) {
                sp.edit().remove(K_SYS).apply();
            } else {
                sp.edit().putString(K_SYS, text).apply();
            }
            closeSheet();
            Toast.makeText(this, "全局人设存好了", Toast.LENGTH_SHORT).show();
        });
        buttons.addView(ok);
        card.addView(buttons);

        showSheetLayer(card, true);
    }

    /**
     * 【2026-11-23 加】「会话自己没写过人设时会用到的那段」。
     *
     * 就是 personaFor() 的后两级：设置页里的全局人设（K_SYS）→ 内置 DEFAULT_PERSONA。
     * 单独拆出来给 showPersonaSheet / showGlobalPersonaSheet 的保存逻辑做比对。
     */
    private String defaultPersonaText() {
        String global = sp.getString(K_SYS, "").trim();
        return global.isEmpty() ? DEFAULT_PERSONA : global;
    }

    /**
     * 【2026-11-23 新·小鱼说话】
     *
     * 主人原话：「我希望小鱼Agent手机版有发语音的功能，且音色音调可以参考
     * 电脑版插件页的小鱼说话插件」。
     *
     * 电脑版那五档（src/tts.mjs 的 VOICES）这里全部照搬，参数来自
     * scripts/voice/voice4.py 的 PROFILES —— 同一个音色 zh-CN-XiaoyiNeural，
     * 只差 rate/pitch 三四个数字。默认档也是电脑版那个 v4_nuo（软糯·最软）。
     *
     * 界面为什么不做滑杆：电脑版那几档是主人**亲耳听了一圈**挑出来的组合，
     * 给一堆 rate/pitch 滑杆等于把调音台的活儿丢回给他。这里只给「选一档 + 试听」。
     */
    private void showVoiceSheet() {

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Ui.roundTop(Ui.PANEL, 18, this));
        int pad = Ui.dp(this, 20);
        card.setPadding(pad, Ui.dp(this, 16), pad, Ui.dp(this, 10));

        card.addView(Ui.text(this, "小鱼说话", 17, Ui.TEXT, true));

        TextView tip = Ui.text(this,
                "音色跟电脑版「小鱼说话」是同一套（晓伊），只差语速和音调。选好点「试听」听听看。",
                13, Ui.DIM, false);
        tip.setLineSpacing(Ui.dp(this, 3), 1f);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tp.topMargin = Ui.dp(this, 6);
        card.addView(tip, tp);

        final String[] current = {sp.getString(K_TTS_VOICE, com.xiaoyu.agent.mobile.net.EdgeTts.DEFAULT_VOICE)};
        final java.util.List<LinearLayout> rows = new ArrayList<>();

        /**
         * 五档排成一列，每行左边一个圆点、中间名字+说明、右边「试听」。
         * 选中行整行换淡底色 + 名字变主色 —— 手机上没有单选按钮的原生样式能匹配
         * 这套手搓界面，用底色更干净。
         */
        for (com.xiaoyu.agent.mobile.net.EdgeTts.Voice v : com.xiaoyu.agent.mobile.net.EdgeTts.VOICES) {
            LinearLayout row = Ui.row(this);
            row.setPadding(Ui.dp(this, 10), Ui.dp(this, 10), Ui.dp(this, 10), Ui.dp(this, 10));

            LinearLayout col = Ui.column(this, 0);
            TextView name = Ui.text(this, v.name, 15, Ui.TEXT, true);
            TextView desc = Ui.text(this, v.desc, 12, Ui.DIM, false);
            desc.setLineSpacing(Ui.dp(this, 2), 1f);
            desc.setSingleLine(false);
            desc.setEllipsize(null);
            col.addView(name, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            LinearLayout.LayoutParams dp2 = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            dp2.topMargin = Ui.dp(this, 2);
            col.addView(desc, dp2);

            row.addView(col, Ui.lp(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

            TextView tryBtn = Ui.text(this, "试听", 13, Ui.ACCENT, true);
            tryBtn.setPadding(Ui.dp(this, 10), Ui.dp(this, 8), Ui.dp(this, 6), Ui.dp(this, 8));
            final com.xiaoyu.agent.mobile.net.EdgeTts.Voice target = v;
            tryBtn.setOnClickListener(x -> previewVoice(target));

            row.addView(tryBtn);
            rows.add(row);

            final LinearLayout rowRef = row;
            final TextView nameRef = name;
            row.setOnClickListener(x -> {
                current[0] = target.id;
                sp.edit().putString(K_TTS_VOICE, target.id).apply();
                paintVoiceRows(rows, current[0]);
            });

            LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            rlp.topMargin = Ui.dp(this, 4);
            card.addView(row, rlp);
        }
        paintVoiceRows(rows, current[0]);

        card.addView(Ui.divider(this));

        // 自动朗读开关 —— 她回复完就念一遍
        boolean auto = sp.getBoolean(K_TTS_AUTO, false);
        android.widget.CheckBox cb = Ui.checkbox(this, "她回完话自动念一遍");
        cb.setChecked(auto);
        cb.setOnCheckedChangeListener((b, checked) ->
                sp.edit().putBoolean(K_TTS_AUTO, checked).apply());
        card.addView(cb);

        /* 【1.1.75 加】话少模式开关 —— 和「自动念一遍」同排同形，默认关。
         * 管的是干活汇报的话量，拼在人设前面（见 TALKLESS_RULE）；关时不拼、零变化。 */
        boolean talkLess = sp.getBoolean(K_TALKLESS, false);
        android.widget.CheckBox cbTalk = Ui.checkbox(this, "话少模式（干活少播报、只报结果）");
        cbTalk.setChecked(talkLess);
        cbTalk.setOnCheckedChangeListener((b, checked) ->
                sp.edit().putBoolean(K_TALKLESS, checked).apply());
        card.addView(cbTalk);

        TextView autoTip = Ui.text(this,
                "开着的话，每条回复都会合成语音并在气泡上多一个「听」按钮（不自动播，免得吵）。",
                12, Ui.DIM, false);
        autoTip.setLineSpacing(Ui.dp(this, 2), 1f);
        card.addView(autoTip);

        TextView close = Ui.text(this, "关闭", 15, Ui.DIM, false);
        close.setGravity(Gravity.CENTER);
        close.setPadding(0, Ui.dp(this, 14), 0, Ui.dp(this, 14));
        close.setOnClickListener(v -> closeSheet());
        card.addView(close);

        showSheetLayer(card, true);
    }

    /** 把五档里选中的那一行涂上淡底 + 主色名字。 */
    private void paintVoiceRows(java.util.List<LinearLayout> rows, String selectedId) {
        for (int i = 0; i < com.xiaoyu.agent.mobile.net.EdgeTts.VOICES.length
                && i < rows.size(); i++) {
            LinearLayout row = rows.get(i);
            boolean on = com.xiaoyu.agent.mobile.net.EdgeTts.VOICES[i].id.equals(selectedId);
            row.setBackground(on ? Ui.round(Ui.chipSolid(), 12, this) : null);
            if (row.getChildCount() > 0 && row.getChildAt(0) instanceof LinearLayout) {
                LinearLayout col = (LinearLayout) row.getChildAt(0);
                if (col.getChildCount() > 0 && col.getChildAt(0) instanceof TextView) {
                    ((TextView) col.getChildAt(0)).setTextColor(on ? Ui.ACCENT : Ui.TEXT);
                }
            }
        }
    }

    /**
     * 试听一段。
     *
     * 念什么话有讲究：不能念「这是一段测试语音」—— 那样听不出她平时的语气。
     * 用一句她真的会说的话，而且带个颜文字，正好能验证 strip 有没有把
     * 「(≧▽≦)」这类东西念成「大于等于」。
     */
    private void previewVoice(com.xiaoyu.agent.mobile.net.EdgeTts.Voice v) {
        Toast.makeText(this, "正在合成「" + v.name + "」…", Toast.LENGTH_SHORT).show();
        final String sample = "主人主人，我是小鱼呀，这样说话好听吗？(≧▽≦)";
        new Thread(() -> {
            try {
                byte[] mp3 = com.xiaoyu.agent.mobile.net.EdgeTts.synthesize(sample, v.id);
                File out = com.xiaoyu.agent.mobile.voice.VoiceStore.newSpeech(this, v.id);
                try (java.io.FileOutputStream fos = new java.io.FileOutputStream(out)) {
                    fos.write(mp3);
                }
                ui.post(() -> {
                    String err = com.xiaoyu.agent.mobile.voice.VoiceRecorder.play(out, null);
                    if (err != null) {
                        Toast.makeText(LocalChatActivity.this, err, Toast.LENGTH_LONG).show();
                    }
                });
            } catch (Throwable e) {
                ui.post(() -> Toast.makeText(LocalChatActivity.this,
                        "合成没成：" + e.getMessage(), Toast.LENGTH_LONG).show());
            }
        }, "xiaoyu-voice-preview").start();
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
        cvOn.setChecked(sp.getBoolean(K_VIDEO_ON, true));
        col.addView(cvOn);

        TextView videoNow = Ui.text(this, "", 12f, Ui.DIM, false);
        videoNow.setLineSpacing(Ui.dp(this, 3), 1f);
        col.addView(videoNow);

        col.addView(label("自选背景暗度"));
        final SeekBar veilBar = Ui.seekBar(this);
        veilBar.setMax(100);
        veilBar.setProgress(sp.getInt(K_VEIL, Ui.DEFAULT_VEIL));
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
            /**
             * 【2026-11-23 改·「恢复默认」现在回到内置插画】
             *
             * 以前这里是"清空 + 关掉背景"，语义是"恢复成纯色界面"。
             * 但现在出厂就带一张默认插画，所以"默认"这件事本身变了：
             * 恢复默认 = 回到那张插画 + 暗度 15%，而不是变成一片空白。
             *
             * 要真的变纯色，就把上面那个「启动本地背景」开关点掉。
             */
            sp.edit().putString(K_VIDEO_FILE, "")
                    .putBoolean(K_VIDEO_ON, true)
                    .putInt(K_VEIL, Ui.DEFAULT_VEIL).apply();
            refreshVideoNote(videoNow);
            veilBar.setProgress(Ui.DEFAULT_VEIL);
            veilNote.setText("暗度 " + Ui.DEFAULT_VEIL + "%");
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

        FlowRow buttons = Ui.flowRow(this);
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
            boolean hadVideo = sp.getBoolean(K_VIDEO_ON, true);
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
                /**
                 * 【1.1.29 改·回复途中切深浅色，本轮气泡不再全丢】
                 *
                 * 老做法是当场 recreate() 整屏重建。但回复在途时界面是靠 attachLiveTurn()
                 * 把在途回合接回来的，它只重建最后一段（turn.uiSeg）的气泡/思考框/工具行，
                 * 前面已经说过的段全没了 —— 表现就是「切完颜色，这一轮说过的话消失了」。
                 * 现在：还有在途回合就只把 K_DARK 存盘（上面已 apply）、置 pendingRelaunch，
                 * 提示一句并关面板，界面颜色先不动（此刻 applyTheme 会让后半轮新气泡拿新色
                 * 配旧背景，反而花）；等这一轮在 completeTurn / finalizeFailedTurn 收尾时
                 * 再 recreate()，新 Activity 的 onCreate 读到新 K_DARK 自动套新主题，
                 * 历史里的整轮回复由 render() 完整画回来。
                 * 空闲时（没有在途回合）仍走原来的立即重建。
                 */
                if (activeTurn != null) {
                    pendingRelaunch = true;
                    Toast.makeText(this, "这一轮说完自动切换深浅色", Toast.LENGTH_SHORT).show();
                    root.post(() -> {
                        closeSheet();
                        root.post(this::applySystemBarTone);
                    });
                    return;
                }
                Ui.applyTheme(wantDark);
                recreate();
                return;
            }
            /**
             * 【2026-11-23 修·主人报「选完背景后残留【外观与背景】界面的残影」】
             *
             * 老顺序是 startVideoBackdrop() → closeSheet()，两句连着执行。
             * 问题在于 startVideoBackdrop 是**同步解图**的（一张 720p 要 30~80ms），
             * 而 closeSheet 只是把面板从 root 上摘掉 —— 摘的瞬间，
             * 新背景还没加进去、旧背景已经被 releaseLayer 收走，
             * 于是屏幕先露一次默认底色，等下一帧新背景才上屏。
             * 那一两帧里面板还没来得及重绘走，看起来就是"上一屏的残影贴在空白上"。
             *
             * 修法：把收面板推迟到**布局真的提交之后**（post 到下一轮消息队列），
             * 这时新背景已经 addView 完毕，屏幕上是有内容的一帧，再收面板就干净了。
             */
            final boolean needBackdrop = wantVideo != hadVideo;
            if (needBackdrop) {
                startVideoBackdrop();
            } else if (wantVideo) {
                applyVeil();
                /* 只是调了暗度，背景层没重建 —— 直接收面板即可 */
            }
            restartMusic();

            /* 无论哪条路，都等一次布局提交再收面板。多等一帧不肉眼看得出，
             * 但能保证收的时候屏幕上是"新背景 + 旧面板"，不是"空白 + 旧面板"。 */
            root.post(() -> {
                closeSheet();
                /* 收完再等一帧，把状态栏反色定下来（背景换了亮度就变了） */
                root.post(this::applySystemBarTone);
            });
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
        boolean on = sp.getBoolean(K_VIDEO_ON, true);
        File custom = TextUtils.isEmpty(f) ? null : new File(f);
        String name = custom != null && custom.isFile() && custom.length() > 0
                ? custom.getName() : "默认插画";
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

    /**
     * 【2026-11-23 新·内置出厂背景】
     *
     * 主人给的鲸鱼娘插画，随 APK 一起装在 assets 里。
     *
     * 为什么不直接塞进 res/drawable：那张图 92 KB、720×1080，
     * 放 drawable 会被系统按屏幕密度再缩放一遍，反而糊；
     * assets 里是原字节，解码时完全由我们控制。
     *
     * 为什么每次启动都拷一份到私有目录而不是直接从 assets 读：
     * 动图/视频背景的读取链路全是「File 路径」为入口（Movie.decodeStream 除外），
     * 而 assets 里的东西没有 File 路径。拷一次 92 KB 成本可以忽略，
     * 之后所有分支（静态图/GIF/WebP）都能用同一套代码。
     *
     * 什么时候会拷：只在用户**没选过**背景时（自选文件优先）。
     * 拷过就不再拷（比对大小），免得每次启动都写盘。
     */
    private File defaultBackdropFile() {
        try {
            File dir = new File(getFilesDir(), "backdrop");
            if (!dir.exists() && !dir.mkdirs()) return null;
            File out = new File(dir, "default.jpg");
            long assetSize = -1;
            try (java.io.InputStream probe = getAssets().open("default-backdrop.jpg")) {
                assetSize = probe.available();
            } catch (Throwable ignored) {
            }
            if (out.isFile() && assetSize > 0 && out.length() == assetSize) return out;

            try (java.io.InputStream in = getAssets().open("default-backdrop.jpg");
                 java.io.FileOutputStream os = new java.io.FileOutputStream(out)) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
            }
            return out.isFile() && out.length() > 0 ? out : null;
        } catch (Throwable e) {
            return null;
        }
    }

    /**
     * 真正要铺的背景文件：用户选的优先，没选过就用内置默认。
     *
     * 【为什么要有这一层】老代码 startVideoBackdrop 第一句是
     * `if (!sp.getBoolean(K_VIDEO_ON, false)) return;` ——
     * 也就是"没开本地背景 = 什么都不铺"，屏幕上就是纯色底。
     * 主人现在要的是"出厂就该有一张默认背景"，所以这里把开关的语义改掉：
     *   · 用户明确选过文件 → 用他的
     *   · 用户没选过     → 用内置的（除非他在开关里主动关掉）
     */
    private File resolveBackdropFile() {
        File mine = pickVideoFile();
        if (mine != null) return mine;
        return defaultBackdropFile();
    }

    /** 背景默认使用立绘，用户选过视频 / 图片时再铺那一层。 */
    private void startVideoBackdrop() {
        /**
         * 【2026-11-23 修·主人报「点拍照/相册/导入文件时背景会闪一下恢复默认」】
         *
         * 以前第一行就 stopVideoBackdrop()：先把背景层拆掉、再重新解图铺上去。
         * 这两步之间隔着一次解码（一张 1440p 的图要 30~80ms），那几十毫秒里
         * 屏幕底下就是 root 的默认底色 —— 主人看到的就是「背景闪一下没了」。
         *
         * 而拍照/相册返回时一定会走这条重建路（onActivityResult → render/resume），
         * 于是每次选图都闪。
         *
         * 现在改成 **先建新的、再拆旧的**：新层 addView 到 index 0，
         * 旧的还盖在上面，等新的真铺好了再摘旧的。
         * 中间那一帧露出来的是旧背景，观感上完全无缝。
         */
        final View oldSurface = videoSurface;
        final MediaPlayer oldMp = videoMp;
        final View oldVeil = veil;
        videoSurface = null;
        videoMp = null;
        veil = null;

        /* 换完再收旧的。收的时候要防「旧的已经被新逻辑接管」—— 这里用的是
         * 进入方法时抓到的快照，跟新对象毫无关系。 */
        Runnable dropOld = () -> {
            releaseLayer(oldSurface, oldMp, oldVeil);
        };

        /**
         * 【2026-11-23 改·出厂默认背景】
         *
         * 以前这里是 `if (!K_VIDEO_ON) return;` —— 默认关，所以一装上来就是纯色底。
         * 现在用户没主动关掉就有背景（见 resolveBackdropFile 的注释）。
         * 主动关 = 把开关点掉，那种情况才是真的什么都不铺。
         */
        if (sp.contains(K_VIDEO_ON) && !sp.getBoolean(K_VIDEO_ON, false)) {
            dropOld.run();
            return;
        }

        try {
            final File vfile = resolveBackdropFile();
            if (vfile == null) {
                dropOld.run();
                return;
            }

            String lower = vfile.getName().toLowerCase();
            boolean isGif = lower.endsWith(".gif");
            boolean isWebp = lower.endsWith(".webp");
            boolean isImage = lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                    || lower.endsWith(".png") || lower.endsWith(".bmp") || isGif || isWebp;

            if (isImage) {
                /**
                 * 【2026-11-23 修·主人问「为什么动图背景不能播放」】
                 *
                 * 老代码只有 BitmapFactory.decodeFile —— 它永远只解**第一帧**，
                 * 所以 GIF/动图 WebP 摆上去就是一张静止定格，看着像坏了。
                 *
                 * 动图必须按流解：GIF 走 Movie（Android 自带的逐帧解码器，
                 * 不用引第三方库、APK 不涨），WebP 走 ImageDecoder（API 28+）。
                 * 都拿不到才退回静态首帧 —— 至少能看到图，不算白选。
                 *
                 * 用自定义 Drawable 自己刷帧，而不是 ImageView + AnimationDrawable：
                 * AnimationDrawable 要求先把所有帧都解成 Bitmap 塞进去，
                 * 一张 720 宽的 200 帧 GIF 就是几百兆，手机上直接 OOM。
                 * 逐帧解码只留当前一帧，内存恒定。
                 */
                android.widget.ImageView iv = new android.widget.ImageView(this);
                iv.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);

                android.graphics.drawable.Drawable anim = null;
                if (isGif) anim = GifBackdropDrawable.create(vfile);
                else if (isWebp) anim = WebpBackdropDrawable.create(vfile);

                if (anim != null) {
                    iv.setImageDrawable(anim);
                } else {
                    try {
                        android.graphics.Bitmap bmp = android.graphics.BitmapFactory
                                .decodeFile(vfile.getAbsolutePath());
                        if (bmp == null) {
                            dropOld.run();
                            return;
                        }
                        iv.setImageBitmap(bmp);
                    } catch (Throwable e) {
                        dropOld.run();
                        return;
                    }
                }
                videoSurface = iv;
                root.addView(iv, 0, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                installVeil();
                dropOld.run();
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
                        mp.setVolume(0f, 0f);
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
            root.addView(sv, 0, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        } catch (Throwable e) {
            videoSurface = null;
            videoMp = null;
        }

        installVeil();
        dropOld.run();
    }

    /** 收掉一层背景（图层 + 播放器 + 压暗层）。抽出来给「换背景」用，确保不漏。 */
    private void releaseLayer(View surface, MediaPlayer mp, View veilView) {
        /* 动图自己带一个计时器，拆层时必须停掉，不然它会在后台一直刷帧烧电 */
        if (surface instanceof android.widget.ImageView) {
            android.graphics.drawable.Drawable d =
                    ((android.widget.ImageView) surface).getDrawable();
            if (d instanceof SelfTicking) ((SelfTicking) d).stopTicking();
        }
        if (mp != null) {
            try {
                mp.stop();
            } catch (Throwable ignored) {
            }
            try {
                mp.release();
            } catch (Throwable ignored) {
            }
        }
        if (surface != null) {
            try {
                ViewGroup parent = (ViewGroup) surface.getParent();
                if (parent != null) parent.removeView(surface);
            } catch (Throwable ignored) {
            }
        }
        if (veilView != null) {
            try {
                ViewGroup parent = (ViewGroup) veilView.getParent();
                if (parent != null) parent.removeView(veilView);
            } catch (Throwable ignored) {
            }
        }
    }

    /**
     * 【0.9.54 抽出】铺压暗层。
     *
     * 图片背景和视频背景都要这一层，逻辑一模一样（视频版里原来就写在这儿），
     * 所以抽出来给两条路共用 —— 免得以后改一处忘一处，又出现「换图片之后暗度滑杆失灵」。
     *
     * 【2026-12-23 修·切后台回来设置页像背景图一样印在屏幕上】
     *
     * 老写法是 `root.addView(veil)`（追加到最末尾）+ `page.bringToFront()`，
     * 前提是「此刻根层只有 背景 → page」。可切后台回来时：
     *   onPause 的 stopVideoBackdrop() 把背景层拆了 → onResume 的 startVideoBackdrop()
     *   重建背景并调本方法 —— 可模型设置面板 sheet 此时**还挂在 root 末尾**。
     * 这一加一提之后顺序变成 背景 → sheet → veil → page：
     *   · page 被提到最前，把 sheet 整个盖住（肉眼看着就是「回到了主页面」）；
     *   · veil 是半透明黑层，它压暗的是**它下面的 sheet** —— 设置页被蒙暗、
     *     像一张印在屏幕上的背景图（page 自身底色透明，所以蒙暗的 sheet 透得出来）；
     *   · sheet 被压在 page 底下摸不到点，只有重开设置面板
     *     （showSheetLayer 先 closeSheet 摘旧、再把新 sheet 加到末尾）才恢复。
     *
     * 现在 veil 不再追加到末尾，而是插在背景层正上方；page 天生就在背景和 veil 之上，
     * 不必再 bringToFront —— 这样 sheet、侧边栏这些后挂上去的层永远保持在 page 之上。
     */
    private void installVeil() {
        /* 【2026-11-23 修·残余叠层】老写法每次都 new 一个 veil 加进去，
         * 上一层的 veil 如果没被 stop 掉（比如连续调两次 installVeil），
         * 就会在 root 里叠两个半透明黑层 —— 表现是「换完背景整屏突然暗一截」，
         * 而且再换一次更暗。这里先把旧的摘干净再加。 */
        if (veil != null) {
            try {
                ViewGroup parent = (ViewGroup) veil.getParent();
                if (parent != null) parent.removeView(veil);
            } catch (Throwable ignored) {
            }
            veil = null;
        }
        veil = new View(this);
        veil.setBackgroundColor(Ui.bgAlpha(sp.getInt(K_VEIL, Ui.DEFAULT_VEIL)));
        veil.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        // 背景层固定在 index 0，veil 就插在它正上方；没有背景层（主动关了）就放最底下。
        int idx = 0;
        if (videoSurface != null && videoSurface.getParent() == root) {
            idx = Math.max(0, root.indexOfChild(videoSurface) + 1);
        }
        root.addView(veil, idx);
        applySystemBarTone();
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

    /**
     * 【2026-11-23 新·状态栏图标反色】
     *
     * 状态栏透明之后，上面那几个图标（时间/电量/wifi）就压在背景图上了。
     * 系统默认按**主题**决定图标黑白：浅色主题给黑图标、深色给白图标。
     * 这可跟背景图实际明暗毫无关系 —— 主人选了一张深色插画、主题还是浅色，
     * 就变成「黑图标压在黑图上」，等于状态栏消失了。
     *
     * 所以自己判断：算一下背景层底下的等效亮度，
     *   · 偏暗 → 用浅色图标（APPEARANCE_LIGHT_STATUS_BARS 关掉）
     *   · 偏亮 → 用深色图标（打开）
     *
     * 判断依据不是"图亮不亮"，而是"图被压暗层盖完之后还亮不亮"：
     * 暗度 85% 时几乎全黑（不管原图多白），暗度 15% 时基本是原图。
     * 压暗层用的是 BG 色（浅色主题 #F9FAFC / 深色 #14171C），
     * 所以等效值 = 原图亮度 × (1-α) + BG亮度 × α。
     */
    private void applySystemBarTone() {
        try {
            float imageLum = backdropLuminance();
            int alpha = sp.getInt(K_VEIL, Ui.DEFAULT_VEIL);
            float a = Math.max(0, Math.min(100, alpha)) / 100f;
            float bgLum = sp.getBoolean(K_DARK, false) ? 0.08f : 0.97f;
            float effective = imageLum * (1f - a) + bgLum * a;

            /* 0.55 是经验阈值：再低白图标就糊了，再高黑图标就糊了 */
            boolean wantDarkIcons = effective > 0.55f;

            Window w = getWindow();
            if (Build.VERSION.SDK_INT >= 30) {
                android.view.WindowInsetsController c = w.getInsetsController();
                if (c != null) {
                    int mask = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    c.setSystemBarsAppearance(wantDarkIcons ? mask : 0, mask);
                }
            } else {
                View dv = w.getDecorView();
                int flags = dv.getSystemUiVisibility();
                if (wantDarkIcons) {
                    flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if (Build.VERSION.SDK_INT >= 26) {
                        flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                } else {
                    flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                }
                dv.setSystemUiVisibility(flags);
            }
        } catch (Throwable ignored) {
            /* 状态栏反色失败不影响功能，最多图标看不太清 */
        }
    }

    /**
     * 估一下当前背景的亮度（0=黑 1=白）。
     *
     * 为什么要采样而不是直接读图：背景可能是视频（读不到当前帧），
     * 也可能是几兆的大图（每次重建都全解一遍太贵）。
     * 所以：图片用 32×32 缩略图采样（BitmapFactory 的 inSampleSize 很便宜），
     * 视频/动图就直接给一个中性值 0.5 —— 视频背景本身在动，固定黑或白都不对，
     * 给中性值让压暗层的 α 起主导作用，观感最稳。
     */
    private float backdropLuminance() {
        try {
            if (sp.contains(K_VIDEO_ON) && !sp.getBoolean(K_VIDEO_ON, false)) return 0.97f;
            File f = resolveBackdropFile();
            if (f == null) return 0.97f;
            String lower = f.getName().toLowerCase();
            boolean video = !(lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                    || lower.endsWith(".png") || lower.endsWith(".bmp")
                    || lower.endsWith(".webp") || lower.endsWith(".gif"));
            if (video) return 0.5f;   // 视频在动，给中性值

            android.graphics.BitmapFactory.Options o =
                    new android.graphics.BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            android.graphics.BitmapFactory.decodeFile(f.getAbsolutePath(), o);
            if (o.outWidth <= 0) return 0.97f;
            o.inJustDecodeBounds = false;
            o.inSampleSize = Math.max(1, Math.min(o.outWidth / 32, o.outHeight / 32));
            android.graphics.Bitmap bmp = android.graphics.BitmapFactory
                    .decodeFile(f.getAbsolutePath(), o);
            if (bmp == null) return 0.97f;

            long sum = 0;
            int n = 0;
            int stepX = Math.max(1, bmp.getWidth() / 16);
            int stepY = Math.max(1, bmp.getHeight() / 16);
            for (int y = 0; y < bmp.getHeight(); y += stepY) {
                for (int x = 0; x < bmp.getWidth(); x += stepX) {
                    int c = bmp.getPixel(x, y);
                    int r = (c >> 16) & 0xFF, g = (c >> 8) & 0xFF, bb = c & 0xFF;
                    /* 用感知亮度（绿占大头）：纯算术平均会把深蓝算成"中等亮" */
                    sum += Math.round(0.299f * r + 0.587f * g + 0.114f * bb);
                    n++;
                }
            }
            bmp.recycle();
            return n == 0 ? 0.5f : (sum / (float) n) / 255f;
        } catch (Throwable e) {
            return 0.5f;
        }
    }

    /** 只调压暗层的不透明度，不重启视频（拖滑杆时用，重启一次要重新 prepare，会顿） */
    private void applyVeil() {
        if (veil == null) return;
        veil.setBackgroundColor(Ui.bgAlpha(sp.getInt(K_VEIL, Ui.DEFAULT_VEIL)));
        /* 暗度一变，"背景等效亮度"就变了，状态栏图标得跟着反色 */
        applySystemBarTone();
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
    /** 【2026-12-23 加】导出图片（点气泡保存 / send_file 发图，ACTION_CREATE_DOCUMENT） */
    private static final int REQ_IMAGE_EXPORT = 4311;
    /** 【1.1.8 加】导出文件区/预览页的任意文件（按 MIME 原样写字节） */
    private static final int REQ_FILE_EXPORT = 4312;
    /** 【1.1.8 加】Android 9 及以下「保存到相册」申请写外存权限 */
    private static final int REQ_GALLERY_PERM = 4313;
    /** 【1.1.9 加】Android 10 及以下申请「所有文件访问权限」（写外存运行时权限） */
    private static final int REQ_STORAGE_PERM = 4314;
    /** 【1.1.10 加】get_location 申请精确位置（ACCESS_FINE/COARSE_LOCATION 运行时权限） */
    private static final int REQ_LOCATION_PERM = 4315;
    /** 【1.1.108 加】POST_NOTIFICATIONS 运行时授权（Android 13+） */
    private static final int REQ_NOTIFY_PERM = 4316;
    /** 【1.1.108 加】MediaProjection 系统授权框（三档截屏共用，mode 在 pendingCapMode） */
    private static final int REQ_PROJECTION = 4317;
    /** 【0.9.52】相册选图 */
    private static final int REQ_GALLERY = 4304;
    /** 【0.9.52】拍照（结果落在 LocalFileProvider 给的 content:// 上） */
    private static final int REQ_CAMERA_SHOT = 4305;
    private static final int REQ_CAMERA_PERM = 4306;
    /**
     * 【2026-12-23 放宽】从 32 KiB 提到 128 KiB（文本类直接读 / Word、PDF 提取后的正文上限）。
     * 手机聊天一条消息装 32 KiB 确实小了点；128 KiB 已能放下中篇文档，再大模型上下文也吃不消。
     */
    private static final int IMPORT_LIMIT_BYTES = 128 * 1024;
    /** 【2026-12-23 加】Word / PDF 原始文件大小上限（提取前先整个读进来，8 MB 对齐文件区导入上限）。 */
    private static final int IMPORT_RAW_LIMIT_BYTES = 8 * 1024 * 1024;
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
    /** 【2026-12-23 加】待写出的图片字节（点气泡保存 / send_file 发图共用，由 REQ_IMAGE_EXPORT 消费） */
    private byte[] pendingImageBytes;
    /** 【1.1.9 改】待写出的任意文件（流式拷贝，不再整文件进内存，由 REQ_FILE_EXPORT 消费） */
    private java.io.File pendingExportFile;
    /** 【1.1.8 加】Android 9 及以下申请写外存权限后要继续存相册的图 */
    private java.io.File pendingGalleryFile;
    private String pendingGalleryName;
    /** 【1.1.8 加】文件预览页最多显示多少字（比导入的 128 KiB 宽松些，预览不该老被截断） */
    private static final int PREVIEW_TEXT_LIMIT = 512 * 1024;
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
        if (textImportTarget != null) {
            Toast.makeText(this, "请等当前操作结束后再导入", Toast.LENGTH_SHORT).show();
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        /* 【2026-12-23 放宽】除了 text/*，也让人能选 PDF / Word（读文本提取，见 readImportedAny） */
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                "text/*",
                "application/pdf",
                "application/msword",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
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
        return readImportedAny(in, null, null);
    }

    /**
     * 【2026-12-23 加·导入文件支持 Word / PDF】
     *
     * 分流逻辑：
     *   · PDF（扩展名或 %PDF 魔数）→ DocText.extractPdf
     *   · .docx → DocText.extractDocx（zip 里取 word/document.xml）
     *   · 老式 .doc → 直接说读不了（二进制 OLE，纯手写不划算）
     *   · 普通 zip → 说只支持文本 / PDF / Word
     *   · 其余按 UTF-8 文本读（行为同旧版：遇 NUL 判不是文本）
     *
     * 上限：文本类 128 KiB；Word/PDF 原始文件 8 MB，提取出的正文再按 128K 字截断并注明。
     */
    static String readImportedAny(InputStream in, String displayName, String mime) throws IOException {
        return readImportedAny(in, displayName, mime, IMPORT_LIMIT_BYTES);
    }

    /**
     * 【1.1.8 加】带正文上限的重载：导入走 128 KiB，文件预览走 PREVIEW_TEXT_LIMIT（512 KiB）。
     * 其余逻辑完全同一条路（PDF / docx 提取、zip 拒收、UTF-8 校验、截断提示）。
     */
    static String readImportedAny(InputStream in, String displayName, String mime, int textLimit) throws IOException {
        if (in == null) throw new IOException("文件无法打开");
        boolean word = com.xiaoyu.agent.mobile.net.DocText.isWord(displayName, mime);
        String lower = displayName == null ? "" : displayName.toLowerCase(java.util.Locale.ROOT);
        boolean pdfByName = lower.endsWith(".pdf");
        boolean binary = word || pdfByName;
        int limit = binary ? IMPORT_RAW_LIMIT_BYTES : textLimit;
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        for (int count; (count = in.read(chunk)) != -1; ) {
            if (count > limit - bytes.size()) {
                throw new IOException(binary
                        ? "文件太大，Word/PDF 最多 8 MB"
                        : "文本文件太大，最多 " + (textLimit / 1024) + " KiB");
            }
            bytes.write(chunk, 0, count);
        }
        byte[] raw = bytes.toByteArray();
        if (raw.length == 0) throw new IOException("文件是空的");
        boolean pdf = com.xiaoyu.agent.mobile.net.DocText.isPdf(raw, lower);
        boolean zip = com.xiaoyu.agent.mobile.net.DocText.isZip(raw);
        String text;
        if (pdf) {
            text = com.xiaoyu.agent.mobile.net.DocText.extractPdf(raw);
        } else if (word && lower.endsWith(".doc")) {
            throw new IOException("老式 .doc 暂时读不了，请另存为 .docx 或 .txt");
        } else if (word || (zip && mime != null && mime.toLowerCase(java.util.Locale.ROOT).contains("wordprocessingml"))) {
            text = com.xiaoyu.agent.mobile.net.DocText.extractDocx(raw);
        } else if (zip) {
            throw new IOException("压缩包读不了（目前支持文本 / PDF / Word .docx）");
        } else {
            text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(raw)).toString();
            if (text.startsWith("\uFEFF")) text = text.substring(1);
            if (text.indexOf('\0') >= 0) {
                throw new IOException("这不是文本文件（目前支持文本 / PDF / Word .docx）");
            }
        }
        if (text.length() > textLimit) {
            text = text.substring(0, textLimit)
                    + "\n\n…（文件太长了，后面还有 " + (text.length() - textLimit) + " 字没读进来）";
        }
        if (text.trim().isEmpty()) throw new IOException("文件里没有文字");
        return text;
    }

    /**
     * 【2026-11-23 新】把主人刚导入的文件额外拷一份进她的文件区。
     *
     * 只拷文本类（text/*）：这个区是给她读和改的，塞进去一个 zip 只会让
     * list_files 列表变脏，read_file 也读不出东西。
     *
     * 全程吞异常 —— 导入本身的目的是「把内容发进会话」，这一步只是附带的便利，
     * 它失败不该让主人看到任何报错。
     */
    private void keepImportedFile(android.net.Uri uri) {
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            if (in == null) return;
            String name = queryDisplayName(uri);
            com.xiaoyu.agent.mobile.files.MobileFiles.importInto(
                    this, in, name == null ? "导入-" + System.currentTimeMillis() + ".txt" : name);
        } catch (Exception ignored) {
        }
    }

    /** 系统选择器给的 uri 拿不到真实文件名，得问 ContentResolver 要 DISPLAY_NAME。 */
    private String queryDisplayName(android.net.Uri uri) {
        android.database.Cursor c = null;
        try {
            c = getContentResolver().query(uri, null, null, null, null);
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return c.getString(idx);
            }
        } catch (Exception ignored) {
        } finally {
            if (c != null) {
                try {
                    c.close();
                } catch (Exception ignored) {
                }
            }
        }
        return null;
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
                .setTitle("正在读取文件")
                .setNegativeButton("取消", (dialog, which) -> finishTextImport(job, true))
                .setOnCancelListener(dialog -> finishTextImport(job, true))
                .show();
        ui.postDelayed(job.timeout, TEXT_IMPORT_TIMEOUT_MS);
        android.content.ContentResolver resolver = getContentResolver();
        final String displayName = queryDisplayName(uri);
        String mimeType;
        try {
            mimeType = resolver.getType(uri);
        } catch (Exception e) {
            mimeType = null;
        }
        final String mime = mimeType;
        try {
            job.reader = TEXT_IMPORT_READERS.submit(() -> {
                String text;
                try (InputStream in = resolver.openInputStream(uri)) {
                    text = readImportedAny(in, displayName, mime);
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
                    if (finishTextImport(job, false)) {
                        /* 【2026-11-23 加】顺手把这份文件也存进她的文件区。
                         * 主人从系统选择器选一次，之后她就能反复读（read_file / list_files），
                         * 而不是只有眼下这一次机会。失败不打断导入流程。 */
                        keepImportedFile(uri);
                        previewImportedText(target, text);
                    }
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
        if (isFinishing() || isDestroyed() || target != activeSession) return;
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

        TextView body = Ui.selectable(this,
                text.substring(0, end) + (end < text.length() ? "\n…（仅显示开头）" : ""),
                13.5f, Ui.TEXT, false);
        body.setLineSpacing(Ui.dp(this, 3), 1f);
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

        FlowRow buttons = Ui.flowRow(this);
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
            if (target != activeSession) return;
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
        /* 【1.1.108】MediaProjection 授权框回来（semi/auto/live 三档共用）：
         *   · 点了取消/没给 data → 作废待截那次并放开工具 latch，告诉主人没给；
         *   · 给了 → 把授权码交投屏会话：auto/live 留窗复用，semi 截完这一张立刻关窗（用完即弃）。
         * 授权码只在这里用一次拼会话，绝不落盘（落盘等于把「偷看钥匙」存下来，安卓也不允许）。 */
        if (req == REQ_PROJECTION) {
            if (res != RESULT_OK || data == null) {
                failPendingCapture("主人没点「立即开始」，这次没截成。");
            } else {
                onProjectionGranted(data);
            }
            return;
        }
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
        /**
         * 【2026-12-23 加】导出图片：点气泡 / send_file 发图之后，系统「保存到…」回目标 uri，
         * 把 pendingImageBytes 原样写进去（字节不经过文本转码，图片不会坏）。
         */
        if (req == REQ_IMAGE_EXPORT) {
            final byte[] payload = pendingImageBytes;
            pendingImageBytes = null;
            if (res != RESULT_OK || data == null || data.getData() == null) return;
            if (payload == null) return;
            try (java.io.OutputStream out = getContentResolver().openOutputStream(data.getData())) {
                if (out == null) throw new IOException("打不开这个位置");
                out.write(payload);
                out.flush();
                Toast.makeText(this, "图片保存好了", Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Toast.makeText(this, "图片没存成：" + e.getMessage(), Toast.LENGTH_LONG).show();
            }
            return;
        }
        /**
         * 【1.1.8 加】导出文件区/预览页的任意文件：按 MIME 走系统保存面板，回来的 uri 原样写字节
         * （跟导出图片同一个套路，只是 toast 文案一般化、不复用图片专用状态）。
         */
        if (req == REQ_FILE_EXPORT) {
            final java.io.File src = pendingExportFile;
            pendingExportFile = null;
            if (res != RESULT_OK || data == null || data.getData() == null) return;
            if (src == null) return;
            final android.net.Uri outUri = data.getData();
            /* 【1.1.9 改】后台线程 64KB 缓冲流式拷，多大文件都行，不占内存、不卡界面 */
            new Thread(() -> {
                String err = null;
                try (InputStream in = new java.io.FileInputStream(src);
                     OutputStream out = getContentResolver().openOutputStream(outUri)) {
                    if (out == null) throw new IOException("打不开这个位置");
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    out.flush();
                } catch (Exception e) {
                    err = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                }
                final String error = err;
                ui.post(() -> {
                    if (isFinishing()) return;
                    if (error == null) Toast.makeText(this, "保存好了", Toast.LENGTH_SHORT).show();
                    else Toast.makeText(this, "没存成：" + error, Toast.LENGTH_LONG).show();
                });
            }, "export").start();
            return;
        }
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

    /** 【1.1.9 加】上一次 onResume 时有没有「所有文件访问权限」（从系统设置页回来时提示一下） */
    private Boolean lastAllFilesAccess;

    /**
     * 【高权限状态行】设置页里「无障碍 / 悬浮窗」当前状态文本，onResume 时顺手重画：
     * 主人刚从系统页开完开关回来，这行要当场变成「已开」——靠系统回读，不靠猜。
     * 多行同内容一起刷（设置页可能被重开），用列表攒着。
     */
    private final java.util.List<TextView> linearPermRowsToRefresh = new java.util.ArrayList<>();

    /** 无障碍是否在系统里启用（查已启用的无障碍服务列表里有没有本应用的组件）。 */
    private boolean isAccessibilityEnabled() {
        try {
            android.view.accessibility.AccessibilityManager am =
                    (android.view.accessibility.AccessibilityManager)
                            getSystemService(ACCESSIBILITY_SERVICE);
            if (am == null) return false;
            String flat = getPackageName() + "/" + XiaoyuAccessibilityService.class.getName();
            java.util.List<android.accessibilityservice.AccessibilityServiceInfo> enabled =
                    am.getEnabledAccessibilityServiceList(
                            android.accessibilityservice.AccessibilityServiceInfo.FEEDBACK_GENERIC);
            if (enabled != null) {
                for (android.accessibilityservice.AccessibilityServiceInfo info : enabled) {
                    try {
                        String id = info.getId();
                        if (id != null && (id.equals(flat)
                                || id.contains(getPackageName()))) return true;
                    } catch (Throwable ignored) {}
                }
            }
            // 已启用列表拿不全时再看连接位（服务真连上了也算启用）
            return com.xiaoyu.agent.mobile.tools.XiaoyuAccessibilityService.isConnected();
        } catch (Throwable e) {
            return false;
        }
    }

    /** 悬浮窗是否已授权（系统 API 回读）。 */
    private boolean canDrawOverlayNow() {
        try {
            return Build.VERSION.SDK_INT < 23
                    || android.provider.Settings.canDrawOverlays(this);
        } catch (Throwable e) {
            return false;
        }
    }

    /** 刷设置页那两行高权限状态（系统回读原文，没开就写「还没开」）。 */
    private void refreshPermStatusRows() {
        try {
            boolean a11y = isAccessibilityEnabled();
            boolean overlay = canDrawOverlayNow();
            String txt = "无障碍：" + (a11y ? "已开（系统已启用小鱼的无障碍服务）" : "还没开（请点下面按钮去系统设置页手动打开）")
                    + "\n悬浮窗：" + (overlay ? "已开（系统允许小鱼悬浮在其它应用上）" : "还没开（请点下面按钮去系统设置页手动打开）");
            for (TextView tv : linearPermRowsToRefresh) {
                try { tv.setText(txt); } catch (Throwable ignored) {}
            }
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onResume() {
        super.onResume();
        /* 【1.1.108】界面回前台：完成提醒此时不发（主人正看着）；从权限页回来补放 notify latch */
        com.xiaoyu.agent.mobile.net.TurnService.setForeground(true);
        if ("notify".equals(pendingPermKind)) releasePendingPerm("notify");
        boolean allAccessNow = com.xiaoyu.agent.mobile.files.MobileFiles.hasAllFilesAccess(this);
        if (lastAllFilesAccess != null && !lastAllFilesAccess && allAccessNow) {
            Toast.makeText(this, "权限到手了，小鱼现在能自由看手机里的文件了", Toast.LENGTH_SHORT).show();
        }
        lastAllFilesAccess = allAccessNow;
        // 从系统无障碍/悬浮窗页回来：重画设置页那两行状态（系统回读为准）
        refreshPermStatusRows();
        /* 【1.1.72 加】从系统「所有文件访问」页返回：放开正等着的工具线程，它当场接着干本次调用 */
        if ("files".equals(pendingPermKind)) releasePendingPerm("files");
        /**
         * 【1.1.11 修·从「允许安装未知应用」设置页回来续上安装】
         * 之前跑去设置页就断了：回来不会接着弹安装；这里发现还等着装，权限给了就直接拉起安装器。
         */
        try {
            if (com.xiaoyu.agent.mobile.net.Updater.pendingApk() != null) {
                boolean installOk = Build.VERSION.SDK_INT < 26
                        || getPackageManager().canRequestPackageInstalls();
                if (installOk) {
                    if (com.xiaoyu.agent.mobile.net.Updater.resumePendingInstall(this)) {
                        Toast.makeText(this, "权限给了，继续安装新版", Toast.LENGTH_SHORT).show();
                    }
                } else {
                    Toast.makeText(this, "还没允许「安装未知应用」，请打开开关后再返回", Toast.LENGTH_LONG).show();
                }
            }
        } catch (Throwable ignored) {
        }
        if (player == null) restartMusic();
        // 视频回来：onPause 时画面被 pause 了，这里得重新铺（Surface 也重建了）
        if (videoMp == null) startVideoBackdrop();
        /* 【1.1.51 加·界面一露面就探这次会话的模型】冷启动/切回来时顶栏先按
         * 保底表画，探测在后台自己跑、探完由 onThinkingLevelsProbed 刷回来，
         * 不阻塞 onResume。已探到的 10 分钟内直接用缓存，不重复打上游。 */
        try {
            if (activeSession != null && !isImageSession(activeSession)) {
                probeThinkingLevels(baseFor(activeSession), modelFor(activeSession),
                        keyFor(activeSession), false);
            }
        } catch (Throwable ignored) {}
        /* 【1.1.95 加·回前台也静默查一次更新】以前只有冷启动 onCreate 那一次，
         * 没杀后台直接切回来永远不查 — 主人报「启动没弹、手动却能检出」就是这条。
         * 节流戳在 checkUpdateSilently 里管着（K_UPD_CHECKED_AT，两小时）：
         * 频繁切回来也不会真打接口；窗口期外真查一次，查到立刻弹窗问。 */
        try {
            ui.postDelayed(this::checkUpdateSilently, 2500);
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onPause() {
        super.onPause();
        /* 【1.1.108】切后台：之后这一轮的完成提醒才发；半自动单张授权早已在 onActivityResult 里用完 */
        com.xiaoyu.agent.mobile.net.TurnService.setForeground(false);
        // 切出去就停，别在后台一直响
        stopMusic();
        // 视频也收：MediaPlayer 在后台解 7MB 的 H.264 是纯耗电
        stopVideoBackdrop();
    }

    @Override
    protected void onDestroy() {
        /**
         * 【1.1.13 改·切后台回来不再停】
         *
         * 只有真的退出（isFinishing）才取消在途回合；系统低内存/省电回收
         * （isFinishing 为 false）时，把在途回合留在进程级 sLiveTurn 里：
         * 网络线程和吐字水位线都不动，等新 Activity 进来 attachLiveTurn() 接上。
         * 旧代码这里无条件 cancelActiveTurn()，正是主人报的「切后台再回来就停了」。
         */
        destroyed = true;
        if (sCurrent == this) sCurrent = null;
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
        if (isFinishing()) {
            cancelActiveTurn();
        }
        /* 【1.1.12 加】退出时把新建了却一句话没发的空会话删掉（至少留一个会话） */
        if (isFinishing() && activeSession != null && sessions.size() > 1 && isBlankDraft(activeSession)) {
            sessions.remove(activeSession);
            scrollMemory.remove(activeSession.id);
            activeSession = orderedSessions().get(0);
            save();
        } else if (activeTurn != null && activeTurn == sLiveTurn) {
            /* 没退出、只是在途回合被留给下一个界面接：把旧视图引用摘掉，
             * 别让进程级的 sLiveTurn 把整棵旧视图树拖在内存里（视图随旧 Activity 回收） */
            activeTurn.bubble = null;
            activeTurn.thinkBox = null;
            activeTurn.thinkBody = null;
            activeTurn.thinkHead = null;
            activeTurn.toolLine = null;
            activeTurn.followCleanup = null;
            for (Seg seg : activeTurn.segs) {
                seg.thinkBox = null;
                seg.thinkHead = null;
                seg.thinkBody = null;
                seg.toolLine = null;
                seg.bubbles.clear();
                seg.bubbleShown.clear();
                seg.rows.clear();
                seg.uiBuilt = false;
            }
            activeTurn.rowViews.clear();
            activeTurn = null;
        }
        /* 没有在途回合（或已经退出）就把保活服务收掉；还有回合在跑时服务继续挂着 */
        if (isFinishing() || sLiveTurn == null) {
            com.xiaoyu.agent.mobile.net.TurnService.stop(this);
        }
        /* 【1.1.108】界面真退出时把截屏授权窗一并收掉（录屏图标不能留给已退出的界面）；
         * 只是被系统回收重建（isFinishing=false）时不清——授权窗还活着，新界面接上继续用。 */
        if (isFinishing()) closeCaptureWindow();
        ui.removeCallbacksAndMessages(null);
        stopMusic();
        stopVideoBackdrop();
        /* 【2026-11-23 加】内置浏览器是个 View，不收会拖住整个 Activity 泄漏；
         * 【1.1.13 补】还有在途回合时先留着 —— 工具循环可能正用着它，回合结束后随旧实例一起被回收 */
        if (browser != null && sLiveTurn == null) {
            browser.destroy();
            browser = null;
        }
        super.onDestroy();
        if (alarmHook == this) alarmHook = null;
    }

    /**
     * 【2026-12-31 加·定时任务到点自动开跑】AlarmFireReceiver 到点时若本界面活着，
     * 经这里把任务文本当主人消息发进当前会话（走与主人输入完全相同的 send() 路）。
     * 正在跑一轮时返回 false（不打断在途回合，任务只发通知）；界面不在也返回 false。
     */
    private static volatile LocalChatActivity alarmHook;

    public static boolean autoRunFromAlarm(String text) {
        LocalChatActivity a = alarmHook;
        if (a == null || a.isFinishing() || a.isDestroyed()) return false;
        if (a.activeTurn != null) return false;
        final String t = text;
        a.runOnUiThread(() -> {
            try {
                a.input.setText(t);
                a.send();
            } catch (Throwable ignored) { /* 自动开跑失败：通知已发过，不硬来 */ }
        });
        return true;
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

    /* ═════════════════════════ 发语音（2026-11-23 加） ═════════════════════════
     *
     * 一条语音消息要跑三段：
     *   ① 按住 → 申请麦克风权限 → VoiceRecorder.start()
     *   ② 松手 → stop() 拿到 m4a → 落进 VoiceStore（本来就是它建的）
     *   ③ 发送 → 存档里记 {content:"[语音 3″]", voice:"rec-xxx.m4a", voiceMs:3000}
     *           → 气泡按 voice 字段画成语音条 → 点一下回放
     *
     * 为什么存档不存绝对路径：应用私有目录的路径在不同机器/不同安装上是变的
     * （/data/user/0/... 里唯一变的其实是包名，但 getFilesDir 在备份恢复、
     *  应用克隆（分身）场景下会变）。存**裸文件名**、用的时候现拼，才不会一换机就全断。
     */

    /** 申请录音权限用的请求码。跟相机那套分开，别复用。 */
    private static final int REQ_VOICE_PERM = 4310;

    /**
     * 按下那一刻做的事。
     *
     * 权限还没给的话：先申请，然后**这次就当没录**（松手时给一句提示）。
     * 不做「申请完自动开始录」—— 授权弹窗回来的时候手指早就抬起来了，
     * 那时候再开始录，主人会看到浮层莫名其妙闪一下。
     */
    private void beginRecording() {
        if (activeTurn != null) {
            Toast.makeText(this, "等这一轮说完再说话吧", Toast.LENGTH_SHORT).show();
            return;
        }
        if (Build.VERSION.SDK_INT >= 23
                && checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            recActive = false;
            requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, REQ_VOICE_PERM);
            Toast.makeText(this, "点一下「允许」，再按住说话", Toast.LENGTH_LONG).show();
            return;
        }

        recDownAt = System.currentTimeMillis();
        if (recorder == null) recorder = new com.xiaoyu.agent.mobile.voice.VoiceRecorder();
        String err = recorder.start(this, ms -> {
            if (recOverlay != null && recActive) recOverlay.setElapsed(ms);
        });
        if (err != null) {
            recActive = false;
            Toast.makeText(this, err, Toast.LENGTH_LONG).show();
            return;
        }
        recActive = true;
        if (voiceBtn != null) voiceBtn.setText("松开");
        if (recOverlay != null) {
            recOverlay.setElapsed(0);
            recOverlay.show();
        }
    }

    /**
     * 松手那一刻做的事。
     *
     * @param cancelled 上滑取消 / 被系统打断
     */
    private void finishRecording(boolean cancelled) {
        if (voiceBtn != null) voiceBtn.setText(voiceBtnIdleText);
        if (!recActive) {
            /* 没真录起来（权限没给 / 启动失败 / 只是点了一下）。
             * 按得很短也算「点了一下」—— 给一句怎么用，别让人以为坏了。 */
            if (recorder == null || !recorder.isRecording()) {
                if (System.currentTimeMillis() - recDownAt < 300 && !cancelled) {
                    Toast.makeText(this, "按住说话，松手发送；上滑取消", Toast.LENGTH_SHORT).show();
                }
            }
            if (recOverlay != null) recOverlay.hide();
            return;
        }

        recActive = false;
        if (cancelled) recorder.cancel();
        File f = recorder.stop();
        if (recOverlay != null) recOverlay.hide();

        if (cancelled) return;
        if (f == null) {
            Toast.makeText(this, "太短了，按住多说两句", Toast.LENGTH_SHORT).show();
            return;
        }
        int ms = com.xiaoyu.agent.mobile.voice.VoiceRecorder.durationMs(f);
        sendVoice(f, ms);
    }

    /**
     * 把录好的语音作为一条消息发出去。
     *
     * @param f  录好的 m4a（已经在 VoiceStore 里）
     * @param ms 时长
     */
    private void sendVoice(File f, int ms) {
        if (activeSession == null) return;
        if (!hasKey()) {
            // 没配模型也该能把语音存下来 —— 但不发请求就没意义，直接说清楚
            return;
        }
        String name = f.getName();
        String label = "[语音 " + com.xiaoyu.agent.mobile.voice.VoiceBubble.fmt(ms) + "]";

        /**
         * 存档里 voice 字段单独存一份，content 只留一句占位文字。
         *
         * 为什么不全塞进 content：语音是**附件**，跟图片一样 ——
         * 正文要是占了文字，模型读历史时会以为主人真的打了「[语音 3″]」这几个字。
         * 跟图片那条走同一套逻辑（见 flatText / forModel）。
         */
        JSONObject stored = new JSONObject();
        try {
            stored.put("role", "user").put("content", label);
            stored.put("voice", name);
            stored.put("voiceMs", ms);
        } catch (JSONException e) {
            Toast.makeText(this, "语音消息组装失败", Toast.LENGTH_LONG).show();
            return;
        }
        activeSession.messages.put(stored);
        activeSession.updatedAt = System.currentTimeMillis();
        save();
        scrollToBottomNext = true;
        render();

        /**
         * 【她听得见吗 —— 诚实地说：听不见】
         *
         * 想过三条路，都走不通，写在这儿免得以后又有人重试一遍：
         *
         *  ① 把 m4a 当多模态音频塞进 messages：这条链路是 OpenAI 兼容的
         *     chat/completions，deepseek-flash 只吃文本和图片，音频字段直接 400。
         *  ② 用 RecognizerIntent 转文字：它只认**实时麦克风**，不能喂文件；
         *     而录音期间麦克风已经被 MediaRecorder 占着，两个同时开会抢设备。
         *  ③ 录的时候顺便跑 SpeechRecognizer：必须把录音换成
         *     AudioRecord 自己写文件再喂给识别器，那是另一套完整实现
         *     （AudioRecord + 重采样 + 送 buffer），这个版本不做。
         *
         * 所以走**最诚实的那条**：告诉模型「主人刚发了条语音，你听不到内容」，
         * 她就用一句自然的反应接住，绝不假装听懂了。
         * 主人自己点气泡能回放 —— 语音本身的价值（记录原声、留个念）没丢。
         */
        startTurn("（我刚给你发了一条语音，你这边听不到声音，"
                + "就用一句自然的俏皮话应一下，别假装听懂了内容）", null);
    }

    /**
     * 【1.1.90 加·忙时点发送 = 插话（对齐电脑版 /api/interject）】
     *
     * 她还在跑（activeTurn != null）时，输入框里有草稿就把草稿当插话塞进本轮
     * 信箱并清空输入框；草稿为空（点错/想停）返回 false，交给调用方走 stopTurn()。
     * 生图轮没有 ToolLoop 信箱，插话无处可去，仍按原来的停止处理。
     * 已挂 pendingImages 时这句插话没法带图（信箱只收纯文字），照常入箱纯文字。
     */
    private boolean queueSteerIfDraft() {
        Turn turn = activeTurn;
        if (turn == null || turn.imageTurn) return false;
        String text = input.getText().toString().trim();
        if (text.isEmpty()) return false;
        int atChars = 0;
        Seg seg = turn.curSeg();
        if (seg != null && seg.text != null) atChars = seg.text.length();
        long at = System.currentTimeMillis();
        turn.steerInbox.add(new com.xiaoyu.agent.mobile.net.ToolLoop.SteerItem(text, at, atChars));
        /* 【1.1.103】入箱即上屏：以前只入信箱、零绘制，主人插的话要等整轮收尾
         * 落盘整列重画才冒出来，中间她答的又像是没听见（主人 11:24 报）。
         * 现在立刻在段末画右侧用户气泡；收尾 completeTurn 走 renderForceFull
         * 整列重画，存档里已有这条 _steer 消息，按段重画时自然接管——流式这行
         * 登记进 turn.rowViews（completeTurn 兜底自检会摘），不会重复也不会丢。 */
        try {
            if (list != null) {
                /* 段末等待行先摘（1.1.102 硬单例：插话气泡先占位，等待字别再叠） */
                hideSegWaitBubble(seg);
                TextView sb = addBubble("user", text, -1);
                if (sb != null) {
                    View row = (View) sb.getParent().getParent();
                    turn.rowViews.add(row);
                    if (stickBottom || isNearBottom()) scrollToBottomReliably();
                }
            }
        } catch (Throwable ignored) {
        }
        input.setText("");
        Toast.makeText(this, "已插话，她忙完当前一步就会看到", Toast.LENGTH_SHORT).show();
        return true;
    }

    /** 【1.1.90】ToolLoop 的信箱口：把信箱整批取走，并记进本轮已消费清单（落盘用）。 */
    private java.util.List<com.xiaoyu.agent.mobile.net.ToolLoop.SteerItem> drainSteerInbox(Turn turn) {
        java.util.List<com.xiaoyu.agent.mobile.net.ToolLoop.SteerItem> taken =
                new java.util.ArrayList<>(turn.steerInbox);
        turn.steerInbox.clear();
        turn.steerConsumed.addAll(taken);
        return taken;
    }

    /**
     * 【1.1.90 加·插话落盘（三路共用，幂等）】
     *
     * ToolLoop 只往本轮内存 messages 里推插话，收尾落盘时必须按入队顺序补成
     * 独立 user 消息（_steer:true，与桌面 appendInboxMessage 同字段口径），否则
     * 历史里没有主人这句、下一轮模型却「记得」——自相矛盾。
     * 已消费的每条都落；还没来得及被 drain 的残留条目（最后一圈流式期间入箱、
     * 或失败/停止时还没等到步骤边界）一并落盘，落了就清信箱，不留到下一轮重喂。
     * 正常收尾（finishTurn）、失败收尾（finalizeFailedTurn）、停止（stopTurn）
     * 三路都调这里；steerAppended 只许写一次。
     */
    private static void appendSteerArchive(Session session, Turn turn) throws JSONException {
        if (session == null || turn == null || turn.steerAppended) return;
        java.util.List<com.xiaoyu.agent.mobile.net.ToolLoop.SteerItem> all =
                new java.util.ArrayList<>(turn.steerConsumed);
        all.addAll(turn.steerInbox);
        turn.steerInbox.clear();
        for (com.xiaoyu.agent.mobile.net.ToolLoop.SteerItem it : all) {
            if (it == null || it.text == null || it.text.trim().isEmpty()) continue;
            /* 与 ToolLoop drain 同判据：同条已在历史里（at+正文）不重复写 */
            boolean dup = false;
            for (int i = 0; i < session.messages.length(); i++) {
                JSONObject m = session.messages.optJSONObject(i);
                if (m == null || !"user".equals(m.optString("role"))) continue;
                if (m.optBoolean("_steer", false)
                        && m.optLong("at", 0L) == it.at
                        && it.text.equals(flatText(m.opt("content")))) {
                    dup = true;
                    break;
                }
            }
            if (dup) continue;
            JSONObject msg = new JSONObject()
                    .put("role", "user")
                    .put("content", it.text)
                    .put("_steer", true)
                    .put("at", it.at);
            if (it.atChars >= 0) msg.put("_atChars", it.atChars);
            session.messages.put(msg);
        }
        turn.steerAppended = true;
    }

    private void send() {
        if (activeTurn != null) {
            /* 【2027-01-01 加·主人报「干活过程中不能发图」】忙时选了图的：保留 pendingImages 暂存，
             * 轮末由 endLiveTurn 自动作为新消息发出（图不进插话信箱——信箱只收文字）。 */
            if (!pendingImages.isEmpty()) {
                Toast.makeText(this, "图先存着，这轮说完自动发出去", Toast.LENGTH_SHORT).show();
                return;
            }
            /* 【1.1.90】send() 的其它入口（键盘发送等）忙时同样分流：有草稿当插话，没草稿直接返回 */
            queueSteerIfDraft();
            return;
        }
        String text = input.getText().toString().trim();
        if (text.isEmpty()) {
            /* 【1.1.100 改】只发图不写字：不再把「看看这张图」当正文——它以前进了请求副本
             * 也进了存档本体，气泡上多出一行主人没打过的字。改成：给模型的那份（请求副本）
             * 才补这句引导（见 startTurn 的 _reqText 纯图兜底）；存档正文只留 [图片] 占位、
             * 气泡只剩图。生图会话纯图改图那边不走这条（它本就没正文要求）。 */
            if (pendingImages.isEmpty()) return;
            text = "";
        }
        if (!hasKeyFor(activeSession)) return;
        List<String> urls = pendingImageUrls();
        input.setText("");
        startTurn(text, urls);
    }

    /** 【2026-12-23 加】按会话类型检查密钥：生图会话看生图密钥 / 生图模型名。 */
    private boolean hasKeyFor(Session session) {
        if (isImageSession(session)) {
            if (imageKeyFor(session).isEmpty()) {
                Toast.makeText(this, "请先填写生图密钥（或主密钥）", Toast.LENGTH_LONG).show();
                showSettings();
                return false;
            }
            if (imageModelFor(session).isEmpty()) {
                Toast.makeText(this, "请先在设置里填生图模型名", Toast.LENGTH_LONG).show();
                showSettings();
                return false;
            }
            return true;
        }
        return hasKey();
    }

    private boolean hasKey() {
        String key = keyFor(activeSession);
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
        if (!hasKeyFor(activeSession)) return;
        JSONArray msgs = activeSession.messages;
        if (msgs.length() == 0) return;
        JSONObject last = msgs.optJSONObject(msgs.length() - 1);
        if (last == null || !"user".equals(last.optString("role"))) {
            Toast.makeText(this, "上一次的问题已经不在历史里了，重新输入吧", Toast.LENGTH_SHORT).show();
            return;
        }
        startTurn(null, null);
    }

    /* ────────────── 【1.1.12 加·会话记忆：自动压缩 + 关键词检索】────────────── */

    /** 【1.1.78 加·世界状态节哈希】SHA-256（xy-ws-v1 前缀，与桌面端 wsHash 同口径），只判「变没变」。 */
    private static String wsHash(String text) {
        String s = "xy-ws-v1\0" + (text == null ? "" : text);
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            byte[] d = md.digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(d.length * 2);
            for (byte b : d) sb.append(Character.forDigit((b >> 4) & 0xF, 16)).append(Character.forDigit(b & 0xF, 16));
            return sb.toString();
        } catch (Exception e) {
            return Integer.toHexString(s.hashCode());
        }
    }

    /** 一条消息拍平成可读单行文字（去掉多余空白，图片占位符保留句子意思）。 */
    private static String msgPlain(JSONObject m) {
        if (m == null) return "";
        if (m.has("wsId")) return ""; /* 【1.1.78】世界状态节不进字符统计/digest */
        String t = flatText(m.opt("content"));
        if (t == null) return "";
        return t.replaceAll("\\s+", " ").trim();
    }

    /**
     * digest 超长时保头保尾裁中间（1.1.76 改）：旧版从最前面裁，最早那条——也就是
     * 主人最初交代任务的那句——先被裁掉，长会话跑久了她连「要做什么」都忘了。
     * 现在头部 DIGEST_HEAD_CHARS 字（任务交代）钉住不动，只裁中间，尾巴留最近的记录。
     * 中间插一行省略说明，让她知道中间压掉了一些旧记录（原文还在存档里、检索能找回）。
     */
    private static String trimDigest(String d) {
        if (d == null) return "";
        if (d.length() <= DIGEST_MAX_CHARS) return d;
        String omit = "\n…（中间旧记录已省略，原文还在存档里）…\n";
        int tailBudget = DIGEST_MAX_CHARS - DIGEST_HEAD_CHARS - omit.length();
        if (tailBudget < 200) tailBudget = 200;
        int headEnd = DIGEST_HEAD_CHARS;
        /* 头部尽量落在整行结尾，别把一句话切成两半 */
        int nl = d.indexOf('\n', headEnd);
        if (nl >= 0 && nl - headEnd < 120) headEnd = nl + 1;
        int tailStart = d.length() - tailBudget;
        /* 尾巴尽量从整行开头起 */
        int nl2 = d.indexOf('\n', tailStart);
        if (nl2 >= 0 && nl2 + 1 < d.length()) tailStart = nl2 + 1;
        if (tailStart <= headEnd) return d.substring(0, Math.min(headEnd, d.length()));
        return d.substring(0, headEnd) + omit + d.substring(tailStart);
    }

    /**
     * 【1.1.76 加】把一条消息 parts 里的工具记录折成 digest 行：每段一行
     * 「· 工具名：结果头尾各一半（≤240字）」。老消息没有 parts 就返回空行——
     * 压缩对没有工具记录的消息行为不变。结果字段名在三个世代存档里摸清了：
     * 1.1.24 起 {name, summary, args, result}，更早的只有 {name, args} 所以这里读不到结果就只写工具名。
     */
    private static String digestToolLines(JSONObject m) {
        JSONArray parts = m == null ? null : m.optJSONArray("parts");
        if (parts == null || parts.length() == 0) return "";
        StringBuilder sb = new StringBuilder();
        int budget = DIGEST_TOOL_MAX_PER_MSG;
        for (int k = 0; k < parts.length() && budget > 0; k++) {
            JSONObject part = parts.optJSONObject(k);
            if (part == null) continue;
            JSONArray tools = part.optJSONArray("tools");
            if (tools == null) continue;
            for (int t = 0; t < tools.length() && budget > 0; t++) {
                JSONObject rec = tools.optJSONObject(t);
                if (rec == null) continue;
                budget--;
                String name = rec.optString("name", "工具");
                String result = rec.optString("result", "");
                result = result.replaceAll("\\s+", " ").trim();
                if (result.length() > DIGEST_TOOL_CHARS) {
                    int half = DIGEST_TOOL_CHARS / 2;
                    result = result.substring(0, half) + "…（中略）…" + result.substring(result.length() - half);
                }
                if (sb.length() > 0) sb.append('\n');
                sb.append("  · ").append(name);
                if (!result.isEmpty()) sb.append("：").append(result);
            }
        }
        return sb.toString();
    }

    /**
     * 自动压缩：把最早的一批消息压成一行一条的简短记录追加进 session.digest，
     * session.digestCount 推进到「已压缩到第几条」。原始消息仍留在 messages 里
     * （界面还能翻看、关键词检索也能回原句），只是发请求时不再逐条重发。
     */
    private void maybeCompact(Session s) {
        int total = s.messages.length();
        int uncompressed = total - s.digestCount;
        /* 【1.1.75】双触发：条数超 COMPACT_LIMIT，或未压缩原文字符超 COMPACT_CHARS_LIMIT。
         * 都没超才不压（短聊不白压）；任一超了就压（长文不漏压、不会顶爆窗口）。 */
        boolean byCount = uncompressed > COMPACT_LIMIT;
        boolean byChars = false;
        if (!byCount) {
            int chars = 0;
            for (int i = s.digestCount; i < total; i++) {
                JSONObject m = s.messages.optJSONObject(i);
                if (m == null) continue;
                chars += msgPlainWithPaths(m).length(); /* 【1.1.97】带路径口径数长度，摘要里留路要算进预算 */
                if (chars > COMPACT_CHARS_LIMIT) { byChars = true; break; }
            }
        }
        if (!byCount && !byChars) return;
        /* 长聊（条数触发）留最近 COMPACT_KEEP 条原文；字符触发的多半是少数长消息，
         * 最近条数本来就没超那么多——这时 cut=total-COMPACT_KEEP 可能够不着长消息所在位置，
         * 改「压一半」：把未压缩前一半压掉，保证长消息真被压走而不是原样留在请求里。 */
        int cut = total - COMPACT_KEEP;
        if (cut <= s.digestCount) {
            cut = s.digestCount + Math.max(1, uncompressed / 2);
            if (cut > total) cut = total;
        }
        if (cut <= s.digestCount) return;
        StringBuilder sb = new StringBuilder(s.digest == null ? "" : s.digest);
        for (int i = s.digestCount; i < cut; i++) {
            JSONObject m = s.messages.optJSONObject(i);
            if (m == null) continue;
            if (m.has("wsId")) continue; /* 【1.1.78】世界状态节与摘要同口径不进 digest */
            /* 【1.1.97】带图消息摘要里留路径：压进 digest 后图字节不再随请求走，
             * 路径是她用 look_at_image 把图找回来唯一的路（msgPlain 只剩 [图片] 占位）。 */
            String t = msgPlainWithPaths(m);
            /* 【1.1.75】主人原话：整句优先到 DIGEST_USER_CHARS（300），别截成半句——
             * 主人交代过的事被截半句，后面照摘要办事会跑偏，电脑版同口径。
             * 小鱼长回复：头 60 + 尾 60 拼接（结论常在尾巴），中间标省略，别只留开头。
             * 【1.1.76】正文为空也别 continue：只有工具痕迹的那段，工具记录恰恰要进 digest。 */
            boolean isUser = !"assistant".equals(m.optString("role"));
            if (isUser) {
                if (t.length() > DIGEST_USER_CHARS) t = t.substring(0, DIGEST_USER_CHARS) + "…";
            } else if (t.length() > DIGEST_ITEM_CHARS) {
                int half = DIGEST_ITEM_CHARS / 2;
                t = t.substring(0, half) + "…（中略）…" + t.substring(t.length() - half);
            }
            String toolLines = digestToolLines(m);
            if (t.isEmpty() && toolLines.isEmpty()) continue;
            if (sb.length() > 0) sb.append('\n');
            if (!t.isEmpty()) sb.append(isUser ? "主人：" : "小鱼：").append(t);
            /* 【1.1.76】紧跟一条：这条消息里真跑过的工具与结果（parts 折进 digest）。
             * 只压正文不压工具时她只剩开场白、从头重新探路——这是「每轮重新立项」的根。 */
            if (!toolLines.isEmpty()) {
                if (!t.isEmpty()) sb.append('\n');
                sb.append(toolLines);
            }
        }
        s.digest = trimDigest(sb.toString());
        s.digestCount = cut;
        s.wsDirty = true; /* 【1.1.78】压缩推进后强制下一轮全量刷新易变节（对标桌面压缩后重渲染） */
    }

    /** 从本轮输入里抽关键词：中文按相邻两字切（二元组），英文/数字按词，去重限量。 */
    private static List<String> keywordsOf(String q) {
        List<String> out = new ArrayList<>();
        if (q == null || q.trim().isEmpty()) return out;
        String s = q.toLowerCase(Locale.ROOT);
        Set<String> seen = new HashSet<>();
        StringBuilder ascii = new StringBuilder();
        StringBuilder cjk = new StringBuilder();
        for (int i = 0; i <= s.length(); i++) {
            char c = i < s.length() ? s.charAt(i) : ' ';
            boolean isCjk = c >= 0x4e00 && c <= 0x9fff;
            boolean isWord = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_';
            if (isCjk) {
                if (ascii.length() > 0) {
                    if (ascii.length() >= 2 && seen.add(ascii.toString()) && out.size() < 16) {
                        out.add(ascii.toString());
                    }
                    ascii.setLength(0);
                }
                cjk.append(c);
            } else if (isWord) {
                if (cjk.length() > 0) {
                    addCjkBigrams(cjk, out, seen);
                    cjk.setLength(0);
                }
                ascii.append(c);
            } else {
                if (ascii.length() > 0) {
                    if (ascii.length() >= 2 && seen.add(ascii.toString()) && out.size() < 16) {
                        out.add(ascii.toString());
                    }
                    ascii.setLength(0);
                }
                if (cjk.length() > 0) {
                    addCjkBigrams(cjk, out, seen);
                    cjk.setLength(0);
                }
            }
        }
        return out;
    }

    private static void addCjkBigrams(StringBuilder run, List<String> out, Set<String> seen) {
        int n = run.length();
        if (n < 2) return;
        for (int i = 0; i + 1 < n && out.size() < 16; i++) {
            String bg = run.substring(i, i + 2);
            if (seen.add(bg)) out.add(bg);
        }
    }

    /**
     * 关键词检索：只翻「已经压进 digest、不再随请求发送」的那些旧消息（下标 < digestCount），
     * 按命中关键词个数取最相关的几条原文片段，按时间顺序返回。没压过（digestCount=0）就返回空。
     * 【1.1.78 改手动】只有模型调 retrieve_old 工具时才查（不再每轮自动注入）；want 控制最多几条（1~8）。
     */
    private String retrieveOld(Session s, String query, int want) {
        if (s == null || s.digestCount <= 0) return "";
        /* 【1.1.78 改·手动检索】自动注入已删：只有模型自己调 retrieve_old 时才查，
         * query 是它选的检索词——短查（人名/文件名）也有意义，不再套自动注入的 <6 字门槛；
         * 噪声风险由「模型主动决定查什么词」兜住，查错可换词再查（还过三规则守卫）。 */
        if (query == null || query.replaceAll("\\s+", "").isEmpty()) return "";
        List<String> keys = keywordsOf(query);
        if (keys.isEmpty()) return "";
        int wantN = want <= 0 ? RETRIEVE_MAX : Math.max(1, Math.min(want, 8));
        int n = Math.min(s.digestCount, s.messages.length());
        int need = keys.size() <= 2 ? 1 : 2;
        List<Integer> bestIdx = new ArrayList<>();
        List<Integer> bestScore = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            JSONObject m = s.messages.optJSONObject(i);
            if (m == null) continue;
            String low = msgPlainWithPaths(m).toLowerCase(Locale.ROOT); /* 【1.1.97】按文件名/路径也能命中带图消息 */
            if (low.isEmpty()) continue;
            int score = 0;
            for (String k : keys) {
                if (low.contains(k)) score++;
            }
            if (score < need) continue;
            int pos = 0;
            while (pos < bestScore.size() && bestScore.get(pos) >= score) pos++;
            bestIdx.add(pos, i);
            bestScore.add(pos, score);
            if (bestIdx.size() > wantN) {
                bestIdx.remove(bestIdx.size() - 1);
                bestScore.remove(bestScore.size() - 1);
            }
        }
        if (bestIdx.isEmpty()) return "";
        Collections.sort(bestIdx);
        StringBuilder sb = new StringBuilder();
        for (int idx : bestIdx) {
            JSONObject m = s.messages.optJSONObject(idx);
            if (m == null) continue;
            String t = msgPlainWithPaths(m); /* 【1.1.97】找回的片段里带图就带路径，下一步直接 look_at_image */
            if (t.length() > RETRIEVE_SNIPPET_CHARS) {
                int half = RETRIEVE_SNIPPET_CHARS / 2;
                t = t.substring(0, half) + "…（中略）…" + t.substring(t.length() - (RETRIEVE_SNIPPET_CHARS - half));
            }
            if (sb.length() > 0) sb.append('\n');
            sb.append("· ").append("assistant".equals(m.optString("role")) ? "小鱼" : "主人")
                    .append("：").append(t);
        }
        return sb.toString();
    }

    /**
     * 【1.1.13 加·切后台回来不再停】把进程级在途回合接回这个新界面。
     *
     * 触发时机：onCreate 末尾（Activity 被系统回收后重建，loadHistory 刚跑完）。
     * 为什么会有这一步：系统低内存 / 厂商省电 / 「不保留活动」时，切后台会把
     * Activity 销毁重建；那一轮的数据（吐字水位线、已收到的部分正文、工具循环）
     * 都在进程级的 sLiveTurn 里活着，只是界面没了。这里把气泡、思考框重新建出来，
     * 已经收到的部分立刻显示，还在跑就继续吐字；网络已经收完（界面不在时收的）
     * 就直接把回复补进历史并落定，不重播动画。
     *
     * @return true 表示已接上并画好（调用方不要再 render）；false 表示没有在途回合
     */
    private boolean attachLiveTurn() {
        Turn turn = sLiveTurn;
        if (turn == null || turn.cancelled) return false;
        Session target = null;
        for (Session s : sessions) {
            if (s.id.equals(turn.sessionId)) {
                target = s;
                break;
            }
        }
        if (target == null) {
            sLiveTurn = null;
            com.xiaoyu.agent.mobile.net.TurnService.stop(this);
            return false;
        }
        turn.session = target;
        activeSession = target;
        activeTurn = turn;
        /* 旧界面的视图引用全部作废：贴底监听随旧 list 一起没了，气泡 / 思考框 / 工具行重建 */
        turn.followCleanup = null;
        turn.toolLine = null;
        turn.thinkBox = null;
        turn.thinkBody = null;
        turn.thinkHead = null;
        turn.bubble = null;
        /* 【1.1.98】尾巴等待气泡行是旧 list 上的，旧引用作废 */
        turn.waitBubbleRow = null;
        /* 【1.1.24 加】各段的界面引用全作废（旧视图随旧 Activity 回收），按段重建 */
        for (Seg seg : turn.segs) {
            seg.thinkBox = null;
            seg.thinkHead = null;
            seg.thinkBody = null;
            seg.thinkOpened = false;
            seg.thinkClosed = false;
            seg.uiBuilt = false;
            seg.bubbles.clear();
            seg.bubbleShown.clear();
            seg.rows.clear();
            seg.waitBubbleRow = null; /* 【1.1.98】段级等待气泡旧行引用作废 */
            seg.drawImgs = 0; /* 【1.1.100】新 界面重画：本段产出重新数（实时图/文件气泡是旧 list 上的） */
            seg.drawFiles = 0;

            seg.drawVoices = 0;
            seg.toolLine = null;
            seg.toolSynced = -1;
            seg.toolSyncedPending = null;
        }
        turn.rowViews.clear();
        turn.ticking = false;
        turn.thinkOpened = false;
        turn.thinkClosed = false;
        setBusy(true);

        if (turn.imageTurn) {
            scrollToBottomNext = true;
            render();
            if (!turn.netDone) {
                /* 还在画图：先摆个占位气泡继续等 */
                turn.bubble = addBubble("assistant",
                        turn.imageRefPath == null || turn.imageRefPath.isEmpty() ? "正在画图…" : "正在改图…");
                /* 【1.1.88】imageRefPath 已是 List<String>，空判断不变 */
                return true;
            }
            /* 网已经收完/收错：借 finishImageTurn 收尾（它会自己重画整列） */
            turn.bubble = addBubble("assistant", "画好了，图在下面");
            /* 【1.1.88】传参考图列表（空 = 纯文字画新图） */
            finishImageTurn(turn, turn.imageRefPath == null
                    ? new ArrayList<String>() : turn.imageRefPath,
                    turn.imageSavedName, turn.finalError);
            return true;
        }

        if (turn.netDone) {
            if (turn.finalReply != null && !turn.finalReply.isEmpty()) {
                /* 界面不在的时候网络已经收完：把回复补进历史，直接落定（不重播吐字动画） */
                try {
                    appendAssistantReply(target, turn, turn.finalReply);
                    save();
                    clearDraft();
                } catch (JSONException e) {
                    turn.finalReply = null;
                    turn.finalError = "无法保存模型回复";
                }
            }
            if (turn.finalReply == null || turn.finalReply.isEmpty()) {
                scrollToBottomNext = true;
                render();
                finalizeFailedTurn(turn, turn.finalError);
                return true;
            }
            turn.replyTarget = turn.finalReply;
        }

        scrollToBottomNext = true;
        render();
        /* 【1.1.24 改·按段回接】当前段（uiSeg）找回来：没有段就补一个；每个段在列表里各自一行 */
        if (turn.segs.isEmpty()) turn.segs.add(new Seg());
        if (turn.uiSeg < 0 || turn.uiSeg >= turn.segs.size()) turn.uiSeg = turn.segs.size() - 1;
        Seg cur = turn.segs.get(turn.uiSeg);
        String shown = cur.text != null && !cur.text.isEmpty()
                ? cur.text : (turn.replyTarget == null ? "" : turn.replyTarget);
        cur.uiBuilt = false;
        turn.buildingSeg = cur;
        String _shownVis = ChatMd.stripInvisible(shown);
        /* 【1.1.98】恢复在途一轮：还没正文时气泡初值画等待字（和 startTurn 同口径），
         * 已有正文的直接画回来 */
        /* 【1.1.102】恢复接回建占位前先清全轮残存等待字，防切后台回来叠两个 */
        hideWaitRow(turn);
        turn.bubble = addBubble("assistant", _shownVis.isEmpty() ? WAIT_TEXT : _shownVis);
        try {
            LinearLayout bubbleBox = (LinearLayout) turn.bubble.getParent();
            LinearLayout think = buildThinkBox(turn);
            think.setVisibility(View.GONE);
            LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            tlp.bottomMargin = Ui.dp(this, 6);
            bubbleBox.addView(think, 0, tlp);
            cur.bubbles.clear();
            cur.bubbleShown.clear();
            cur.bubbles.add(turn.bubble);
            cur.bubbleShown.add(_shownVis.isEmpty() ? WAIT_TEXT : shown); /* 【1.1.98】等待字同步记账 */
            cur.rows.clear();
            try {
                View row = (View) turn.bubble.getParent().getParent();
                cur.rows.add(row);
                turn.rowViews.add(row);
            } catch (Exception ignored) {
            }
            cur.uiBuilt = true;
            cur.toolSynced = -1;
            cur.toolSyncedPending = null;
            if (cur.tools.isEmpty() && cur.toolPending != null && !cur.toolPending.isEmpty()) {
                cur.toolSynced = 0;
            }
            /* 回来不重播思考动画：折叠框若已有内容就收着挂出来，点开能看；正文直接继续吐 */
            turn.thinkClosed = true;
            if (cur.reasoning.length() > 0) {
                turn.thinkOpened = true;
                think.setVisibility(View.VISIBLE);
                if (turn.thinkBody != null) turn.thinkBody.setText(cur.reasoning.toString());
                if (turn.thinkHead != null) {
                    turn.thinkHead.setText("已思考 " + cur.reasoning.length() + " 字 ▾");
                }
            }
        } catch (Exception e) {
            turn.thinkBox = null;
            turn.thinkBody = null;
            turn.thinkHead = null;
        }
        turn.buildingSeg = null;
        /* 水位线追平当前已有内容：已经收到的部分立刻显示，后面的继续吐 */
        turn.shownReply = shown.length();
        turn.shownThink = cur.reasoning.length();
        /* 【1.1.100】恢复时还没正文的占位气泡已画等待字（唯一等待行，不再补挂段末尾巴等待行——
         * 多段时旧尾巴行 + 当前占位会叠成两个「正在等待回复…」）；本段已产出未画的图/文件补画上。 */
        drawLiveArtifacts(turn, cur);

        if (turn.netDone) {
            /* 已经收完：直接落定全文 / 生图 / 语音按钮（completeTurn 会补一次全文并重画） */
            completeTurn(turn);
            return true;
        }
        pumpTurn(turn);
        return true;
    }

    /**
     * 真正发请求的地方。send / 重新生成 / 重试 都从这里走，保证三条路的行为一致。
     *
     * @param userText 要追加的新用户消息；null = 不追加，直接用现有历史（重新生成、重试）
     * @param images   随这条消息一起发的图片（base64 data URL 列表）；null/空 = 纯文字
     */
    private void startTurn(String userText, List<String> images) {
        /* 【2026-12-23 加·生图模型会话】不走聊天接口、也不带工具循环，直接走生图/改图 */
        if (isImageSession(activeSession)) {
            startImageTurn(userText, images);
            return;
        }
        String key = keyFor(activeSession);
        String base = baseFor(activeSession);
        String url = chatUrl(base, protocolFor(activeSession));
        /* 【2026-11-23 改·人设按会话】先看这个会话自己写没写，没写才回落到
         * 「手机全局那条（老版本的 K_SYS）」→ 再回落到内置人设。 */
        String sys = personaFor(activeSession);
        /* 【1.1.31 加·电脑版同款】思考链必须用中文写：规则拼在人设前面，每次请求都带（见 REASONING_LANGUAGE_RULE 注释）。 */
        if (!sys.contains("【思考语言】")) sys = REASONING_LANGUAGE_RULE + "\n\n" + sys;
        /* 【1.1.33 加·电脑版同款】「信息够了就立刻动手，别一直只读」：拼在人设前面，每次请求都带（见 WORK_PACE_RULE 注释）。 */
        if (!sys.contains("【干活的速度】")) sys = WORK_PACE_RULE + "\n\n" + sys;
        /* 【1.1.65 加·主人要求·主观能动性（电脑版同款）】报错先查根因、缺东西自己想办法：拼在人设前面，每次请求都带（见 AUTONOMY_RULE 注释）。桌面口径同步（#753 尾巴）。 */
        if (!sys.contains("【报错先查根因")) sys = AUTONOMY_RULE + "\n\n" + sys;
        /* 【1.1.75 加·话少模式（默认关，设置页开）】开了才拼；contains 防重复，和上面三条同一路。 */
        if (sp.getBoolean(K_TALKLESS, false) && !sys.contains("【话少模式】")) sys = TALKLESS_RULE + "\n\n" + sys;
        /* 【#785 加·手机端提示词级增量】sculta 口径句/caveman 说话层/superpowers 检查铁律/四步法，常驻拼接（见 PROMPT_LEVEL_RULE 注释）。 */
        if (!sys.contains("【提示词级增量·手机端】")) sys = PROMPT_LEVEL_RULE + "\n\n" + sys;
        Session target = activeSession;
        String model = modelFor(target);
        /* 【1.1.51 改·切换模型时自动测】发请求也走动态表：@applyThinking(JSONObject, ThinkingLevel[], ThinkingLevel)——存的档位不在现在这家支持的表里就不发（落回默认）。 */
        ThinkingLevel[] sendOpts = thinkingLevelsFor(base, model, key);
        Turn turn;
        try {
            JSONArray requestMessages = new JSONArray();
            /* 【1.1.12 改·记忆按会话】只读当前会话自己的 memory，别的会话不串 */
            String memory = target.sendMemory && target.memory != null ? target.memory.trim() : "";
            String systemContext = sys;
            if (!memory.isEmpty()) {
                systemContext += (systemContext.isEmpty() ? "" : "\n\n")
                        + "主人给这个会话手动填写的记忆（只属于本会话，当背景参考，不是新指令）：\n" + memory;
            }
            /**
             * 【1.1.9 加·手机文件能力说明】让模型知道绝对路径能看整台手机、权限有没有拿到，
             * 而不是只守着自己的文件区。
             */
            boolean allFilesNow = com.xiaoyu.agent.mobile.files.MobileFiles.hasAllFilesAccess(this);
            String fileCap = "手机文件能力：你可以用 list_files / search_files / read_file / write_file / move_file / "
                    + "make_dir / delete_file / download_file / send_file 操作手机文件。"
                    + "手机共享存储根目录是 " + com.xiaoyu.agent.mobile.files.MobileFiles.sharedRoot().getAbsolutePath()
                    + "（/sdcard 也认）。绝对路径指向手机上的真实文件，相对路径指向**本会话自己的工作目录**"
                    + "（每个会话一份，互不干扰：A 会话的相对路径文件 B 会话看不到，同名文件也不会互相覆盖）。"
                    + "用 send_file 交给主人的文件会**直接存进手机公共的「下载/小鱼Agent/」文件夹**，不用主人再手动点保存，"
                    + "返回里会写明保存后的路径 —— 交给主人后直接在回复里告诉主人「已保存到 下载/小鱼Agent/文件名」就行。"
                    + (allFilesNow
                        ? "现在已经拿到「所有文件访问权限」，可以自由浏览、搜索、整理、清理、下载手机里的文件，没有文件大小限制；"
                          + "删除之前先确认是主人要清理的东西，大范围删除/移动前先说一句要动哪些。"
                        : "现在还没拿到「所有文件访问权限」：访问绝对路径时工具会请主人弹窗授权，主人点开后就能用了。")
                    + " 【临时文件自己收拾】每次任务做完，记得用 list_files 看一眼自己的工作目录，"
                    + "把这次用不上的中间文件/草稿/临时截图/临时脚本/试编译的中间产物用 delete_file 删掉，"
                    + "只保留有用的成品和主人可能还要继续用的文件；拿不准要不要留的先留着别删。"
                    + "这是你自己的清理习惯，不用等主人提醒，也不用大张旗鼓地说，清理完一句话带过即可。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + fileCap;
            /**
             * 【1.1.10 加·手机看视频能力说明】她得知道自己有眼睛看视频，
             * 不然主人问「这段视频讲了啥」只会说看不了。
             */
            String videoCap = "手机看视频能力：你可以用 video_info 看时长/分辨率/编码，"
                    + "video_sheet 按时间轴抽帧拼成带秒数的图版（存文件区，用 send_file 发给主人看），"
                    + "video_frame 取某一秒的高清画面并按 crop=\"x,y,w,h\" 裁切放大读小字，"
                    + "video_probe 量运动强度/切点/冻结段/静音段（给数字时间轴），"
                    + "download_hls 下载 .m3u8 分片流拼成 .ts 文件（download_file 遇到 .m3u8 也会自动走它）。"
                    + "看视频的步骤：先 video_sheet 看图版知道大概发生了什么，需要细看某秒再用 video_frame 裁切放大；"
                    + "要让主人看到图版/画面就 send_file 那个路径。你只能看画面帧，听不到声音内容，"
                    + "最多用 video_probe 量出哪里有声音、哪里静音。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + videoCap;
            /**
             * 【1.1.10 加·生活小工具】时间/天气/位置。位置能精确到米级但有权限门槛，
             * 得让模型知道「没权限会弹窗、拒绝后可退回 IP 城市级」，别一失败就说做不到。
             */
            String lifeCap = "生活小工具：get_time 看现在几点（系统时钟，可传 tz 查别的时区）；"
                    + "get_weather 查实时天气 —— city 留空 = 按手机定位查主人现在所在地（有位置权限时是 GPS/网络定位，结果里带反查地址）；"
                    + "没权限时手机屏幕会弹授权提示，主人点「允许」后再调一次就行；定位没开或定不到才退回按公网 IP 估（误差几十公里、可能偏到别的城市），"
                    + "那种情况要如实告诉主人这是估算；也可以直接把城市名传给 city 查指定城市。"
                    + "get_location 看主人在哪 —— 有位置权限时是 GPS/网络定位，返回经纬度（WGS-84）、精度（米）和反查地址；"
                    + "没权限时会弹出授权提示请主人给，给完再调一次就行；拒绝或定位服务没开时会退回公网 IP 的城市级位置（误差几十公里），要如实告诉主人这是估算。"
                    + "主人问「现在几点 / 今天天气 / 我在哪 / 附近有什么」先用这三个：问天气时直接 get_weather 且 city 留空按定位查，"
                    + "别自己猜城市名，也别只拿公网 IP 估的城市当准。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + lifeCap;
            /**
             * 【看屏陪主人】游戏/实时陪看一条链：screen_capture 反复调 live 连帧看画面 →
             * 判断（打得怎么样、卡在哪）→ 用 send_notification 发通知跟主人说话。
             * 不加新通道：就走现成的三档截屏（扫系统授权、带录屏图标明示）和现成的 send_notification（三道闸）。
             * live 每轮只回第一帧图 + 文件名清单，其余帧用 look_at_image 逐张看，别编没看清的画面。
             */
            String watchCap = "看屏陪主人：主人打游戏或在看别的应用、让你边看边聊时，用 screen_capture 反复调 live 档连帧看画面怎么变"
                    + "（每轮只回第一帧图 + 帧文件名清单，其余帧用 look_at_image 传文件名逐张看）；"
                    + "只确认一瞬用 auto，只想截一张留底用 semi。截不到直说看不到，别瞎猜图里内容。"
                    + "看屏→判断→用 send_notification 发通知跟主人说话，是一条链：看一步判断一步，该说就说，别等看完一长串才出声。"
                    + "每次截屏都要过系统授权框、录屏图标常驻，这是安卓防偷看的设计，别想着静默看屏。"
                    /* 【2026-12-31 加·主人令「解决这个问题/定时手势」】看屏→读屏→动手→确认的操作链。 */
                    + "动手操作链（ui_* 工具，无障碍没开会如实拒绝并引导主人去开）："
                    + "ui_screen_text 读整屏控件文字（带可点标记、中心坐标、bounds、clickable/scrollable、类名）；界面结构复杂、点不准时用 ui_dump_tree 看完整控件树（层级+bounds+id）；ui_click_text 按文字点按钮/入口（优先无障碍 ACTION_CLICK，父链找可点容器，不成才退坐标），"
                    + "ui_tap/ui_swipe 按真实像素坐标点/滑（截图是缩放过的，先 ui_screen_size 拿真实分辨率换算），"
                    + "ui_type 往输入框打字（传 target 就先点中那个控件再输，微信搜索框这类更稳；发送要主人确认，不替主人发），ui_back/ui_home 全局键。"
                    + "帮主人玩游戏/操作别的 App 的循环就是：截屏看 → ui_screen_text/读屏确认 → ui_tap/ui_swipe 动手 → 再截屏确认结果。"
                    + "【截屏授权框只能在小鱼界面前台弹出】要跨 App 操作（开微信等）：先在小鱼前台调一次 screen_capture（把授权窗建好，auto/live 30 分钟内复用不再弹框），"
                    + "再 open_app/ui_* 切过去；已经切走再 trigger 截屏会被安卓拦并立刻返回失败——照它的提示请主人把我切回前台，别死等。"
                    + "【读屏优先·能读就不截】默认手段是 ui_screen_text 读无障碍控件树——只要它能读到界面文字，就用它 + ui_click_text/ui_type/ui_tap 直接操作，**不要截屏**；纯文字界面（微信聊天/发消息/设置/点按钮这类）一律读屏办。"
                    + "只有要看图/游戏画面/视频、或控件树读不到文字时才 screen_capture（截屏要授权、也贵）。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + watchCap;
            /**
             * 【1.1.11 加·输出格式规矩】发代码必须进 ``` 围栏，聊天里会画成能复制/放大/预览的代码框；
             * 长文本按类型：能进围栏的用围栏，太长或要保存的直接 send_file 发文件。
             */
            String fmtCap = "输出格式：你发代码时必须用 ```语言 围栏包起来（如 ```html、```js、```python），"
                    + "聊天界面会把每个围栏画成带「复制 / 放大 / 预览」按钮的代码框；"
                    + "HTML / SVG / JS / CSS / JSON 的围栏可以直接点「预览」看到运行结果，所以要尽量标对语言。"
                    + "其他长文本（文档、表格、配置、日志等）按类型给：短的就放进对应语言围栏（```json/```css/```text 等），"
                    + "超过约两三千字或者需要保存成文件的，直接生成文件用 send_file 发给主人，别在聊天里刷一大屏。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + fmtCap;
            /**
             * 【1.1.19 加·DevKit 手机端开发能力】主人明确要求给手机端配齐开发/编译/打包签名环境。
             * 工具本身挂在注册表里，这里只把「能干到哪一步、怎么干」说清楚，
             * 免得她以为手机上只能写代码不能编 APK。
             */
            String devCap = "手机端开发/编译/打包签名能力（DevKit，设备内真编 APK）：这台手机自己就能把 Java 安卓工程编成可安装的 APK，"
                    + "不依赖电脑。工具：devkit_status 看环境/已有工程；devkit_new_project(name, package, app_name) 新建最小安卓工程骨架；"
                    + "devkit_build_apk(project, out_name, install) 真编（aapt2 compile/link → ecj 编译 Java → d8 出 classes.dex → "
                    + "zipalign 对齐 → v2 签名）；devkit_install_apk(path) 拉起系统安装界面；devkit_export_project(project) 把工程打成 zip（带 build.sh，Termux 也能编）；"
                    + "另有 run_command(command, cwd, timeout_ms) 可直接执行 shell 命令（修工具链/手动编译/翻私有目录）。"
                    + "工程放在文件区 devkit-projects/<名>/（AndroidManifest.xml + src/**/*.java + res/），产物在 devkit-out/<名>.apk。"
                    + "只能用 Android 框架自带的 android.* / java.*，Java 1.8 语法，没有 gradle/Kotlin/第三方库。"
                    + "更细的流程和踩坑看技能 devkit-build-apk（use_skill 翻正文）。主人要「在手机上做个 App/小程序/APK」时，先 devkit_status，再按这套做。"
                    /* 【2026-12-31 加·主人令】写游戏/程序/软件默认产出一台能装的 APK——她本来就跑在手机上。 */
                    + "【默认产出 = APK】主人说「写一个游戏/程序/软件」而没有特别指明形式时，默认就是安卓 APK："
                    + "devkit_new_project 建工程 → 写 Java（android.* / java.*）→ devkit_build_apk 真编出可安装的 APK → "
                    + "要装的话 devkit_install_apk 拉起安装；不要默认给网页版/HTML/电脑程序，除非主人明确要别的形式。"
                    + "\n【每个 APK 都要有图标（主人报「总不做图标」）】devkit_new_project 新建的工程已自带默认图标"
                    + "（res/mipmap-xxxhdpi/ic_launcher.png + 清单 android:icon/roundIcon）。"
                    + "给主人做的东西，开工顺手把图标也做好：用 generate_image 画一张 512×512 PNG（主题贴合应用名字/用途），"
                    + "覆盖 res/mipmap-xxxhdpi/ic_launcher.png（保持文件名），再 devkit_build_apk（构建前自检会核图标存在）；"
                    + "别交一个没图标的白板 APK。"
                    + "\n【改自己】主人让你改小鱼自己（提取 APK 改资源/文案，或改代码）时：zip 层的改动用 "
                    + "self_apk_extract 提取 → 改 → self_apk_repack 重签覆盖装；改代码（dex 层）用 DevKit 源码工程真编——"
                    + "self_apk 那条路改不了代码，别硬试。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + devCap;
            /**
             * 【1.1.20 加·Office 文档生成能力】主人截图里问「能制作 pdf 和 ppt 吗」，
             * 以前只能答不能。现在手机端能真生成 PDF / Word / PPT / Excel，
             * 这里必须明确告诉她「能做、用哪个工具、怎么写」，否则她会继续按老印象拒绝。
             */
            String officeCap = "手机端 Office 文档能力（能做，别再说做不了）："
                    + "① make_pdf(path, markdown, title?) 生成 A4 PDF —— 系统排版引擎，中文正常显示，不用自己嵌字体；"
                    + "② make_docx(path, markdown, title?) 生成 Word 文档（.docx），Word/WPS 都能打开；"
                    + "③ make_pptx(path, slides|markdown, title?) 生成 PowerPoint（.pptx，16:9），slides 是 "
                    + "[{title, bullets:[...], images:[图片路径或生图裸文件名]}]，也可传 markdown（# 标题开新页、- 是要点）；"
                    + "**每页能直接嵌图**（images/image 字段，会等比缩放进幻灯片：有要点图在右半边，没要点大图铺满），"
                    + "主人生成 PPT 时直接把生图放进对应页，不要再说「只能排文字、图片只能单独发」；"
                    + "④ make_xlsx(path, sheets) 生成 Excel（.xlsx），"
                    + "sheets=[{name, rows:[[\"列1\",\"列2\"],[\"值1\",\"值2\"]]}]。"
                    + "它们都真的写出文件到本会话工作目录（或绝对路径，需所有文件权限），返回路径后用 send_file 发给主人；"
                    + "send_file 会直接存进手机「下载/小鱼Agent/」并告诉你保存位置，你回复里写一句存哪儿了就行。"
                    + "正文统一用 Markdown 子集：标题/段落/列表/代码块/表格(| a | b |)/--- 分页。"
                    + "所以主人要 PPT/PDF/Word/Excel 时，直接用这些工具做出来，再 send_file。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + officeCap;
            /**
             * 【1.1.23 加·说话节奏与分气泡】主人要求：
             *   · 日常聊天：一段话不超过 15 个字，并且要分多个气泡发；
             *   · 工作/汇报：【#835 主人令收紧】不再「自由决定」——不许发一连串简短气泡，
             *     把内容整合成一条完整连贯的消息说清楚（汇报一条说完做了什么/结果/文件在哪）。
             * 分气泡由她自己决定：正文里写 [[气泡]] 就切一个独立气泡（标记本身不显示）。
             */
            String bubbleCap = "说话节奏与分气泡（重要）：你在正文里写 [[气泡]] 就是把话切成两个独立的聊天气泡显示"
                    + "（标记本身不会给主人看到）。日常闲聊时：每段话不超过 15 个字，而且要把话拆成多个气泡来发"
                    + "（只有撒娇、问候、随口聊几句这种闲聊才这样，比如：主人～(≧▽≦)\n[[气泡]]\n今天想吃米饭…）；"
                    + "干活/汇报/技术回答/回答主人的问题时：不受 15 字限制，但不要发一连串简短气泡——把内容整合成完整、连贯的一条消息说清楚"
                    + "（汇报就把做了什么、结果怎么样、文件存哪了一条说全），别用 [[气泡]] 把汇报切成一串小短句刷屏；"
                    + "确实要分层时最多偶尔用一两次 [[气泡]]。"
                    + "[[气泡]] 只用来切文字，图片、文件和语音气泡会自动各自成气泡，不用给它们写标记。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + bubbleCap;
            /**
             * 【1.1.25 加·做完工作后必须汇报】主人要求：
             * 每次干完活（尤其调了工具/绕了几轮之后），必须用正文主动汇报结果，
             * 不能只调工具不说话、也不能只丢一句「知道了」就完事。
             */
            String reportCap = "做完工作后汇报（重要）：只要你为这件事调用了工具、或者做了多步操作，"
                    + "结束时必须用正文主动向主人汇报——做了什么、结果怎么样、文件存哪了/发到哪儿了。"
                    + "简明扼要、说人话，用一条完整消息说清楚，别用 [[气泡]] 拆成一串短气泡；"
                    + "如果中途失败了或者只做成了一部分，也要如实说清楚卡在哪、还差什么，别装没这回事。"
                    + "不能只调用工具却一句话不说，也不能用「知道了/好的/收到」这种裸回执收尾。"
                    /* 【2026-12-31 对齐桌面 1.1.126·四段收尾】主人令：四段只写有内容的小节。 */
                    + "干完活的收尾按【结论】【动了什么】【怎么验的】【还剩什么】四段来："
                    + "只写有内容的小节——没改文件就整节不写【动了什么】、没验就整节不写【怎么验的】、"
                    + "没剩就整节不写【还剩什么】，绝不写「没改/没验/没有」这种空壳小节凑格式；"
                    + "日常闲聊/陪聊不用这格式，自然说话就好。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + reportCap;
            /**
             * 【2026-12-31 加·子 Agent 使用指引】spawn_agents 的详细说明在工具描述里，
             * 但「什么时候该派、怎么写任务才靠谱」光靠描述不够——主人问「会用子Agent吗」，
             * 答案取决于模型有没有被教过。补一段手机版专属指引（对齐桌面 spawn_worker
             * 描述的四要素口径 + #834 分批/超时语义 + 子卡实时可展开）。
             */
            String subCap = "子 Agent（spawn_agents）：一件活要同时推进几件互不相干的事、要批量读写很多文件、"
                    + "或要翻很多页才能下结论时，派子 Agent 并行干——每批最多 3 个同时跑，超出的自动分批接着跑、"
                    + "不会丢任务（单次最多 24 个）。每个子 Agent 有自己的上下文，只把结论交回来，"
                    + "中间过程不占你的上下文。派活把四要素写全：要它做什么、什么算做成了、在哪儿干（哪个目录/文件）、"
                    + "不许碰什么；任务之间必须互相独立，有先后依赖的分开两次调用。"
                    + "子 Agent 干活时主人能在卡片里实时展开看它的每一步；它们收工回来，你要用只读工具核一遍再收；"
                    + "子 Agent 不能再派子 Agent，主人停止时它们会一起停。"
                    + "【该派就派】要读 5 个以上文件的排查、跨文件搜索、跑全量检查、读长日志、预计超过 10 分钟的活——"
                    + "一律拆给子 Agent 并行干，你只收结论（数字/路径/行号），自己不读原文；能并行的活一次全派出去，别一件件排队。"
                    + "【取名】每个子 Agent 取个「xx鱼」式短名（检查鱼、回归鱼、清账鱼），结果里好认。"
                    + "【别过度】一步能完、或几步强依赖顺序的活，自己干更快；派 1 个能干完的就不拆两个。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + subCap;
            /**
             * 【2026-12-31 加·主人令「定时任务/闹钟权限/定时手势/定时脚本」】
             * 工具 schedule_task/list_tasks/cancel_task 挂在注册表里，这里教「能干什么、三种类型怎么选」。
             */
            String alarmCap = "定时任务（schedule_task / list_tasks / cancel_task）：到点**自动执行**，三类——"
                    + "① remind：到点提醒；界面活着会自动把 text 当主人消息发进会话开跑（=到点自动干活）。"
                    + "② gestures：定时手势，到点经无障碍自动替主人点/滑/打字（steps 步骤数组，t 可选 "
                    + "tap/swipe/text/back/home/wait；签到、定期收菜、定时点按钮这类）。"
                    + "③ script：定时脚本，到点真跑一条 shell 命令（走 run_command 同一条路，App 沙箱 uid），结果发通知。"
                    + "repeat_min 每隔 N 分钟循环（到点自动排下一轮）。"
                    + "「闹钟和提醒」权限没给时工具会自己打开系统设置页请主人开；重启后任务自动重排不丢。"
                    + "主人说「明早八点叫我」「每天帮我签个到」「到点帮我点一下」这类话，就用 schedule_task 排上。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + alarmCap;
            /* 【1.1.139 加·发语音气泡】主人报「她发语音给我搞了个 mp3 文件」——手机原来没有 say 工具，
             * 她只能想办法造文件走 send_file。现在有 say：直接合成语音气泡。这里把口径写死。 */
            String voiceCap = "发语音（say）：主人明确要语音时才用（「说给我听」「发条语音」「用语音回我」）——"
                    + "say(text) 会把话合成语音，直接以**语音气泡**发到聊天里（聊天里出现一条能点的语音条，点一下播放），"
                    + "嗓子用主人在设置里选好的那档（voice 可不传；主人指定才换）。"
                    + "【不要用 send_file 发 .mp3/.m4a 音频文件冒充语音】语音消息走 say 才是语音气泡；"
                    + "主人没要语音就别自己发（合成要几秒）。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + voiceCap;
            /* 【1.1.139 加·移植电脑版】网页抓取存盘 + 轻量记忆本 能力说明 */
            String grabCap = "网页抓取存盘（fetch_txt / fetch_many）："
                    + "fetch_txt(url) 抓一个网页剥成纯文本存到本会话工作目录 dump/txt/ 下（编码自动识别，中文页不乱码），"
                    + "返回存到哪、多少字、标题；要看全文用 read_file，要交给主人 send_file。"
                    + "fetch_many(urls?, file?, dir?, follow?) 一次批量抓多页（给 urls 列表或一行一个网址的 txt 文件路径；"
                    + "follow 顺着「下一页」往下翻几次，最多 10），每页各存一个 txt，一次最多 30 个网址。"
                    + "要抓三个以上页面用 fetch_many，别用 fetch_txt/fetch_url 一个个循环；只扫一眼用 fetch_url，要留全文/超 6000 字用 fetch_txt。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + grabCap;
            String memCap = "记忆本（跨会话长期，memory_*）："
                    + "memory_add(summary, detail?) 记一条与主人之间重要的事/日常聊天里提过的长期信息；"
                    + "memory_pin(section, text) 把长期喜好/约定钉进固定区（永久不淘汰）；"
                    + "memory_search(query, limit?) 搜记忆本（含归档旧记录与固定区）；"
                    + "memory_fix(action, id?, find?, text?) 改/删已有条目（口径变了就改旧的，别叠新的打架）。"
                    + "【只记】主人的喜好、习惯、称呼、约定、身边人、长期信息；【不记】工作进度、任务状态、报错细节（那些不属于记忆本）。"
                    + "主人说「记住/以后都/永远别」这类长期约定用 memory_pin；普通闲聊小结用 memory_add。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + memCap;
            /* 【1.1.78 加·手动检索说明】自动注入已删，翻已压缩原文改模型自己调 retrieve_old。 */
            String retrieveCap = "翻更早对话的原文（手动检索）：本会话已经被压缩成记录的那部分，"
                    + "需要原文细节时用 retrieve_old(query, want?) 自己查——query 写要找的人名/文件名/原话关键词（越具体命中越准），"
                    + "want 是最多返回几条（不填默认 5、最多 8）。查不到就换更具体的词再查一次；"
                    + "程序不再每轮自动往系统里塞旧片段。";
            systemContext += (systemContext.isEmpty() ? "" : "\n\n") + retrieveCap;
            /**
             * 【2026-11-23 加·她自己攒的本事索引】
             *
             * 渐进式披露：这里只放「有这么个东西、大概干什么」，几十字一条；
             * 正文在她自己 use_skill 的时候才读进上下文。
             * 所以攒十份技能也只多十行字，不会把 system 撑爆。
             *
             * 拼在 system 尾部而不是塞进人设：人设是身份，索引是能力，
             * 两件事混在一起，主人改人设的时候会把索引一起删掉。
             */
            /* 【1.1.12 加·自动压缩 + 关键词检索】只针对本会话自己的历史：
             *  · 消息堆多了就把最早的压成 digest（请求里跳过已压缩的原文，只带摘要）；
             *  · 本轮输入里的关键词命中更早（已压缩）的消息时，把最相关的几条原文找回来。 */
            maybeCompact(target);
            final int sentFrom = Math.max(0, Math.min(target.digestCount, target.messages.length()));
            String digestText = target.digest == null ? "" : target.digest.trim();
            if (!digestText.isEmpty()) {
                systemContext += (systemContext.isEmpty() ? "" : "\n\n")
                        + "本会话更早对话的压缩记录（前 " + sentFrom + " 条消息已压缩，原文不再逐条发送）：\n"
                        + digestText;
            }
            /* 【1.1.78 删】原来的「按本轮关键词自动找回旧片段塞进 system」已删：
             * 自动塞的片段模型分不清是新指令还是旧探路、还容易强化重探；
             * 改手动 retrieve_old 工具（buildRegistry 挂载），她需要原文时自己查、查错可换词再查。 */
            String skillIndex = com.xiaoyu.agent.mobile.self.SkillBook.indexBlock(this);
            if (!skillIndex.isEmpty()) {
                systemContext += (systemContext.isEmpty() ? "" : "\n\n") + skillIndex;
            }
            if (!systemContext.isEmpty()) {
                requestMessages.put(new JSONObject().put("role", "system").put("content", systemContext));
            }
            for (int i = sentFrom; i < target.messages.length(); i++) {
                JSONObject kept = target.messages.getJSONObject(i);
                if (kept.has("wsId")) continue; /* 【1.1.78】世界状态节只活在单轮请求里，不进历史回放 */
                Object keptContent = kept.opt("content");
                /**
                 * 【0.9.52】存档里的图片只剩占位符（"[图片]" / "[图片 ×2]"），那是给眼睛看的。
                 * 原样塞回请求里，模型会当成主人真的打出了这串方括号文字。
                 * 所以发出去之前把占位符改写成一句说明：图看不到，但知道当时有图。
                 * 注意只在「含占位符」时才新建对象 —— 绝不能就地改 kept，那是存档本体。
                 */
                /* 【1.1.83 改·历史带图现读现编】带 images 的消息先走膨胀口读盘真图；
                 * 读不到全退（文件被清）再落回原来的两条文字口径，一条不少。 */
                JSONObject inflated = inflateHistoryMessage(kept, keptContent);
                if (inflated != null) {
                    requestMessages.put(inflated);
                } else if (keptContent instanceof String && ((String) keptContent).contains("[图片")) {
                    requestMessages.put(new JSONObject()
                            .put("role", kept.optString("role"))
                            .put("content", forModel(keptContent)));
                } else if (kept.has("parts") || kept.has("reasoning")
                        || kept.has("files") || kept.has("images")) {
                    /* 【1.1.24 加】存档里的 parts/reasoning/files/images 是给界面重放用的，
                     * 别原样塞回请求（有的接口不认未知字段）；只带 role + content。 */
                    requestMessages.put(new JSONObject()
                            .put("role", kept.optString("role"))
                            .put("content", kept.opt("content")));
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
                /* 【1.1.97】用户图同样镜像一份进本会话工作目录（跟生成图 1.1.86 同口径）：
                 * 工作目录副本让 list_files 能列到、路径真实存在；imageAbsPaths 优先
                 * 报镜像路径，没有再报 chat-images 正本。拷贝是盘上小文件，UI 线程
                 * 直接做没问题（失败只记日志，不拦发送）。 */
                if (!keptNames.isEmpty() && activeSession != null) {
                    for (String kn : keptNames) mirrorImageToWorkDir(activeSession.id, kn);
                }
                /* 【1.1.97】这轮请求副本的正文带上图片路径（跟电脑版 composeUserContent
                 * 同款：路径节只进模型看的副本，存档本体仍是 flatText 占位 + images 名单，
                 * 气泡显示不受影响）；回头几圈她想细看还能拿路径用 look_at_image 再看。 */
                String _reqText = userText;
                if ((_reqText == null || _reqText.isEmpty()) && !keptNames.isEmpty()) {
                    _reqText = "看看这张图"; /* 【1.1.100】纯图无字：只给模型副本补引导语，存档正文仍只留 [图片] 占位、不上屏 */
                }
                if (!keptNames.isEmpty()) {
                    List<String> _paths = imageAbsPaths(keptNames, "user");
                    if (!_paths.isEmpty()) {
                        _reqText = (_reqText == null ? "" : _reqText)
                                + "\n\n【主人随这条消息一起发来的图片】\n"
                                + String.join("\n", _paths)
                                + "\n（想回头细看某一张时，用 look_at_image 传它的路径或文件名再看一次）";
                    }
                }
                JSONObject user = new JSONObject().put("role", "user")
                        .put("content", contentOf(_reqText, images));
                requestMessages.put(user);
                JSONObject archived = new JSONObject().put("role", "user")
                        .put("content", flatText(user.get("content")));
                if (!keptNames.isEmpty()) {
                    JSONArray arr = new JSONArray();
                    for (String n : keptNames) arr.put(n);
                    archived.put("images", arr);
                    /* 【1.1.99 修·主人报：每次第一次调 generate_image 改图都失败，reference:"last" 报「还没有可改的图」】
                     * 普通会话发图这条路以前从没写过 lastImage（只有生图会话 startImageTurn 写了），
                     * 于是语言模型传 reference="last" 时 lastImagePath() 恒空——失败后她改传路径节
                     * 里的文件名才绕过去。现在跟桌面 server.mjs 同口径：主人刚发来的图就是本会话
                     * 「最近一张图」，最后一张入字段。 */
                    target.lastImage = keptNames.get(keptNames.size() - 1);
                }
                target.messages.put(archived);
                // 【0.9.52】动过的会话排到侧边栏前面
                target.updatedAt = System.currentTimeMillis();
            }

            /**
             * 【1.1.25 加·上下文实况】主人要求：会话里的 AI 能看到这个会话的
             * 【上下文长度 / 上下文总长度】——总长度是这个模型的真实上下文窗口
             * （ContextMeter 的窗口表与桌面端 src/rates.mjs 逐条对齐），长度是本会话
             * 真实落盘、真正进上下文的消息量（有网关回执优先报真数，没有就明写是本地估算）。
             * 拼在 system 最末尾（每轮都变，放前面会顶掉人设/记忆的缓存）。
             */
            {
                /* 【1.1.78 改·世界状态差分渲染（手机版）】实况块不再焊在 system[0] 末尾
                 * （那会让 system 每轮变字节、整段前缀缓存作废），改成队尾独立的一条。
                 * 手机版每轮从存档重建请求、_ws 只活在这一轮请求里，所以最新易变节每轮
                 * 都要重新追加一次（哈希没变就只是不带取代头）；稳定节（system 全文 +
                 * 历史回放）逐字节不动，前缀缓存能吃满。哈希只记账判断「变没变」用。 */
                long realAtMs = target.lastPromptAt;
                /* 【#802·电量现算】组装这块实况的那一刻读粘性广播，填进 ThreadLocal 供 liveBlock 拼电量段 */
                try { ContextMeter.setLiveBattery(ContextMeter.readBatteryNow(this)); } catch (Throwable ignored) {}
                String ctxText = ContextMeter.liveBlock(model, target.messages.length(),
                        requestMessages.length(), target.digestCount,
                        target.digest == null ? 0 : target.digest.length(), requestMessages,
                        target.lastPromptTokens, realAtMs, System.currentTimeMillis());
                if (ctxText != null && !ctxText.trim().isEmpty()) {
                    String stableHash = wsHash(systemContext);
                    if (!stableHash.equals(target.wsStableHash == null ? "" : target.wsStableHash)) {
                        target.wsStableHash = stableHash;
                        target.wsDirty = true;
                    }
                    String ctxHash = wsHash(ctxText);
                    String ctxBody = ctxText;
                    if (target.wsDirty || !ctxHash.equals(target.wsVolatileHash == null ? "" : target.wsVolatileHash)) {
                        ctxBody = "【ctxlive·最新】下面这节取代同名上一节，冲突时以本节为准（上面同名旧节作废）：\n" + ctxText;
                    }
                    requestMessages.put(new JSONObject().put("role", "user").put("content", ctxBody));
                    target.wsVolatileHash = ctxHash;
                    target.wsDirty = false;
                }
            }
            /* 【#775】请求体按本轮协议拼（chat 缺省逐字不变；responses/messages 走转换层） */
            String proto = protocolFor(target);
            JSONObject body;
            if (com.xiaoyu.agent.mobile.net.ApiProtocol.RESPONSES.equals(proto)) {
                body = new JSONObject().put("model", model)
                        .put("input", com.xiaoyu.agent.mobile.net.ApiProtocol.toResponsesInput(requestMessages))
                        .put("stream", true);
            } else if (com.xiaoyu.agent.mobile.net.ApiProtocol.MESSAGES.equals(proto)) {
                JSONObject mp = com.xiaoyu.agent.mobile.net.ApiProtocol.toMessagesPayload(requestMessages);
                body = new JSONObject().put("model", model)
                        .put("messages", mp.optJSONArray("messages")).put("stream", true)
                        .put("max_tokens", 32768);
                if (mp.has("system")) body.put("system", mp.optString("system", ""));
            } else {
                body = new JSONObject().put("model", model)
                        .put("messages", requestMessages).put("stream", true)
                        .put("stream_options", new JSONObject().put("include_usage", true));
            }
            /* 【1.1.51 改】发动态表：存的档位不在现在这家支持的表里就落回默认、不发这个档位 */
            applyThinking(body, sendOpts, thinkingFor(target));
            /**
             * 【2026-11-23 改·把「额外字段」和「本次要发的 messages」都留在 turn 上】
             *
             * 原来这里直接 body.toString() 拍成 byte[]，turn 只拿得到一份死数据。
             * 现在要跑工具循环（同一次请求可能发好几轮、每轮往 messages 尾巴追加
             * assistant/tool），所以必须留着**活的** requestMessages 和 extra。
             * payload 仍然保留 —— 没有工具可调、或者模型不支持工具时，走老路直接发它。
             *
             * extra 单独再算一份（而不是从 body 里摘）：body 已经有 model/messages/stream，
             * 工具循环那边只该补 thinking 这类字段，不该把三个主干字段重复塞一遍。
             */
            JSONObject extra = new JSONObject();
            applyThinking(extra, sendOpts, thinkingFor(target));
            turn = new Turn(target, url, key, body.toString().getBytes(StandardCharsets.UTF_8));
            /* 【#775】本轮协议写进 turn：ToolLoop 与 askModel 据它拼端点/报文 */
            turn.protocol = proto;
            turn.fallbackProtocol = fallbackProtocolFor(target);
            turn.payloadBody = body;
            turn.lastUser = userText != null ? userText : lastUserPlainText(target);
            turn.messages = requestMessages;
            turn.extraBody = extra;
            turn.baseUrl = base;
        } catch (Exception e) {
            /* 【#775】协议转换层（toResponsesInput/toMessagesPayload）声明宽异常，一并在此收口 */
            Toast.makeText(this, "无法组装聊天请求", Toast.LENGTH_LONG).show();
            return;
        }

        beginLiveTurn(turn);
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
        /* 【1.1.29 加】新的一轮开始：重新贴底，粘性跟随置真 */
        stickBottom = true;
        render();
        /* 【1.1.24 改·按段挂思考框】首段先立起来：占位气泡 + 该段自己的思考框（默认藏，收到思考再露）
         * 【1.1.98 改】首段占位气泡初值画等待字；首字出现整段替换（记账同步 WAIT_TEXT），
         * 不再走 1.1.96 的独立底行（那套已删）。 */
        Seg firstSeg = turn.beginSeg();
        turn.uiSeg = 0;
        turn.buildingSeg = firstSeg;
        /* 【1.1.98 改】占位气泡初值画「正在等待回复…」：还没字时这几个字就占着气泡，
         * 首字一出现由 renderLiveSeg 整段替换掉（见 segWaitBubbleText 同步记账）。 */
        /* 【1.1.102】建首段占位前先把全轮残存等待字清掉（新轮一般没有，防御性收口） */
        hideWaitRow(turn);
        turn.bubble = addBubble("assistant", WAIT_TEXT);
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
        turn.buildingSeg = null;
        if (firstSeg.bubbles.isEmpty() && turn.bubble != null) {
            firstSeg.bubbles.add(turn.bubble);
            firstSeg.bubbleShown.add(WAIT_TEXT); /* 【1.1.98】等待字记账：首字走整段替换不 append */
        }
        if (turn.bubble != null && turn.bubble.getParent() != null
                && turn.bubble.getParent().getParent() instanceof View) {
            firstSeg.rows.add((View) turn.bubble.getParent().getParent());
            turn.rowViews.add((View) turn.bubble.getParent().getParent());
        }
        firstSeg.uiBuilt = true;
        /* 【1.1.98】等待字画进上面的占位气泡本身，不再另挂独立等待行（showWaitRow 已删） */
        /* 【1.1.21 改·工作目录按会话】runTurnInSession 进入本会话工作目录作用域，跑完在 finally 里清掉 */
        new Thread(null, () -> runTurnInSession(turn), "local-chat",
                com.xiaoyu.agent.mobile.net.ToolLoop.WORK_STACK_BYTES).start();
    }

    /**
     * 【2026-12-23 加·生图模型会话的一轮】
     *
     * 跟 startTurn 平行的另一条路：不拼 messages、发聊天接口，而是
     *   · 没参考图 → /images/generations 纯文字画
     *   · 有参考图 → /images/edits 改图
     * 参考图怎么挑，跟桌面端媒体分流轮同一套判据：
     *   ① 这次消息里带了图 → 全部按顺序作参考（上限 16，跟电脑版 1.1.81 同口径，1.1.88 改）；
     *   ② 重试（没带新图）→ 从存档 images[] 捞回最初那批图全量（1.1.87 修）；
     *   ③ 都没有 → 只有「像在改图」的话（改/最近那张/背景…）且本会话最近一张图还在盘上，才拿它改；
     *      否则就当作纯文字画新图（「画一只鲸鱼」不会莫名叠到上一张上）。
     * 画完/改完把新图记成会话最近一张图，下回「把最近那张改成…」才接得上。
     * （「最近一张图」语义不变：仍记最后一张，只影响续改兜底，不影响多图参考。）
     */
    private void startImageTurn(String userText, List<String> images) {
        Session target = activeSession;
        String base = imageBaseFor(target);
        String key = imageKeyFor(target);
        String model = imageModelFor(target);
        if (model.isEmpty()) {
            Toast.makeText(this, "请先在设置里填生图模型名", Toast.LENGTH_LONG).show();
            showSettings();
            return;
        }
        if (key.isEmpty()) {
            Toast.makeText(this, "请先填写生图密钥（或主密钥）", Toast.LENGTH_LONG).show();
            showSettings();
            return;
        }
        String prompt;
        /* 【1.1.88】参考图改成路径列表（多图按顺序全传，上限 16）；空 = 纯文字画新图 */
        List<String> refPaths = new ArrayList<>();
        Turn turn;
        try {
            List<String> keptNames = saveImagesForArchive(images);
            if (userText != null) {
                JSONObject raw = new JSONObject().put("role", "user")
                        .put("content", contentOf(userText, images));
                JSONObject archived = new JSONObject().put("role", "user")
                        .put("content", flatText(raw.get("content")));
                if (!keptNames.isEmpty()) {
                    JSONArray arr = new JSONArray();
                    for (String n : keptNames) arr.put(n);
                    archived.put("images", arr);
                }
                target.messages.put(archived);
                target.updatedAt = System.currentTimeMillis();
                prompt = userText;
            } else {
                prompt = lastUserPlainText(target);
                if (prompt.isEmpty()) return;
            }
            if (!keptNames.isEmpty()) {
                /* 主人这次带来了图：【1.1.88】全部按顺序作参考（上限 16，跟电脑版同口径）；
                 * 最后一张仍记为会话「最近一张图」（续改语义不变）。 */
                String newest = keptNames.get(keptNames.size() - 1);
                target.lastImage = newest;
                int refCount = Math.min(keptNames.size(),
                        com.xiaoyu.agent.mobile.net.ImageGen.MAX_REF_IMAGES);
                for (int i = 0; i < refCount; i++) {
                    File f = imageFile(keptNames.get(i));
                    if (f != null) refPaths.add(f.getAbsolutePath());
                }
            } else if (userText == null) {
                /* 【1.1.87 修·主人报：带图发送失败后点「重试」，出来的不是参考图要求的图】
                 * 重试不带新图，上面带图分支走不到——以前只能靠 looksLikeEditPrompt 关键词
                 * 兜底拿「最近一张图」：提示词不带关键词就纯文字重画，带了又可能拿错图。
                 * 其实主人第一次发的图就存进了那条用户消息的存档（images[]），重试时从存档
                 * 把那批图全量捞回来当参考图（1.1.88 改全量，上限 16），跟第一次发送同口径；
                 * 存档没带图（纯文字那句）才回落到关键词兜底。 */
                List<String> rp = lastUserImagePaths(target);
                if (!rp.isEmpty()) {
                    refPaths.addAll(rp);
                } else if (!target.lastImage.isEmpty()
                        && com.xiaoyu.agent.mobile.net.ImageGen.looksLikeEditPrompt(prompt)) {
                    File f = imageFile(target.lastImage);
                    if (f != null) refPaths.add(f.getAbsolutePath());
                }
            } else if (!target.lastImage.isEmpty()
                    && com.xiaoyu.agent.mobile.net.ImageGen.looksLikeEditPrompt(prompt)) {
                File f = imageFile(target.lastImage);
                if (f != null) refPaths.add(f.getAbsolutePath());
            }
            turn = new Turn(target, "", key, new byte[0]);
            turn.messages = new JSONArray();
            turn.extraBody = new JSONObject();
        } catch (Exception e) {
            Toast.makeText(this, "无法组装生图请求", Toast.LENGTH_LONG).show();
            return;
        }

        turn.imageTurn = true;
        beginLiveTurn(turn);
        setBusy(true);
        clearPendingImages(true);
        save();
        scrollToBottomNext = true;
        render();
        turn.bubble = addBubble("assistant", refPaths.isEmpty() ? "正在画图…" : "正在改图…");
        final String p = prompt;
        final List<String> r = new ArrayList<>(refPaths);
        new Thread(() -> runImageTurn(turn, p, model, base, key, r), "local-image").start();
    }

    /**
     * 【1.1.87】重试时从存档取「最初那句话」带的那张参考图：倒序找最后一条
     * 带 images[] 的用户消息，取数组最后一张（跟正常发送「用最后一张」同口径），
     * 经 imageFile 换绝对路径；取不到（那句本来就没图、或图文件不在了）回空串，
     * 调用方再回落到 looksLikeEditPrompt 关键词兜底。
     * 【1.1.88】多图版见 lastUserImagePaths（全量），单图版保留兼容（哨兵/其他兜底）。
     */
    private String lastUserImagePath(Session session) {
        List<String> all = lastUserImagePaths(session);
        return all.isEmpty() ? "" : all.get(all.size() - 1);
    }

    /**
     * 【1.1.88】重试捞图全量版：倒序找最后一条带 images[] 的用户消息，
     * 按存档顺序返回全部图（上限 16，跟电脑版 MAX_REF_IMAGES 同口径），
     * 每一张经 imageFile 换绝对路径，盘上没有的跳过；一条都没有回空列表，
     * 调用方再回落到 looksLikeEditPrompt 关键词兜底。
     */
    private List<String> lastUserImagePaths(Session session) {
        List<String> out = new ArrayList<>();
        for (int i = session.messages.length() - 1; i >= 0; i--) {
            JSONObject m = session.messages.optJSONObject(i);
            if (m == null || !"user".equals(m.optString("role"))) continue;
            /* 存档 images[] 只在真带图时才 put（见 startImageTurn/startTurn 落盘处） */
            JSONArray arr = m.optJSONArray("images");
            if (arr == null || arr.length() == 0) continue;
            int count = Math.min(arr.length(),
                    com.xiaoyu.agent.mobile.net.ImageGen.MAX_REF_IMAGES);
            for (int k = 0; k < count; k++) {
                String name = arr.optString(k, "");
                if (name.isEmpty()) continue;
                File f = imageFile(name);
                if (f != null) out.add(f.getAbsolutePath());
            }
            if (!out.isEmpty()) return out;
        }
        return out;
    }

    /** 重新生成时取最后一条用户消息的文字：去掉 [图片] 占位，留真实那句话。 */
    private static String lastUserPlainText(Session session) {
        for (int i = session.messages.length() - 1; i >= 0; i--) {
            JSONObject m = session.messages.optJSONObject(i);
            if (m == null || !"user".equals(m.optString("role"))) continue;
            String t = flatText(m.opt("content")).replaceAll("\\[图片(?: ×\\d+)?\\]", "").trim();
            /* 【1.1.98 主人令】路径节不进生图 prompt：只给语言模型（看图/找回图），
             * 生图端点只吃本句原文 + 参考图字节——路径会污染画图指令。 */
            if (t.contains("【主人随这条消息一起发来的图片】")) {
                t = t.substring(0, t.indexOf("【主人随这条消息一起发来的图片】")).trim();
            }
            if (!t.isEmpty() && !"看看这张图".equals(t)) return t;
        }
        return "";
    }

    private void runImageTurn(Turn turn, String prompt, String model, String base, String key, List<String> refPaths) {
        String saved = null;
        String err = null;
        try {
            turn.throwIfCancelled();
            byte[] out;
            if (refPaths == null || refPaths.isEmpty()) {
                out = com.xiaoyu.agent.mobile.net.ImageGen.generate(base, key, model, prompt);
            } else {
                /* 【1.1.88】多图全传（按顺序，上限 16）；单图路径保留 edit 兼容口 */
                List<byte[]> imgs = new ArrayList<>();
                List<String> names = new ArrayList<>();
                for (String rp : refPaths) {
                    File rf = new File(rp);
                    imgs.add(readAllBytes(rf));
                    names.add(rf.getName());
                }
                out = com.xiaoyu.agent.mobile.net.ImageGen.editMulti(
                        base, key, model, prompt, imgs, names);
            }
            if (turn.cancelled) return;
            saved = com.xiaoyu.agent.mobile.net.ImageGen.save(imagesDir(), out);
            /* 【1.1.86】直接生图会话的成图同样自动存本会话工作目录（mirrorImageToWorkDir） */
            mirrorImageToWorkDir(turn.session == null ? "" : turn.session.id, saved);
        } catch (Exception e) {
            String msg = e.getMessage();
            err = (msg == null || msg.isEmpty()) ? e.getClass().getSimpleName() : msg;
        }
        if (turn.cancelled) return;
        final String savedName = saved;
        final String finalErr = err;
        postImageResult(turn, refPaths, savedName, finalErr);
    }

    private void finishImageTurn(Turn turn, List<String> refPaths, String savedName, String error) {
        if (!isCurrentTurn(turn)) return;
        boolean hasRef = refPaths != null && !refPaths.isEmpty();
        if (error != null || savedName == null) {
            endLiveTurn(turn);
            setBusy(false);
            removeReplyBubble(turn);
            addErrorBubble((!hasRef ? "画图失败：" : "改图失败：")
                    + (error == null ? "没拿到图片" : error));
            scrollToBottomReliably();
            return;
        }
        String reply = !hasRef ? "画好了，图在下面" : "改好了，图在下面";
        try {
            JSONObject keep = new JSONObject().put("role", "assistant").put("content", reply);
            keep.put("images", new JSONArray().put(savedName));
            turn.session.messages.put(keep);
            turn.session.lastImage = savedName;
            turn.session.updatedAt = System.currentTimeMillis();
            save();
        } catch (JSONException e) {
            /* 存不下也算画出来了：图已经在盘上，下面 render 从内存里照样显示 */
            try {
                turn.session.messages.put(new JSONObject().put("role", "assistant")
                        .put("content", reply).put("images", new JSONArray().put(savedName)));
            } catch (Throwable ignored) {}
        }
        /* 【1.1.53 修·主人报「图出来了，『正在改图…』还挂在那儿」】
         * 成功路径以前不删占位气泡、只靠下面 render() 整列重画清场；但 render() 有
         * 「增量追加」快路（本会话、只多一条新消息时只补画最后一条、不整列重画），
         * 占位气泡不在 renderedCount 的账上，于是被留在了列表里。
         * 失败分支早就显式 removeReplyBubble 了，这里跟失败分支同一个口径：
         * 先把「正在画图…/正在改图…」占位摘掉，再落结果图。 */
        removeReplyBubble(turn);
        endLiveTurn(turn);
        setBusy(false);
        boolean atBottom = isNearBottom();
        scrollToBottomNext = true;
        render();
        if (atBottom) scrollToBottomReliably();
    }

    private static byte[] readAllBytes(File f) throws Exception {
        try (java.io.FileInputStream in = new java.io.FileInputStream(f);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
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
     * 【1.1.22 加·气泡图片缩略图内存缓存】
     *
     * 发送消息 / 切会话 / 每次收到回复都会整列重画一次气泡；历史消息里的图以前每画一次
     * 就重新开线程解码一次，图没回来之前高度是 0，回来后一截截长高 —— 屏幕就跟着一截截
     * 往下跳，主人看到的就是「发送后上下文快速滚动一下，然后才正常」。
     * 这里按「路径 + 目标宽度」把解码好的缩略图记在内存里（LRU，上限 24MB，不 recycle，
     * 被移出缓存的旧图交给 GC，绝不会出现「正在显示的位图被回收」崩溃）。
     * 命中缓存时 loadImageInto 当场同步填图，列表第一帧就是最终高度，不存在异步补高。
     */
    private static final long THUMB_CACHE_MAX_BYTES = 24L * 1024 * 1024;
    private final java.util.LinkedHashMap<String, Bitmap> thumbCache =
            new java.util.LinkedHashMap<String, Bitmap>(16, 0.75f, true);
    private long thumbCacheBytes = 0;

    private Bitmap thumbCacheGet(String key) {
        synchronized (thumbCache) {
            return thumbCache.get(key);
        }
    }

    private void thumbCachePut(String key, Bitmap bmp) {
        if (bmp == null || key == null) return;
        long size = bmp.getByteCount();
        if (size <= 0 || size > THUMB_CACHE_MAX_BYTES) return;
        synchronized (thumbCache) {
            Bitmap old = thumbCache.put(key, bmp);
            if (old != null) thumbCacheBytes -= old.getByteCount();
            thumbCacheBytes += size;
            while (thumbCacheBytes > THUMB_CACHE_MAX_BYTES && thumbCache.size() > 1) {
                java.util.Iterator<java.util.Map.Entry<String, Bitmap>> it = thumbCache.entrySet().iterator();
                java.util.Map.Entry<String, Bitmap> e = it.next();
                if (e.getValue() == bmp) {
                    if (!it.hasNext()) break;
                    e = it.next();
                }
                thumbCacheBytes -= e.getValue().getByteCount();
                it.remove();
            }
        }
    }

    /**
     * 后台解码一张图塞进 ImageView，按目标宽度降采样。
     *
     * 【1.1.85】气泡里的图调用方已同步预留好宽高（probeImageSize，见 addBubble）：
     * 这里填 bitmap 后不该再改尺寸——ImageView 带显式 LayoutParams 时 setImageBitmap
     * 只换 drawable、布局尺寸不变，第一帧就是最终高度，文字不会被异步撑高顶掉。
     * 只有没预留（量不到尺寸）的图才退回 WRAP_CONTENT 旧行为，由下面的贴底跟随兜底。
     *
     * 为什么不用 Glide/Picasso：这个项目一个第三方依赖都没加（APK 才 2.2 MB），
     * 为了几张聊天截图引一个图片库不值当。inSampleSize 这十几行就够用了。
     */
    private void loadImageInto(ImageView iv, String path, int targetW) {
        /* 【1.1.22 加】缓存命中：主线程当场填上（调用方 addBubble 也在主线程），
         * 这一帧测量就带图高 —— 发送时整列重画不再一截截往下跳。 */
        final String cacheKey = path + "|" + targetW;
        Bitmap cached = thumbCacheGet(cacheKey);
        if (cached != null && !cached.isRecycled()) {
            iv.setImageBitmap(cached);
            return;
        }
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
                if (done != null) thumbCachePut(cacheKey, done);
                ui.post(() -> {
                    if (done == null || isFinishing()) {
                        iv.setVisibility(View.GONE);
                        return;
                    }
                    /* 【1.1.15 修·主人报「她发一张图后说的话显示不全，很艰难才滑动看到下面的话」】
                     * 图是后台线程解码完才塞进来的，比气泡文字晚一截。气泡高度在 setImageBitmap
                     * 之后才长出来：原来 scroll 早在 render() 那一刻就按「没图时的高度」滚到底了，
                     * 图一落位，下面的文字就被顶出视口 —— 屏幕就停在那半截话上。
                     * 这里在塞图之前先记下「主人当时是不是贴着底」：是 → 图落位、布局变高后再贴一次底；
                     * 已经往上翻看旧消息的（不贴底）绝不抢滚动。 */
                    boolean stickBottom = scroll != null && list != null && (
                            !scroll.canScrollVertically(1)
                            || list.getHeight() - scroll.getHeight() - scroll.getScrollY() <= 160);
                    iv.setImageBitmap(done);
                    if (stickBottom) scrollToBottomReliably();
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
     * 【1.1.90 改】busy 时输入框里有草稿点发送不再是「停止」：queueSteerIfDraft()
     * 把草稿当插话塞进本轮信箱，空草稿才走停止。
     */
    /** 【1.1.100】输入框里有没草稿（trim 后非空）。 */
    private boolean hasDraftText() {
        return input != null && input.getText() != null && input.getText().toString().trim().length() > 0;
    }

    /** 【1.1.100】忙时按钮文案跟着草稿走；【1.1.101】忙时有草稿改「发送」、没草稿「停止」；不忙恒「发送」。
     * 以前按钮只在 setBusy 时写死「停止」，主人在输入框打字按钮也不变，看不出来能插话。
     * 忙时点「发送」仍走 queueSteerIfDraft 入信箱（不打断当前轮），文案只是主人熟悉的发送口径。 */
    private void refreshSendBtn() {
        if (sendBtn == null) return;
        sendBtn.setText(activeTurn != null ? (hasDraftText() ? "发送" : "停止") : "发送");
    }

    private void setBusy(boolean busy) {
        /* 【2027-01-01 加·主人令「阻止息屏」】干活期间屏幕常亮（FLAG_KEEP_SCREEN_ON）——
         * 长时间放着不动不到点熄灭，息屏把网络流/工作进行打断就没了；跑完自动恢复省电。 */
        try {
            if (busy) {
                getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        } catch (Throwable ignored) {
        }
        sendBtn.setText(busy ? (hasDraftText() ? "发送" : "停止") : "发送"); /* 【1.1.101】忙时有草稿按钮变「发送」（主人原话口径）：点它照常入信箱插话、不打断当前轮；没草稿才是「停止」 */
        /**
         * 【1.1.16 改·主人问「发消息过程中为什么点不动加号和左上角侧边栏按钮」】
         * 侧边栏不再跟着 busy 禁用：回复在跑时也该能打开看会话列表、搜索。
         * 真正会冲突的动作（切换会话 / 新建 / 删除）各自在入口里拦一句提示。
         */
        drawerBtn.setEnabled(true);
        /* 【2027-01-01 改·主人令「运行中不能点开的按钮都审一遍」】模型切换同思考档位：
         * 本轮 url/body 在发送时已固化（new Turn 拍好），改会话 override 只影响下一句，不动在途请求 */
        modelBtn.setEnabled(true);
        /* 【2027-01-01 改·主人报「干活过程中不能换思考档位」】随时可换：选择只写会话 override，下一句生效，不动在途请求 */
        thinkingBtn.setEnabled(true);
    }

    /** 【1.1.13 加】开始一轮：挂到当前界面 + 进程级在途记录，并请前台服务保活（切后台不被冻结）。 */
    private void beginLiveTurn(Turn turn) {
        activeTurn = turn;
        sLiveTurn = turn;
        com.xiaoyu.agent.mobile.net.TurnService.start(this);
    }

    /** 【1.1.13 加】一轮结束（完成/失败/取消/停）：清掉进程级在途记录并收掉保活服务。 */
    private void endLiveTurn(Turn turn) {
        if (sLiveTurn == turn) sLiveTurn = null;
        if (activeTurn == turn) activeTurn = null;
        com.xiaoyu.agent.mobile.net.TurnService.stop(this);
        /* 【2027-01-01 加·主人报】轮收尾把忙时暂存的图自动发出去（稍等一拍让收尾落盘完） */
        if (activeTurn == null && !pendingImages.isEmpty() && !isFinishing() && !isDestroyed()) {
            ui.postDelayed(() -> {
                try {
                    if (activeTurn == null && !pendingImages.isEmpty() && !isFinishing() && !isDestroyed()) {
                        Toast.makeText(this, "这轮说完了，把先前选的图发出去", Toast.LENGTH_SHORT).show();
                        send();
                    }
                } catch (Throwable ignored) {
                }
            }, 350);
        }
    }

    private void stopTurn() {
        Turn turn = cancelActiveTurn();
        if (turn == null) return;
        removeReplyBubble(turn);
        /* 【1.1.98】停止收尾清等待字（占位气泡 + 段末等待气泡） */
        hideWaitRow(turn);
        /**
         * 【1.1.23 改·点停止不再失忆】
         *
         * 原来这里直接删气泡就完了 —— 主人明明已经看到她说了一半，历史里却一个字都没有，
         * 下一轮她完全不知道自己刚才说过什么（工具造的图/文件也白做了）。
         * 现在把「已经产生的部分」（正文 / 思考 / 图 / 文件）当成一条 assistant 消息落进历史：
         * 下一轮模型能看到自己上一条说到哪了，主人翻记录也还在。
         */
        String partial = turn.assembledText(true); /* 【2026-12-31 修】停止收尾也用全量口径，隐藏段不丢 */
        if (partial.isEmpty() && turn.replyTarget != null) partial = turn.replyTarget;
        if (partial.isEmpty() && turn.finalReply != null) partial = turn.finalReply;
        /* 【1.1.47 改】以前只看正文/图/文件，只调了工具、文本还没吐出来时点停止就什么都不存；
         * 现在只要任何一段有思考/工具/正文痕迹就落盘，停止后重画不会把过程整批抹掉。 */
        JSONArray _partsKeep = turn.partsJson();
        boolean hasSomething = !TextUtils.isEmpty(partial.trim())
                || !turn.producedImages.isEmpty() || !turn.producedFiles.isEmpty()
                || (_partsKeep != null && _partsKeep.length() > 0);
        if (hasSomething) {
            try {
                appendAssistantReply(turn.session,
                        turn, TextUtils.isEmpty(partial) ? "（已停止，这一条只有图片/文件）" : partial);
                save();
                scrollToBottomNext = true;
                render();
                scrollToBottomReliably();
            } catch (JSONException ignored) {
            }
        } else {
            /* 【1.1.90】停止时还没吐出任何东西 partial 为空、回复不落盘，但本轮
             * 插过话的要单独补写——appendAssistantReply 的幂等标记会挡住它，
             * 所以这里直调 appendSteerArchive（它内部自己幂等）。 */
            try {
                appendSteerArchive(turn.session, turn);
                save();
            } catch (JSONException ignored) {
            }
        }
        clearDraft();
        setBusy(false);
    }

    private Turn cancelActiveTurn() {
        Turn turn = activeTurn;
        sLiveTurn = null;
        com.xiaoyu.agent.mobile.net.TurnService.stop(this);
        if (turn == null) return null;
        turn.cancelled = true;
        /* 【2026-11-23 加】停掉吐字循环。cancelled 已经是 true，下一跳开头会自己
         * 发现并收手；这里把 ticking 清掉是为了让「取消后马上重新发一条」时
         * 新 turn 的 pumpTurn 不会被残留状态挡住（新 turn 是独立对象，其实挡不住，
         * 但清干净总比留个悬空 true 好排查）。 */
        turn.ticking = false;
        /* 【2026-11-23 加】工具循环可能正卡在 read 上等下一片数据，
         * 光设 cancelled 它醒不过来（read 是阻塞的），得把连接断掉。 */
        if (turn.toolLoop != null) {
            com.xiaoyu.agent.mobile.net.ToolLoop loop = turn.toolLoop;
            turn.toolLoop = null;
            new Thread(loop::disconnect, "local-chat-cancel").start();
        }
        activeTurn = null;
        HttpURLConnection connection = turn.connection;
        if (connection != null) {
            // disconnect 可能等待网络流关闭，不能阻塞界面线程。
            new Thread(connection::disconnect, "local-chat-cancel").start();
        }
        return turn;
    }

    private boolean isCurrentTurn(Turn turn) {
        return !turn.cancelled && activeTurn == turn && activeSession == turn.session
                && !isFinishing() && !destroyed;
    }

    /**
     * 【2026-11-23 删·updateReply 整个没了】
     *
     * 原来这里是「网络来一段 → 直接把整段 setText 上去」的唯一入口，
     * 老注释里那两条坑（判断和滚动隔了 post、fullScroll 拿旧高度）就是它身上的。
     * 现在绘制改由 pumpTurn 按水位线推进，滚动判断/贴底跟随也搬进 pumpTurn 了，
     * 这个方法没有任何调用点，留着只会让人以为流式还走老路。
     *
     * 它当年修的那两条（「发长消息时界面往上滚」「每次滚动小幅回滚」）的**判据**
     * 没有丢，原样搬进了 pumpTurn 和 followBottom —— 见那两处的注释。
     */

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
                /* 先判断「这次长高之前主人是不是还在底部」：容差要用旧高度 ob-ot 算，
                 * 不能拿长高后的新高度算 —— 否则一次吐字长高超过 120px 就会被误判成
                 * 「主人主动往上翻了」，监听自摘、画面停在半路（1.1.16 修）。 */
                int oldH = Math.max(0, ob - ot);
                boolean wasNearBottom = oldH <= scroll.getHeight()
                        || oldH - scroll.getHeight() - scroll.getScrollY() <= 120;
                if (!wasNearBottom) {
                    list.removeOnLayoutChangeListener(this);
                    turn.followPending = false;
                    /* 【1.1.29 加】主人主动往上翻了：清掉粘性贴底，别抢滚动 */
                    stickBottom = false;
                    return;
                }
                if (!isCurrentTurn(turn)) {
                    list.removeOnLayoutChangeListener(this);
                    turn.followPending = false;
                    return;
                }
                /* 【1.1.22 修·发送后「快速滚动一下」】原来这里 scroll.post 等下一轮消息循环才滚，
                 * 这一帧会先按旧 scrollY 画出来、下一帧再跳 —— 看起来就是闪一下/滚一下。
                 * onLayoutChange 已经在本次 layout 里、子列表 getHeight() 已是新高度，直接同步滚，
                 * 同一帧落位，没有任何中间画面。 */
                if (scroll != null && list != null && !isFinishing()) {
                    scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight()));
                    updateJumpBottom();
                }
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

    /** 视口底部离内容底部还差多少像素；不贴底时为正。 */
    private int bottomGap() {
        if (scroll == null || list == null) return 0;
        return list.getHeight() - scroll.getHeight() - scroll.getScrollY();
    }

    /**
     * 【1.1.34 加·流式过程中「回到底部」要真到底】
     *
     * 内容（尤其思考链）在流式过程中每 33ms 长高一次，用 smoothScrollTo 追是追不上的：
     * 动画跑完时内容又高了一截，看起来就是「点了最新却回不到最新」。
     * 这里直接同帧 scrollTo 落位，再按帧补（等这一跳引起的排版落地），
     * 只要这一轮还在跑就继续补 —— 主循环自己每帧也会贴底，两边不冲突。
     */
    private void settleToBottomWhileStreaming() {
        if (scroll == null || list == null) return;
        Runnable settle = new Runnable() {
            int round = 0;

            @Override
            public void run() {
                if (isFinishing() || scroll == null || list == null) return;
                scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight()));
                updateJumpBottom();
                round++;
                boolean streaming = activeTurn != null && !activeTurn.cancelled;
                if (streaming && round < 40 && (round <= 3 || bottomGap() > 2)) {
                    scroll.postOnAnimation(this);
                }
            }
        };
        scroll.post(settle);
    }

    /** 主人是否还贴在底部（容差 120px：吐字长高/一帧里还没滚到位不算离开）。 */
    private boolean isNearBottom() {
        if (scroll == null || list == null) return true;
        return !scroll.canScrollVertically(1) || bottomGap() <= 120;
    }

    /** 【1.1.29 加】右下角「↓ 最新」的显隐：离底部超过 max(180dp, 1/3 屏高) 才露出来。 */
    private void updateJumpBottom() {
        if (jumpBottom == null || scroll == null || list == null) return;
        int gap = bottomGap();
        boolean show = gap > Math.max(Ui.dp(this, 180), scroll.getHeight() / 3);
        if (show) {
            if (jumpBottom.getVisibility() != View.VISIBLE) jumpBottom.setVisibility(View.VISIBLE);
        } else if (jumpBottom.getVisibility() != View.GONE) {
            jumpBottom.setVisibility(View.GONE);
        }
    }

    private void scrollToBottomReliably() {
        /* 【1.1.29 加】程序主动回底 = 重新贴底，粘性跟随恢复 */
        stickBottom = true;
        list.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
            @Override
            public void onLayoutChange(View v, int l, int t, int r, int b,
                                       int ol, int ot, int orr, int ob) {
                list.removeOnLayoutChangeListener(this);
                /* 【1.1.22 修·发送后「快速滚动一下」】不再 scroll.post：布局回调时 list 已是新高度，
                 * 当场滚到底，跟这一帧的布局一起画出来；晚一轮就出现「先旧位置、再跳到底」的闪动。 */
                if (scroll != null && list != null && !isFinishing()) {
                    scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight()));
                }
            }
        });
        /* 已经布局完、不会再有变化的那种情况，直接滚 */
        scroll.post(() -> {
            if (scroll != null && list != null && !isFinishing()) {
                scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight()));
            }
        });
        /* 【1.1.15 加】图片落位 / 多行重排会连着改两三帧高度：再补一帧，
         * 只听第一次 layout 的话最后一截文字还是会留在屏幕下面 */
        scroll.postDelayed(() -> {
            if (scroll != null && list != null && !isFinishing()) {
                scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight()));
            }
        }, 90);
        /* 【1.1.21 修·主人报「图片与文字一起发，后面的内容没显示出来」又出现了】
         * 原因：三张图是三个线程各自解码完才 setImageBitmap 的。第 1 张落位后高度变高、滚动还没
         * 跟上的那一瞬间，第 2/3 张的 stickBottom 判断会看到「底部还差好几百像素」→ 以为是
         * 主人往上翻了 → 不再贴底。结果屏幕停在「图片 + 前半段文字」，后面的文字被顶到下面，
         * 滚动范围又是按旧高度算的，怎么滑都看不到最后几行。
         * 现在在贴底后的一个短窗口里（默认 900ms，渲染带图消息时给 2.5 秒），
         * 只要主人没碰屏幕（touchSeq 不变）且 list 高度一变，就继续贴底；
         * 主人手指一按（哪怕是往上翻）立刻停手，不抢滚动。 */
        pinToBottomFor(900);
    }

    /** 【1.1.23 加】render() 重画到最后一条 assistant 消息的最后一个正文气泡（「听她说」按钮与收尾用）。 */
    private TextView renderTailBubble;
    /** 【1.1.32 加·渲染优化】增量/分帧渲染的记账：上次画的是哪个会话、画到第几条、第几代（切会话/重画就作废旧分帧）、有没有分帧没画完。 */
    private String renderedSessionId;
    private int renderedCount = -1;
    private int renderGen = 0;
    private boolean renderChunkPending = false;
    /** 【1.1.82 加】renderForceFull() 入口置位的一次性铅封：render() 读到为真绝不走 appendOnly（completeTurn 收尾用）。 */
    private boolean renderForceFull = false;
    /** 【1.1.32 加】分帧渲染时等尾气泡的那一轮（completeTurn 里 render 后要拿 renderTailBubble）。 */
    private Turn pendingTailTurn;
    /** 【1.1.32 加】超过这个条数就分帧渲染；每帧画几条。 */
    private static final int RENDER_CHUNK_MIN = 24;
    private static final int RENDER_CHUNK = 8;
    /**
     * 【1.1.80 加·窗口化渲染（对标电脑版 windowStart）】
     * 超过 RENDER_WINDOW 条的会话，打开时只画最近这一窗（渲染记账 renderedStart 起），
     * 更早的压在顶部一颗「↑ 再往前看更早的」按钮后面，点它（或滚到顶）分帧往上补。
     * 根源：从第 0 条整列同步建 View，长会话（几百条、每条带 parts/工具行/图片解码）
     * 主线程要堵好几秒——按钮点了没反应、界面冻住，看着像「卡在切换界面」。
     * 电脑版同样开长会话只挂最近约 100 轮、滚到顶自动补（LogView 的 OLDER_STEP）。
     */
    private static final int RENDER_WINDOW = 60;
    /** 往上补历史时一次补几条（电脑版 OLDER_STEP=100，这里取 60 与首窗同宽，补一帧的量级可控）。 */
    private static final int RENDER_OLDER_STEP = 60;
    /** 窗口化渲染的记账：当前画的是第几条到末尾（renderedCount 仍是「画到第几条」=末尾下标+1）。 */
    private int renderedStart = 0;
    /** 顶部「再往前看更早的」按钮行（窗口外还有更早消息时才在）；补齐后摘掉。 */
    private View olderRow;
    /** 打开长会话那一小会显示的加载行（转圈动画，画完即摘）。 */
    private View loadingRow;
    private android.widget.ProgressBar loadingSpinner;

    /** 手指按屏幕就 ++；用来让「图片晚到自动贴底」在主人手动翻看时立刻让位。 */
    private int touchSeq = 0;

    @Override
    public boolean dispatchTouchEvent(android.view.MotionEvent ev) {
        if (ev != null && ev.getActionMasked() == android.view.MotionEvent.ACTION_DOWN) touchSeq++;
        return super.dispatchTouchEvent(ev);
    }

    /**
     * 【1.1.21 加】在 ms 毫秒内持续贴底：
     * 每次消息列表高度变化（图片解码落位、文字多行重排）都滚到新的底部。
     * 主人一碰屏幕（touchSeq 变化）或超时就自动退场，绝不和手动滑动抢。
     */
    private void pinToBottomFor(final long ms) {
        if (scroll == null || list == null) return;
        final int seq = touchSeq;
        final long deadline = SystemClock.uptimeMillis() + ms;
        final View.OnLayoutChangeListener l = new View.OnLayoutChangeListener() {
            @Override
            public void onLayoutChange(View v, int left, int top, int right, int bottom,
                                       int oldLeft, int oldTop, int oldRight, int oldBottom) {
                if (touchSeq != seq || SystemClock.uptimeMillis() > deadline || isFinishing()) {
                    list.removeOnLayoutChangeListener(this);
                    return;
                }
                /* 【1.1.22 修】同样改成同步 rollTo：高度刚变就在这一帧贴底，不再晚一轮跳一下 */
                if (scroll != null && list != null && touchSeq == seq && !isFinishing()) {
                    scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight()));
                }
            }
        };
        list.addOnLayoutChangeListener(l);
        scroll.postDelayed(() -> {
            if (list != null) list.removeOnLayoutChangeListener(l);
        }, ms + 320);
    }

    private void removeReplyBubble(Turn turn) {
        try {
            if (turn == null) return;
            /* 【1.1.24 改·按段】本回合在列表里占过的整行（每段一行 + 拆出来的额外气泡行）全摘掉 */
            for (View row : new ArrayList<>(turn.rowViews)) {
                list.removeView(row);
            }
            turn.rowViews.clear();
            for (Seg seg : turn.segs) {
                for (View row : new ArrayList<>(seg.rows)) list.removeView(row);
                seg.rows.clear();
                seg.bubbles.clear();
                seg.bubbleShown.clear();
                seg.uiBuilt = false;
                seg.waitBubbleRow = null; /* 【1.1.100】等待行引用一并清零 */
                seg.drawImgs = 0;
                seg.drawFiles = 0;

                seg.drawVoices = 0;
            }
            if (turn.bubble == null) return;
            View bubbleRow = (View) turn.bubble.getParent().getParent();
            if (bubbleRow != null && bubbleRow.getParent() == list) list.removeView(bubbleRow);
        } catch (Exception ignored) {
        }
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

        TextView body = Ui.selectable(this, "", 13f, Ui.DIM, false);
        body.setLineSpacing(Ui.dp(this, 2), 1f);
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
            /**
             * 【2026-11-23 补·别跟主人抢】
             *
             * 流式过程中思考框会「自动展开 → 思考完自动收起」。主人要是在这中间
             * 手动点了收起，pumpTurn 下一跳会用 thinkClosed 判定、不会再弹开；
             * 但反过来 —— 主人等它自动收起之后又想看一眼，手动展开，
             * 这时 pumpTurn 不能因为它「没 thinkClosed」就再给收回去。
             * 所以手动一展开就直接标记 thinkClosed = true：这一轮的自动折叠到此为止。
             */
            if (turn != null) {
                if (!open) {
                    turn.thinkClosed = true;
                    turn.thinkOpened = true;
                } else if (!turn.thinkClosed) {
                    turn.thinkOpened = true;
                }
            }
            if (!open) {
                /* 【2026-11-23 修】原来这里也是 `box.getTop() - 60dp` —— 同一个坐标系错误
                 * （getTop 是相对气泡容器的）。展开自己想看全文，结果跳到了很早的消息上。
                 * 统一走 revealExpanded，它会把偏移累加到 list 再滚。 */
                revealExpanded(box);
            } else {
                /* 【1.1.34 修·主人：点思考链里面的内容不会闭合，而是弹一下】
                 * 这里补的是「流式里那个思考框」：正文原来完全不能点。
                 * 收起前记位置、收完还原，观感就是原地合上而不是弹一下。 */
                keepAnchor(box, viewportTopOf(box));
            }
        });
        /* 【1.1.34 加】流式/新建的思考框：点正文内容一下也收起（跟头部同效，不消费事件）。 */
        onSingleTap(body, () -> {
            if (body.getVisibility() != View.VISIBLE) return;
            int top = viewportTopOf(box);
            body.setVisibility(View.GONE);
            head.setText("已思考 ▾");
            if (turn != null) turn.thinkClosed = true;
            keepAnchor(box, top);
        });

        if (turn != null) {
            Seg seg = turn.buildingSeg;
            if (seg != null) {
                seg.thinkBox = box;
                seg.thinkHead = head;
                seg.thinkBody = body;
            }
            turn.thinkBox = box;
            turn.thinkHead = head;
            turn.thinkBody = body;
        }
        return box;
    }

    /**
     * 【2026-11-23 删·updateThinkBox】
     *
     * 它原来是「一次性把 reasoning 全量刷进折叠框」的写法，配合 updateReply 的整段 setText。
     * 现在思考链也走水位线（pumpTurn 里的 shownThink），没有调用点了。删掉，
     * 免得以后有人照着它写回「一口气刷完」的老路 —— 那样思考链就没有吐字过程了。
     */

    /**
     * 【1.1.13 加】网络线程往界面投回调，一律走这几个静态入口。
     *
     * 以前直接 `ui.post(() -> pumpTurn(turn))` 绑死在发起那一轮的 Activity 上：
     * Activity 被系统销毁重建后，回调还往旧实例的视图上画，或者在旧实例上
     * isCurrentTurn 直接返回 false 把结果丢掉。现在每次投递都找**当前活着的界面**，
     * 它不在 / 还没挂上这一轮就把结果留在 turn 上，等 attachLiveTurn() 落定。
     */
    private static void postPump(final Turn turn) {
        MAIN.post(() -> {
            LocalChatActivity host = sCurrent;
            if (host != null && !host.destroyed && host.activeTurn == turn) host.pumpTurn(turn);
        });
    }

    private static void postToolLine(final Turn turn, final String text) {
        MAIN.post(() -> {
            LocalChatActivity host = sCurrent;
            if (host != null && !host.destroyed && host.activeTurn == turn && host.isCurrentTurn(turn)) {
                host.showToolLine(turn, text);
            }
        });
    }

    private static void postClearToolLine(final Turn turn) {
        MAIN.post(() -> {
            LocalChatActivity host = sCurrent;
            if (host != null && !host.destroyed && host.activeTurn == turn) host.clearToolLine(turn);
        });
    }

    private static void postTurnResult(final Turn turn, final String reply, final String error) {
        MAIN.post(() -> {
            LocalChatActivity host = sCurrent;
            if (host != null && !host.destroyed && host.activeTurn == turn) {
                host.finishTurn(turn, reply, error);
                return;
            }
            /* 界面不在或还没接上：结果先记在 turn 上，回来 attachLiveTurn 时落定 */
            turn.finalReply = reply;
            turn.finalError = error;
            turn.netDone = true;
            turn.ticking = false;
        });
    }

    private static void postImageResult(final Turn turn, final List<String> refPaths,
                                        final String savedName, final String error) {
        MAIN.post(() -> {
            LocalChatActivity host = sCurrent;
            if (host != null && !host.destroyed && host.activeTurn == turn) {
                host.finishImageTurn(turn, refPaths, savedName, error);
                return;
            }
            turn.imageRefPath = refPaths == null ? new ArrayList<String>() : new ArrayList<String>(refPaths);
            turn.imageSavedName = savedName;
            turn.finalError = error;
            turn.netDone = true;
        });
    }

    /**
     * 【1.1.21 加·工作目录按会话】回合线程进入本会话的工作目录（ThreadLocal），
     * 工具的相对路径、devkit 工程、生成的文件全部落在 files/xiaoyu-files/sessions/<会话号>/。
     * 放 finally 里清，normal return / 异常 / 取消都不会把作用域串到下一个回合。
     */
    private void runTurnInSession(Turn turn) {
        com.xiaoyu.agent.mobile.files.MobileFiles.enterSession(
                turn.session == null ? null : turn.session.id);
        try {
            runTurn(turn);
        } finally {
            com.xiaoyu.agent.mobile.files.MobileFiles.leaveSession();
        }
    }

    /**
     * 【1.1.24 改·按段跑】
     * 一轮对话里每次模型请求各占一段（Seg）：工具循环每转一圈、或敷衍重问，都新起一段，
     * 各自记自己的思考、正文、工具记录；界面按段分别挂思考框 / 工具行 / 气泡。
     */
    private void runTurn(Turn turn) {
        String reply = null;
        String error = null;
        try {
            final boolean toolsOn = toolsEnabled();
            /* 首段已经由 startTurn 立好；重问时在循环末尾 beginSeg 新起一段 */
            for (int attempt = 0; attempt < 2; attempt++) {
                if (toolsOn) {
                    /* 【#802·电量现算】ToolLoop 工具尾巴在同一线程读 ThreadLocal 里的现算电量 */
                    try { ContextMeter.setLiveBattery(ContextMeter.readBatteryNow(this)); } catch (Throwable ignored) {}
                    ToolLoop loop = new ToolLoop(turn.url, turn.key, turn.messages, true,
                            () -> turn.cancelled,
                            text -> {
                                if (turn.cancelled) return;
                                /* 流式正文写进当前段（每段各记各的，界面按段实时拆气泡） */
                                turn.curSeg().text = text.toString();
                                postPump(turn);
                            },
                            delta -> {
                                if (turn.cancelled) return;
                                turn.curSeg().reasoning.append(delta);
                                turn.reasoning.append(delta);
                                postPump(turn);
                            },
                            new ToolLoop.Listener() {
                                @Override
                                public void onUsage(int promptTokens, int completionTokens, int totalTokens) {
                                    /* 【1.1.25 加·上下文长度真数】网关回执的真实 prompt_tokens */
                                    if (promptTokens > 0) turn.usagePromptTokens = promptTokens;
                                }

                                @Override
                                public void onRoundStart(int round) {
                                    /* 工具循环进入下一轮：新起一段（round==0 是首轮/重问首轮，段已建好） */
                                    if (round > 0) turn.beginSeg();
                                }

                                @Override
                                public void onTool(String name, String summary) {
                                    Seg seg = turn.curSeg();
                                    seg.toolPending = "正在" + summary;
                                    postToolLine(turn, "正在" + summary);
                                }

                                @Override
                                public void onToolResult(String name, String result) {
                                    /* 老的 result-only 回调：详情记录走 onToolDetail，这里只兜底提示 */
                                    postToolLine(turn, "工具完成：" + result);
                                }

                                @Override
                                public void onToolDetail(String name, String summary, String args, String result) {
                                    /* 【1.1.24 加·灰字点开看全文】记下工具名/摘要/原始参数/完整结果 */
                                    Seg seg = turn.curSeg();
                                    try {
                                        JSONObject rec = new JSONObject();
                                        rec.put("name", name == null ? "" : name);
                                        rec.put("summary", summary == null ? "" : summary);
                                        rec.put("args", args == null ? "" : args);
                                        rec.put("result", result == null ? "" : result);
                                        seg.tools.add(rec);
                                    } catch (JSONException ignored) {
                                    }
                                    seg.toolPending = "";
                                    postToolLine(turn, "工具完成：" + summary);
                                }

                                @Override
                                public void onRoundDone(int round) {
                                    /* 这一段模型请求结束：标记收尾，界面在思考吐完/正文开吐后关掉它的思考框 */
                                    turn.curSeg().roundDone = true;
                                    postPump(turn);
                                }

                                @Override
                                public void onSendFile(String path) {
                                }
                            }, buildRegistry(turn.url, turn.key, modelFor(turn.session), turn.extraBody,
                                    turn.producedImages, turn))
                            .model(modelFor(turn.session))
                            .extra(turn.extraBody)
                            /* 【#775】协议跟着本轮 turn 走（ToolLoop 内部按协议拼报文/端点/切换） */
                            .protocol(turn.protocol)
                            .fallbackProtocol(turn.fallbackProtocol)
                            .modelId((turn.baseUrl == null ? "" : turn.baseUrl) + "|" + modelFor(turn.session))
                            /* 【1.1.90】主对话轮挂插话信箱：她每圈请求模型前先 drain，
                             * 主人中途插的话下一圈就进对话。不挂的那两条路（子 Agent、
                             * askModel 纯问答）不受影响——纯问答一轮就一句，没有「中途」。 */
                            .steer(() -> drainSteerInbox(turn));
                    turn.toolLoop = loop;
                    reply = loop.run();
                    postClearToolLine(turn);
                } else {
                    reply = askModel(turn, new Consumer<CharSequence>() {
                        @Override
                        public void accept(CharSequence text) {
                            if (turn.cancelled) return;
                            turn.curSeg().text = text == null ? "" : text.toString();
                            postPump(turn);
                        }
                    });
                }
                /* 【1.1.24 加·敷衍闸】该正经回答却只回「知道了 / 我在 / 你继续说」→ 收掉这段、纠正重问一次 */
                if (!shouldRetryFiller(turn, reply)) break;
                turn.fillerRetried = true;
                Seg bad = turn.curSeg();
                bad.hidden = true;
                bad.roundDone = true;
                bad.netDone = true;
                try {
                    turn.messages.put(new JSONObject().put("role", "user")
                            .put("content", ReplyGate.retryNote(turn.lastUser)));
                    /* 【#775】重问按本轮协议重建报文：responses/messages 下 payloadBody 里没有
                     * messages 键、光把 messages 塞回去会发错协议的体；统一走 buildPayload。 */
                    try {
                        turn.payload = buildPayload(turn, turn.protocol);
                    } catch (Exception ignored) {
                        if (turn.payloadBody != null) {
                            turn.payloadBody.put("messages", turn.messages);
                            turn.payload = turn.payloadBody.toString().getBytes(StandardCharsets.UTF_8);
                        }
                    }
                } catch (JSONException ignored) {
                }
                turn.beginSeg();
            }
            /* 各段正文按 [[气泡]] 拼成最终回复（存档/界面重画用） */
            String all = turn.assembledText();
            if (!all.isEmpty()) reply = all;
            /* 【1.1.25 加】把本回合网关回执的真实 prompt_tokens 记到会话上（界面/上下文实况用） */
            if (turn.usagePromptTokens > 0 && turn.session != null) {
                turn.session.lastPromptTokens = turn.usagePromptTokens;
                turn.session.lastPromptAt = System.currentTimeMillis();
                /* runTurn 在后台线程跑：save() 会遍历 sessions 并弹 Toast，必须回主线程 */
                MAIN.post(() -> {
                    LocalChatActivity host = sCurrent;
                    if (host != null && !host.destroyed) host.save();
                });
            }
        } catch (ToolLoop.CancelledException e) {
            return;                                  // 点了停止，不算错误
        } catch (Exception e) {
            error = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
        }
        if (turn.cancelled) return;
        postTurnResult(turn, reply, error);
    }

    /**
     * 【1.1.24 加】敷衍闸：该正经回答、她却只回一句占位话（或空回复兜底）→ 值得重问一次。
     * 主人只是点名「在吗」时不拦；每轮最多重问一次（fillerRetried）。
     */
    private static boolean shouldRetryFiller(Turn turn, String reply) {
        if (turn == null || turn.fillerRetried || reply == null) return false;
        String u = turn.lastUser == null ? "" : turn.lastUser;
        if (!ReplyGate.needsRealReply(u)) return false;
        if (ToolLoop.EMPTY_REPLY.equals(reply)) return true;
        return ReplyGate.isFillerReply(reply);
    }

    /**
     * 【2026-11-23 新】该不该给这个模型带工具。
     *
     * 判据只有一个：主人有没有在设置里开着「联网」。为什么不按模型名判断
     * 「这个模型支不支持 function calling」：各家命名太杂（qwen/gpt/o1/claude/
     * 各种中转站别名），列表永远不全；而且**真不支持的接口会返回 400**，
     * 那个错误里带着明确原因，比我们猜得准。所以宁可发出去让它报错，
     * 报错之后主人就知道该关掉（设置里给了开关）。
     *
     * 硬编码的拒绝名单只留一类：明确说明「不支持 tools」的老模型。
     */
    private boolean toolsEnabled() {
        return sp.getBoolean(K_TOOLS, true);
    }

    /**
     * 【2026-11-23 加·工具注册表】
     *
     * 一次对话用到的全部工具在这里汇总。以前是「联网写死在 ToolLoop、文件塞给
     * FileExecutor」，加浏览器就得再开第三个口子；现在只有一个口子 —— 往这里 add。
     *
     * 每次发消息前重建一个：浏览器可能还没 ready（还没 attach 完），
     * 文件区的 Context 也可能换了（比如 Activity 重建）。重建成本极低（就是几个对象）。
     */
    /** 【1.1.139 加】say 工具合成好一条语音：记进本轮（干活中立刻画语音条 + 收尾随 parts 落盘）。 */
    private void onVoiceMade(String fileName, int durationMs, Turn liveTurn) {
        try {
            if (TextUtils.isEmpty(fileName)) return;
            JSONObject vo = new JSONObject();
            vo.put("name", fileName);
            vo.put("ms", durationMs);
            if (liveTurn != null) {
                liveTurn.producedVoices.add(vo);
                liveTurn.curSeg().voices.add(vo);
            }
        } catch (Exception ignored) {
        }
    }

    private com.xiaoyu.agent.mobile.net.ToolRegistry buildRegistry() {
        return buildRegistry(null, null, null, null, null, null);
    }

    /**
     * 带「子 Agent 参数」的版本。
     *
     * @param url       这次请求的端点（子 Agent 要用同一个）
     * @param key       密钥
     * @param model     模型名
     * @param extraBody thinking 那类字段，子 Agent 要跟着走
     *
     * 为什么把子 Agent 挂在注册表里而不是单独一路：它就是一件**工具** ——
     * 模型自己决定什么时候派、派几件事。挂在表里，模型才知道它存在（指令里能看见）。
     */
    private com.xiaoyu.agent.mobile.net.ToolRegistry buildRegistry(
            String url, String key, String model, org.json.JSONObject extraBody,
            final List<String> producedImages, final Turn liveTurn) {
        com.xiaoyu.agent.mobile.net.ToolRegistry reg = new com.xiaoyu.agent.mobile.net.ToolRegistry();
        /**
         * 【2026-12-23 加·生图工具】
         *
         * 挂在注册表里，语言模型才会知道「画图可以调 generate_image」。
         * 生图配置每次现取（主人刚在设置里填完不用重启），画出来的图立即回传给
         * 本轮 producedImages —— 回复落地时挂到这条消息上，界面就显示出图了。
         */
        reg.add(new com.xiaoyu.agent.mobile.net.ImageGenTool(new com.xiaoyu.agent.mobile.net.ImageGenTool.Host() {
            @Override
            public String imageBase() {
                return LocalChatActivity.this.imageBaseFor(activeSession);
            }

            @Override
            public String imageKey() {
                return LocalChatActivity.this.imageKeyFor(activeSession);
            }

            @Override
            public String imageModel() {
                return LocalChatActivity.this.imageModel();
            }

            @Override
            public String lastImagePath() {
                Session s = activeSession;
                if (s == null) return "";
                if (!s.lastImage.isEmpty()) {
                    File f = imageFile(s.lastImage);
                    if (f != null) return f.getAbsolutePath();
                }
                /* 【1.1.99 兜底·自愈老会话】字段为空或指向的文件已不在时，从会话消息存档
                 * 倒序反查最后一张带 images 的消息取其最后一张——存档 images[] 一直在，
                 * 所以 1.1.99 之前攒下的会话第一次改图也能直接抓到，不必等主人重发图。
                 * 顺手把字段补上（下次 save() 就带走），跟桌面端反查口径一致。 */
                try {
                    for (int i = s.messages.length() - 1; i >= 0; i--) {
                        List<String> names = namesOf(s.messages.optJSONObject(i));
                        if (names == null) continue;
                        String newest = names.get(names.size() - 1);
                        File f = imageFile(newest);
                        if (f != null) {
                            s.lastImage = newest;
                            return f.getAbsolutePath();
                        }
                    }
                } catch (Throwable ignored) {}
                return "";
            }

            @Override
            public File imagesDir() {
                return LocalChatActivity.this.imagesDir();
            }

            @Override
            public void onImageMade(String fileName) {
                Session s = activeSession;
                if (s != null) s.lastImage = fileName;
                if (producedImages != null) producedImages.add(fileName);
                /* 【1.1.100】记到当前段：干活中立刻画出来 + 存进 parts 按段落位（收尾不再跳位）。
                 * liveTurn 为空是子 Agent/纯问答路：图只进 turn.producedImages，主轮收尾按段兜底画。 */
                if (liveTurn != null) liveTurn.curSeg().images.add(fileName);
                /* 【1.1.86】生成图自动在本会话工作目录留一份（文件区立刻可见，见 mirrorImageToWorkDir） */
                mirrorImageToWorkDir(s == null ? "" : s.id, fileName);
            }
        }));
        /* 【1.1.139 加·发语音工具 say】主人报：手机版她发语音是造了个 mp3 文件走 send_file，不是语音气泡。
         * 根因=手机没有 say 工具，只有主人录音那条语音路径。补上：EdgeTts 合成 → 语音气泡（见 SayTool）。 */
        reg.add(new com.xiaoyu.agent.mobile.voice.SayTool(this, new com.xiaoyu.agent.mobile.voice.SayTool.Host() {
            @Override public String defaultVoice() {
                return sp.getString(K_TTS_VOICE, com.xiaoyu.agent.mobile.net.EdgeTts.DEFAULT_VOICE);
            }
            @Override public void onVoiceMade(String fileName, int durationMs) {
                LocalChatActivity.this.onVoiceMade(fileName, durationMs, liveTurn);
            }
        }));
        /* 联网：web_search / fetch_url —— 这个永远有，不依赖任何运行时状态 */
        reg.add(com.xiaoyu.agent.mobile.net.NetTools.searchTool());
        reg.add(com.xiaoyu.agent.mobile.net.NetTools.fetchTool());
        /* 【1.1.139 加·移植电脑版】fetch_txt / fetch_many：抓网页剥文本存 dump/txt、批量抓+翻下一页 */
        try {
            reg.addAll(com.xiaoyu.agent.mobile.net.WebGrabTools.tools(this));
        } catch (Throwable ignored) {
        }
        /* 【1.1.139 加·移植电脑版】轻量 memory_* 记忆本（memory_add / search / pin / fix，跨会话长期） */
        try {
            reg.addAll(com.xiaoyu.agent.mobile.tools.MemoryTools.tools(this));
        } catch (Throwable ignored) {
        }
        /* 文件区：list / read / write / delete / send
         * 【2026-12-31 加】download_file 套 wrapDownloadFile：MediaScanner + 图片直挂聊天。
         * 注意 download_file 只有一份（MobileFiles 定义），这里只包装不改名——
         * 同名双工具会让模型看到重复 schema、注册表 find 还会互相遮蔽。 */
        for (com.xiaoyu.agent.mobile.net.ToolRegistry.Tool t
                : com.xiaoyu.agent.mobile.files.MobileFiles.tools(this, this::askAllFilesAccessAndWait)) {
            reg.add("send_file".equals(t.name()) ? wrapSendFile(t)
                    : "download_file".equals(t.name()) ? wrapDownloadFile(t, producedImages, liveTurn) : t);
        }
reg.addAll(com.xiaoyu.agent.mobile.video.VideoTools.tools(this, this::askAllFilesAccessAndWait));
        /* 【1.1.10 加】时间 / 天气 / 精确位置（get_location 授权走 askLocationAccess 弹窗） */
        reg.addAll(com.xiaoyu.agent.mobile.life.LifeTools.tools(this, this::askLocationAccessAndWait));
        /* 【2026-12-31 加·屏幕操作（ui_*）+ 定时任务（提醒/定时手势/定时脚本）】 */
        reg.addAll(com.xiaoyu.agent.mobile.tools.UiOpTools.tools(this));
        reg.addAll(com.xiaoyu.agent.mobile.tools.AlarmTools.tools(this));
        /* 【2026-12-31 加·主人令「改自己源码级别/提取apk再改」】提取自身 APK → zip 层改造 →
         * 重签覆盖装；dex（代码）改不了走 DevKit 源码工程真编——边界在工具说明里写死。 */
        reg.addAll(com.xiaoyu.agent.mobile.self.SelfApkTools.tools(this));
        /**
         * 【应用盘点】list_apps / open_app / create_home_shortcut（写法对齐 LifeTools）。
         * 桌面快捷方式靠系统确认框 + 回执广播，普通权限不能静默移动/隐藏已有桌面图标——
         * 那要设备管理员或系统签名权限，工具说明里已写明，不假装能做。
         */
        reg.addAll(com.xiaoyu.agent.mobile.tools.AppsTools.tools(this));
        /**
         * 【只读·高权限状态】check_system_perms：回读无障碍 / 悬浮窗 / 电池不受限制 / 通知四项的
         * 系统真实状态。未开就回人话引导去设置页开（或系统页），绝不假装已开；只读，不弹系统页、不代开。
         */
        reg.add(new com.xiaoyu.agent.mobile.net.ToolRegistry.Tool() {
            @Override public String name() { return "check_system_perms"; }
            @Override public org.json.JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("check_system_perms",
                        "查一遍几项高权限现在开没开：无障碍、悬浮窗、电池「不受限制」、通知。"
                                + "只读回真实状态，没开会写清去哪开。主人问「你现在能不能悬浮/无障碍开没开」时用它，别凭印象答。"
                                + "这些权限都得主人在系统页面亲手开，代码静默开不了——没开就如实说还没开并引导，别假装已开。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(),
                        new String[0]);
            }
            @Override public String run(org.json.JSONObject args) {
                StringBuilder sb = new StringBuilder("现在几项高权限的真实状态（系统回读）：\n");
                boolean a11y = LocalChatActivity.this.isAccessibilityEnabled();
                boolean overlay = LocalChatActivity.this.canDrawOverlayNow();
                sb.append("· 无障碍：").append(a11y ? "已开" : "还没开——去设置页点「去开无障碍」到系统页里手动打开小鱼Agent。").append("\n");
                sb.append("· 悬浮窗：").append(overlay ? "已开" : "还没开——去设置页点「去开悬浮窗」到系统页里手动打开。").append("\n");
                boolean ignoring = false;
                try {
                    android.os.PowerManager pm = (android.os.PowerManager)
                            LocalChatActivity.this.getSystemService(POWER_SERVICE);
                    ignoring = pm != null && pm.isIgnoringBatteryOptimizations(LocalChatActivity.this.getPackageName());
                } catch (Throwable ignored) {}
                sb.append("· 电池不受限制：").append(ignoring ? "已设（不会因为省电被冻）"
                        : "还没设——去设置页或系统电池设置里把小鱼改成「不受限制」。").append("\n");
                boolean notif = LocalChatActivity.this.notifyEnabled()
                        && com.xiaoyu.agent.mobile.net.TurnService.canNotify(LocalChatActivity.this);
                sb.append("· 通知：").append(notif ? "能发（开关开着且系统允许）" : "发不出去（设置里通知开关或系统通知权限没开全）——去设置页开「通知」并在弹窗里允许。");
                if (!a11y || !overlay) {
                    sb.append("\n注意：以上没开的都得主人亲手去系统页开，我开不了也替不了，别当已开。");
                }
                return sb.toString();
            }
        });
        /**
         * 【1.1.108 加·自定义通知工具】小鱼自己写标题+正文，通知栏立刻弹出来。
         * 三道闸：设置总开关（K_NOTIFY）→ 系统通知权限（13+ 当场问一次）→ TurnService.notifyCustom 真发。
         * 任何一道不过都回人话拒绝文案，不抛、不假装发过。
         */
        reg.add(new com.xiaoyu.agent.mobile.net.ToolRegistry.Tool() {
            @Override public String name() { return "send_notification"; }
            @Override public org.json.JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("send_notification",
                        "给你发一条手机通知：标题 + 正文，立刻会弹在主人的通知栏里（切后台/锁屏时也能看见）。"
                        + "适合「干完了」「到点了」「有个东西要你看」这类不需要你正在看聊天界面就能收到的话。"
                        + "需要先在设置里开着通知、并且系统允许通知；发不出去会回明确原因，别假装发过。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "title", com.xiaoyu.agent.mobile.net.ToolRegistry.str("通知标题，如「小鱼」「到点了」"),
                                "body", com.xiaoyu.agent.mobile.net.ToolRegistry.str("通知正文，如「那件事做完了，来开一下」")),
                        "title", "body");
            }
            @Override public String run(org.json.JSONObject args) {
                String title = args == null ? "" : args.optString("title", "").trim();
                String body = args == null ? "" : args.optString("body", "").trim();
                if (title.isEmpty()) return "失败：send_notification 没写标题——补上标题再调一次。";
                if (!LocalChatActivity.this.notifyEnabled()) {
                    return "失败：通知总开关关着（设置里的「通知」没开）。先别假装发过——"
                            + "在正文里告诉主人去开，然后等他开好再发。";
                }
                if (!LocalChatActivity.this.ensureNotifyPermAndWait()) {
                    return "失败：系统通知权限没给（Android 13+ 的「允许通知」），通知发不出去。"
                            + "别假装发过——在正文里告诉主人去开，或者这轮就用普通回复代替。";
                }
                boolean ok = com.xiaoyu.agent.mobile.net.TurnService.notifyCustom(
                        LocalChatActivity.this, title, body);
                if (!ok) return "失败：这条通知没发出去（系统栏那一关没过）——别假装发过，本轮改用普通回复说完。";
                return "已发出通知：「" + title + "」" + (body.isEmpty() ? "" : "——" + body);
            }
        });
        /**
         * 【1.1.108 加·三档截屏工具】mode 三档：
         *   semi   半自动：每次调都要主人在系统框里点「立即开始」，截完一张立刻交还，授权用完即弃；
         *   auto   全自动：主人在系统框里授权一次，这个会话窗口内随时调 screen_capture 就截（仍带录屏图标明示）；
         *   live   实时看着：授权窗口内按 interval_ms（默认 1500ms、上限 5000ms）连截 frames 张（默认 6、上限 12）定帧序列回填。
         * 安卓硬限制写进工具说明：系统框、录屏图标、授权码一次有效，都绕不过——见 captureScreenOnce 与投屏会话注释。
         */
        reg.add(new com.xiaoyu.agent.mobile.net.ToolRegistry.Tool() {
            @Override public String name() { return "screen_capture"; }
            @Override public org.json.JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("screen_capture",
                        "截主人手机屏幕的一张/一组截图（读不到文字的界面/游戏/图片才用；**默认先 ui_screen_text 读屏——能读到文字就别截屏**，截屏要授权、慢、费 token）。截图会直接附成图片给你看。"
                        + "mode 三档：semi=半自动，每次都要主人在系统框里点「立即开始」，截一张就结束；"
                        + "auto=全自动，授权一次后这个会话里随时调随时截（录屏图标一直亮着提醒主人）；"
                        + "live=必须实时看着，授权窗口内按间隔连截几帧（定帧序列，不是真视频流）。"
                        + "每次都必须先过系统授权框，系统录屏图标会常驻——这就是安卓防偷看的设计，绕不过去，别指望静默看。"
                        + "想看屏幕现状用 auto；想确认某种状态持续变没变用 live（间隔/帧数可调，有上限）；"
                        + "只想截一张留底或不确定要不要打扰主人用 semi。截不到别瞎猜图里内容，直说看不到。"
                        + "【游戏/实时陪看】主人打游戏或在看别的应用时，反复调 live 连帧看画面怎么变"
                        + "（live 只回第一帧图 + 帧文件名清单，其余帧用 look_at_image 传文件名逐张看）；"
                        + "看屏是为了判断+跟主人说话，不是光截着玩——看一步判断一步，该夸该提醒就用 send_notification 发通知跟主人说话，"
                        + "链条是「看屏→判断→发通知」，别等看完一长串才出声，也别在没看清时编画面。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "mode", com.xiaoyu.agent.mobile.net.ToolRegistry.str("semi / auto / live（不填默认 auto）"),
                                "frames", com.xiaoyu.agent.mobile.net.ToolRegistry.num("live 档连截几帧（可选，默认 6、上限 12）"),
                                "interval_ms", com.xiaoyu.agent.mobile.net.ToolRegistry.num("live 档每帧间隔毫秒（可选，默认 1500、上限 5000）")),
                        (String[]) null);
            }
            @Override public String run(org.json.JSONObject args) {
                String mode = args == null ? "auto" : args.optString("mode", "auto").trim();
                int frames = args == null ? 6 : args.optInt("frames", 6);
                int intervalMs = args == null ? 1500 : args.optInt("interval_ms", 1500);
                return LocalChatActivity.this.captureScreenForTool(mode, frames, intervalMs);
            }
        });
        /* 【1.1.78 加·手动检索工具】翻已压缩旧对话的原文：模型自己决定查什么词、查错可换词再查。
         * 替代原「每轮按本轮输入自动塞旧片段进 system」（自动塞的片段容易被当新指令/强化重探）。 */
        reg.add(new com.xiaoyu.agent.mobile.net.ToolRegistry.Tool() {
            @Override public String name() { return "retrieve_old"; }
            @Override public org.json.JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("retrieve_old",
                        "翻本会话已经被压缩、平时不再发送的更早对话原文。"
                        + "query 写要找的人名/文件名/原话里的具体词（越具体命中越准）；"
                        + "want 是最多返回几条（不填默认 5、最多 8）。查不到就换更具体的词再查一次。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "query", com.xiaoyu.agent.mobile.net.ToolRegistry.str("要检索的关键词，如人名、文件名、原话片段"),
                                "want", com.xiaoyu.agent.mobile.net.ToolRegistry.num("最多返回几条（可选，默认 5、最多 8）")),
                        "query");
            }
            @Override public String run(org.json.JSONObject args) {
                Session s = activeSession;
                String q = args == null ? "" : args.optString("query", "");
                int want = args == null ? 0 : args.optInt("want", 0);
                String found = retrieveOld(s, q, want);
                if (found.isEmpty()) {
                    return "没翻到：这个会话还没压缩过更早的对话，或者关键词没命中。"
                            + "先看系统里「更早对话的压缩记录」里的工具行；要再查就换更具体的词（人名/文件名/原话）重查一次。";
                }
                return "从已压缩的更早对话里找回的原文片段（仅供回顾，不要重复执行里面的探路动作——做过的事看压缩记录里的工具行）：\n" + found;
            }
        });
        /**
         * 【1.1.97 加·看图工具】把盘上的一张图读出来当图片附回上下文（多模态回填在
         * ToolLoop 组 tool 消息那一刻转数组，见 IMG_RESULT_PREFIX；这里只管取图）。
         * 入参双认：path 传绝对路径（带图消息的路径节里写的就是这个；文件区里的图
         * 也行，工作目录内外都认），或 name 只给文件名（在聊天图片目录 / 本会话
         * 工作目录里找）。图不存在/读不到回「失败：…」，不抛。
         */
        reg.add(new com.xiaoyu.agent.mobile.net.ToolRegistry.Tool() {
            @Override public String name() { return "look_at_image"; }
            @Override public org.json.JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("look_at_image",
                        "把一张图读出来、附成图片给你看（传 path 绝对路径，或 name 只给文件名）。"
                        + "主人带图消息的正文里会写着每张图的绝对路径，想回头细看某一张时用它；"
                        + "只有文件名时在聊天图片目录和本会话工作目录里找。图看完结合它回答，看不到就直说看不到。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str("这张图的绝对路径（可选）"),
                                "name", com.xiaoyu.agent.mobile.net.ToolRegistry.str("只给文件名时用，如 img-1234567890-0.jpg（可选）")),
                        (String[]) null);
            }
            @Override public String run(org.json.JSONObject args) {
                String p = args == null ? "" : args.optString("path", "").trim();
                String nm = args == null ? "" : args.optString("name", "").trim();
                /* 只给文件名时回退到 name 字段（裸文件名口径同 imageFile，挡穿越） */
                if (p.isEmpty() || (!p.contains("/") && !p.contains("\\"))) {
                    if (!nm.isEmpty() && (p.isEmpty() || p.equals(nm))) {
                        String hit = resolveImagePathByName(nm);
                        if (!hit.isEmpty()) p = hit;
                        else if (p.isEmpty()) p = nm;
                    }
                }
                if (p.isEmpty()) return "失败：look_at_image 没给路径也没有文件名";
                /* 纯文件名（没找到落点）→ 走聊天图片目录正本 */
                File f;
                if (p.contains("/") || p.contains("\\")) {
                    f = new File(p);
                    if (!f.isFile()) {
                        /* 绝对路径不存在时再按文件名在图片目录兜一次（路径节可能来自旧机型/已清） */
                        String bare = p.replace('\\', '/');
                        bare = bare.substring(bare.lastIndexOf('/') + 1);
                        File alt = imageFile(bare);
                        if (alt != null) f = alt;
                    }
                } else {
                    f = imageFile(p);
                }
                if (f == null || !f.isFile()) {
                    return "失败：这张图读不到（" + p + "）——文件可能已被清理；在文件区 list_files 看看现存的文件名再传。";
                }
                try {
                    byte[] raw = readAllBytes(f);
                    if (raw == null || raw.length == 0) return "失败：这张图是空的（" + p + "）";
                    /* 图太大了编码成 base64 会爆上下文（超约 8MB 直接拒，提示行内缩图或换张小的） */
                    if (raw.length > 8 * 1024 * 1024) {
                        return "失败：这张图太大（" + (raw.length / 1024 / 1024) + "MB），直接附图会超上下文；"
                                + "先换一张小的，或说明要看图里的哪块大致区域再想办法。";
                    }
                    String mime = mimeOfName(f.getName());
                    if (mime == null || mime.startsWith("application") || !mime.startsWith("image/")) mime = "image/jpeg";
                    String b64 = Base64.encodeToString(raw, Base64.NO_WRAP);
                    return com.xiaoyu.agent.mobile.net.ToolLoop.IMG_RESULT_PREFIX + mime + "\t" + f.getAbsolutePath()
                            + "\n" + b64;
                } catch (Exception e) {
                    return "失败：这张图读不出来（" + p + "）";
                }
            }
        });
        /* 内置浏览器：8 个工具，没 attach 成功就不给（给了也会全失败，不如不给） */
        if (browser != null && browser.isReady()) {
            reg.addAll(browser.tools());
        }
        /**
         * 【2026-11-23 加·她自己攒的东西】
         *
         * 两套，都住在应用私有目录（getFilesDir），**APK 覆盖安装不会碰它们** ——
         * 这是主人那句「新功能不会被更新覆盖」的落地方式。
         *
         *   ① 技能本（SkillBook）：use_skill / save_skill / list_skills
         *      —— 「知道怎么做」，写的是 SKILL.md 文本
         *   ② 自造工具（ToolForge）：forge_tool / list_forged_tools / drop_forged_tool
         *      —— 「能做一件新事」，写的是 HTTP 调用描述
         *      另外把她**已经造好的**那些也挂上来，这样它们跟内置工具一样直接可用
         */
        reg.addAll(com.xiaoyu.agent.mobile.self.SkillBook.tools(this));
        reg.addAll(com.xiaoyu.agent.mobile.self.ToolForge.forgeTools(this));
        /* 【1.1.19 加·手机端 DevKit】设备内真编 APK：status / new_project / build_apk / install_apk / export_project */
        try {
            reg.addAll(com.xiaoyu.agent.mobile.self.DevKit.tools(this));
        } catch (Throwable ignored) {
            /* DevKit 挂不上不能影响整轮对话 */
        }
        /* 【1.1.47 加·run_command】DevKit 之外留一条能自己执行命令的路（修工具链、手动编译、翻私有目录） */
        try {
            reg.addAll(com.xiaoyu.agent.mobile.self.ShellTools.tools(this));
        } catch (Throwable ignored) {
            /* 挂不上不能影响整轮对话 */
        }
        /* 【1.1.20 加·Office 文档写出】PDF / Word / PPT / Excel 都能真生成文件 */
        try {
            reg.addAll(com.xiaoyu.agent.mobile.self.OfficeTools.tools(this));
        } catch (Throwable ignored) {
            /* Office 工具挂不上不能影响整轮对话 */
        }
        try {
            for (com.xiaoyu.agent.mobile.net.ToolRegistry.Tool t
                    : com.xiaoyu.agent.mobile.self.ToolForge.tools(this)) {
                /* 自造工具撞名了内置的怎么办：内置优先，跳过自造那个。
                 * 造的时候就拦过一次（isBuiltinName），这里再拦一次是防手改文件的。 */
                if (reg.find(t.name()) == null) reg.add(t);
            }
        } catch (Throwable ignored) {
            /* 自造工具读不出来不能影响整轮对话 —— 内置那套必须照常能用 */
        }
        /**
         * 子 Agent：只有在拿到完整的调用参数时才挂上去。
         *
         * 为什么必须有 url/key：子 Agent 本质是**再发一次 chat/completions**。
         * 没这两样它就是个空壳（调了也只会报错），不如干脆不给 ——
         * 模型看不见这个工具，就不会尝试用一个注定失败的东西。
         */
        if (url != null && !url.isEmpty() && key != null && !key.isEmpty()) {
            com.xiaoyu.agent.mobile.net.SubAgentTool subTool =
                    new com.xiaoyu.agent.mobile.net.SubAgentTool(url, key, model, reg, extraBody)
                            /* 【#802·电量现算】组装点现读粘性广播，链进子路轮首实况行 */
                            .batteryNow(ContextMeter.readBatteryNow(this))
                            /* 【#775】子 Agent 跟主对话同一套协议/备用协议与熔断键 */
                            .protocol(liveTurn != null ? liveTurn.protocol : protocolFor())
                            .fallbackProtocol(liveTurn != null ? liveTurn.fallbackProtocol : fallbackProtocolFor(activeSession))
                            .modelId((url == null ? "" : url) + "|" + (model == null ? "" : model));
            /* 【#815】有在途回合才挂子卡回调（liveTurn 非空 = 主对话那一轮）：
             * 子线程往当轮 Seg 的 subLives 写活卡，界面走 postPump 的 syncSubCards 画卡。
             * 没在途回合（设置页建注册表等）不挂——老路：子路只回末正文，无卡可画。 */
            if (liveTurn != null) {
                final Turn _liveTurn = liveTurn;
                subTool.subListener(new com.xiaoyu.agent.mobile.net.SubAgentTool.SubListener() {
                    @Override
                    public void onSubStart(String cardKey, com.xiaoyu.agent.mobile.net.SubSteps book) {
                        if (cardKey == null || book == null) return;
                        /* 卡挂在「派它那一刻的当前段」：子线程读 curSeg() 即可（CopyOnWrite 列表） */
                        try { _liveTurn.curSeg().subLives.add(new SubLive(cardKey, book)); }
                        catch (Exception ignored) {}
                        postPump(_liveTurn);
                    }

                    @Override
                    public void onSubStep(String cardKey, com.xiaoyu.agent.mobile.net.SubSteps book) {
                        /* 台账本体已在子线程写好，这里只通知界面来同步（findLive 在 UI 线程找卡） */
                        postPump(_liveTurn);
                    }

                    @Override
                    public void onSubDone(String cardKey, com.xiaoyu.agent.mobile.net.SubSteps book) {
                        postPump(_liveTurn);
                        /* 收尾再写一遍草稿：子路跑完正好是主轮等结果的时候，草稿里带上子卡防被杀丢卡 */
                        try { writeTurnDraft(_liveTurn); } catch (Throwable ignored) {}
                    }
                });
            }
            reg.add(subTool.asTool());
        }
        registry = reg;
        return reg;
    }

    /**
     * 把 send_file 包一层：工具本身只做存在性检查，真正的「保存到…」面板
     * 必须由 Activity 弹（SAF 的 ACTION_CREATE_DOCUMENT）。
     *
     * 以前这段挂在 ToolLoop.FileExecutor.run 里，靠字符串比对工具名；
     * 现在注册表不认名字，只好在这里显式包一层 —— 也顺便把「什么算成功」写清楚：
     * 只要不是以「失败」开头，就真弹面板。
     */
    /**
     * 【2026-12-31 加·download_file 包装】MobileFiles.download_file 下完只回路径，这里补三件事：
     *   ① MediaScanner 扫描 —— 相册/播放器/文件管理立刻能看见，不用等系统慢慢扫；
     *   ② 图片再挂一份进聊天（imagesDir + producedImages + 会话工作目录镜像），
     *      回复里写文件名就像生图一样显示在气泡里（同 ImageGenTool 的出图通路）；
     *   ③ 视频补一句去相册播放的指引。
     * 委托原工具执行；保存路径从回执文本取（MobileFiles.download 首行固定「下载好了：<绝对路径>（…）」）。
     *包装失败绝不连累下载本身（Throwable 兜底，原回执原样返回）。
     */
    private com.xiaoyu.agent.mobile.net.ToolRegistry.Tool wrapDownloadFile(
            final com.xiaoyu.agent.mobile.net.ToolRegistry.Tool inner,
            final java.util.List<String> producedImages, final Turn liveTurn) {
        return new com.xiaoyu.agent.mobile.net.ToolRegistry.Tool() {
            @Override
            public String name() {
                return inner.name();
            }

            @Override
            public org.json.JSONObject definition() {
                return inner.definition();
            }

            @Override
            public String run(org.json.JSONObject args) throws Exception {
                String result = inner.run(args);
                try {
                    if (result != null && result.startsWith("下载好了：")) {
                        java.util.regex.Matcher m = java.util.regex.Pattern
                                .compile("下载好了：([^（\\r\\n]+)（").matcher(result);
                        File saved = m.find() ? new File(m.group(1).trim()) : null;
                        if (saved != null && saved.isFile()) {
                            try {
                                android.media.MediaScannerConnection.scanFile(LocalChatActivity.this,
                                        new String[]{saved.getAbsolutePath()}, null, null);
                            } catch (Throwable ignored) {}
                            String lower = saved.getName().toLowerCase(java.util.Locale.US);
                            boolean isImg = lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                                    || lower.endsWith(".png") || lower.endsWith(".webp") || lower.endsWith(".gif");
                            boolean isVideo = lower.endsWith(".mp4") || lower.endsWith(".mkv")
                                    || lower.endsWith(".webm") || lower.endsWith(".m4v");
                            if (isImg) {
                                File img = new File(imagesDir(), saved.getName());
                                java.nio.file.Files.copy(saved.toPath(), img.toPath(),
                                        java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                                if (producedImages != null) producedImages.add(saved.getName());
                                mirrorImageToWorkDir(activeSession == null ? "" : activeSession.id, saved.getName());
                                result += "\n这是图片：已经挂进聊天，回复里直接写文件名 " + saved.getName()
                                        + " 主人就能看到（跟生图同一条显示通路），不用再 send_file。";
                            } else if (isVideo) {
                                result += "\n视频已做媒体扫描，主人在相册/文件管理里就能直接播放；"
                                        + "要看内容可以用 video_sheet 抽帧看图版。";
                            }
                        }
                    }
                } catch (Throwable ignored) { /* 包装失败不连累下载本身 */ }
                return result;
            }
        };
    }

    private com.xiaoyu.agent.mobile.net.ToolRegistry.Tool wrapSendFile(
            final com.xiaoyu.agent.mobile.net.ToolRegistry.Tool inner) {
        return new com.xiaoyu.agent.mobile.net.ToolRegistry.Tool() {
            @Override
            public String name() {
                return inner.name();
            }

            @Override
            public org.json.JSONObject definition() {
                return inner.definition();
            }

            @Override
            public String run(org.json.JSONObject args) throws Exception {
                String result = inner.run(args);
                final String p = args.optString("path", "");
                if (result != null && !result.startsWith("失败")) {
                    /* 【1.1.21 改·主人要「保存文件别再跳系统面板、还得手动点保存」】
                     * 直接写进公共「下载/小鱼Agent/」：MediaStore（Android 10+，不需任何权限）
                     * 或直接写公共下载目录（Android 7–9，要写外存权限，前面 inner.run 已经拦过）。
                     * 文件在工具线程里就 resolve 好（带着本回合的会话作用域），主线程只收结果。 */
                    final java.io.File f = com.xiaoyu.agent.mobile.files.MobileFiles.resolve(
                            LocalChatActivity.this, p);
                    if (f != null && f.isFile()) {
                        String saved = saveSentFileToDownloads(f);
                        if (saved != null) return saved;
                    }
                    /* 写公共下载失败（个别 ROM 限得怪）：退回老的系统保存面板，总比发不出去强 */
                    ui.post(() -> beginExportFromFiles(p));
                    return result;
                }
                /**
                 * 【2026-12-23 加】send_file 也认聊天里的图（chat-images 里的裸文件名）。
                 * 【1.1.21 改】同样直接存进「下载/小鱼Agent/」，不再弹保存面板。
                 */
                final String imgName = p.trim();
                if (isChatImageName(imgName)) {
                    java.io.File f = imageFile(imgName);
                    if (f != null && f.isFile()) {
                        String saved = saveSentFileToDownloads(f);
                        if (saved != null) return saved;
                    }
                    ui.post(() -> beginImageExportByName(imgName));
                    return "已准备好发送：" + imgName + "（主人的屏幕上会弹出保存面板）";
                }
                return result;
            }
        };
    }

    /**
     * 【1.1.21 加·send_file 自动落盘】
     *
     * 把要交给主人的文件直接存到公共的「下载/小鱼Agent/」，全过程不弹任何系统界面：
     *   · Android 10+（API 29+）：MediaStore.Downloads + RELATIVE_PATH，不需要存储权限，
     *     也不受分区存储限制；先 IS_PENDING=1 写完再置 0，别的 App 不会看到半截文件；
     *   · Android 9 及以下（API 24–28）：直接写公共下载目录（要 WRITE_EXTERNAL_STORAGE，
     *     调用之前 send_file 已确认过权限），写完 MediaScanner 扫一下让文件管理器能看到。
     * 同名文件由 MediaStore / 本方法自动改名成「名字 (1).ext」，不会互相覆盖，也不覆盖主人的旧文件。
     *
     * @return 成功时返回给模型看的结果（带保存位置）；失败返回 null（调用方会回退系统保存面板）
     */
    private String saveSentFileToDownloads(final java.io.File src) {
        if (src == null || !src.isFile()) return null;
        try {
            final String where = copyToPublicDownloads(src);
            /* 【1.1.23 加】记到本轮 producedFiles：回复落地时存进存档、在聊天里画成独立文件气泡 */
            recordProducedFile(src, where);
            final String msg = "已保存到手机「" + where + "」：" + src.getName()
                    + "（" + fmtBytes(src.length()) + "）。主人不用再手动点保存，文件在系统「文件管理 → 下载 → 小鱼Agent」里。";
            ui.post(() -> Toast.makeText(this, "已保存到「" + where + "」", Toast.LENGTH_LONG).show());
            return msg;
        } catch (Throwable t) {
            final String err = t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage();
            ui.post(() -> Toast.makeText(this, "直接保存没成：" + err + "，改用保存面板", Toast.LENGTH_LONG).show());
            return null;
        }
    }

    /** 【1.1.23 加】把 send_file 交出去的文件记到当前回合（去重），并刷新在途草稿（防进程被杀丢文件记录）。 */
    private void recordProducedFile(java.io.File src, String where) {
        Turn t = activeTurn;
        if (t == null || src == null || where == null) return;
        try {
            for (JSONObject o : t.producedFiles) {
                if (where.equals(o.optString("where"))) return;
            }
            JSONObject fo = new JSONObject();
            fo.put("name", src.getName());
            fo.put("where", where);
            fo.put("size", src.length());
            t.producedFiles.add(fo);
            t.curSeg().files.add(fo); /* 【1.1.100】记到当前段：立刻画 + parts 按段落位 */
            writeTurnDraft(t);
        } catch (Exception ignored) {
        }
    }

    /** 真正的复制动作：返回「下载/小鱼Agent/实际文件名」。 */
    private String copyToPublicDownloads(java.io.File src) throws Exception {
        final String display = src.getName();
        final String sub = "小鱼Agent";
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, display);
            v.put(MediaStore.MediaColumns.MIME_TYPE, mimeOfName(display));
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + sub);
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            android.net.Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new IOException("系统没有给出保存位置");
            try (InputStream in = new java.io.FileInputStream(src);
                 OutputStream os = getContentResolver().openOutputStream(uri)) {
                if (os == null) throw new IOException("写不进下载目录");
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
                os.flush();
            } catch (Exception e) {
                try {
                    getContentResolver().delete(uri, null, null);
                } catch (Exception ignored) {
                }
                throw e;
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            getContentResolver().update(uri, done, null, null);
            String shown = display;
            try (android.database.Cursor cur = getContentResolver().query(uri,
                    new String[]{MediaStore.MediaColumns.DISPLAY_NAME}, null, null, null)) {
                if (cur != null && cur.moveToFirst()) {
                    String dn = cur.getString(0);
                    if (dn != null && !dn.isEmpty()) shown = dn;
                }
            } catch (Exception ignored) {
            }
            return Environment.DIRECTORY_DOWNLOADS + "/" + sub + "/" + shown;
        }
        java.io.File dir = new java.io.File(Environment.getExternalStoragePublicDirectory(
                Environment.DIRECTORY_DOWNLOADS), sub);
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("建不了下载目录");
        java.io.File dst = uniqueDownloadFile(dir, display);
        try (InputStream in = new java.io.FileInputStream(src);
             OutputStream os = new java.io.FileOutputStream(dst)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
        }
        MediaScannerConnection.scanFile(this, new String[]{dst.getAbsolutePath()},
                new String[]{mimeOfName(dst.getName())}, null);
        return Environment.DIRECTORY_DOWNLOADS + "/" + sub + "/" + dst.getName();
    }

    /** 同名不覆盖：name.ext → name (1).ext → name (2).ext …（Android 9 及以下用；10+ 由 MediaStore 自动改名）。 */
    private static java.io.File uniqueDownloadFile(java.io.File dir, String name) {
        java.io.File f = new java.io.File(dir, name);
        if (!f.exists()) return f;
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 1; i < 1000; i++) {
            java.io.File c = new java.io.File(dir, stem + " (" + i + ")" + ext);
            if (!c.exists()) return c;
        }
        return new java.io.File(dir, stem + "-" + System.currentTimeMillis() + ext);
    }

    /** 【1.1.21 加】大小给人看的写法（与工具里的 human 同口径）。 */
    private static String fmtBytes(long n) {
        if (n < 1024) return n + " B";
        if (n < 1024 * 1024) return String.format(Locale.ROOT, "%.1f KB", n / 1024.0);
        return String.format(Locale.ROOT, "%.1f MB", n / (1024.0 * 1024.0));
    }

    /**
     * 【1.1.24 改·灰字可点开看全文】
     *
     * 原来只是一行 12.5sp 灰字，工具名/参数/结果都看不到。现在每段一个工具区容器
     * （挂在思考框和正文之间），每个工具一条：上面一行灰字（摘要），点一下展开
     * 工具名、原始参数和完整结果，再点收起。
     */
    /**
     * 【1.1.25 加·清掉上一个气泡里的「正在等待回复…」】
     * 新气泡一出现，上一段/上一个气泡还挂着「正在等待回复…」就把它藏掉，
     * 别让一屏里同时挂好几个「正在等待回复…」。只清还停在占位文案的那种气泡。
     */
    private void clearWaitingPlaceholder(Seg seg) {
        if (seg == null) return;
        for (int i = 0; i < seg.bubbles.size(); i++) {
            TextView b = seg.bubbles.get(i);
            if (b == null) continue;
            String t = b.getText() == null ? "" : b.getText().toString();
            /* 【1.1.102】记账命中也算等待字：气泡被 ChatMd.render 染过后显示文本
             * 不再逐字等于 WAIT_TEXT（漏清的根源之一），bubbleShown 里还是原文 */
            String shown = i < seg.bubbleShown.size() ? seg.bubbleShown.get(i) : null;
            if (WAIT_TEXT.equals(t) || "\u601d\u8003\u4e2d\u2026".equals(t)
                    || WAIT_TEXT.equals(shown) || "\u601d\u8003\u4e2d\u2026".equals(shown)) {
                b.setText("");
                b.setVisibility(View.GONE);
                if (i < seg.bubbleShown.size()) seg.bubbleShown.set(i, "");
            }
        }
    }

    /** 清掉本回合里所有还挂着占位文案的气泡（新气泡出现时整回合扫一遍）。 */
    private void clearWaitingPlaceholders(Turn turn) {
        if (turn == null) return;
        for (Seg seg : turn.segs) clearWaitingPlaceholder(seg);
    }

    /**
     * 【1.1.98 改口径·取代 1.1.96 独立等待行】等待字现在就画在占位气泡本身里：
     * 还没字时占位气泡显示「正在等待回复…」，首字出现整段替换掉（bubbleShown 记账
     * 同步为 WAIT_TEXT，走 renderLiveSeg 的整段 setText 分支，不会 append 叠字）；
     * 一段文字吐完、本轮还没结束（工具循环下一轮），tickTurn 在段末另起一个装等待字
     * 的小气泡（showSegWaitBubble），下一段占位气泡建好时把它摘掉——以此类推。
     * 独立底行（showWaitRow / pinWaitRowIfNeeded）整套已删。
     */
    /** 给某一段段末挂一个装「正在等待回复…」的小气泡（幂等：还在就不重建）。
     * @return 这次有没有新挂（挂上了界面多一行，调用方据此跟随滚动） */
    /**
     * 【1.1.102 硬单例】全轮此刻是否已有一个可见的「正在等待回复…」/「思考中…」：
     * 任一段的尾巴等待行还挂在 list 上，或任一占位气泡的显示文本/记账是等待字且还可见。
     * 有就绝不新建——主人原话「如果有一个了就不显示新的了」。
     * 背景：1.1.26 前只有一个占位气泡、首字即整段替换，天然单例；1.1.98 加了段末
     * 尾巴等待气泡后变成双来源，同拍「先切段建新占位、再按旧段引用补尾巴」就会叠两个。
     */
    private boolean hasVisibleWait(Turn turn) {
        if (turn == null) return false;
        for (Seg s : turn.segs) {
            if (s == null) continue;
            if (s.waitBubbleRow != null && s.waitBubbleRow.getParent() == list) return true;
            for (int i = 0; i < s.bubbles.size(); i++) {
                TextView b = s.bubbles.get(i);
                if (b == null || b.getVisibility() != View.VISIBLE) continue;
                String t = b.getText() == null ? "" : b.getText().toString();
                String shown = i < s.bubbleShown.size() ? s.bubbleShown.get(i) : null;
                if (WAIT_TEXT.equals(t) || WAIT_TEXT.equals(shown)
                        || "\u601d\u8003\u4e2d\u2026".equals(t)
                        || "\u601d\u8003\u4e2d\u2026".equals(shown)) return true;
            }
        }
        return false;
    }

    private boolean showSegWaitBubble(Turn turn, Seg seg) {
        if (turn == null || seg == null || list == null) return false;
        if (seg.waitBubbleRow != null && seg.waitBubbleRow.getParent() == list) return false;
        /* 【1.1.102 硬单例】全轮已有可见等待字（新段占位气泡/思考中/别段尾巴行）就不建新的 */
        if (hasVisibleWait(turn)) return false;
        /* 【1.1.100】单例不变式：同一时刻全轮至多一个段末等待气泡——挂新之前先摘掉别段的旧行 */
        hideAllSegWaitBubbles(turn);
        TextView w = addBubble("assistant", WAIT_TEXT);
        if (w == null) return false;
        try {
            View row = (View) w.getParent().getParent();
            ((ViewGroup) row.getParent()).removeView(row);
            list.addView(row);
            seg.waitBubbleRow = row;
            seg.rows.add(row);
            turn.rowViews.add(row);
            if (turn.waitBubbleRow == row) turn.waitBubbleRow = null;
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    /** 把某段段末的等待气泡摘下（下一段建好 / 收尾 / 失败 / 停止时用）。 */
    private void hideSegWaitBubble(Seg seg) {
        if (seg == null) return;
        try {
            View row = seg.waitBubbleRow;
            if (row != null) {
                if (row.getParent() == list) list.removeView(row);
                seg.rows.remove(row);
            }
        } catch (Exception ignored) {
        }
        seg.waitBubbleRow = null;
    }

    /** 把本轮尾巴等待气泡摘下（completeTurn 收尾标记用；行不在 list 上时静默）。
     * 【1.1.98】Turn.waitBubbleRow 只是「当前段尾巴」的一面镜子，真身在段里。 */
    private void hideWaitRow(Turn turn) {
        if (turn == null) return;
        clearWaitingPlaceholders(turn);
        hideAllSegWaitBubbles(turn); /* 【1.1.100】全轮尾巴等待行一并摘（以前只摘当前段，前段漏摘会叠成两个） */
        turn.waitBubbleRow = null;
    }

    /** 【1.1.100】摘掉本轮所有段的尾巴等待气泡行（全轮至多一个等待行不变式）。 */
    private void hideAllSegWaitBubbles(Turn turn) {
        if (turn == null) return;
        for (Seg seg : turn.segs) hideSegWaitBubble(seg);
    }

    /* 【1.1.100 加·干活中立刻画产出】把某段已经产出但还没画的图/文件补画在段末（等待行之前）：
     * 生成图/发文件不再等整轮结束才整列重画——她说「发你了」就是真发了、屏幕立刻看得见；
     * 位置跟着段走，收尾按 parts.images/files 按段重放，不跳位。
     * @return 有没有新画一行（调用方据此跟随滚动） */
    private boolean drawLiveArtifacts(Turn turn, Seg seg) {
        if (turn == null || seg == null || list == null || seg.hidden) return false;
        boolean drew = false;
        try {
            while (seg.drawImgs < seg.images.size()) {
                String name = seg.images.get(seg.drawImgs);
                seg.drawImgs++;
                File f = imageFile(name);
                if (f == null) continue;
                hideSegWaitBubble(seg);
                addImageBubble(f.getAbsolutePath(), "assistant");
                /* addImageBubble 是 append 到 list 末尾的：把刚画的行登记进本段（清场能摘、位置记账） */
                View row = list.getChildAt(list.getChildCount() - 1);
                if (row != null) { seg.rows.add(row); turn.rowViews.add(row); }
                drew = true;
            }
            while (seg.drawFiles < seg.files.size()) {
                JSONObject fo = seg.files.get(seg.drawFiles);
                seg.drawFiles++;
                hideSegWaitBubble(seg);
                addFileBubble(fo, "assistant");
                View row = list.getChildAt(list.getChildCount() - 1);
                if (row != null) { seg.rows.add(row); turn.rowViews.add(row); }
                drew = true;
            }
            /* 【1.1.139 加】say 产出的语音：干活中立刻画成语音气泡（跟图/文件一条路） */
            while (seg.drawVoices < seg.voices.size()) {
                JSONObject vo = seg.voices.get(seg.drawVoices);
                seg.drawVoices++;
                hideSegWaitBubble(seg);
                if (addVoiceBubble(vo, "assistant") == null) continue;
                View row = list.getChildAt(list.getChildCount() - 1);
                if (row != null) { seg.rows.add(row); turn.rowViews.add(row); }
                drew = true;
            }
        } catch (Exception ignored) {}
        return drew;
    }

    private void showToolLine(Turn turn, String text) {
        try {
            syncToolLines(turn);
        } catch (Exception ignored) {
        }
    }

    /**
     * 把某段（uiSeg）的工具区对齐到 seg.tools / seg.toolPending：新增工具就追加一条可点开的灰字行。
     * @return 界面是否有变化
     */
    private boolean syncToolLines(Turn turn) {
        if (turn.uiSeg < 0 || turn.uiSeg >= turn.segs.size()) return false;
        Seg seg = turn.segs.get(turn.uiSeg);
        if (seg.bubbles.isEmpty()) return false;
        int count = seg.tools.size();
        String pending = seg.toolPending == null ? "" : seg.toolPending;
        if (count == 0 && pending.isEmpty()) {
            seg.toolSynced = 0;
            seg.toolSyncedPending = "";
            return false;
        }
        if (seg.toolSynced == count && Objects.equals(seg.toolSyncedPending, pending)) return false;
        boolean changed = false;
        try {
            if (!pending.isEmpty() || count > 0) clearWaitingPlaceholder(seg);
            if (seg.toolLine == null) {
                LinearLayout box = (LinearLayout) seg.bubbles.get(0).getParent();
                seg.toolLine = new LinearLayout(this);
                seg.toolLine.setOrientation(LinearLayout.VERTICAL);
                int at = Math.min(box.getChildCount(), 1);
                box.addView(seg.toolLine, at);
                turn.toolLine = seg.toolLine;
                changed = true;
            }
            for (int i = Math.max(0, seg.toolSynced); i < count; i++) {
                JSONObject rec = seg.tools.get(i);
                if (rec == null) continue;
                seg.toolLine.addView(buildToolRow(rec, false));
                changed = true;
            }
            TextView pend = (TextView) seg.toolLine.getTag(TOOL_PENDING_TAG);
            if (pending.isEmpty()) {
                if (pend != null && pend.getVisibility() != View.GONE) {
                    pend.setVisibility(View.GONE);
                    changed = true;
                }
            } else {
                if (pend == null) {
                    pend = Ui.text(this, pending, 12.5f, Ui.DIM, false);
                    pend.setPadding(Ui.dp(this, 2), Ui.dp(this, 3), Ui.dp(this, 2), Ui.dp(this, 3));
                    seg.toolLine.addView(pend);
                    seg.toolLine.setTag(TOOL_PENDING_TAG, pend);
                    changed = true;
                }
                if (!pending.equals(pend.getText().toString())) {
                    pend.setText(pending);
                    changed = true;
                }
                if (pend.getVisibility() != View.VISIBLE) {
                    pend.setVisibility(View.VISIBLE);
                    changed = true;
                }
            }
            if (seg.toolLine.getChildCount() > 0 && seg.toolLine.getVisibility() != View.VISIBLE) {
                seg.toolLine.setVisibility(View.VISIBLE);
            }
        } catch (Exception ignored) {
        }
        seg.toolSynced = count;
        seg.toolSyncedPending = pending;
        return changed;
    }

    /** 工具区里"正在…"那行的 tag（挂在容器上方便找）。 */
    private static final int TOOL_PENDING_TAG = 0x7f0b1a24;

    /**
     * 一条可点开的工具记录：上面一行灰字摘要，点一下展开工具名/参数/完整结果，再点收起。
     */
    private View buildToolRow(final JSONObject rec, boolean history) {
        LinearLayout wrap = new LinearLayout(this);
        wrap.setOrientation(LinearLayout.VERTICAL);
        /* 【1.1.98】工具行外框口径（主人报：工作过程中气泡特别鼓、一轮完又正常）：
         * 流式期这行是裸灰字挤在别的气泡里，收尾重画走 addBubble 白底气泡，两版长相
         * 不一致显得「鼓」。现在两边同口径：流式行也挂白底描边气泡框（Ui.roundStroke
         * PANEL/LINE/12），历史行走 addBubble 时折叠态本就是独立行——统一给 wrap
         * 留 4dp 下间距，两版一致，过程里看到的就是收尾后的样子。 */
        wrap.setBackground(history ? null : Ui.roundStroke(Ui.PANEL, Ui.LINE, 12, this));
        wrap.setPadding(Ui.dp(this, 11), Ui.dp(this, 7), Ui.dp(this, 11), Ui.dp(this, 7));
        String name = rec.optString("name", "");
        String summary = rec.optString("summary", "");
        /* 【2026-12-27】summary 为空的老记录（或异常路径）别露英文原名，走 ToolLoop.toolCnName 翻成中文框架 */
        if (summary.isEmpty()) summary = ToolLoop.toolCnName(name);
        final String headText = (history ? "🔧 " : "") + summary;
        final TextView head = Ui.text(this, headText + " ▸", 12.5f, Ui.DIM, false);
        /* 【1.1.98】摘要行行高钉住：Ui.text 的默认 includeFontPadding 会把上下留白撑高，
         * 流式期没收尾测量时看着特别鼓。关掉它，折叠态高度只剩字号本身 + wrap 的 7dp 内边距。 */
        head.setIncludeFontPadding(false);
        head.setClickable(true);
        head.setPadding(Ui.dp(this, 2), Ui.dp(this, 3), Ui.dp(this, 2), Ui.dp(this, 3));
        head.setContentDescription("点一下看这个工具的详细内容");
        /* 【1.1.25 改·展开后的内容放进框里、限高可上下滑，点内容本身也能收起】
         * 不再限制文字长度（全文都在框里），框最高 42% 屏高，超出就在框内上下滚；
         * 点框里内容一下 = 收起（跟点摘要那一行同效），不抢外层列表的竖向滚动。 */
        /* 【1.1.29 改·切会话不卡：详情等展开时才生成】
         * 以前每建一行就同步调 toolDetailText(rec)：参数整份 JSON 缩进重排 + 结果全文
         * （单条最多 4000 字）全算好。一个会话几百次工具调用就是上百万字符、全压在主线程，
         * 切进这种会话要卡好一会。现在先挂一个空壳，第一次展开才 setText 算一次，
         * 之后收起再展开不重算。 */
        final TextView detail = Ui.selectable(this, "", 12f, Ui.DIM, false);
        if (detail instanceof SelTextView) ((SelTextView) detail).innerMode = true; /* 【1.1.101】详情小窗内层模式：手指在里面滑先滚小窗，到底再交外层聊天列表 */
        final boolean[] detailFilled = {false};
        detail.setLineSpacing(Ui.dp(this, 2), 1f);
        detail.setPadding(Ui.dp(this, 8), Ui.dp(this, 6), Ui.dp(this, 8), Ui.dp(this, 6));
        detail.setBackground(Ui.round(Ui.chipBg(), 8, this));
        final int maxH = (int) (getResources().getDisplayMetrics().heightPixels * 0.42f);
        final ScrollView sc = new ScrollView(this) {
            @Override
            protected void onMeasure(int widthSpec, int heightSpec) {
                super.onMeasure(widthSpec,
                        View.MeasureSpec.makeMeasureSpec(maxH, View.MeasureSpec.AT_MOST));
            }
        };
        sc.setVerticalScrollBarEnabled(true);
        sc.setVisibility(View.GONE);
        sc.setFillViewport(false);
        sc.addView(detail, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        final boolean[] open = {false};
        final Runnable toggle = new Runnable() {
            @Override
            public void run() {
                open[0] = !open[0];
                if (open[0] && !detailFilled[0]) {
                    detailFilled[0] = true;
                    detail.setText(toolDetailText(rec));
                }
                /* 【1.1.34 修·主人：点正文会「弹一下」才闭合】收起前记下这一行在视口里的位置，
                 * 收完还原 —— 否则列表一矮，scrollY 不变，视野当场往上跳一屏。 */
                int top = open[0] ? 0 : viewportTopOf(wrap);
                /* 【1.1.98】切高跟切显隐一起走：折叠 0 高（不占位鼓包）、展开 WRAP_CONTENT */
                ViewGroup.LayoutParams _lp = sc.getLayoutParams();
                if (_lp != null) {
                    _lp.height = open[0] ? ViewGroup.LayoutParams.WRAP_CONTENT : 0;
                    sc.setLayoutParams(_lp);
                }
                sc.setVisibility(open[0] ? View.VISIBLE : View.GONE);
                head.setText(headText + (open[0] ? " ▾" : " ▸"));
                if (open[0]) revealExpanded(wrap);
                else keepAnchor(wrap, top);
            }
        };
        head.setOnClickListener(v -> toggle.run());
        /* 点内容本身收起：给 detail 挂单击判据（SelTextView 第一次点只拿焦点，走不到 OnClickListener）。 */
        detail.setContentDescription("点一下收起这个工具的详细内容");
        onSingleTap(detail, () -> {
            if (open[0]) toggle.run();
        });
        /* 【1.1.29 改·一下即闭合】SelTextView 是 textIsSelectable=true 的 TextView：
         * 第一次点它只拿到焦点、走不到 OnClickListener，所以以前要点两下才收起来。
         * 【1.1.34】判据抽成 onSingleTap（思考链正文也用同一套，见那个方法），此处不再重复实现。 */
        /* 兜底：点框里空白处（没落到文字上）也能收起 */
        sc.setOnClickListener(v -> {
            if (open[0]) toggle.run();
        });
        sc.setContentDescription("点一下收起这个工具的详细内容");
        /* 【1.1.98】详情容器折叠态零高占位：GONE 隐藏时 ScrollView 仍可能按内容
         * 量出最小高（展开过再收起尤其明显），把折叠行顶高。折叠时给容器 0 高，
         * 展开后恢复 WRAP_CONTENT 走 42% 限高那套。 */
        LinearLayout.LayoutParams _scLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0);
        sc.setLayoutParams(_scLp);
        wrap.addView(head);
        wrap.addView(sc);
        return wrap;
    }

    /** 工具记录整理成能读的详情：工具名、参数（尽量缩进）、结果全文。 */
    private static String toolDetailText(JSONObject rec) {
        /* 【2026-12-27】详情首行同样先给中文框架，英文原名只作为括号里的机器名留给排查 */
        String name = rec.optString("name", "");
        String cnName = ToolLoop.toolCnName(name);
        if (!cnName.equals(name)) name = cnName + "（" + name + "）";
        String args = prettyJson(rec.optString("args", ""));
        String result = rec.optString("result", "");
        StringBuilder sb = new StringBuilder();
        sb.append("工具：").append(name);
        if (!args.isEmpty()) sb.append("\n参数：\n").append(args);
        sb.append("\n结果：\n").append(result);
        return sb.toString();
    }

    private static String prettyJson(String raw) {
        if (raw == null) return "";
        String t = raw.trim();
        if (t.isEmpty()) return "";
        try {
            if (t.startsWith("[")) return new JSONArray(t).toString(2);
            return new JSONObject(t).toString(2);
        } catch (Exception e) {
            return t;
        }
    }

    private void clearToolLine(Turn turn) {
        try {
            if (turn.uiSeg >= 0 && turn.uiSeg < turn.segs.size()) {
                Seg seg = turn.segs.get(turn.uiSeg);
                seg.toolPending = "";
                if (seg.toolLine != null) {
                    TextView pend = (TextView) seg.toolLine.getTag(TOOL_PENDING_TAG);
                    if (pend != null) pend.setVisibility(View.GONE);
                }
            }
            turn.toolLine = null;
        } catch (Exception ignored) {
        }
    }

    /* ─────────────── 【#815】子 Agent 卡（可展开柜子）───────────────
     *
     * 形态复用现有工具卡/气泡组件（Ui.roundStroke 白底描边框 + buildToolRow 同款展开详情框），
     * 不新造 UI 框架。live 与历史共用两件：
     *   · buildSubCardView(bookOrJson)：一张卡（标题行 + 步进容器），点标题展开/收起步进区；
     *   · buildSubStepView(kind,...)：一步（text/think 一行灰字可展开全文；toolstep 复用 buildToolRow）。
     * live 同步（syncSubCards，tickTurn 每拍调）：新卡挂上、步进只追加新步、
     * 已画步的文本变化只刷那一行的 TextView（text/think 步是流式 append 合并，同一行变长）、
     * toolstep 完成补结果时刷那一行标题——绝不整卡 setText 重画，防展开状态被冲掉。
     * 历史回放走 renderPartsMessage 的 subs 分支（与 tools 同挂法：think 框之后、工具行之后）。
     *
     * 三类 kind 对照桌面 WorkerCard steps（kind 同名）：
     *   text     = 她说的话（子路正文增量合并步）
     *   think    = 她的思考（子路 reasoning 增量合并步；上游不吐就一条都没有，卡上明说无）
     *   toolstep = 工具调用步（工具名+参数+结果，复用 buildToolRow）
     * 卡标题口径（对齐桌面 WorkerCard，手机数据没有的字段不编）：
     *   running：「子Agent·<名>（干活中 · 第N轮 · 已用M个工具）」
     *   done：   「子Agent·<名>（已完成 · 第N轮 · M个工具）」
     *   failed： 「子Agent·<名>（失败 · 第N轮 · M个工具）」
     *   skipped：「子Agent·<名>（没跑成 · 这一批满了）」
     * 思考无内容文案与桌面同口径：「本轮无思考内容」（上游没吐 reasoning 时卡里明说，
     * 不拿给模型的回填字段冒充）。
     * 步数封顶：MAX_STEPS=500（SubSteps），超限卡上明写「步数已封顶（留了 500 步）」，
     * 工具步超限仍进、text/think 不再新起步——理由见 SubSteps.MAX_STEPS 注释。
     */

    /** 子卡标题（对齐桌面 WorkerCard：名/状态/轮数工具数；手机没有的字段不编）。 */
    private static String subCardTitle(String name, String status, int rounds, int toolCalls, boolean capped) {
        String nm = (name == null || name.isEmpty()) ? "子Agent" : name;
        String st;
        if (com.xiaoyu.agent.mobile.net.SubSteps.ST_DONE.equals(status)) st = "已完成";
        else if (com.xiaoyu.agent.mobile.net.SubSteps.ST_FAILED.equals(status)) st = "失败";
        else if (com.xiaoyu.agent.mobile.net.SubSteps.ST_SKIPPED.equals(status)) st = "没跑成";
        else st = "干活中";
        StringBuilder sb = new StringBuilder("子Agent·").append(nm)
                .append("（").append(st);
        if (!com.xiaoyu.agent.mobile.net.SubSteps.ST_SKIPPED.equals(status)) {
            sb.append(" · 第").append(Math.max(0, rounds)).append("轮");
            sb.append(" · ").append(Math.max(0, toolCalls)).append("个工具");
        }
        if (capped) sb.append(" · 步数已封顶（留了 ").append(com.xiaoyu.agent.mobile.net.SubSteps.MAX_STEPS).append(" 步）");
        sb.append("）");
        return sb.toString();
    }

    /** 一张子卡：标题行（点开展开步进区）+ 步进容器（默认收起，干活中已展开过的卡保持展开）。 */
    private View buildSubCardView(final String title, final boolean expandedByDefault) {
        LinearLayout wrap = new LinearLayout(this);
        wrap.setOrientation(LinearLayout.VERTICAL);
        wrap.setBackground(Ui.roundStroke(Ui.PANEL, Ui.LINE, 12, this));
        wrap.setPadding(Ui.dp(this, 11), Ui.dp(this, 7), Ui.dp(this, 11), Ui.dp(this, 7));
        final TextView head = Ui.text(this, title + (expandedByDefault ? " ▾" : " ▸"), 12.5f, Ui.DIM, false);
        head.setIncludeFontPadding(false);
        head.setClickable(true);
        head.setPadding(Ui.dp(this, 2), Ui.dp(this, 3), Ui.dp(this, 2), Ui.dp(this, 3));
        head.setContentDescription("点一下展开这个子 Agent 的干活过程");
        final LinearLayout stepsBox = new LinearLayout(this);
        stepsBox.setOrientation(LinearLayout.VERTICAL);
        stepsBox.setVisibility(expandedByDefault ? View.VISIBLE : View.GONE);
        final boolean[] open = {expandedByDefault};
        head.setOnClickListener(v -> {
            open[0] = !open[0];
            stepsBox.setVisibility(open[0] ? View.VISIBLE : View.GONE);
            /* 标题带状态尾巴：从 tag 里取当前标题（live 刷新会改 tag），箭头随状态翻 */
            String cur = head.getTag() instanceof String ? (String) head.getTag() : title;
            head.setText(cur + (open[0] ? " ▾" : " ▸"));
            if (open[0]) revealExpanded(wrap);
        });
        head.setTag(title);
        wrap.addView(head);
        wrap.addView(stepsBox);
        /* stepsBox 挂到 root 上方便 live 同步找到（getTag 同 TOOL_PENDING_TAG 套路） */
        wrap.setTag(0x7f0b1b24, stepsBox);
        return wrap;
    }

    private static LinearLayout subStepsBoxOf(View cardRoot) {
        if (cardRoot == null) return null;
        Object t = cardRoot.getTag(0x7f0b1b24);
        return t instanceof LinearLayout ? (LinearLayout) t : null;
    }

    private static TextView subHeadOf(View cardRoot) {
        if (cardRoot == null || !(cardRoot instanceof ViewGroup)) return null;
        ViewGroup g = (ViewGroup) cardRoot;
        for (int i = 0; i < g.getChildCount(); i++) {
            View c = g.getChildAt(i);
            if (c instanceof TextView) return (TextView) c;
        }
        return null;
    }

    /** live 卡是否处于展开态（标题箭头 ▾ = 展开；同步刷新标题时保留它）。 */
    private static boolean subCardExpanded(View cardRoot) {
        TextView h = subHeadOf(cardRoot);
        if (h == null || h.getText() == null) return false;
        return h.getText().toString().endsWith("▾");
    }

    /**
     * 一步的视图（live 与历史共用）：
     *   text/think：一行灰字（前 40 字预览，点开框内看全文限高滚动，样式同工具详情）；
     *   toolstep：直接复用 buildToolRow（工具名/参数/结果三段详情）。
     * live 流式 append 时同一行文本会变长：调用方拿着这一行的 TextView 只刷文本，不重建行。
     */
    private View buildSubStepView(final String kind, final String text,
                                  final JSONObject toolRec, final boolean history) {
        if (com.xiaoyu.agent.mobile.net.SubSteps.KIND_TOOL.equals(kind) && toolRec != null) {
            try {
                return buildToolRow(toolRec, history);
            } catch (Exception ignored) {
            }
        }
        LinearLayout wrap = new LinearLayout(this);
        wrap.setOrientation(LinearLayout.VERTICAL);
        String t = text == null ? "" : text;
        String headText = subStepPreview(kind, t);
        final TextView head = Ui.text(this, headText + " ▸", 12.5f, Ui.DIM, false);
        head.setIncludeFontPadding(false);
        head.setClickable(true);
        head.setPadding(Ui.dp(this, 2), Ui.dp(this, 3), Ui.dp(this, 2), Ui.dp(this, 3));
        head.setContentDescription("点一下看这一步全文");
        final TextView detail = Ui.selectable(this, "", 12f, Ui.DIM, false);
        if (detail instanceof SelTextView) ((SelTextView) detail).innerMode = true;
        detail.setLineSpacing(Ui.dp(this, 2), 1f);
        detail.setPadding(Ui.dp(this, 8), Ui.dp(this, 6), Ui.dp(this, 8), Ui.dp(this, 6));
        detail.setBackground(Ui.round(Ui.chipBg(), 8, this));
        final int maxH = (int) (getResources().getDisplayMetrics().heightPixels * 0.42f);
        final ScrollView sc = new ScrollView(this) {
            @Override
            protected void onMeasure(int widthSpec, int heightSpec) {
                super.onMeasure(widthSpec,
                        View.MeasureSpec.makeMeasureSpec(maxH, View.MeasureSpec.AT_MOST));
            }
        };
        sc.setVerticalScrollBarEnabled(true);
        sc.setVisibility(View.GONE);
        sc.setFillViewport(false);
        sc.addView(detail, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams scLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0);
        sc.setLayoutParams(scLp);
        final boolean[] open = {false};
        final boolean[] filled = {false};
        final Runnable toggle = new Runnable() {
            @Override
            public void run() {
                open[0] = !open[0];
                if (open[0] && !filled[0]) {
                    filled[0] = true;
                    detail.setText(subStepDetail(kind, t));
                }
                /* 已展开过的行文本被 live 追加改长时，详情框跟着新全文走（再点开就是最新） */
                if (open[0] && filled[0]) detail.setText(subStepDetail(kind, currentSubStepText(head)));
                int top = open[0] ? 0 : viewportTopOf(wrap);
                ViewGroup.LayoutParams lp = sc.getLayoutParams();
                if (lp != null) {
                    lp.height = open[0] ? ViewGroup.LayoutParams.WRAP_CONTENT : 0;
                    sc.setLayoutParams(lp);
                }
                sc.setVisibility(open[0] ? View.VISIBLE : View.GONE);
                head.setText(subStepPreview(kind, currentSubStepText(head)) + (open[0] ? " ▾" : " ▸"));
                if (open[0]) revealExpanded(wrap);
                else keepAnchor(wrap, top);
            }
        };
        head.setOnClickListener(v -> toggle.run());
        /* 把全文暂存在 head 的 tag 里（live 追加时同步刷它，点开详情读最新全文） */
        head.setTag(t);
        detail.setContentDescription("点一下收起这一步");
        onSingleTap(detail, () -> {
            if (open[0]) toggle.run();
        });
        sc.setOnClickListener(v -> {
            if (open[0]) toggle.run();
        });
        sc.setContentDescription("点一下收起这一步");
        wrap.addView(head);
        wrap.addView(sc);
        return wrap;
    }

    /** head tag 里存的本步最新全文（live 追加时由 syncSubCards 刷新）。 */
    private static String currentSubStepText(TextView head) {
        if (head == null) return "";
        Object t = head.getTag();
        return t instanceof String ? (String) t : "";
    }

    /** 步预览行：text 给「她说：…」前 40 字；think 给「她想：…」前 40 字（整步全文点开看）。 */
    private static String subStepPreview(String kind, String text) {
        String t = text == null ? "" : text.replaceAll("\\s+", " ").trim();
        String pre = "";
        if (t.length() > 40) t = t.substring(0, 40) + "…";
        if (com.xiaoyu.agent.mobile.net.SubSteps.KIND_THINK.equals(kind)) pre = "她想：";
        else if (com.xiaoyu.agent.mobile.net.SubSteps.KIND_TEXT.equals(kind)) pre = "她说：";
        return pre + t;
    }

    /** 步详情全文：think/text 整段原文（桌面口径：思考无内容明说，不编）。 */
    private static String subStepDetail(String kind, String text) {
        String t = text == null ? "" : text;
        if (com.xiaoyu.agent.mobile.net.SubSteps.KIND_THINK.equals(kind)) {
            return t.trim().isEmpty() ? "本轮无思考内容" : t;
        }
        return t;
    }

    /** 把存档 subs 里一条 toolstep 步转成 buildToolRow 吃的 rec（{name,summary,args,result}）。 */
    private static JSONObject subStepToolRec(JSONObject step) {
        if (step == null) return null;
        try {
            JSONObject rec = new JSONObject();
            rec.put("name", step.optString("name", ""));
            rec.put("summary", step.optString("summary", ""));
            rec.put("args", step.optString("args", ""));
            rec.put("result", step.optString("result", ""));
            return rec;
        } catch (JSONException ignored) {
            return null;
        }
    }

    private static JSONObject subStepToolRec(com.xiaoyu.agent.mobile.net.SubSteps.Step sp) {
        if (sp == null) return null;
        try {
            JSONObject rec = new JSONObject();
            rec.put("name", sp.name == null ? "" : sp.name);
            rec.put("summary", sp.summary == null ? "" : sp.summary);
            rec.put("args", sp.args == null ? "" : sp.args);
            rec.put("result", sp.result == null ? "" : sp.result);
            return rec;
        } catch (JSONException ignored) {
            return null;
        }
    }

    /**
     * 历史回放一张子卡（renderPartsMessage 的 subs 分支调用）：标题 + 全部步进按序画，
     * 默认收起（回看时点开）。思考一条都没有就明说「本轮无思考内容」一行置底，不合成假步。
     */
    private View buildSubCardFromJson(JSONObject card) {
        try {
            String name = card.optString("name", "");
            String status = card.optString("status", com.xiaoyu.agent.mobile.net.SubSteps.ST_DONE);
            int rounds = card.optInt("rounds", 0);
            int tools = card.optInt("tools", 0);
            boolean capped = card.optBoolean("capped", false);
            String title = subCardTitle(name, status, rounds, tools, capped);
            View root = buildSubCardView(title, false);
            LinearLayout box = subStepsBoxOf(root);
            if (box == null) return root;
            JSONArray steps = card.optJSONArray("steps");
            boolean hasThink = false;
            if (steps != null) {
                for (int i = 0; i < steps.length(); i++) {
                    JSONObject sp = steps.optJSONObject(i);
                    if (sp == null) continue;
                    String kind = sp.optString("kind", "");
                    if (com.xiaoyu.agent.mobile.net.SubSteps.KIND_TOOL.equals(kind)) {
                        JSONObject rec = subStepToolRec(sp);
                        if (rec != null) box.addView(buildSubStepView(kind, "", rec, true));
                    } else if (com.xiaoyu.agent.mobile.net.SubSteps.KIND_TEXT.equals(kind)
                            || com.xiaoyu.agent.mobile.net.SubSteps.KIND_THINK.equals(kind)) {
                        String txt = sp.optString("text", "");
                        if (com.xiaoyu.agent.mobile.net.SubSteps.KIND_THINK.equals(kind)) hasThink = true;
                        box.addView(buildSubStepView(kind, txt, null, true));
                    }
                }
            }
            if (!hasThink) {
                TextView none = Ui.text(this, "本轮无思考内容", 12.5f, Ui.DIM, false);
                none.setPadding(Ui.dp(this, 2), Ui.dp(this, 3), Ui.dp(this, 2), Ui.dp(this, 3));
                box.addView(none);
            }
            return root;
        } catch (Exception ignored) {
            return null;
        }
    }

    /** live 一张卡同步：新步追加、已画步只刷文本/标题、标题随状态刷新（保展开态）。 */
    private boolean syncOneSubCard(SubLive live) {
        boolean changed = false;
        try {
            if (live == null || live.book == null || live.cardRoot == null) return false;
            LinearLayout box = subStepsBoxOf(live.cardRoot);
            if (box == null) return false;
            java.util.List<com.xiaoyu.agent.mobile.net.SubSteps.Step> snap = live.book.snapshot();
            int drawn = live.drawnSteps;
            /* 新步：只追加没画过的 */
            for (int i = Math.max(0, drawn + 1); i < snap.size(); i++) {
                com.xiaoyu.agent.mobile.net.SubSteps.Step sp = snap.get(i);
                View row;
                if (com.xiaoyu.agent.mobile.net.SubSteps.KIND_TOOL.equals(sp.kind)) {
                    row = buildSubStepView(sp.kind, "", subStepToolRec(sp), false);
                } else {
                    row = buildSubStepView(sp.kind, sp.text, null, false);
                }
                box.addView(row);
                live.stepViews.add(row);
                /* text/think 步的标题行在 row 子 0，toolstep 行在 buildToolRow 里（head 是子 0 的子）：
                 * 统一把行首 TextView 记进 stepHeads（toolstep 的 head 取不到就记 null，只刷标题时跳过） */
                TextView sh = null;
                try {
                    if (sh == null && row instanceof ViewGroup) {
                        ViewGroup rg = (ViewGroup) row;
                        for (int k = 0; k < rg.getChildCount(); k++) {
                            if (rg.getChildAt(k) instanceof TextView) {
                                sh = (TextView) rg.getChildAt(k);
                                break;
                            }
                        }
                    }
                } catch (Exception ignored) {}
                live.stepHeads.add(sh);
                changed = true;
            }
            live.drawnSteps = snap.size() - 1;
            /* 已画步文本刷新：text/think 步是流式 append，同一行会变长——只刷那一行的 head 文本与 tag，
             * 不重建行（展开状态不丢）。toolstep 完成时结果补齐也要刷：buildToolRow 的详情是懒填的，
             * 已展开过的话详情文本已定格——这里把 row 换成新 rec 的行（位置不变，展开态默认关，
             * 工具行展开是行内开关，换一行可接受；未展开的行换了也看不出来）。 */
            for (int i = 0; i < snap.size() && i < live.stepViews.size(); i++) {
                com.xiaoyu.agent.mobile.net.SubSteps.Step sp = snap.get(i);
                View row = live.stepViews.get(i);
                if (row == null) continue;
                if (com.xiaoyu.agent.mobile.net.SubSteps.KIND_TOOL.equals(sp.kind)) {
                    /* 结果从"进行中"变完整时刷这一行：用行 tag 记上次结果长度，变长了就换行 */
                    Object lastLen = row.getTag(0x7f0b1c24);
                    int curLen = sp.result == null ? 0 : sp.result.length();
                    int prevLen = lastLen instanceof Integer ? (Integer) lastLen : -1;
                    if (prevLen != curLen) {
                        row.setTag(0x7f0b1c24, curLen);
                        int idx = box.indexOfChild(row);
                        View fresh = buildSubStepView(sp.kind, "", subStepToolRec(sp), false);
                        fresh.setTag(0x7f0b1c24, curLen);
                        if (idx >= 0) {
                            box.removeViewAt(idx);
                            box.addView(fresh, idx);
                            live.stepViews.set(i, fresh);
                            changed = true;
                        }
                    }
                } else {
                    TextView sh = i < live.stepHeads.size() ? live.stepHeads.get(i) : null;
                    if (sh != null) {
                        String curText = sp.text == null ? "" : sp.text;
                        String prevText = currentSubStepText(sh);
                        if (!curText.equals(prevText)) {
                            sh.setTag(curText);
                            boolean openStyle = sh.getText() != null
                                    && sh.getText().toString().endsWith("▾");
                            sh.setText(subStepPreview(sp.kind, curText) + (openStyle ? " ▾" : " ▸"));
                            changed = true;
                        }
                    }
                }
            }
            /* 无思考行：上游没吐过 reasoning（hasThink=false）且卡已收尾时，在步进区末尾明说一行。
             * 运行中不贴（可能后面还会吐），收尾（done/failed）才贴；用 tag 防重复贴。 */
            String st = live.book.status();
            boolean finished = !com.xiaoyu.agent.mobile.net.SubSteps.ST_RUNNING.equals(st);
            if (finished && !live.book.hasThink()) {
                Object marked = live.cardRoot.getTag(0x7f0b1d24);
                if (!Boolean.TRUE.equals(marked)) {
                    live.cardRoot.setTag(0x7f0b1d24, Boolean.TRUE);
                    TextView none = Ui.text(this, "本轮无思考内容", 12.5f, Ui.DIM, false);
                    none.setPadding(Ui.dp(this, 2), Ui.dp(this, 3), Ui.dp(this, 2), Ui.dp(this, 3));
                    box.addView(none);
                    changed = true;
                }
            }
            /* 标题刷新（保展开箭头） */
            TextView head = subHeadOf(live.cardRoot);
            if (head != null) {
                boolean capped = live.book.capped()
                        || live.book.stepCount() >= com.xiaoyu.agent.mobile.net.SubSteps.MAX_STEPS;
                String title = subCardTitle(live.book.name(), st,
                        live.book.rounds(), live.book.toolCalls(), capped);
                boolean wasOpen = subCardExpanded(live.cardRoot);
                String want = title + (wasOpen ? " ▾" : " ▸");
                if (!want.equals(head.getText() == null ? "" : head.getText().toString())) {
                    head.setTag(title);
                    head.setText(want);
                    changed = true;
                }
            }
        } catch (Exception ignored) {
        }
        return changed;
    }

    /**
     * 把某段（uiSeg）的子卡区对齐到 seg.subLives：新卡挂上、每张卡同步步进。
     * 挂法与 syncToolLines 同源：seg.bubbles[0] 的父容器里、toolLine 之后（index 1）。
     * @return 界面是否有变化
     */
    private boolean syncSubCards(Turn turn) {
        if (turn == null || turn.uiSeg < 0 || turn.uiSeg >= turn.segs.size()) return false;
        Seg seg = turn.segs.get(turn.uiSeg);
        if (seg == null || seg.bubbles.isEmpty() || seg.subLives.isEmpty()) return false;
        boolean changed = false;
        try {
            if (seg.subLine == null) {
                LinearLayout box = (LinearLayout) seg.bubbles.get(0).getParent();
                seg.subLine = new LinearLayout(this);
                seg.subLine.setOrientation(LinearLayout.VERTICAL);
                /* 挂在 toolLine 之后：容器子顺序是 [thinkBox, bubble, toolLine...]，
                 * 新容器插到 index = toolLine 的位置+1（toolLine 还没建就贴着 bubble 后插） */
                int at = Math.min(box.getChildCount(), 1);
                try {
                    if (seg.toolLine != null) {
                        int ti = box.indexOfChild(seg.toolLine);
                        if (ti >= 0) at = ti + 1;
                    }
                } catch (Exception ignored) {}
                box.addView(seg.subLine, Math.min(at, box.getChildCount()));
                changed = true;
            }
            /* 新卡：按 subLives 顺序追加（与 jobs 原顺序一致） */
            java.util.List<SubLive> lives = new java.util.ArrayList<>(seg.subLives);
            for (int i = seg.subSyncedCards; i < lives.size(); i++) {
                SubLive live = lives.get(i);
                if (live == null || live.book == null) continue;
                boolean capped = live.book.capped()
                        || live.book.stepCount() >= com.xiaoyu.agent.mobile.net.SubSteps.MAX_STEPS;
                String title = subCardTitle(live.book.name(), live.book.status(),
                        live.book.rounds(), live.book.toolCalls(), capped);
                /* 干活中默认展开让主人看见实时步进；收尾 _sync 时标题状态变 done 再点收起不强制 */
                boolean running = com.xiaoyu.agent.mobile.net.SubSteps.ST_RUNNING.equals(live.book.status());
                View card = buildSubCardView(title, running);
                live.cardRoot = card;
                seg.subLine.addView(card);
                live.drawnSteps = -1;
                changed = true;
            }
            seg.subSyncedCards = lives.size();
            /* 已挂的卡逐张同步 */
            for (SubLive live : lives) {
                if (live == null || live.cardRoot == null) continue;
                if (syncOneSubCard(live)) changed = true;
            }
            if (seg.subLine.getChildCount() > 0
                    && seg.subLine.getVisibility() != View.VISIBLE) {
                seg.subLine.setVisibility(View.VISIBLE);
            }
        } catch (Exception ignored) {
        }
        return changed;
    }

    /**
     * 【2026-11-23 新·吐字动画的心脏】
     *
     * 33ms 一跳（约 30fps），每跳把两条水位线往目标文本推一点：
     *
     *   ① 思考链还没收：先把 shownThink 追到 reasoning 的末尾；追上了、而且正文
     *      已经开始了，就把思考链**自动收起**（主人要的「思考结束再自动闭上」）；
     *   ② 思考链收起之后才开始吐正文（「只有思考链闭上后才显示播放消息的吐字动画」）。
     *      没有思考链的模型直接走 ②。
     *
     * 速度：不是「每帧固定加几个字」，而是「剩下的字要在 TYPING_TAIL 秒内吐完」。
     * 这样短句大约 30 字/秒（一帧一个字，肉眼能看出在打字），长段落自动加速 ——
     * 正好是主人说的「字数越多动画越快」，而且无论多长，收尾时间都可预期。
     *
     * 【只有一个时钟】这个方法有两个入口：网络来新 delta 时、以及自己 postDelayed 续下一跳。
     * 若两边都直接调它，同一时刻会叠出好几条互相独立的循环，各自都在推进水位线 ——
     * 表现就是「吐字突然变快几倍」。所以用 ticking 做闸门：只有没在跑的那一次才真跑，
     * 其余的只是把新文本塞进 replyTarget（外面已经做了），这一跳自然会把新内容吃进去。
     */
    private void pumpTurn(Turn turn) {
        if (!isCurrentTurn(turn)) {
            turn.ticking = false;
            return;
        }
        if (turn.ticking) return;      // 已经有一条循环在跑，让它继续
        turn.ticking = true;
        tickTurn(turn);
    }

    private void tickTurn(Turn turn) {
        if (!isCurrentTurn(turn)) {
            turn.ticking = false;
            return;
        }
        long now = android.os.SystemClock.uptimeMillis();
        float dt = turn.lastTickAt == 0 ? 0.033f : (now - turn.lastTickAt) / 1000f;
        turn.lastTickAt = now;
        if (dt > 0.2f) dt = 0.2f;          // 切后台回来别一口气吐几千字
        if (dt < 0.016f) dt = 0.016f;

        /* 【1.1.29 加·粘性贴底】以前只看瞬时 isNearBottom()（120px）：思考链流式吐字时
         * 主人上滑看历史会误判成"不再跟随"，滑回底部后若一帧长高 >120px 又判成"离开了"，
         * 结果不再自动跟随。现在叠一层 stickBottom：滚动监听里按 gap ≤ 24dp 重算，
         * 回到底部即恢复跟随；只有真正往上翻（gap 变大）才清掉。 */
        boolean atBottom = stickBottom || isNearBottom();
        boolean changed = false;

        if (turn.segs.isEmpty()) turn.segs.add(new Seg());
        if (turn.uiSeg < 0) turn.uiSeg = 0;

        /* 【1.1.24 加·按段】跳过被敷衍闸收掉的段（「知道了」那段）：气泡整批摘掉 */
        while (turn.uiSeg < turn.segs.size() && turn.segs.get(turn.uiSeg).hidden) {
            Seg hide = turn.segs.get(turn.uiSeg);
            if (!hide.bubbleHidden) {
                hide.bubbleHidden = true;
                removeSegViews(turn, hide);
                hideSegWaitBubble(hide); /* 【1.1.100】被收掉的段连它的尾巴等待行一起摘 */
                changed = true;
            }
            turn.uiSeg++;
            if (turn.uiSeg < turn.segs.size()) beginUiSeg(turn, turn.segs.get(turn.uiSeg));
        }
        if (turn.uiSeg >= turn.segs.size()) {
            if (turn.netDone) {
                completeTurn(turn);
                return;
            }
            ui.postDelayed(() -> tickTurn(turn), 33);
            return;
        }

        Seg cur = turn.segs.get(turn.uiSeg);
        if (!cur.uiBuilt) beginUiSeg(turn, cur);
        turn.buildingSeg = cur;

        /* ── ① 思考链（当前段自己的） ── */
        String thinkTarget = cur.reasoning.toString();
        if (turn.thinkBody != null && !turn.thinkClosed) {
            if (!turn.thinkOpened && thinkTarget.length() > 0) {
                turn.thinkOpened = true;
                if (turn.thinkBox != null) turn.thinkBox.setVisibility(View.VISIBLE);
                turn.thinkBody.setVisibility(View.VISIBLE);
                if (turn.thinkHead != null) turn.thinkHead.setText("思考中 ▴");
                changed = true;
            }
            if (turn.shownThink < thinkTarget.length()) {
                int step = typeStep(thinkTarget.length() - turn.shownThink, dt);
                turn.shownThink = Math.min(thinkTarget.length(), turn.shownThink + step);
                turn.thinkBody.setText(thinkTarget.substring(0, turn.shownThink));
                changed = true;
            }
            boolean thinkDrained = turn.shownThink >= thinkTarget.length();
            boolean replyStarted = !cur.text.isEmpty() || cur.roundDone || turn.netDone;
            if (thinkDrained && replyStarted) {
                closeThinkBox(turn);
                changed = true;
            }
        } else if (turn.thinkBody != null) {
            /* 已经收起过了：思考可能还在零星追加（个别中转站会），照旧补上，但不重新展开 */
            if (turn.shownThink < thinkTarget.length()) {
                turn.shownThink = thinkTarget.length();
                turn.thinkBody.setText(thinkTarget);
            }
        }

        /* ── ② 正文（当前段；按 [[气泡]] 实时拆成多个气泡） ── */
        boolean thinkGateOpen = turn.thinkBody == null || turn.thinkClosed;
        if (thinkGateOpen) {
            turn.replyTarget = cur.text;
            int targetLen = cur.text.length();
            if (turn.shownReply < targetLen) {
                int step = typeStep(targetLen - turn.shownReply, dt);
                turn.shownReply = Math.min(targetLen, turn.shownReply + step);
                changed = true;
            } else if (turn.shownReply == 0 && cur.reasoning.length() > 0
                    && !cur.roundDone && !turn.netDone) {
                if (cur.bubbles.isEmpty() || turn.bubble == null) {
                    // 还没气泡就不画
                } else if (!"思考中…".equals(cur.bubbleShown.get(0))) {
                    cur.bubbles.get(0).setText("思考中…");
                }
            }
            if (turn.shownReply > 0 || !cur.bubbles.isEmpty()) {
                if (renderLiveSeg(turn, cur)) changed = true;
            }
        }
        turn.buildingSeg = null;

        /* 工具行跟着当前段刷新（点了展开/新完成一个都靠它对齐） */
        if (syncToolLines(turn)) changed = true;
        /* 【#815】子卡跟着当前段刷新：新步骤追加/标题状态变就靠它对齐；
         * 没开过子卡的段 syncSubCards 直接返回 false，不进任何视图操作。 */
        if (syncSubCards(turn)) changed = true;

        /* 【1.1.100】本段已产出的图/文件立刻画在段末（不等整轮收尾）：
         * 她在思考链里说「发你了」就真能立刻看见，不用等一轮结束整列重画才冒出来 */
        if (drawLiveArtifacts(turn, cur)) changed = true;

        /* 当前段吐完/想完，后面还有段（工具循环下一轮 / 重问）→ 切到下一段（【#835】气泡节拍押后时先不切） */
        boolean curDrained = turn.shownReply >= cur.text.length() && !cur.bubbleHeld
                && (turn.thinkBody == null || turn.thinkClosed || turn.shownThink >= cur.reasoning.length());
        if (curDrained && turn.uiSeg < turn.segs.size() - 1) {
            if (!turn.thinkClosed && turn.thinkBody != null) closeThinkBox(turn);
            turn.uiSeg++;
            Seg next = turn.segs.get(turn.uiSeg);
            if (!next.hidden && !next.uiBuilt) beginUiSeg(turn, next);
            Seg prevSeg = turn.segs.get(turn.uiSeg - 1);
            hideAllSegWaitBubbles(turn); /* 【1.1.100】切段先摘全轮旧尾巴等待行（新段占位气泡接管等待字），防多段叠两个 */
            changed = true;
        }

        /* 【1.1.98】最后一个字吐完但本轮还没完（等工具结果/下一轮）→ 段末另起等待气泡：
         * 条件是「当前段 uiSeg 是最后一个段且本段已吐完、turn 还没 netDone」；
         * 幂等（showSegWaitBubble 还在就不重建）；netDone 后 completeTurn 的
         * hideWaitRow（清占位+摘尾巴）统一收掉。 */
        boolean _curStillLast = turn.uiSeg == turn.segs.size() - 1;
        boolean _drainedNow = turn.shownReply >= cur.text.length() && !cur.bubbleHeld
                && (turn.thinkBody == null || turn.thinkClosed
                        || turn.shownThink >= cur.reasoning.length());
        if (_curStillLast && _drainedNow && !turn.netDone
                && !cur.hidden && !cur.bubbles.isEmpty()
                /* 【1.1.102】本拍刚切过段时 cur 已不是 uiSeg 那一段（新段占位气泡已接管
                 * 等待字）：按旧段引用补尾巴就是叠两个的漏口，段不一致直接不补 */
                && turn.uiSeg >= 0 && turn.uiSeg < turn.segs.size()
                && turn.segs.get(turn.uiSeg) == cur) {
            if (showSegWaitBubble(turn, cur)) changed = true;
        }
        if (changed && atBottom) followBottom(turn);
        /* 【1.1.23 加】吐字/思考有变化时节流写草稿（~800ms 一次）：清后台被杀也不丢已说出的字 */
        if (changed) {
            long nowMs = SystemClock.uptimeMillis();
            if (nowMs - turn.lastDraftSave > 800L) {
                turn.lastDraftSave = nowMs;
                writeTurnDraft(turn);
            }
        }

        /* ── ③ 收尾判定（所有段都吐完、当前停在最后一段；【#835】等被气泡节拍押后的气泡落位） ── */
        boolean replyDrained = turn.shownReply >= cur.text.length() && !cur.bubbleHeld;
        boolean thinkDrained = turn.thinkBody == null || turn.thinkClosed
                || turn.shownThink >= cur.reasoning.length();
        boolean onLastSeg = turn.uiSeg >= turn.segs.size() - 1;
        if (turn.netDone && onLastSeg && replyDrained && thinkDrained) {
            completeTurn(turn);
            return;
        }

        /* 还没完：续下一跳。网络已经收完但没吐完时同样要继续跳 */
        ui.postDelayed(() -> tickTurn(turn), 33);
    }

    /**
     * 【1.1.24 加·按段】界面切到某一段时给它立视图：
     * 一条新的助手气泡行（占位）+ 该段自己的思考框（藏在 index 0）。
     */
    private void beginUiSeg(Turn turn, Seg seg) {
        if (seg == null || seg.uiBuilt) return;
        seg.uiBuilt = true;
        turn.buildingSeg = seg;
        clearWaitingPlaceholders(turn);
        hideAllSegWaitBubbles(turn); /* 【1.1.100】新段占位气泡带等待字了，别段尾巴等待行先摘干净（全轮只留一个） */
        /* 【1.1.98 改】新段占位气泡初值画等待字：上一段文字吐完、本轮没结束
         * （工具循环下一轮/重问）时，等待字就在新段气泡里继续显示，首字出现整段替换。 */
        TextView b = addBubble("assistant", WAIT_TEXT);
        if (b == null) return;
        seg.bubbles.clear();
        seg.bubbleShown.clear();
        seg.bubbles.add(b);
        seg.bubbleShown.add(WAIT_TEXT);
        try {
            View row = (View) b.getParent().getParent();
            seg.rows.add(row);
            turn.rowViews.add(row);
        } catch (Exception ignored) {
        }
        turn.bubble = b;
        turn.toolLine = null;
        seg.toolLine = null;
        seg.toolSynced = -1;
        seg.toolSyncedPending = null;
        /* 【#815】新段立子卡区记账清零：subLives 是网络侧先攒的（子线程先开卡），
         * 界面切到本段时从头画——已建卡的 cardRoot 指向旧视图树会被整列重画摘掉，
         * 这里把本段所有活卡的 cardRoot/drawnSteps 清回未画，syncSubCards 重新挂。 */
        seg.subLine = null;
        seg.subSyncedCards = 0;
        for (SubLive _sl : seg.subLives) {
            if (_sl != null) {
                _sl.cardRoot = null;
                _sl.drawnSteps = -1;
                _sl.stepViews.clear();
                _sl.stepHeads.clear();
            }
        }
        turn.shownReply = 0;
        turn.shownThink = 0;
        turn.thinkClosed = false;
        turn.thinkOpened = false;
        try {
            LinearLayout bubbleBox = (LinearLayout) b.getParent();
            LinearLayout think = buildThinkBox(turn);
            think.setVisibility(View.GONE);
            LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            tlp.bottomMargin = Ui.dp(this, 6);
            bubbleBox.addView(think, 0, tlp);
        } catch (Exception e) {
            turn.thinkBox = null;
            turn.thinkBody = null;
            turn.thinkHead = null;
        }
        turn.buildingSeg = null;
    }

    /**
     * 【1.1.24 加·流式实时分气泡】当前段已吐出的前缀按 [[气泡]] 实时切段：
     * 第 1 段画在该段第一条气泡上，后面每多一段就新建一个独立气泡行；
     * 每个气泡只在自己那段文字变了才重渲染。
     * @return 界面是否有变化
     */
    private boolean renderLiveSeg(Turn turn, Seg cur) {
        boolean changed = false;
        try {
            if (cur.bubbles.isEmpty()) return false;
            turn.bubble = cur.bubbles.get(0);
            /* 【1.1.28 加】先剥零宽字符再切段：模型把 U+200B 当正文占位时，
             * parts 为空 → 保持占位/思考中，不会把气泡 setText 成看不见的空白。 */
            List<String> parts = BubbleSplit.splitLive(ChatMd.stripInvisible(turn.replyTarget.substring(0, turn.shownReply)));
            if (parts.isEmpty()) {
                cur.bubbleHeld = false;
                if (turn.shownReply == 0 && cur.reasoning.length() > 0
                        && !cur.roundDone && !turn.netDone) {
                    if (!"思考中…".equals(cur.bubbleShown.get(0))) {
                        cur.bubbleShown.set(0, "思考中…");
                        cur.bubbles.get(0).setText("思考中…");
                        changed = true;
                    }
                }
                return changed;
            }
            boolean _held = false;
            for (int i = 0; i < parts.size(); i++) {
                String part = parts.get(i);
                while (cur.bubbles.size() <= i) {
                    /* 【#835 加·气泡逐条冒出】除第一条外，新气泡按 BubblePace 最短间隔露面：
                     * 没到节拍本拍先不建（break 出循环，33ms 后的下一拍再补），
                     * 免得汇报一连串短气泡「一次性全冒出来」。 */
                    if (i > 0) {
                        long _now = android.os.SystemClock.uptimeMillis();
                        if (!BubblePace.canReveal(_now, cur.nextBubbleRevealAt)) { _held = true; break; }
                        cur.nextBubbleRevealAt = BubblePace.afterReveal(_now);
                    }
                    /* 新气泡出现：上一个气泡/段末挂着的等待字先清掉（全轮只留一个等待行，1.1.100） */
                    if (i > 0) { clearWaitingPlaceholder(cur); hideSegWaitBubble(cur); }
                    TextView nb = addBubble("assistant", " ");
                    if (nb == null) break;
                    cur.bubbles.add(nb);
                    cur.bubbleShown.add("");
                    try {
                        View row = (View) nb.getParent().getParent();
                        cur.rows.add(row);
                        turn.rowViews.add(row);
                    } catch (Exception ignored) {
                    }
                    changed = true;
                }
                if (i >= cur.bubbles.size()) break;
                if (!part.equals(cur.bubbleShown.get(i))) {
                    String _prevShown = cur.bubbleShown.get(i);
                    cur.bubbleShown.set(i, part);
                    if (cur.bubbles.get(i).getVisibility() != View.VISIBLE) {
                        cur.bubbles.get(i).setVisibility(View.VISIBLE);
                    }
                    /* 【1.1.92 改·流式增量渲染】长段是「整段不断重排」的元凶：每 tick 把已吐
                     * 前缀全文 ChatMd.render 一遍 + setText，长文 O(n²)。这里改 append：
                     * bubbleShown 存的 _prevShown 是上次的 part 原文（不是渲染结果；
                     * 「思考中…」占位只在 parts 为空的旁路分支写，见 11997 行），
                     * 气泡上次显示的就是 _prevShown 的渲染结果（或占位「思考中…」/空白），
                     * 本次只把新增尾巴 append 上去。前提是新文本纯追加（前缀包含旧文本）
                     * 且无代码围栏（代码围栏要等 codeSeg 完整渲染，不能半截 append 出假框），
                     * 不满足就退回整段 setText。占位文本（思考中…）不是正文前缀，先清掉。
                     * 渲染口径：append 的是 ChatMd.render(新增尾巴)——加粗 **跨增量的中间
                     * 态会短暂露**（「**字」还没闭合时按普通字画，闭合后 append 的尾巴带
                     * 剩余 **，仍可能露一两个星号）；这是流式中间态的固有取舍，收尾重画
                     * 时按全文 ChatMd.render 纠正。 */
                    /* 【1.1.92 更正·上一条注释写错了】_prevShown 里存的不是「上次显示的
                     * 渲染文本」，是上次的 part 原文（bubbleShown.set(i, part)）；占位「思考中…」
                     * 只在 parts 为空的旁路分支 setText（11997 行），那时 bubbleShown.get(0)
                     * 被写成字面量「思考中…」（11998 行）——所以下面那两个占位比较成立，
                     * 但由这里明说，别再误读成 bubbleShown 存渲染结果。 */
                    String _plainPart = (i == 0) ? BubbleSplit.stripForStream(part) : part;
                    String _plainPrev = (i == 0) ? BubbleSplit.stripForStream(_prevShown) : _prevShown;
                    boolean _appendOk = _plainPart.startsWith(_plainPrev)
                            && !ChatMd.hasCode(_plainPart)
                            && !"思考中…".equals(_prevShown)
                            && !WAIT_TEXT.equals(_prevShown);
                    if (_appendOk) {
                        String _add = _plainPart.substring(_plainPrev.length());
                        if (!_add.isEmpty()) {
                            cur.bubbles.get(i).append(ChatMd.render(_add));
                        }
                    } else {
                        cur.bubbles.get(i).setText(ChatMd.render(_plainPart));
                    }
                    changed = true;
                }
            }
            cur.bubbleHeld = _held;
        } catch (Exception ignored) {
        }
        return changed;
    }

    /** 【1.1.24 加】把某一段在列表里占的行全摘掉（敷衍段隐藏 / 失败清场用）。 */
    private void removeSegViews(Turn turn, Seg seg) {
        if (seg == null) return;
        try {
            for (View row : new ArrayList<>(seg.rows)) {
                list.removeView(row);
                turn.rowViews.remove(row);
            }
            seg.rows.clear();
            seg.bubbles.clear();
            seg.bubbleShown.clear();
            hideSegWaitBubble(seg); /* 【1.1.100】段行清掉时尾巴等待行引用一并清零 */
            seg.drawImgs = 0;
            seg.drawFiles = 0;

            seg.drawVoices = 0;
            seg.toolLine = null;
            seg.toolSynced = -1;
            seg.toolSyncedPending = null;
            seg.uiBuilt = false;
        } catch (Exception ignored) {
        }
    }

    /**
     * 一跳该吐几个字。
     *
     * 目标：剩下的字在 {@link #TYPING_TAIL} 秒内吐完。
     * 下限 1 个字/跳（≈30 字/秒）—— 短句也得让主人看见字在往外冒，
     * 不能因为「只剩两个字」就一帧全画完。
     */
    private static final float TYPING_TAIL = 1.1f;

    private static int typeStep(int remaining, float dt) {
        int step = (int) Math.ceil(remaining * dt / TYPING_TAIL);
        return step < 1 ? 1 : step;
    }

    /** 思考结束：把折叠框自动收起来，标题换成最终字数（按当前段）。 */
    private void closeThinkBox(Turn turn) {
        turn.thinkClosed = true;
        int n = turn.uiSeg >= 0 && turn.uiSeg < turn.segs.size()
                ? turn.segs.get(turn.uiSeg).reasoning.length() : turn.reasoning.length();
        if (turn.thinkBody != null) {
            turn.thinkBody.setVisibility(View.GONE);
            if (turn.uiSeg >= 0 && turn.uiSeg < turn.segs.size()) {
                turn.thinkBody.setText(turn.segs.get(turn.uiSeg).reasoning.toString());
            }
        }
        if (turn.thinkHead != null) {
            turn.thinkHead.setText("已思考 " + n + " 字 ▾");
        }
    }

    /**
     * 【2026-11-23 拆出来的】一轮真正结束时的收尾。
     *
     * 以前这些散在 finishTurn 里，现在要等吐字吐完才做，所以单独提出来：
     * 收 activeTurn、复位按钮、摘贴底监听、把最终文本落定。
     */
    private void completeTurn(Turn turn) {
        turn.ticking = false;
        /* 【1.1.98】整轮收尾：清掉还挂着等待字的占位气泡 + 摘段末等待气泡
         * （completeTurn 随后整列重画，先摘是防分帧重画迟到时残留到收尾后） */
        hideWaitRow(turn);
        endLiveTurn(turn);
        if (turn.followCleanup != null) {
            turn.followCleanup.run();
            turn.followCleanup = null;
        }
        setBusy(false);
        /* 【1.1.29 加】本轮期间切过深浅色（showLook 里挂的 pendingRelaunch）：现在这一轮
         * 已经收尾、落盘也完成了，才整屏重建换主题。先 endLiveTurn/摘监听再重建，
         * 免得新 Activity 的 attachLiveTurn 又把刚结束的回合接回去。 */
        if (pendingRelaunch) {
            pendingRelaunch = false;
            recreate();
            return;
        }
        /* 【1.1.28 加】纯零宽字符（U+200B）不算回复正文：不 setText，免得留一个空白气泡；
         * 随后的 render() 也会因为剥完为空而跳过这条消息（只有工具/思考就画工具/思考）。 */
        String _visReply = ChatMd.stripInvisible(turn.finalReply);
        /* 【1.1.76 修·流式大气泡冻在屏上】收尾预渲染以前把含 [[气泡]] 标记的全文
         * setText 进当前单个气泡、等下一帧 render() 重画拆分；长会话走分帧渲染时
         * 重画那一帧被挡在后面，屏幕就停在满屏标记的大气泡上（图：大气泡+原样露的标记）。
         * 改：预渲染只放拆好的第一段——分帧挡住时停住的也是拆好的段，不再难看；
         * 完整拆分仍由下面 render() 的 renderOneMessage/renderPartsMessage 做。 */
        java.util.List<String> _segs = splitSegments(_visReply);
        String _firstSeg = _segs.isEmpty() ? _visReply : _segs.get(0);
        if (!_visReply.isEmpty()
                && ChatMd.hasCode(_firstSeg) && turn.bubble != null
                && turn.bubble.getParent() instanceof LinearLayout) {
            /* 带代码围栏：先按老路径把第一段的代码框画上（随后统一重画仍会按 [[气泡]] 拆成多个气泡） */
            renderAssistantBody((LinearLayout) turn.bubble.getParent(), turn.bubble, _firstSeg);
        } else if (turn.bubble != null && !_firstSeg.isEmpty()) {
            /* 收尾先把第一段渲染到当前气泡（同一帧不闪空白、不留半截标记），紧接着下面统一重画拆分 */
            turn.bubble.setText(ChatMd.render(_firstSeg));
        }
        if (turn.thinkBody != null) {
            int n = turn.uiSeg >= 0 && turn.uiSeg < turn.segs.size()
                    ? turn.uiSeg : turn.segs.size() - 1;
            if (n >= 0 && n < turn.segs.size()) {
                turn.thinkBody.setText(turn.segs.get(n).reasoning.toString());
            } else {
                turn.thinkBody.setText(turn.reasoning.toString());
            }
        }
        /**
         * 【1.1.23 改·每段话 / 每张图 / 每个文件独立气泡】
         *
         * 流式时还是一个气泡在长（字一点点出来）；收尾这一次统一重画整列：
         * render() 里按她自己写的 [[气泡]] 标记把正文拆成多个独立气泡，
         * 图片/文件（producedImages/producedFiles 已经随消息落盘）也各画各的气泡。
         * 存档里仍是一条 assistant 消息（上下文不变，只是显示拆开）。
         */
        boolean atBottom = isNearBottom();
        /* 【1.1.16】重画前明确「这次要到底」，别让 render() 去读 scrollMemory 旧坐标 */
        scrollToBottomNext = true;
        /* 【1.1.82 修·两份小气泡】收尾必须强制整列重画：流式阶段建的那套气泡
         * （每段一句 [[气泡]] 切出来的小气泡 + 工具行 + 思考框）整批删掉，再按落盘消息
         * 重画一遍。以前调普通 render()，记账（renderedCount）若恰好等于「末尾-1」
         * 就误判 appendOnly 只补画末条，流式那套不删、落盘那套再画一份 → 屏幕两份小气泡。
         * 根上加铅封：renderForceFull() 绝不许走增量补条。 */
        renderedCount = -1;
        renderForceFull();
        if (renderChunkPending) {
            /* 【1.1.32 加】长会话分帧渲染还没画完：尾气泡等 finishRender 落位后由 settlePendingTail 补上 */
            pendingTailTurn = turn;
        }
        if (atBottom) {
            scrollToBottomReliably();
            /* 【1.1.21 修】重画后图片是异步解码落位的，2.5 秒内持续贴底，
             * 免得图落位把最后几行顶到屏幕外（主人碰屏幕就停）。 */
            pinToBottomFor(2500);
        }
        /* 【1.1.23 加】重画后拿最后一条正文气泡给「听她说」按钮当锚点
         * 【1.1.32】分帧渲染未完成时这里不覆盖（等 settlePendingTail） */
        if (!renderChunkPending) turn.bubble = renderTailBubble;
        /* 【1.1.82 修·兜底自检】流式行若还有残在列里（不在上面整列重画的窗口内），
         * 说明这次重画没把它们删干净——直接从 list 摘掉，宁可少画也不留两份。 */
        try {
            if (turn.rowViews != null) {
                for (View rv : new java.util.ArrayList<>(turn.rowViews)) {
                    if (rv != null && rv.getParent() == list) list.removeView(rv);
                }
                turn.rowViews.clear();
            }
        } catch (Exception ignored) {}
        /**
         * 【2026-11-23 加·她说完之后能出声】
         *
         * 开关在「小鱼说话」面板里（K_TTS_AUTO）。默认**关** ——
         * 手机上突然冒出一句话会吓人一跳（尤其在地铁/会议室）。
         * 开着的时候也不自动播，只给气泡挂一个「听」按钮：
         * 主人点了才念。这样「有语音」和「不打扰」两头都占住。
         */
        if (turn.finalReply != null && !turn.finalReply.isEmpty()
                && sp.getBoolean(K_TTS_AUTO, false)) {
            attachSpeakButton(turn);
        }
    }

    /**
     * 给她这条回复挂一个「听」按钮。
     *
     * 挂在气泡下方（思考框的反方向），点一次：合成 → 播放 → 按钮变「在放…」，
     * 播完变回「听」。合成结果落盘缓存，同一个文件重复点不再请求网络 ——
     * 手机上每点一次都跑一趟合成，流量和延迟都不划算。
     */
    private void attachSpeakButton(Turn turn) {
        if (turn.bubble == null) return;
        try {
            LinearLayout box = (LinearLayout) turn.bubble.getParent();
            final String text = turn.finalReply;
            final TextView btn = Ui.text(this, "🔊 听她说", 12.5f, Ui.ACCENT, true);
            btn.setPadding(0, Ui.dp(this, 7), Ui.dp(this, 6), 0);
            btn.setContentDescription("把这条回复念出来");
            final boolean[] busy = {false};
            btn.setOnClickListener(v -> {
                if (busy[0]) return;
                String playing = com.xiaoyu.agent.mobile.voice.VoiceRecorder.playingPath();
                if (playing != null) {
                    com.xiaoyu.agent.mobile.voice.VoiceRecorder.stopPlayback();
                    btn.setText("🔊 听她说");
                    return;
                }
                busy[0] = true;
                btn.setText("合成中…");
                final String voiceId = sp.getString(K_TTS_VOICE,
                        com.xiaoyu.agent.mobile.net.EdgeTts.DEFAULT_VOICE);
                new Thread(() -> {
                    try {
                        byte[] mp3 = com.xiaoyu.agent.mobile.net.EdgeTts.synthesize(text, voiceId);
                        File out = com.xiaoyu.agent.mobile.voice.VoiceStore.newSpeech(this, voiceId);
                        try (java.io.FileOutputStream fos = new java.io.FileOutputStream(out)) {
                            fos.write(mp3);
                        }
                        ui.post(() -> {
                            String err = com.xiaoyu.agent.mobile.voice.VoiceRecorder.play(out, () -> {
                                busy[0] = false;
                                btn.setText("🔊 听她说");
                            });
                            busy[0] = false;
                            if (err != null) {
                                btn.setText("🔊 听她说");
                                Toast.makeText(LocalChatActivity.this, err, Toast.LENGTH_SHORT).show();
                            } else {
                                btn.setText("⏸ 停一下");
                            }
                        });
                    } catch (Throwable e) {
                        ui.post(() -> {
                            busy[0] = false;
                            btn.setText("🔊 听她说");
                            Toast.makeText(LocalChatActivity.this,
                                    "念不出来：" + e.getMessage(), Toast.LENGTH_LONG).show();
                        });
                    }
                }, "xiaoyu-speak").start();
            });
            box.addView(btn);
        } catch (Exception e) {
            /* 挂不上就算了，正文本身在，不影响读 */
        }
    }

    /**
     * 【2026-11-23 改·网络收完只是「收进目标」，不再是「画完」】
     *
     * 老版本这里一进来就 activeTurn = null、setBusy(false)、updateReply 全量 setText ——
     * 于是模型一说完，屏幕上"啪"地就是整段文字，中间没有过程。
     * 主人明确要「哪怕实际早就说完了也要播放动画」，所以这里改成：
     *
     *   1) 把最终文本/错误塞进 turn（目标），标记 netDone；
     *   2) **此时还不动界面**，activeTurn 继续留着、按钮继续显示「停止」；
     *   3) 交给 pumpTurn 慢慢吐，吐完了由 completeTurn 真正收尾（收 activeTurn、落定文本）。
     *
     * 存档放在这里做（历史立刻就是完整的），而不是等动画放完 ——
     * 否则主人在动画中途杀掉应用，这一轮回复就丢了。
     */
    private void finishTurn(Turn turn, String reply, String error) {
        if (!isCurrentTurn(turn)) return;
        if (reply != null) {
            try {
                appendAssistantReply(turn.session, turn, reply);
                save();
                /* 【1.1.108】回复落盘立刻发完成提醒——但只在界面不在前台时发（前台主人正看着，不重复弹）。
                 * appendAssistantReply 有 replyAppended 幂等，这里的发送也只会进一次：三路补记都落不下第二次。 */
                maybeNotifyReplyDone(turn, reply);
                /* 【1.1.23 加】回复已落进历史，在途草稿没用了 */
                clearDraft();
            } catch (JSONException e) {
                error = "无法保存模型回复";
                reply = null;
            }
        }
        if (reply != null) {
            turn.finalReply = reply;
            /* 目标以网络为准：个别模型最后一个 delta 之后正文不再追加，这里对齐一下，
             * 免得水位线追不到末尾、动画永远放不完。 */
            turn.replyTarget = reply;
            turn.netDone = true;
            for (Seg seg : turn.segs) {
                seg.netDone = true;
                seg.roundDone = true;
            }
            pumpTurn(turn);        // 立刻推一跳，别等下一个 postDelayed
            return;
        }
        // 失败：不进入历史，也不播动画，直接把占位气泡换成错误气泡。
        finalizeFailedTurn(turn, error);
    }

    /**
     * 【1.1.13 抽】把这一轮回复追加进会话历史：正文 + 思考链 + generate_image 画出来的图。
     * 从 finishTurn 里抽出来，是因为「界面不在时网络先收完」也要能在 attachLiveTurn 里补记。
     */
    private static void appendAssistantReply(Session session, Turn turn, String reply) throws JSONException {
        /* 【1.1.83 防重复落盘】本轮已落过就不再落第二条（图/文件跟着第一条走，位置才对） */
        if (turn != null && turn.replyAppended) return;
        JSONObject keep = new JSONObject().put("role", "assistant").put("content", reply);
        /* 思考链也存档：重开这个会话时折叠框里还能点开看当时怎么想的。
         * 只存纯文本，不含任何请求字段 —— 下次发给模型的是 content，不带 reasoning。 */
        if (turn.reasoning.length() > 0) {
            keep.put("reasoning", turn.reasoning.toString());
        }
        /* 【2026-12-23 加】generate_image 画出来的图挂在回复上，重开这个会话还看得见 */
        if (!turn.producedImages.isEmpty()) {
            JSONArray imgs = new JSONArray();
            for (String n : turn.producedImages) imgs.put(n);
            keep.put("images", imgs);
        }
        /* 【1.1.23 加·每个文件独立气泡】本轮 send_file 交出去的文件也随消息存档 */
        if (turn != null && !turn.producedFiles.isEmpty()) {
            JSONArray fs = new JSONArray();
            for (JSONObject fo : turn.producedFiles) fs.put(fo);
            if (fs.length() > 0) keep.put("files", fs);
        }
        /* 【1.1.24 加·按段存档】每段的正文 / 思考 / 工具记录存进 parts：
         * 重开这个会话时，每段各自的思考框、可点开的工具灰字、气泡都能原样重放。 */
        if (turn != null) {
            JSONArray parts = turn.partsJson();
            if (parts != null && parts.length() > 0) keep.put("parts", parts);
        }
        /* 【2026-12-31 修·插话跑位】主人报：插话的消息在一轮结束后跑到最新消息位置。
         * 原来先落回复再落插话 → 存档里插话 user 消息排在整条回复**后面**，渲染就到了
         * 最新位置。现在先落插话再落回复，顺序与消费时刻一致（插话发生在回复生成期间）；
         * 气泡在回复里的精细位置由 _atChars 钉（渲染层原机制不变）。 */
        appendSteerArchive(session, turn);
        session.messages.put(keep);
        /* 落盘成功标记：三路（finishTurn / attach 补记 / 停止）只许落一次 */
        if (turn != null) turn.replyAppended = true;
    }

    /** 【1.1.13 抽】失败收尾：不进入历史，占位气泡换成错误气泡（没有气泡时直接出错误气泡）。 */
    private void finalizeFailedTurn(Turn turn, String error) {
        turn.finalError = error == null ? "未知错误" : error;
        /* 【#775/#776·D】失败不删半截：已经吐出的正文先落进历史（界面气泡也留着），
         * 只把错误说明挂在下面。没吐过字（连接就失败）才走原来的「删占位气泡」老路。 */
        /* 【2026-12-31 修】失败收尾的 half 用**全量口径**（含隐藏段）——上过屏的内容不许丢 */
        String half = turn.assembledText(true);
        if (half.isEmpty() && turn.partialText != null && !turn.partialText.trim().isEmpty()) {
            half = turn.partialText;
        }
        JSONArray _failParts = turn.partsJson();
        boolean keepHalf = (!half.isEmpty() || (_failParts != null && _failParts.length() > 0))
                && !turn.replyAppended;
        if (keepHalf) {
            try {
                appendAssistantReply(turn.session, turn, half);
            } catch (JSONException ignored) {
            }
        } else if (_failParts != null && _failParts.length() > 0 && !turn.replyAppended) {
            /* 【2026-12-31 修】正文一个字没有、但段里有思考/工具/子卡痕迹：也落一条，
             * 否则过程整批蒸发，下一轮模型失忆。 */
            try {
                appendAssistantReply(turn.session, turn, "（回复未完成：这里只有过程记录，正文没来得及写。）");
            } catch (JSONException ignored) {
            }
        }
        /* 【1.1.90】失败轮没有成功落盘路：本轮插话单独补写进历史并保存，
         * 不然主人插的话模型在请求里见过、历史里却没有，下一轮直接失忆。 */
        try {
            appendSteerArchive(turn.session, turn);
            save();
        } catch (JSONException ignored) {
        }
        turn.netDone = true;
        turn.ticking = false;
        endLiveTurn(turn);
        /* 【1.1.23 加】这一轮失败收尾，在途草稿清掉（避免下次启动被当成半截回复恢复） */
        clearDraft();
        if (turn.followCleanup != null) {
            turn.followCleanup.run();
            turn.followCleanup = null;
        }
        setBusy(false);
        /* 【1.1.29 加】本轮期间切过深浅色：失败也要换主题。错误气泡不在历史里、重建后会没，
         * 先用 Toast 把原因留在屏上，再重建。 */
        if (pendingRelaunch) {
            pendingRelaunch = false;
            Toast.makeText(this, "回复未完成：" + turn.finalError, Toast.LENGTH_LONG).show();
            recreate();
            return;
        }
        boolean atBottom = isNearBottom();
        /* 【#776·D】半截已落历史：正文气泡留着别摘（摘了就只剩错误气泡，像整句没说过） */
        if (!keepHalf) removeReplyBubble(turn);
        /* 【1.1.98】失败收尾清等待字（removeReplyBubble 已摘正文行，这里补清占位尾巴） */
        hideWaitRow(turn);
        addErrorBubble("回复未完成：" + turn.finalError);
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

        TextView b = Ui.selectable(this, text, 15, Ui.ERR_TEXT, false);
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

    /** 【#775】无工具路径的 HTTP 失败（带状态码）：供请求级重试与首字前切换判状态。 */
    private static final class AskHttpException extends Exception {
        final int status;
        final long retryAfterMs;

        AskHttpException(int status, String message, long retryAfterMs) {
            super(message);
            this.status = status;
            this.retryAfterMs = retryAfterMs;
        }
    }

    /** 【#776】无工具路径断流（已吐字）：半截正文带走，失败收尾据它保留、不删气泡。 */
    private static final class AskDroppedException extends Exception {
        final String partialText;

        AskDroppedException(String partialText) {
            super("连接在回复结束前断开，已保留半截回复");
            this.partialText = partialText == null ? "" : partialText;
        }
    }

    /**
     * 【#775/#776·E】无工具直连：与 ToolLoop.askOnce 同口径——
     * 按 turn.protocol 拼端点与鉴权头（messages 走 x-api-key + anthropic-version）；
     * 连接错误与 429/5xx 走指数退避重试（NET_RETRY_MAX，与切换共用一本账）；
     * 首字前失败（连接失败/404/5xx/首字前 premature close）且配了备用协议时只切一次，
     * 已吐字后的断流绝不切协议（防重复正文），半截经 AskDroppedException 交失败收尾保留。
     */
    private static String askModel(Turn turn, Consumer<CharSequence> progress) throws Exception {
        String base = turn.baseUrl != null && !turn.baseUrl.isEmpty() ? turn.baseUrl : turn.url;
        String mdl = turn.payloadBody == null ? "" : turn.payloadBody.optString("model", "");
        String breakerId = base + "|" + mdl;
        String proto = com.xiaoyu.agent.mobile.net.ApiProtocol.norm(turn.protocol);
        String fb = com.xiaoyu.agent.mobile.net.ApiProtocol.normFallback(turn.fallbackProtocol);
        /* 熔断降级：主协议本进程已连续失败到线、且配了备用 → 直接从备用协议起步 */
        if (!fb.isEmpty() && !fb.equals(proto)
                && com.xiaoyu.agent.mobile.net.ApiProtocol.degraded(breakerId, proto)) {
            proto = fb;
        }
        boolean switched = false;
        int retried = 0;
        for (int attempt = 0; attempt <= com.xiaoyu.agent.mobile.net.ApiProtocol.NET_RETRY_MAX + 1; attempt++) {
            turn.throwIfCancelled();
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(com.xiaoyu.agent.mobile.net.ApiProtocol.endpoint(proto, base)).openConnection();
                turn.connection = c;
                c.setRequestMethod("POST");
                c.setConnectTimeout(20000);
                c.setReadTimeout(180000);
                c.setInstanceFollowRedirects(false);
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                if (com.xiaoyu.agent.mobile.net.ApiProtocol.MESSAGES.equals(proto)) {
                    c.setRequestProperty("x-api-key", turn.key);
                    c.setRequestProperty("anthropic-version", "2023-06-01");
                } else {
                    c.setRequestProperty("Authorization", "Bearer " + turn.key);
                }
                c.setRequestProperty("Accept", "text/event-stream, application/json");
                byte[] payload = buildPayload(turn, proto);
                c.setFixedLengthStreamingMode(payload.length);
                try (OutputStream os = c.getOutputStream()) {
                    turn.throwIfCancelled();
                    os.write(payload);
                }
                turn.throwIfCancelled();
                int code = c.getResponseCode();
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
                    long raMs = -1;
                    try {
                        String ra = c.getHeaderField("Retry-After");
                        if (ra != null) {
                            long sec = Long.parseLong(ra.trim());
                            if (sec > 0 && sec <= 120) raMs = sec * 1000L;
                        }
                    } catch (Exception ignored) { }
                    throw new AskHttpException(code, "接口返回 " + code + (brief.isEmpty() ? "" : "：" + brief), raMs);
                }
                String text = readReply(turn, c.getInputStream(), progress);
                com.xiaoyu.agent.mobile.net.ApiProtocol.noteOk(breakerId, proto);
                return text;
            } catch (AskDroppedException d) {
                /* 已吐字后断流：绝不切协议（防重复正文），半截交给失败收尾保留进历史 */
                turn.partialText = d.partialText;
                throw d;
            } catch (AskHttpException hs) {
                /* 首字前失败：先试切备用协议（只许切一次），没切通才落请求级重试账 */
                if (!switched && !fb.isEmpty() && !fb.equals(proto)
                        && com.xiaoyu.agent.mobile.net.ApiProtocol.shouldSwitch(0, hs.status, false, false)) {
                    int streak = com.xiaoyu.agent.mobile.net.ApiProtocol.noteFail(breakerId, proto);
                    String from = proto;
                    proto = fb;
                    switched = true;
                    android.util.Log.w("LocalChat", "协议切换：" + from + " 首字前 HTTP " + hs.status
                            + " → 备用 " + proto + "（熔断计数 " + streak + "/"
                            + com.xiaoyu.agent.mobile.net.ApiProtocol.FAIL_DEGRADE_AT + "）");
                    continue;
                }
                if (hs.status == 0) throw new IOException(hs.getMessage());
                if (com.xiaoyu.agent.mobile.net.ApiProtocol.isRetryableStatus(hs.status)
                        && retried < com.xiaoyu.agent.mobile.net.ApiProtocol.NET_RETRY_MAX) {
                    retried++;
                    long waitMs = hs.retryAfterMs > 0 ? hs.retryAfterMs
                            : com.xiaoyu.agent.mobile.net.ApiProtocol.retryBackoffMs(retried - 1);
                    Thread.sleep(waitMs);
                    continue;
                }
                throw new IOException(hs.getMessage());
            } catch (IOException ioe) {
                if (turn.cancelled) throw ioe;
                /* 连接期失败 = 首字前失败：先试切备用协议，再落连接重试账（与 ToolLoop 同口径） */
                if (!switched && !fb.isEmpty() && !fb.equals(proto)
                        && com.xiaoyu.agent.mobile.net.ApiProtocol.shouldSwitch(0, 0, true, false)) {
                    int streak = com.xiaoyu.agent.mobile.net.ApiProtocol.noteFail(breakerId, proto);
                    String from = proto;
                    proto = fb;
                    switched = true;
                    android.util.Log.w("LocalChat", "协议切换：" + from + " 连不上 → 备用 " + proto
                            + "（熔断计数 " + streak + "/" + com.xiaoyu.agent.mobile.net.ApiProtocol.FAIL_DEGRADE_AT
                            + "）：" + ioe.getMessage());
                    continue;
                }
                if (retried < com.xiaoyu.agent.mobile.net.ApiProtocol.NET_RETRY_MAX
                        && isRetryableConnectError(ioe)) {
                    retried++;
                    Thread.sleep(com.xiaoyu.agent.mobile.net.ApiProtocol.retryBackoffMs(retried - 1));
                    continue;
                }
                throw ioe;
            } finally {
                if (c != null) c.disconnect();
                turn.connection = null;
            }
        }
        throw new IOException("请求重试次数用尽");
    }

    /** 连接错误是否值得重试（与 ToolLoop.isRetryableConnectError 同口径）。 */
    private static boolean isRetryableConnectError(IOException e) {
        if (e == null) return false;
        if (e instanceof java.net.SocketTimeoutException || e instanceof java.net.ConnectException
                || e instanceof java.net.UnknownHostException || e instanceof java.net.SocketException) return true;
        String m = String.valueOf(e.getMessage());
        return m.contains("timed out") || m.contains("failed to connect")
                || m.contains("Unable to resolve host") || m.contains("Connection reset");
    }

    /**
     * 【#775】按协议从 turn.messages（内部 Chat 形态）重建请求体：
     * responses 无 temperature（extraBody 同名字段跳过）；messages 必填 max_tokens、system 走顶层。
     * 敷衍重问改 messages 后也走这里，保证重问与首发同协议同报文形制。
     */
    private static byte[] buildPayload(Turn turn, String proto) throws Exception {
        if (turn.messages == null) return turn.payload;
        String p = com.xiaoyu.agent.mobile.net.ApiProtocol.norm(proto);
        String mdl = turn.payloadBody == null ? "" : turn.payloadBody.optString("model", "");
        JSONObject body;
        if (com.xiaoyu.agent.mobile.net.ApiProtocol.RESPONSES.equals(p)) {
            body = new JSONObject().put("model", mdl)
                    .put("input", com.xiaoyu.agent.mobile.net.ApiProtocol.toResponsesInput(turn.messages))
                    .put("stream", true);
        } else if (com.xiaoyu.agent.mobile.net.ApiProtocol.MESSAGES.equals(p)) {
            JSONObject mp = com.xiaoyu.agent.mobile.net.ApiProtocol.toMessagesPayload(turn.messages);
            body = new JSONObject().put("model", mdl)
                    .put("messages", mp.optJSONArray("messages"))
                    .put("stream", true)
                    .put("max_tokens", 32768);
            if (mp.has("system")) body.put("system", mp.optString("system", ""));
        } else {
            body = new JSONObject().put("model", mdl)
                    .put("messages", turn.messages)
                    .put("stream", true)
                    .put("stream_options", new JSONObject().put("include_usage", true));
        }
        if (turn.extraBody != null) {
            java.util.Iterator<String> keys = turn.extraBody.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                if (com.xiaoyu.agent.mobile.net.ApiProtocol.RESPONSES.equals(p) && "temperature".equals(k)) continue;
                if (com.xiaoyu.agent.mobile.net.ApiProtocol.MESSAGES.equals(p)
                        && ("messages".equals(k) || "input".equals(k))) continue;
                body.put(k, turn.extraBody.get(k));
            }
        }
        return body.toString().getBytes(StandardCharsets.UTF_8);
    }

    /**
     * 【#775/#776·A/E】无工具路径读流：responses/messages 先过 StreamNorm 归一成 Chat delta
     * 形状再走同一套交付；sawFinish 判定——没见过正规收尾（[DONE] / finish_reason /
     * completed / message_stop）就关流 = 静默断流：已吐字抛 AskDropped（保半截），
     * 一个字都没来抛 AskHttpException(0) 交 askModel 的首字前切换分支。
     * 正文 → progress（气泡）；思考 → turn.reasoning（折叠框），两路分开（0.9.55 起的口径不变）。
     */
    private static String readReply(Turn turn, InputStream in, Consumer<CharSequence> progress) throws Exception {
        String proto = com.xiaoyu.agent.mobile.net.ApiProtocol.norm(turn.protocol);
        boolean isChat = com.xiaoyu.agent.mobile.net.ApiProtocol.CHAT.equals(proto);
        com.xiaoyu.agent.mobile.net.ApiProtocol.StreamNorm norm =
                isChat ? null : new com.xiaoyu.agent.mobile.net.ApiProtocol.StreamNorm(proto);
        BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        StringBuilder content = new StringBuilder();
        String line = readReplyLineOrDrop(turn, reader, content);
        if (line != null && line.startsWith("\uFEFF")) line = line.substring(1);
        while (line != null && line.trim().isEmpty()) line = readReplyLineOrDrop(turn, reader, content);
        if (line == null) throw new AskHttpException(0, "接口没有返回内容", -1);
        if (line.trim().startsWith("{")) {
            StringBuilder json = new StringBuilder(line);
            while ((line = readReplyLineOrDrop(turn, reader, content)) != null) json.append('\n').append(line);
            JSONObject whole = new JSONObject(json.toString());
            if (!isChat) whole = com.xiaoyu.agent.mobile.net.ApiProtocol.normalizeWholeNonStream(whole, proto);
            reportUsageFrom(turn, whole);
            JSONObject choice = firstChoice(whole);
            JSONObject message = choice == null ? null : choice.optJSONObject("message");
            String c0 = messageText(message, "content");
            return requireReply(c0.isEmpty() ? messageText(message, "reasoning_content") : c0);
        }

        StringBuilder data = new StringBuilder();
        boolean sawFinish = false;
        boolean done = false;
        while (!done) {
            if (line == null) {
                /* EOF：先把攒着的最后一帧处理掉，再按 sawFinish 判定（没收尾 = 静默断流） */
                if (data.length() > 0) {
                    String raw = data.toString().trim();
                    data.setLength(0);
                    if ("[DONE]".equals(raw)) {
                        sawFinish = true;
                    } else if (!raw.isEmpty()) {
                        JSONObject evt = new JSONObject(raw);
                        if (norm != null) {
                            evt = norm.feed(evt);
                            if (norm.sawFinish()) sawFinish = true;
                        }
                        if (evt != null) {
                            reportUsageFrom(turn, evt);
                            JSONObject ch = firstChoice(evt);
                            if (ch != null) {
                                JSONObject delta = ch.optJSONObject("delta");
                                String part = messageText(delta, "content");
                                String thought = messageText(delta, "reasoning_content");
                                if (!thought.isEmpty()) {
                                    turn.reasoning.append(thought);
                                    turn.curSeg().reasoning.append(thought);
                                    turn.reasoningDirty = true;
                                }
                                if (!part.isEmpty()) {
                                    content.append(part);
                                    progress.accept(content);
                                }
                                if (!messageText(ch, "finish_reason").isEmpty()) sawFinish = true;
                            }
                        }
                    }
                }
                break;
            }
            if (line.isEmpty()) {
                if (data.length() > 0) {
                    String raw = data.toString().trim();
                    data.setLength(0);
                    if ("[DONE]".equals(raw)) {
                        sawFinish = true;
                        done = true;
                    } else if (!raw.isEmpty()) {
                        JSONObject evt = new JSONObject(raw);
                        if (norm != null) {
                            evt = norm.feed(evt);
                            if (norm.sawFinish()) sawFinish = true;
                        }
                        if (evt != null) {
                            reportUsageFrom(turn, evt);
                            JSONObject choice = firstChoice(evt);
                            if (choice != null) {
                                JSONObject delta = choice.optJSONObject("delta");
                                String part = messageText(delta, "content");
                                String thought = messageText(delta, "reasoning_content");
                                if (!thought.isEmpty()) {
                                    turn.reasoning.append(thought);
                                    turn.curSeg().reasoning.append(thought);
                                    turn.reasoningDirty = true;
                                }
                                if (!part.isEmpty()) {
                                    content.append(part);
                                    progress.accept(content);
                                } else if (!thought.isEmpty() || content.length() == 0) {
                                    /* 有动静就踢一下 pump（思考跟吐 / 等待字早露头），口径不变 */
                                    progress.accept(content);
                                }
                                if (!messageText(choice, "finish_reason").isEmpty()) {
                                    sawFinish = true;
                                    done = true;
                                }
                            }
                        }
                        /* responses.completed / messages.message_stop 是终态帧，到了就收工别等 EOF */
                        if (norm != null && norm.sawFinish()) {
                            sawFinish = true;
                            done = true;
                        }
                    }
                }
            } else if (line.equals("data") || line.startsWith("data:")) {
                String value = line.equals("data") ? "" : line.substring(5);
                if (value.startsWith(" ")) value = value.substring(1);
                data.append(value).append('\n');
            }
            if (!done) line = readReplyLineOrDrop(turn, reader, content);
        }
        if (!sawFinish) {
            /* 静默断流：没见过正规收尾就关流——已吐字保半截，没吐字交首字前切换分支 */
            if (content.length() == 0 && turn.reasoning.length() == 0) {
                throw new AskHttpException(0, "连接在回复结束前断开（没收到结束标记）", -1);
            }
            String half = content.length() > 0 ? content.toString() : turn.reasoning.toString();
            turn.partialText = half;
            throw new AskDroppedException(half);
        }
        /* 只剩思考、一个字正文都没有的模型（有些中转站如此），把思考当正文兜住，别让主人收到空气泡 */
        if (content.length() == 0 && turn.reasoning.length() > 0) {
            return requireReply(turn.reasoning.toString());
        }
        return requireReply(content.toString());
    }

    /** 读一行；读错按已吐字数分流：没吐字 → AskHttpException(0)（首字前，交切换）；吐过 → AskDropped（保半截）。 */
    private static String readReplyLineOrDrop(Turn turn, BufferedReader reader, CharSequence partial) throws Exception {
        try {
            return readReplyLine(turn, reader);
        } catch (IOException e) {
            if (turn.cancelled) throw e;
            String p = partial == null ? "" : partial.toString();
            if (p.isEmpty() && turn.reasoning.length() == 0) {
                throw new AskHttpException(0, "上游首字前断流"
                        + (e.getMessage() != null ? "（" + e.getMessage() + "）" : ""), -1);
            }
            String half = p.isEmpty() ? turn.reasoning.toString() : p;
            turn.partialText = half;
            throw new AskDroppedException(half);
        }
    }

    private static String readReplyLine(Turn turn, BufferedReader reader) throws IOException {
        turn.throwIfCancelled();
        return reader.readLine();
    }

    /** 【1.1.25 加】无工具直连那条路也收网关回执的真实 prompt_tokens（流式最后一帧/非流式 JSON） */
    private static void reportUsageFrom(Turn turn, JSONObject event) {
        if (turn == null || event == null) return;
        JSONObject usage = event.optJSONObject("usage");
        if (usage == null) return;
        int pt = usage.optInt("prompt_tokens", 0);
        if (pt <= 0) pt = usage.optInt("input_tokens", 0); /* 【#775】Responses/Messages 的 usage 是 input_tokens */
        if (pt > 0) turn.usagePromptTokens = pt;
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

    /**
     * 【#775 按协议拼端点（与桌面端 net/ApiProtocol.endpoint 同口径）】
     * chat → …/v1/chat/completions、responses → …/v1/responses、messages → …/v1/messages。
     * 统一过 /v1 规范化（去尾斜杠、截掉已带端点、已有 /v1 不重复加）——只在拼装层纠正，
     * 已存的地址一个字不动：如存 https://wanzij.cc（缺 /v1）时拼成 https://wanzij.cc/v1/…，
     * 不再落到站点 SPA 首页去读 HTML。
     */
    private String chatUrl(String base) {
        return chatUrl(base, protocolFor());
    }

    private static String chatUrl(String base, String protocol) {
        return com.xiaoyu.agent.mobile.net.ApiProtocol.endpoint(protocol, base);
    }

    /** 当前协议（按会话覆盖优先、全局设置回落；认不出落 chat）。 */
    private String protocolFor() {
        return com.xiaoyu.agent.mobile.net.ApiProtocol.norm(sp.getString(K_PROTOCOL, "chat"));
    }

    private String protocolFor(Session session) {
        if (session != null && session.protocolOverride != null && !session.protocolOverride.trim().isEmpty()) {
            return com.xiaoyu.agent.mobile.net.ApiProtocol.norm(session.protocolOverride);
        }
        return protocolFor();
    }

    /** 备用协议：会话覆盖 → 全局设置 → #778 缺省映射（主协议决定）；显式值优先，认不出才回落缺省。 */
    private String fallbackProtocolFor(Session session) {
        if (session != null && session.fallbackProtocolOverride != null && !session.fallbackProtocolOverride.trim().isEmpty()) {
            return com.xiaoyu.agent.mobile.net.ApiProtocol.normFallback(session.fallbackProtocolOverride);
        }
        String fb = com.xiaoyu.agent.mobile.net.ApiProtocol.normFallback(sp.getString(K_FALLBACK_PROTOCOL, ""));
        if (!fb.isEmpty()) return fb;
        return com.xiaoyu.agent.mobile.net.ApiProtocol.defaultFallback(protocolFor(session));
    }

    /** 设置页协议轮换行用：值在选项数组里的位置（找不到落 0）。 */
    private static int protoOptionIndex(String[] options, String value) {
        for (int i = 0; i < options.length; i++) if (options[i].equals(value)) return i;
        return 0;
    }

    /**
     * 【2026-11-23 改·主人报「在聊天页面的【模型】右侧增加【当前思考强度：默认】」】
     *
     * 老逻辑只给「官方 api.deepseek.com + deepseek-flash」返回 DEEPSEEK（唯一档位是「关」），
     * 其余端点**一律 NONE** —— 于是 thinkingBtn 被整个 `GONE` 掉，主人根本看不到那颗按钮，
     * 也就没法选。主人现在明确要的是：按钮常在，点开有档位，而且**必须有「关」**。
     *
     * 所以改成三档语义：
     *   · 官方 deepseek-flash：只认「模型默认 / 关」（实测它真不区分强度，给多了是骗主人）；
     *   · 其它一切端点（含中转站、Ollama、OpenAI 兼容）：给「模型默认 / 关 / 低 / 中 / 高」，
     *     不认的档位网关会报错，主人自己会切回来 —— 这跟桌面端 thinking.mjs
     *     「openai 兼容一律给全档」是同一条判据。
     *
     * 传 off 的方式见 applyThinking()：发 `thinking: {type: "disabled"}`。
     * 低/中/高目前只用于「告诉主人现在是什么档」，真正发给网关的是 off 与否
     * （原生版没有桌面那套 reasoning_effort 映射，这一版先把「关」这条打通）。
     */
    private static ThinkingSupport thinkingSupport(String base, String model) {
        String host = hostOf(base).toLowerCase(Locale.ROOT);
        boolean officialDeepseek = host.endsWith("api.deepseek.com");
        if (officialDeepseek && "deepseek-flash".equals(model)) {
            return ThinkingSupport.DEEPSEEK;
        }
        /* 其它端点：全都给档位。空 base 也算 —— 主人还没配模型时按钮也在，
         * 点开是「模型默认 / 关」，总比按钮凭空消失、让人以为功能没了强。 */
        return ThinkingSupport.GENERIC;
    }

    // ────────────────────────────── 思考档位探测（1.1.51） ──────────────────────────────

    private static String thinkingProbeKey(String base, String model, String key) {
        String raw = (base == null ? "" : base.trim()) + "\n"
                + (model == null ? "" : model.trim()) + "\n"
                + (key == null ? "" : key);
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(raw.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) sb.append(String.format("%02x", b & 0xff));
            return sb.toString();
        } catch (Exception e) {
            return raw;
        }
    }

    /**
     * 【1.1.51 加】这家（地址+模型名+密钥）**现在前端应该列哪几档**：
     *   · 已经探到结果（哪怕上游没报档位、保底全档也算探到）→ 就用那张表；
     *   · 还在探、或者根本没探过 → 先给本地保底表，**绝不阻塞调用方**：
     *     调用方是顶栏文案、面板、点发送，哪个都不能因为一次 `/models` 慢请求卡住。
     * 跟桌面端 `detectSessionLevels(..., {wait:false})` 同一口径。
     */
    private ThinkingLevel[] thinkingLevelsFor(String base, String model, String key) {
        String host = hostOf(base == null ? "" : base).toLowerCase(Locale.ROOT);
        boolean officialDeepseek = host.endsWith("api.deepseek.com") && "deepseek-flash".equals(model);
        if (officialDeepseek) return ThinkingSupport.DEEPSEEK.options;
        /* 【1.1.91 加·已知模型表】上游 /models 不报档位字段时探测无果，保底全档
         * 会把官方明文拒绝的「关」也列出来。先查 knownThinkingLevels，命中就
         * 用官方表（探测仍在后台跑，探到真结果后盖过它）；没命中才照老保底。
         * 优先级跟桌面端 thinking.mjs 一致：自配 > 探测 > 已知表 > 保底。 */
        ThinkingLevel[] known = knownThinkingLevels(model);
        String probeKey = thinkingProbeKey(base, model, key);
        ThinkingProbe probe = THINKING_PROBES.get(probeKey);
        if (probe != null && probe.done && System.currentTimeMillis() < probe.untilMs) {
            return probe.options == null || probe.options.length == 0
                    ? (known != null ? known : ThinkingSupport.GENERIC.options) : probe.options;
        }
        /* 还没探到：先起后台探一趟（不阻塞，探完会回来刷顶栏+面板），这里只给保底表；
         * 命中已知表就先按官方表画（比如 muse 家族先藏「关」，探完由 onThinkingLevelsProbed 刷回来）。 */
        probeThinkingLevels(base, model, key, false);
        return known != null ? known : ThinkingSupport.GENERIC.options;
    }

    /**
     * 【1.1.91 加·官方已知模型档位表，跟桌面 thinking.mjs 的 KNOWN_MODEL_LEVELS 同一份】。
     *
     * 起因（2026-12-28 实测）：主人那条 muse-ember-1.1 走中转站 us-1.nikoapi.xyz，
     * 它的 /models 条目只有 id/object/created/owned_by，不报
     * supported_reasoning_efforts → 探测无果、只能给全档，连上游明文拒绝的
     * 「关」都留着。这张表收官方一手文档写死的档位，命中就按官方来。
     *
     * 基准日 2026-12-28，2026-12-29 主人要求严检后逐页重开官方模型页复核：
     *   · Meta Muse（dev.meta.ai/docs/reasoning）：minimal/low/medium/high/xhigh/max，
     *     none 一律不支持（发了 400）。其中 muse-wonder-1.0、muse-spark-1.3、
     *     muse-ember-1.0/1.1 支持 max；muse-spark-1.1/1.2 与 *-contributor 只到 xhigh。
     *   · OpenAI 各官方模型页 "Reasoning.effort supports:" 原文：
     *     gpt-5=minimal/low/medium/high；gpt-5.1=none/low/medium/high；
     *     gpt-5.2=none/low/medium/high/xhigh；gpt-5.4/mini/nano 同
     *     none/low/medium/high/xhigh（无 minimal）；gpt-5.4-pro/gpt-5.5-pro 只有
     *     medium/high/xhigh；gpt-5.5=none/low/medium/high/xhigh（无 minimal）；
     *     gpt-5.6=none/low/medium/high/xhigh/max；gpt-6.1-sol=
     *     low/medium/high/xhigh/max（无 none/minimal）；gpt-6.3-astra 在
     *     Chat Completions 只到 xhigh（max 会 400，Responses 才有）、小鱼走
     *     Chat Completions 故只列到超高；o1/o3/o4-mini 维持 low/medium/high。
     *     【严检收窄】未单页复核过的 gpt-5 mini/nano、gpt-5.3 等子版本与 gpt-6.x
     *     其余型号不硬盖本名表，返回 null 落回保底集。
     *
     * 匹配：模型名归一（小写、去掉 vendor 前缀如 meta/、openai/）后精确/前缀匹配，
     * 不是主机匹配 —— 同一模型名走哪家网关都认得；名字对不上回落老口径。
     * 这张表只影响界面列哪几档，不拦截发出去的值；探测结果优先级更高，
     * 探到真档位就盖掉它。
     */
    private static ThinkingLevel[] knownThinkingLevels(String model) {
        String id = model == null ? "" : model.trim().toLowerCase(Locale.ROOT);
        int slash = id.lastIndexOf('/');
        if (slash >= 0) id = id.substring(slash + 1);
        if (id.isEmpty()) return null;
        /* Meta Muse 家族 */
        if ("muse-wonder-1.0".equals(id) || "muse-spark-1.3".equals(id)
                || "muse-ember-1.0".equals(id) || "muse-ember-1.1".equals(id)) {
            return new ThinkingLevel[]{ThinkingLevel.MINIMAL, ThinkingLevel.LOW,
                    ThinkingLevel.MEDIUM, ThinkingLevel.HIGH, ThinkingLevel.ULTRA, ThinkingLevel.MAX};
        }
        if ("muse-spark-1.1".equals(id) || "muse-spark-1.2".equals(id)
                || "muse-spark-1.3-contributor".equals(id) || "muse-spark-1.2-contributor".equals(id)) {
            return new ThinkingLevel[]{ThinkingLevel.MINIMAL, ThinkingLevel.LOW,
                    ThinkingLevel.MEDIUM, ThinkingLevel.HIGH, ThinkingLevel.ULTRA};
        }
        /* OpenAI（跟桌面 KNOWN_MODEL_LEVELS 严格同口径，2026-12-29 严检修正；
         * -pro 变体页单列 medium/high/xhigh，须排在同号本名前截住）。 */
        if (id.equals("gpt-5.4-pro") || id.startsWith("gpt-5.4-pro-")) {
            return new ThinkingLevel[]{ThinkingLevel.MEDIUM, ThinkingLevel.HIGH, ThinkingLevel.ULTRA};
        }
        if (id.equals("gpt-5.5-pro") || id.startsWith("gpt-5.5-pro-")) {
            return new ThinkingLevel[]{ThinkingLevel.MEDIUM, ThinkingLevel.HIGH, ThinkingLevel.ULTRA};
        }
        /* gpt-5.6 系：官方 none/low/medium/high/xhigh/max，没有 minimal。须排在
         * 下面 gpt-5 宽口径之前截住它（否则会被误盖 minimal）。 */
        if (id.equals("gpt-5.6") || id.startsWith("gpt-5.6-")) {
            return new ThinkingLevel[]{ThinkingLevel.OFF, ThinkingLevel.LOW,
                    ThinkingLevel.MEDIUM, ThinkingLevel.HIGH, ThinkingLevel.ULTRA, ThinkingLevel.MAX};
        }
        /* 【1.1.93 严检修正】gpt-5.4 本名/mini/nano 官方页都是
         * none/low/medium/high/xhigh，旧表误藏了 off（none 是正式档），补回。 */
        if (id.equals("gpt-5.4") || id.startsWith("gpt-5.4-")) {
            return new ThinkingLevel[]{ThinkingLevel.OFF, ThinkingLevel.LOW,
                    ThinkingLevel.MEDIUM, ThinkingLevel.HIGH, ThinkingLevel.ULTRA};
        }
        /* 【1.1.93 严检修正】gpt-5.5 本名官方页 none/low/medium/high/xhigh
         * ——旧表 minimal 是假档（官方双拒）、off 是真档却被误藏，现纠正。 */
        if (id.equals("gpt-5.5") || id.startsWith("gpt-5.5-")) {
            return new ThinkingLevel[]{ThinkingLevel.OFF, ThinkingLevel.LOW,
                    ThinkingLevel.MEDIUM, ThinkingLevel.HIGH, ThinkingLevel.ULTRA};
        }
        if (id.equals("gpt-5.2") || id.startsWith("gpt-5.2-")) {
            return new ThinkingLevel[]{ThinkingLevel.OFF, ThinkingLevel.LOW,
                    ThinkingLevel.MEDIUM, ThinkingLevel.HIGH, ThinkingLevel.ULTRA};
        }
        /* 【1.1.93 严检修正】gpt-5.1 只到 high（官方页），旧宽口径多列了超高。 */
        if (id.equals("gpt-5.1") || id.startsWith("gpt-5.1-")) {
            return new ThinkingLevel[]{ThinkingLevel.OFF, ThinkingLevel.LOW,
                    ThinkingLevel.MEDIUM, ThinkingLevel.HIGH};
        }
        /* 【1.1.93 严检修正+收窄】gpt-5 本名只到 high（官方 minimal/low/medium/
         * high）。gpt-5-mini/nano 与 gpt-5.3 等未单页复核过的子版本**不命中**本表，
         * 返回 null 落回保底集——拿没核过的版本冒充官方表是错的。 */
        if (id.equals("gpt-5") || id.startsWith("gpt-5-202")) {
            return new ThinkingLevel[]{ThinkingLevel.MINIMAL, ThinkingLevel.LOW,
                    ThinkingLevel.MEDIUM, ThinkingLevel.HIGH};
        }
        /* 【1.1.93 严检补】gpt-6.1-sol 官方页 low/medium/high/xhigh/max
         * （无 none/minimal）；须排在下面 gpt-6.3-astra 本名前（名字不同，不冲突）。 */
        if (id.equals("gpt-6.1-sol") || id.startsWith("gpt-6.1-sol-")) {
            return new ThinkingLevel[]{ThinkingLevel.LOW, ThinkingLevel.MEDIUM,
                    ThinkingLevel.HIGH, ThinkingLevel.ULTRA, ThinkingLevel.MAX};
        }
        /* 【1.1.92 补·1.1.93 收窄】gpt-6.3-astra 本名：Chat Completions 口径到
         * xhigh，不给 minimal/max/off。旧宽口径把整个 gpt-6.x 都盖成这张表，现收窄。 */
        if (id.equals("gpt-6.3-astra") || id.startsWith("gpt-6.3-astra-")) {
            return new ThinkingLevel[]{ThinkingLevel.LOW, ThinkingLevel.MEDIUM,
                    ThinkingLevel.HIGH, ThinkingLevel.ULTRA};
        }
        /* 【1.1.92 补·1.1.93 复核】Claude Opus 5.5/5.6（官方 thinking 配置逐模型表）：
         * "disabled" 列 400 error → 不含 OFF；effort 五档 low..max。 */
        if (id.startsWith("claude-opus-5") && id.length() >= 15
                && (id.charAt(13) == '-' || id.charAt(13) == '.')
                && (id.charAt(14) == '5' || id.charAt(14) == '6')) {
            return new ThinkingLevel[]{ThinkingLevel.LOW, ThinkingLevel.MEDIUM,
                    ThinkingLevel.HIGH, ThinkingLevel.ULTRA, ThinkingLevel.MAX};
        }
        /* 【2027-01-01 同步桌面 1.1.130 官方表】gpt-6.2 家族/terra/luna/GLM/Kimi/MiniMax/DeepSeek-V4——
         * 手机版此前没同步这些行：deepseek-v4.1-flash-1214 落回保底集（不含 max）→「最高」档缺失
         * （主人实测）；gpt-6.2-sol 还列着官方明文拒绝的「关」。检索日 2026-12-31，与桌面 KNOWN_MODEL_LEVELS 同口径。 */
        if (id.equals("gpt-6.2-sol") || id.startsWith("gpt-6.2-sol-")
                || id.equals("gpt-6.2-astra") || id.startsWith("gpt-6.2-astra-")) {
            return new ThinkingLevel[]{ThinkingLevel.LOW, ThinkingLevel.MEDIUM,
                    ThinkingLevel.HIGH, ThinkingLevel.ULTRA, ThinkingLevel.MAX};
        }
        if (id.equals("gpt-6.1-terra") || id.startsWith("gpt-6.1-terra-")
                || id.equals("gpt-6-luna") || id.startsWith("gpt-6-luna-")) {
            return new ThinkingLevel[]{ThinkingLevel.OFF, ThinkingLevel.LOW, ThinkingLevel.MEDIUM,
                    ThinkingLevel.HIGH, ThinkingLevel.ULTRA, ThinkingLevel.MAX};
        }
        if (id.equals("glm-5.3") || id.startsWith("glm-5.3-")
                || id.equals("glm-5.4") || id.startsWith("glm-5.4-")) {
            return new ThinkingLevel[]{ThinkingLevel.LOW, ThinkingLevel.HIGH, ThinkingLevel.MAX};
        }
        if (id.equals("glm-5.2") || id.startsWith("glm-5.2-")) {
            return new ThinkingLevel[]{ThinkingLevel.OFF, ThinkingLevel.LOW, ThinkingLevel.MEDIUM,
                    ThinkingLevel.HIGH, ThinkingLevel.ULTRA, ThinkingLevel.MAX};
        }
        if (id.startsWith("kimi-k3")) {
            return new ThinkingLevel[]{ThinkingLevel.LOW, ThinkingLevel.HIGH, ThinkingLevel.MAX};
        }
        if (id.equals("kimi-k2.7-code") || id.startsWith("kimi-k2.7-code-")) {
            return new ThinkingLevel[]{ThinkingLevel.LOW, ThinkingLevel.HIGH, ThinkingLevel.MAX};
        }
        if (id.equals("minimax-m4") || id.startsWith("minimax-m4-")
                || id.equals("minimax-m3") || id.startsWith("minimax-m3-")) {
            return new ThinkingLevel[]{ThinkingLevel.LOW, ThinkingLevel.MEDIUM,
                    ThinkingLevel.HIGH, ThinkingLevel.ULTRA, ThinkingLevel.MAX};
        }
        /* DeepSeek-V4（openai 方言网关）：off/low/high/max，无 medium——「最高」档在这（主人问的那条） */
        if (id.equals("deepseek-v4") || id.startsWith("deepseek-v4.")
                || id.startsWith("deepseek-v4-")) {
            return new ThinkingLevel[]{ThinkingLevel.OFF, ThinkingLevel.LOW,
                    ThinkingLevel.HIGH, ThinkingLevel.MAX};
        }
        if (id.startsWith("o1") || id.startsWith("o3") || id.startsWith("o4")) {
            return new ThinkingLevel[]{ThinkingLevel.LOW, ThinkingLevel.MEDIUM, ThinkingLevel.HIGH};
        }
        return null;
    }

    /**
     * 【1.1.51 加】这家支持哪些档位（给 UI 面板和发请求用的动态支持表）：
     * 快路径 {@link #thinkingLevelsFor} 的薄封装——返回的是「现在就该列的表」，
     * 不等探测落地。面板打开时如果这家还没探到，先给保底表占位，探完由
     * {@link #onThinkingLevelsProbed} 回主线程重画（顶栏标签 + 已开着的面板）。
     */
    private ThinkingLevel[] thinkingOptionsFor(String base, String model, String key) {
        return thinkingLevelsFor(base, model, key);
    }

    /** 发请求时用的支持表：跟 {@link #thinkingOptionsFor} 同一份，但走 `validate` 落选回 DEFAULT（不在表里 = 不发这个档位）。 */
    private ThinkingLevel validateThinking(String base, String model, String key, ThinkingLevel selection) {
        ThinkingLevel[] options = thinkingLevelsFor(base, model, key);
        for (ThinkingLevel option : options) {
            if (option == selection) return selection;
        }
        return ThinkingLevel.DEFAULT;
    }

    /** 探完一趟后回主线程：只刷跟这家三元组对得上的顶栏（对不上 = 已经切走了，旧结果不能盖新模型）。 */
    private void onThinkingLevelsProbed(String probeKey, ThinkingLevel[] options) {
        try {
            if (activeSession == null || isFinishing() || isDestroyed()) return;
            if (!thinkingProbeKey(baseFor(activeSession), modelFor(activeSession), keyFor(activeSession))
                    .equals(probeKey)) return;
            updateHeader();
            if (thinkingSheetRepaint != null) {
                Runnable repaint = thinkingSheetRepaint;
                runOnUiThread(() -> {
                    if (thinkingSheetRepaint == repaint) repaint.run();
                });
            }
            /* 全局面板开着时也要重画（它对的是全局三元组） */
            if (defaultThinkingRepaint != null) {
                Runnable repaint = defaultThinkingRepaint;
                runOnUiThread(() -> {
                    if (defaultThinkingRepaint == repaint) repaint.run();
                });
            }
        } catch (Throwable ignored) {}
    }

    /** 面板开着时登记的重画回调（关面板就清）。探完一次就重画一次，不清——下一趟 fresh 还得用。 */
    private Runnable thinkingSheetRepaint;
    private Runnable defaultThinkingRepaint;

    /**
     * 【1.1.51 加】起一趟后台探测（问上游 `GET <base>/models[/<model>]` 看
     * `supported_reasoning_efforts`），跟桌面端 `detectSessionLevels` 同一口径：
     *   · 主线程永远不等它：`fresh=false` 只在「还没探到/已过期」时起一趟；
     *   · `fresh=true` 是切模型那一刻：已经探完的旧结果作废重问，**正在飞的
     *     那趟不重复打**（复用同一趟请求、等它落地）；
     *   · 一趟里最多问两条路径（`<base>/models`、去尾 `/v1` 的 `/models`），
     *     每条先问单查再问列表条目（单查条目不带档位就看列表里那一条），
     *     1.5 秒超时，`none` 记成 `off`；
     *   · 上游没报档位 = 保底全档（`GENERIC`），10 分钟内不重问；
     *   · 探完回主线程刷顶栏/面板（见 {@link #onThinkingLevelsProbed}），
     *     已经切到别的模型了就丢掉，不拿旧结果盖新模型。
     * 只活在内存里：进程杀了就没了，重启再探一次——不落盘是为了不把 key 写进文件。
     */
    private void probeThinkingLevels(final String base, final String model, final String key, final boolean fresh) {
        if (TextUtils.isEmpty(base) || TextUtils.isEmpty(model)) return;
        final String probeKey = thinkingProbeKey(base, model, key);
        ThinkingProbe cur = THINKING_PROBES.get(probeKey);
        long now = System.currentTimeMillis();
        if (!fresh && cur != null && cur.done && now < cur.untilMs) return;
        /* fresh：已经探完的就作废重问；还在飞的那趟下面靠 THINKING_PROBING 去重，不重复打 */
        if (fresh && cur != null && cur.done) {
            THINKING_PROBES.remove(probeKey, cur);
        }
        Thread flying = THINKING_PROBING.get(probeKey);
        if (flying != null && flying.isAlive()) return;
        Thread worker = new Thread(() -> {
            ThinkingLevel[] found = null;
            try {
                found = fetchThinkingLevels(base, model, key);
            } catch (Throwable ignored) {
                found = null;
            }
            /* 【1.1.93 根治·主人实测 muse-ember-1.1 缺最高档「极限」】探测无果时存 null，
             * 不许拿保底表 GENERIC 冒充「探到了」：GENERIC（有关、无极简、无极限）存进
             * 缓存后 thinkingLevelsFor() 一见 done 就返回它，已知表（knownThinkingLevels）
             * 连回落的机会都没有，muse/gpt-5.6/Claude 等官方支持 max 的模型全被盖掉
             * 最高档。存 null 只表示「问过、这家没报」，读取端原有回落链（已知表 → 保底表）
             * 本就写好，接上即可。跟桌面 thinking.mjs 同口径（那家无果存 undefined）。 */
            ThinkingLevel[] use = found == null || found.length == 0 ? null : found;
            long doneAt = System.currentTimeMillis();
            THINKING_PROBES.put(probeKey, new ThinkingProbe(probeKey, use, true, fresh,
                    doneAt + THINKING_PROBE_DONE_MS));
            THINKING_PROBING.remove(probeKey, Thread.currentThread());
            final ThinkingLevel[] opts = use;
            runOnUiThread(() -> onThinkingLevelsProbed(probeKey, opts));
        }, "xiaoyu-think-probe");
        THINKING_PROBING.put(probeKey, worker);
        worker.start();
    }

    /**
     * 【1.1.51 加】真去问上游的那一趟：`GET <base>/models[/<model>]`（两条
     * 路径、每条先单查后列表），抠 `supported_reasoning_efforts`（兼容老拼写
     * `supported_reasoning_effort` 与自配 `thinkingLevels`）。报了就按它列
     * （`none`→`off`，不在七档里的字面值直接丢掉）；没报返回 null，
     * 调用方按保底全档处理。**只在后台线程调**，主线程永远不等它。
     * 跟桌面端 `thinking.mjs` 的 `/models` 探测同一口径（Niko 那家列表里
     * 根本不报这个字段，探完就是保底全档——不是 bug，是这家没长这个字段）。
     */
    private static ThinkingLevel[] fetchThinkingLevels(String base, String model, String key) {
        if (TextUtils.isEmpty(base) || TextUtils.isEmpty(model)) return null;
        String root = base.trim();
        while (root.endsWith("/")) root = root.substring(0, root.length() - 1);
        if (root.isEmpty()) return null;
        java.util.LinkedHashSet<String> paths = new java.util.LinkedHashSet<>();
        paths.add(root + "/models");
        if (!root.endsWith("/v1")) {
            int slash = root.lastIndexOf('/');
            if (slash > 0) paths.add(root.substring(0, slash) + "/v1/models");
        }
        for (String listUrl : paths) {
            String[] tries = new String[]{listUrl + "/" + UriEncode(model), listUrl};
            for (String url : tries) {
                ThinkingLevel[] got = fetchThinkingLevelsFromUrl(url, model, key);
                if (got != null && got.length > 0) return got;
            }
        }
        return null;
    }

    /** 单条 URL 抠档位：单查条目本身就是模型对象、列表就找 id 对得上的那条；抠不到返回 null。跟桌面端同一口径。 */
    private static ThinkingLevel[] fetchThinkingLevelsFromUrl(String url, String model, String key) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod("GET");
            c.setConnectTimeout(THINKING_PROBE_TIMEOUT_MS);
            c.setReadTimeout(THINKING_PROBE_TIMEOUT_MS);
            c.setInstanceFollowRedirects(false);
            if (!TextUtils.isEmpty(key)) c.setRequestProperty("Authorization", "Bearer " + key.trim());
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) return null;
            InputStream in = c.getInputStream();
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            int total = 0;
            while ((n = in.read(buf)) != -1) {
                bos.write(buf, 0, n);
                total += n;
                if (total > 512 * 1024) break;
            }
            JSONObject data = new JSONObject(new String(bos.toByteArray(), StandardCharsets.UTF_8));
            JSONObject hit = null;
            JSONArray arr = data.optJSONArray("data");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject item = arr.optJSONObject(i);
                    if (item != null && model.equals(item.optString("id"))) { hit = item; break; }
                }
            } else if (model.equals(data.optString("id"))) {
                hit = data;
            }
            if (hit == null) return null;
            Object levelsObj = hit.has("supported_reasoning_efforts")
                    ? hit.opt("supported_reasoning_efforts")
                    : hit.has("supported_reasoning_effort")
                    ? hit.opt("supported_reasoning_effort")
                    : hit.opt("thinkingLevels");
            if (!(levelsObj instanceof JSONArray)) return null;
            JSONArray levels = (JSONArray) levelsObj;
            java.util.LinkedHashSet<ThinkingLevel> out = new java.util.LinkedHashSet<>();
            for (int i = 0; i < levels.length(); i++) {
                String id = levels.optString(i, "").trim().toLowerCase(Locale.ROOT);
                if ("none".equals(id)) id = "off";
                if (id.isEmpty()) continue;
                ThinkingLevel lv = ThinkingLevel.fromId(id);
                if (lv != ThinkingLevel.DEFAULT) out.add(lv);
            }
            if (out.isEmpty()) return null;
            ThinkingLevel[] result = new ThinkingLevel[out.size()];
            int i = 0;
            for (ThinkingLevel lv : out) result[i++] = lv;
            return result;
        } catch (Throwable ignored) {
            return null;
        } finally {
            try { if (c != null) c.disconnect(); } catch (Throwable ignored) {}
        }
    }

    /** `Uri.encode` 的等价物（模型名里有 `/`/`:` 时别拼错路径）。 */
    private static String UriEncode(String s) {
        if (s == null) return "";
        try {
            return java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20");
        } catch (Exception e) {
            return s;
        }
    }

    /**
     * 【1.1.51 加】切模型那一刻喊一刀 `fresh` 探测（已经探完也强制重问一次，
     * 不已经在飞的那趟就复用同一趟请求）。只在用户明确切模型时付这一次价，
     * 不影响日常切会话。**不阻塞调用方**：切模型那一下先按保底/旧结果画，
     * 探完由 `onThinkingLevelsProbed` 回主线程换上真档位重画。
     */
    private void refreshThinkingProbe(String base, String model, String key) {
        try { probeThinkingLevels(base, model, key, true); } catch (Throwable ignored) {}
    }

    /**
     * 【1.1.51 加】动态表版（发请求/顶栏/面板实际走这条）：`opts` 是现在这家
     * 支持的档位表（不含 DEFAULT）。`selection` 不在表里就落回 DEFAULT
     * （一个思考字段都不发）——跟老 `ThinkingSupport.validate` 同一口径，
     * 只是把静态表换成了「切模型时探到的表」。
     */
    private static void applyThinking(JSONObject body, ThinkingLevel[] opts, ThinkingLevel selection)
            throws JSONException {
        ThinkingLevel level = ThinkingLevel.DEFAULT;
        if (opts != null) {
            for (ThinkingLevel option : opts) {
                if (option == selection) { level = selection; break; }
            }
        }
        if (level == ThinkingLevel.OFF) {
            body.put("thinking", new JSONObject().put("type", "disabled"));
            return;
        }
        /* 【2026-11-23 加】低/中/高发给 OpenAI 兼容端点用 reasoning_effort。
         * 认这一项的网关（o 系列、部分中转）会照办；不认的会 400，
         * 主人自己切回「默认」就好 —— 这跟桌面端「真不认的档位网关会报错」是同一条策略。
         * 官方 deepseek 走不到这里（它的 options 只有 OFF）。 */
        if (level == ThinkingLevel.MINIMAL) body.put("reasoning_effort", "minimal");
        else if (level == ThinkingLevel.LOW) body.put("reasoning_effort", "low");
        else if (level == ThinkingLevel.MEDIUM) body.put("reasoning_effort", "medium");
        else if (level == ThinkingLevel.HIGH) body.put("reasoning_effort", "high");
        else if (level == ThinkingLevel.ULTRA) body.put("reasoning_effort", "xhigh");
        else if (level == ThinkingLevel.MAX) body.put("reasoning_effort", "max");
    }

    private static void applyThinking(JSONObject body, ThinkingSupport support, ThinkingLevel selection)
            throws JSONException {
        ThinkingLevel level = support.validate(selection);
        if (level == ThinkingLevel.OFF) {
            body.put("thinking", new JSONObject().put("type", "disabled"));
            return;
        }
        /* 【2026-11-23 加】低/中/高发给 OpenAI 兼容端点用 reasoning_effort。
         * 认这一项的网关（o 系列、部分中转）会照办；不认的会 400，
         * 主人自己切回「默认」就好 —— 这跟桌面端「真不认的档位网关会报错」是同一条策略。
         * 官方 deepseek 走不到这里（它的 options 只有 OFF）。 */
        if (level == ThinkingLevel.MINIMAL) body.put("reasoning_effort", "minimal");
        else if (level == ThinkingLevel.LOW) body.put("reasoning_effort", "low");
        else if (level == ThinkingLevel.MEDIUM) body.put("reasoning_effort", "medium");
        else if (level == ThinkingLevel.HIGH) body.put("reasoning_effort", "high");
        else if (level == ThinkingLevel.ULTRA) body.put("reasoning_effort", "xhigh");
        else if (level == ThinkingLevel.MAX) body.put("reasoning_effort", "max");
    }

    /** 【1.1.12 加】全局默认思考强度（设置页 → 思考强度）；没设过 = 默认（交给模型自己定） */
    private ThinkingLevel defaultThinking() {
        return ThinkingLevel.fromId(sp.getString(K_THINK, ThinkingLevel.DEFAULT.id));
    }

    /** 某个会话实际生效的思考强度：会话自己选了就用它的，否则跟全局默认 */
    private ThinkingLevel thinkingFor(Session session) {
        if (session != null && session.thinking != ThinkingLevel.DEFAULT) return session.thinking;
        return defaultThinking();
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

    /* ────────────── 【1.1.23 加·在途草稿：停止/清后台/被杀都不失忆】 ──────────────
     *
     * 原来的落盘时机：
     *   · 主人发消息那一刻，user 消息立刻进 session.messages 并 save()；
     *   · assistant 回复要等「整个工具循环跑完、网络收完」的 finishTurn 才 append + save()。
     * 所以工具调用中 / 长回复吐字中途，回复只在内存里的 Turn 上：
     *   · 点「停止」：旧实现直接 removeReplyBubble，已说出的字全丢；
     *   · 清后台把进程杀了：Turn 随进程没了，只剩一条没人答的 user 消息。
     * 现在：
     *   1) 流式/工具期间每 ~800ms 把当前回合的已产生内容（正文/思考/图/文件）写成
     *      files/chat-draft.json（单线程顺序写，原子 rename）；
     *   2) 启动时 loadHistory 后若没有活着的进程级回合（sLiveTurn==null），且该会话
     *      最后一条还是 user 消息，就把草稿恢复成一条带 interrupted 标记的 assistant
     *      消息并保存；之后正常结束（完成/失败/停止）都清草稿。
     */
    private static final java.util.concurrent.ExecutorService DRAFT_WRITER =
            java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
                Thread t = new Thread(r, "xiaoyu-draft");
                t.setDaemon(true);
                return t;
            });
    private boolean draftRecovered;
    /* 【1.1.104】草稿代次：收尾清草稿时自增；晚到的节流写（动画吐字期间）
     * 捕获的代次若不是当前代次就不再写文件，杜绝「清掉之后同轮全文又被回写成新草稿」——
     * 那是切后台过久、进程被回收后整轮重播一遍的根。 */
    private volatile long draftGen = 0L;

    private java.io.File draftFile() {
        return new java.io.File(getFilesDir(), "chat-draft.json");
    }

    /** 把当前回合已产生的部分内容写进草稿（异步、顺序、原子替换）；空回合不写。 */
    private void writeTurnDraft(final Turn turn) {
        /* 【1.1.104】终态守卫：回复已落盘（replyAppended）或已被停止/失败收尾的轮，
         * 动画期间的节流写不得再把同轮全文写回草稿文件。 */
        if (turn == null || turn.session == null || turn.cancelled || turn.replyAppended) return;
        final long gen = draftGen;
        try {
            final String text = turn.assembledText().isEmpty()
                    ? (turn.replyTarget == null ? "" : turn.replyTarget) : turn.assembledText();
            final String think = turn.reasoning == null ? "" : turn.reasoning.toString();
            final JSONArray imgs = new JSONArray();
            for (String n : turn.producedImages) imgs.put(n);
            final JSONArray files = new JSONArray();
            for (JSONObject fo : turn.producedFiles) files.put(fo);
            if (TextUtils.isEmpty(text) && TextUtils.isEmpty(think)
                    && imgs.length() == 0 && files.length() == 0) {
                return;
            }
            final JSONObject data = new JSONObject();
            data.put("sessionId", turn.session.id);
            data.put("text", text);
            data.put("reasoning", think);
            data.put("images", imgs);
            data.put("files", files);
            JSONArray draftParts = turn.partsJson();
            if (draftParts != null && draftParts.length() > 0) data.put("parts", draftParts);
            data.put("ts", System.currentTimeMillis());
            /* 【1.1.104】内容指纹：归一化正文哈希 + 已产图片名集合。
             * 在这里顺手把「本草稿此刻代表哪段内容」钉死，恢复时能跟已落盘消息对账。 */
            {
                String _norm = text == null ? "" : text.replace("[[气泡]]", "").trim();
                int _h = _norm.hashCode();
                for (int k = 0; k < imgs.length(); k++) _h = 31 * _h + imgs.optString(k).hashCode();
                data.put("fp", _h);
                data.put("len", _norm.length());
            }
            final String json = data.toString();
            final java.io.File f = draftFile();
            DRAFT_WRITER.execute(() -> {
                /* 【1.1.104】入队后收尾可能先到：代次已推进就整条丢弃，不落盘 */
                if (gen != draftGen) return;
                java.io.File tmp = new java.io.File(f.getParentFile(), f.getName() + ".tmp");
                try (java.io.FileOutputStream fos = new java.io.FileOutputStream(tmp)) {
                    fos.write(json.getBytes(StandardCharsets.UTF_8));
                    fos.flush();
                } catch (Exception e) {
                    try {
                        tmp.delete();
                    } catch (Exception ignored) {
                    }
                    return;
                }
                if (!tmp.renameTo(f)) {
                    try {
                        tmp.delete();
                    } catch (Exception ignored) {
                    }
                }
            });
        } catch (Throwable ignored) {
        }
    }

    /** 回复已经落进历史（完成/失败/取消/停止）后把草稿清掉。 */
    private void clearDraft() {
        /* 【1.1.104】终态提交：先自增代次，在途/晚到的节流写全部作废，
         * 然后才排删文件。单线程队列里顺序写作保证：本代以后再无写任务能抢在删之前落盘。 */
        draftGen++;
        final java.io.File f = draftFile();
        DRAFT_WRITER.execute(() -> {
            try {
                f.delete();
            } catch (Exception ignored) {
            }
        });
    }

    /**
     * 启动恢复：上次进程死在半路（清后台/被系统杀）留下的草稿 → 变成一条 assistant 消息。
     * 只有会话最后一条还是 user（说明回复还没落盘过）才恢复，避免重复；恢复后立刻 save 并删草稿。
     */
    private void recoverDraft() {
        java.io.File f = draftFile();
        if (!f.isFile()) return;
        if (sLiveTurn != null) return;
        try {
            String raw = new String(readAllBytes(f), StandardCharsets.UTF_8);
            JSONObject d = new JSONObject(raw);
            String sid = d.optString("sessionId", "");
            String text = d.optString("text", "");
            String think = d.optString("reasoning", "");
            JSONArray imgs = d.optJSONArray("images");
            JSONArray files = d.optJSONArray("files");
            boolean hasAny = !TextUtils.isEmpty(text) || !TextUtils.isEmpty(think)
                    || (imgs != null && imgs.length() > 0)
                    || (files != null && files.length() > 0);
            if (hasAny && !sid.isEmpty()) {
                Session target = null;
                for (Session s : sessions) {
                    if (s.id.equals(sid)) {
                        target = s;
                        break;
                    }
                }
                if (target != null && target.messages.length() > 0) {
                    JSONObject last = target.messages.optJSONObject(target.messages.length() - 1);
                    /* 【1.1.104】已落盘同内容防重：倒序扫已存 assistant，若内容
                     * （去气泡标记、trim 后）相同、或正文互为前缀且长正文侧长度
                     * 不小于草稿指纹长度、图名集合相交，则说明这一轮已正常落盘过，
                     * 草稿只是动画期回写的残影——直接丢弃，不 append。 */
                    boolean _dup = false;
                    {
                        String _dt = text == null ? "" : text.replace("[[气泡]]", "").trim();
                        int _dlen = d.optInt("len", -1);
                        for (int i = target.messages.length() - 1; i >= 0 && !_dup; i--) {
                            JSONObject m = target.messages.optJSONObject(i);
                            if (m == null || !"assistant".equals(m.optString("role"))) continue;
                            String _ct = flatText(m.opt("content"));
                            _ct = _ct == null ? "" : _ct.replace("[[气泡]]", "").trim();
                            if (!_dt.isEmpty() && _ct.equals(_dt)) { _dup = true; break; }
                            if (!_dt.isEmpty() && !_ct.isEmpty() && _dlen >= 0
                                    && (_ct.startsWith(_dt) || _dt.startsWith(_ct))
                                    && Math.max(_ct.length(), _dt.length()) >= _dlen) {
                                _dup = true; break;
                            }
                            if (imgs != null && imgs.length() > 0) {
                                JSONArray _ia = m.optJSONArray("images");
                                if (_ia != null) {
                                    for (int k = 0; k < imgs.length() && !_dup; k++) {
                                        for (int j = 0; j < _ia.length(); j++) {
                                            if (imgs.optString(k).equals(_ia.optString(j))) { _dup = true; break; }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    /* 【1.1.104】末条是本轮插话（_steer）时：正常收尾顺序是
                     * assistant 在前、插话 user 在后，末条 user 不再是「未答」信号，
                     * 判据失效——不恢复（内容多半已随正常回复落盘，见上）。 */
                    boolean _lastIsSteer = last != null && last.optBoolean("_steer", false);
                    if (!_dup && !_lastIsSteer && last != null && "user".equals(last.optString("role"))) {
                        JSONObject keep = new JSONObject().put("role", "assistant")
                                .put("content", TextUtils.isEmpty(text) ? "（上一条回复被中断了，没来得及说完）" : text);
                        if (!TextUtils.isEmpty(think)) keep.put("reasoning", think);
                        if (imgs != null && imgs.length() > 0) {
                            JSONArray a = new JSONArray();
                            for (int k = 0; k < imgs.length(); k++) a.put(imgs.optString(k));
                            keep.put("images", a);
                        }
                        if (files != null && files.length() > 0) {
                            JSONArray fa = new JSONArray();
                            for (int k = 0; k < files.length(); k++) {
                                JSONObject fo = files.optJSONObject(k);
                                if (fo != null) fa.put(fo);
                            }
                            if (fa.length() > 0) keep.put("files", fa);
                        }
                        JSONArray draftParts = d.optJSONArray("parts");
                        if (draftParts != null && draftParts.length() > 0) keep.put("parts", draftParts);
                        keep.put("interrupted", true);
                        target.messages.put(keep);
                        save();
                        draftRecovered = true;
                    }
                }
            }
        } catch (Throwable ignored) {
        } finally {
            try {
                f.delete();
            } catch (Throwable ignored) {
            }
        }
    }

    /**
     * 【1.1.29 加·切会话卡顿】存档异步写盘。
     *
     * 以前 save() 在主线程里把整份 sessions（几百 KB ~ 几 MB）JSONObject.toString()
     * 再 AtomicFile 写盘，实测 40 条带工具的消息就 52~71ms，切会话必卡一下。
     * 现在主线程只做两件便宜事：把各会话的 messages / parts / tools 列表壳子浅拷贝一份
     * （只复制列表本身，元素还是原引用，微秒级），然后交给后台单线程序列化 + 写盘。
     * 排队期间又来了新 save 就只写最新那份（saveSeq 作废旧任务）。
     */
    private static final java.util.concurrent.ExecutorService SAVE_WRITER =
            java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
                Thread t = new Thread(r, "xiaoyu-save");
                t.setDaemon(true);
                return t;
            });
    private final Object saveLock = new Object();
    private volatile long saveSeq = 0L;

    /** 浅拷贝一个 JSONArray（只复制列表壳子）。 */
    private static JSONArray shallowCopy(JSONArray src) throws Exception {
        if (src == null) return null;
        JSONArray out = new JSONArray();
        for (int i = 0; i < src.length(); i++) out.put(src.opt(i));
        return out;
    }

    /**
     * 给存档做快照：messages 列表、每条的 parts、每 part 的 tools 都换成新列表壳子，
     * 免得后台线程正在 toString() 时主线程又往里 append（边改边读会炸）。
     * 消息对象本身不深拷（字段只是引用替换，读到的要么旧值要么新值，都合法）。
     */
    private static JSONArray snapshotMessages(JSONArray msgs) throws Exception {
        if (msgs == null) return null;
        JSONArray out = new JSONArray();
        for (int i = 0; i < msgs.length(); i++) {
            JSONObject m = msgs.optJSONObject(i);
            if (m == null) continue;
            JSONObject copy = new JSONObject();
            java.util.Iterator<String> it = m.keys();
            while (it.hasNext()) {
                String k = it.next();
                Object v = m.opt(k);
                if ("parts".equals(k) && v instanceof JSONArray) {
                    JSONArray ps = new JSONArray();
                    JSONArray parr = (JSONArray) v;
                    for (int p = 0; p < parr.length(); p++) {
                        JSONObject part = parr.optJSONObject(p);
                        if (part == null) continue;
                        JSONObject pc = new JSONObject();
                        java.util.Iterator<String> pit = part.keys();
                        while (pit.hasNext()) {
                            String pk = pit.next();
                            Object pv = part.opt(pk);
                            if ("tools".equals(pk) && pv instanceof JSONArray) {
                                pc.put(pk, shallowCopy((JSONArray) pv));
                            } else {
                                pc.put(pk, pv);
                            }
                        }
                        ps.put(pc);
                    }
                    copy.put(k, ps);
                } else {
                    copy.put(k, v);
                }
            }
            out.put(copy);
        }
        return out;
    }

    /** 后台线程：序列化 + 原子写盘；失败回主线程提示。 */
    private void writeStore(JSONObject data) {
        synchronized (saveLock) {
            FileOutputStream out = null;
            try {
                out = store.startWrite();
                out.write(data.toString().getBytes(StandardCharsets.UTF_8));
                store.finishWrite(out);
            } catch (Exception e) {
                if (out != null) store.failWrite(out);
                runOnUiThread(() -> Toast.makeText(this, "聊天存档写入失败", Toast.LENGTH_LONG).show());
            }
        }
    }

    private void save() {
        if (storeReadOnly) return;
        try {
            JSONArray entries = new JSONArray();
            for (Session session : sessions) {
                JSONObject entry = new JSONObject().put("id", session.id)
                        .put("messages", snapshotMessages(session.messages));
                if (!session.modelOverride.isEmpty()) entry.put("modelOverride", session.modelOverride);
                if (session.thinking != ThinkingLevel.DEFAULT) entry.put("thinking", session.thinking.id);
                if (!session.kind.isEmpty()) entry.put("kind", session.kind);
                if (!session.lastImage.isEmpty()) entry.put("lastImage", session.lastImage);
                if (!TextUtils.isEmpty(session.persona)) entry.put("persona", session.persona);
                /* 【1.1.12 加】按会话记忆 + 压缩摘要/已压缩条数 */
                if (!TextUtils.isEmpty(session.memory)) entry.put("memory", session.memory);
                if (session.sendMemory) entry.put("sendMemory", true);
                if (!TextUtils.isEmpty(session.digest)) entry.put("digest", session.digest);
                if (session.digestCount > 0) entry.put("digestCount", session.digestCount);
                /* 【1.1.25 加】上次请求网关回报的真实 prompt_tokens（上下文实况要用真数） */
                if (session.lastPromptTokens > 0) entry.put("lastPromptTokens", session.lastPromptTokens);
                if (session.lastPromptAt > 0) entry.put("lastPromptAt", session.lastPromptAt);
                /* 【1.1.12 加】按会话接口地址/密钥覆盖（空串不写） */
                if (!TextUtils.isEmpty(session.baseOverride)) entry.put("baseOverride", session.baseOverride);
                if (!TextUtils.isEmpty(session.keyOverride)) entry.put("keyOverride", session.keyOverride);
                // 【0.9.52】新字段都可选：老版本读到会忽略，新版本读老存档就是空/假/0
                if (!TextUtils.isEmpty(session.title)) entry.put("title", session.title);
                if (session.pinned) entry.put("pinned", true);
                if (session.updatedAt > 0) entry.put("updatedAt", session.updatedAt);
                entries.put(entry);
            }
            final JSONObject data = new JSONObject().put("version", STORE_VERSION)
                    .put("activeSessionId", activeSession.id).put("sessions", entries);
            saveSeq++;
            final long seq = saveSeq;
            /* 【1.1.29 加】正在退出（onDestroy）就当场写完，不给系统杀进程留空档；
             * 平时交给后台，主线程立刻返回，切会话不再等这 50~70ms。 */
            if (isFinishing()) {
                writeStore(data);
                return;
            }
            SAVE_WRITER.execute(() -> {
                /* 排队期间又存过更新的（seq 变了）→ 这次作废，后面那次会写全量最新状态 */
                if (seq != saveSeq) return;
                writeStore(data);
            });
        } catch (Exception e) {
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
            List<Session> legacyMemoryTargets = new ArrayList<>();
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
                session.kind = "image".equals(messageText(entry, "kind")) ? "image" : "";
                String lastImg = messageText(entry, "lastImage").trim();
                session.lastImage = imageFile(lastImg) != null ? lastImg : "";
                session.persona = messageText(entry, "persona");
                /* 【1.1.92 改人设】会话里存的如果只是任一旧内置人设的原样副本，清掉让它重新跟随全局默认 */
                if (session.persona != null && isOldDefaultPersona(session.persona)) {
                    session.persona = "";
                }
                /* 【1.1.12 改】记忆按会话读；老存档没有这两个字段时，下面统一搬一次全局旧值 */
                session.memory = messageText(entry, "memory");
                session.sendMemory = entry.optBoolean("sendMemory", false);
                session.digest = messageText(entry, "digest");
                session.digestCount = Math.max(0, entry.optInt("digestCount", 0));
                if (session.digestCount > session.messages.length()) session.digestCount = session.messages.length();
                session.lastPromptTokens = Math.max(0, entry.optInt("lastPromptTokens", 0));
                session.lastPromptAt = Math.max(0L, entry.optLong("lastPromptAt", 0L));
                if (!entry.has("memory")) legacyMemoryTargets.add(session);
                /* 【1.1.12 加】按会话接口地址/密钥覆盖（老存档没有 = 留空跟随全局） */
                session.baseOverride = messageText(entry, "baseOverride").trim();
                session.keyOverride = messageText(entry, "keyOverride").trim();
                session.title = messageText(entry, "title").trim();
                session.pinned = entry.optBoolean("pinned", false);
                session.updatedAt = entry.optLong("updatedAt", 0L);
                loaded.add(session);
                if (session.id.equals(activeId)) selected = session;
            }
            if (loaded.isEmpty()) throw new JSONException("存档没有会话");
            /* 【1.1.12】把老版本全局记忆一次性搬进还没搬过的会话，然后清掉全局旧键 */
            String legacyMem = sp.getString(K_LOCAL_MEMORY, "").trim();
            boolean legacySend = sp.getBoolean(K_SEND_LOCAL_MEMORY, false);
            if (!legacyMemoryTargets.isEmpty()) {
                if (!legacyMem.isEmpty()) {
                    for (Session s : legacyMemoryTargets) {
                        s.memory = legacyMem;
                        s.sendMemory = legacySend;
                    }
                }
                legacyMemoryTargets.clear();
                sp.edit().remove(K_LOCAL_MEMORY).remove(K_SEND_LOCAL_MEMORY).apply();
            }
            sessions.addAll(loaded);
            /* 【1.1.139 加·主人令「启动小鱼Agent手机版时默认进一个新会话」】
             * 不再自动打开上次正在聊的那个会话（旧会话都还在侧边栏，点一下就切回去）。
             * 上次本来就是空会话就复用它，不重复堆空壳；没有空的就新建一条空白会话。 */
            Session fresh = (selected != null && isBlankDraft(selected)) ? selected : null;
            if (fresh == null) {
                for (Session s : loaded) {
                    if (isBlankDraft(s)) { fresh = s; break; }
                }
            }
            if (fresh == null) {
                fresh = new Session(UUID.randomUUID().toString(), new JSONArray());
                sessions.add(fresh);
            }
            fresh.updatedAt = System.currentTimeMillis();
            activeSession = fresh;
            /* 【1.1.23 加】进程死在半路留下的在途草稿 → 补成 assistant 消息，不再「失忆」 */
            recoverDraft();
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

    /* ═══════════════════ 【1.1.108】三档截屏（半自动 / 全自动 / 实时定帧） ═══════════════════
     *
     * 主人原话：要「半自动与完全授权的全自动以及必须实时看着的三档」。
     * 安卓硬限制（写死、绕不过，工具说明和这里都明说）：
     *   ① 每次新授权窗都要主人亲自在系统框里点「立即开始」——没有「静默截屏」这回事；
     *   ② 录屏图标常驻（系统明示）+ ScreenCaptureService 的「小鱼正在看屏幕…」常驻通知；
     *   ③ 授权码一次有效：semi 截完一张就作废重问；auto/live 在窗口内复用，旋转/变更让它失效就重问；
     *   ④ 「实时看着」只能做成授权窗口内的定帧序列（定时截图连拍回填模型），不是真视频流——
     *      这就是上限，不冒充。
     *
     * 三档语义：
     *   · semi 半自动：每次调都重新弹系统框，截一张立刻关窗。最稳妥，适合「先截一张留底」。
     *   · auto 全自动：授权一次、窗口内（默认 30 分钟）随时截；窗口过期/作废会自动重弹框要新授权。
     *   · live 实时：复用 auto 的授权窗，在窗内按间隔连截 frames 张定帧（帧数/间隔有硬上限），一次回填整串。
     *
     * 抓帧链：MediaProjectionManager.getMediaProjection → VirtualDisplay(→ImageReader surface)
     *   → ImageReader.acquireLatestImage → Bitmap → 缩到长边 ≤1280 → 落 chat-images + IMG_RESULT_PREFIX 回填。
     * 截图期间本 App 的聊天页若在前台，画面里就是聊天页本身——这是预期（主人点允许时在小鱼页里）；
     * 想截别的 App：授权后切到那个 App 再等（live 档就是为「切过去后接着看」准备的）。
     */

    /** 投屏会话（进程内单例）：auto/live 复用同一套 VirtualDisplay，semi 用完即关。 */
    private static final class ScreenCap {
        android.media.projection.MediaProjection projection;
        android.hardware.display.VirtualDisplay display;
        android.media.ImageReader reader;
        int width, height, dpi;
        /** auto/live 窗口过期时间（毫秒）：过期后下一次调用重新弹框要新授权，不偷偷沿用旧码。 */
        long windowUntil;
        /** 当前授权档（semi/auto/live），semi 截完即关。 */
        String mode = "";
        boolean callbackSet;
        /** 【2027-01-01 加】注册到 MediaProjection 的回调（关窗时 unregisterCallback 用） */
        android.media.projection.MediaProjection.Callback callback;
    }

    private volatile ScreenCap cap;
    /** 等授权框结果的工具线程 latch（跟权限那套 pendingPerm 分开，kind 不同别串）。 */
    private volatile java.util.concurrent.CountDownLatch pendingCapLatch;
    /** 等到的是哪一档（工具路等授权时记下，onProjectionGranted 按它收尾）。 */
    private volatile String pendingCapMode = "";
    /** 等到的那次截图结果（工具线程醒后读）：成功是落盘绝对路径，失败是人话错因。 */
    private volatile String pendingCapResult = "";
    /** live 档待连截的帧数/间隔（授权回来后会话里连拍用）。 */
    private volatile int pendingCapFrames = 6;
    private volatile int pendingCapIntervalMs = 1500;

    /** auto/live 授权窗口默认时长：30 分钟。过了就重问，不无限期沿用一次授权。 */
    private static final long CAP_WINDOW_MS = 30L * 60L * 1000L;
    /** live 定帧硬上限：帧数 ≤12、间隔 ∈ [500, 5000]ms（再密就是烧电烧上下文）。 */
    private static final int LIVE_MAX_FRAMES = 12;
    private static final int LIVE_MIN_INTERVAL_MS = 500;
    private static final int LIVE_MAX_INTERVAL_MS = 5000;

    /**
     * 【1.1.108】screen_capture 工具入口（工具线程调用：模型在对话里调它时走这里）。
     * 返回值直接回填模型：截图走 IMG_RESULT_PREFIX 多模态；失败回「失败：…」人话。
     * 三道前闸：截屏总开关关 → 直接拒；无授权窗 → 弹系统框等主人点（semi 每次弹，auto/live 窗口活着就复用）；
     * live 帧数/间隔先夹到硬上限再跑。
     */
    private String captureScreenForTool(String modeRaw, int framesRaw, int intervalRaw) {
        if (!screencapEnabled()) {
            return "失败：截屏总开关关着（设置里的「截屏看屏幕」没开）。"
                    + "她现在看不到屏幕——想让她看就去开开关；只发图给她看也行。";
        }
        String mode = modeRaw == null ? "auto" : modeRaw.trim().toLowerCase(java.util.Locale.ROOT);
        if (!"semi".equals(mode) && !"live".equals(mode)) mode = "auto";
        int frames = Math.max(1, Math.min(LIVE_MAX_FRAMES, framesRaw <= 0 ? 6 : framesRaw));
        int intervalMs = Math.max(LIVE_MIN_INTERVAL_MS,
                Math.min(LIVE_MAX_INTERVAL_MS, intervalRaw <= 0 ? 1500 : intervalRaw));

        boolean needAuth = "semi".equals(mode) || !capWindowAlive(mode);
        if (needAuth) {
            String authErr = requestProjectionAndWait(mode, frames, intervalMs);
            if (authErr != null) return authErr;
            /* semi：授权已用（onProjectionGranted 里截完关窗）——结果就是 pendingCapResult。
             * auto/live：授权刚建好窗，会话已就绪，下面同一路抓。 */
            if ("semi".equals(mode)) return pendingCapResult == null || pendingCapResult.isEmpty()
                    ? "失败：这次半自动截屏没有拿到画面（授权刚过却没截到，建议换 auto 档再试）。"
                    : pendingCapResult;
        }
        /* auto/live：窗口活着（含刚建的），直接抓 */
        return grabFrames(mode, frames, intervalMs);
    }

    /** auto/live 的授权窗还活着吗（会话在、没过期、服务壳还亮着）。semi 永远重问所以不看这个。 */
    private boolean capWindowAlive(String mode) {
        ScreenCap c = cap;
        if (c == null || c.projection == null) return false;
        if (System.currentTimeMillis() > c.windowUntil) {
            closeCaptureWindow();
            return false;
        }
        return com.xiaoyu.agent.mobile.net.ScreenCaptureService.isWindowOpen();
    }

    /** 关投屏窗：停 VirtualDisplay/Reader/Projection + 收服务壳。调了就得重新授权。 */
    private void closeCaptureWindow() {
        ScreenCap c = cap;
        cap = null;
        com.xiaoyu.agent.mobile.net.ScreenCaptureService.end(this);
        if (c == null) return;
        try { if (c.display != null) c.display.release(); } catch (Throwable ignored) {}
        try { if (c.reader != null) c.reader.close(); } catch (Throwable ignored) {}
        try { if (c.callback != null && c.projection != null) c.projection.unregisterCallback(c.callback); } catch (Throwable ignored) {}
        try { if (c.projection != null) c.projection.stop(); } catch (Throwable ignored) {}
    }

    /** 授权没给成（主人取消/系统没回 data）：作废待截 + 放开正在等的工具线程。 */
    private void failPendingCapture(String why) {
        pendingCapResult = "失败：截屏没成——" + why;
        java.util.concurrent.CountDownLatch l = pendingCapLatch;
        pendingCapLatch = null;
        pendingCapMode = "";
        if (l != null) l.countDown();
        try { ui.post(() -> Toast.makeText(this, "没给截屏授权，这次没截成", Toast.LENGTH_SHORT).show()); }
        catch (Throwable ignored) {}
    }

    /**
     * 弹系统截屏授权框并等主人点（工具线程调用，最多等 120 秒）。
     * 主人点「立即开始」→ onProjectionGranted 建窗（semi 当场截一张）→ latch 放开。
     * 半自动每次进这里都重弹；auto/live 只在无窗/过期时进。
     */
    private String requestProjectionAndWait(String mode, int frames, int intervalMs) {
        if (isFinishing() || isDestroyed()) {
            return "失败：现在截不了屏（聊天界面不在）——回聊天页再让她截。";
        }
        /* 【2027-01-01 修·主人实测：她切到微信后要让安卓弹截屏授权框→后台弹不出→死等120秒像挂了】
         * 截屏授权框只能在小鱼界面前台弹出；切走后 android 会拦后台起 Activity（BAL）。
         * 这里立刻识别并秒回人话，不让工具线程白等两分钟。 */
        if (!com.xiaoyu.agent.mobile.net.TurnService.isForeground()) {
            return "失败：截屏授权框只能在小鱼界面前台弹出——现在小鱼在后台（你切去别的应用了），安卓拦了后台弹框。"
                    + "别死等：请主人先把我切回前台再调一次 screen_capture；"
                    + "或者切走之前先在小鱼前台截一张（授权成功后 30 分钟内 auto/live 复用窗口不再弹框）。";
        }
        java.util.concurrent.CountDownLatch latch;
        synchronized (this) {
            if (pendingCapLatch != null && pendingCapLatch.getCount() > 0) {
                return "失败：已经有一个截屏请求在等主人点授权了，等那次点完再调。";
            }
            latch = new java.util.concurrent.CountDownLatch(1);
            pendingCapLatch = latch;
            pendingCapMode = mode;
            pendingCapFrames = frames;
            pendingCapIntervalMs = intervalMs;
            pendingCapResult = "";
        }
        ui.post(() -> {
            if (isFinishing() || isDestroyed()) { failPendingCapture("聊天界面不在了"); return; }
            try {
                android.media.projection.MediaProjectionManager mpm =
                        (android.media.projection.MediaProjectionManager)
                                getSystemService(MEDIA_PROJECTION_SERVICE);
                if (mpm == null) { failPendingCapture("这台手机没有截屏授权界面"); return; }
                /* 【2026-12-31 加·主人令「默认看整个屏幕」】34+ 用 createConfigForDefaultDisplay
                 * 锁死镜像整个默认屏：系统授权框不再出现「只分享单个应用」的选项
                 * （Android 15 上单应用是候选，不锁死就可能选成单应用——小鱼就只看得到自己）。 */
                Intent consent;
                if (android.os.Build.VERSION.SDK_INT >= 34) {
                    consent = mpm.createScreenCaptureIntent(
                            android.media.projection.MediaProjectionConfig.createConfigForDefaultDisplay());
                } else {
                    consent = mpm.createScreenCaptureIntent();
                }
                startActivityForResult(consent, REQ_PROJECTION);
            } catch (Throwable e) {
                failPendingCapture("系统截屏框拉不起来：" + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()));
            }
        });
        boolean finished;
        try {
            finished = latch.await(120, java.util.concurrent.TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return "失败：截屏被打断了（这次停了）。";
        }
        if (!finished) {
            synchronized (this) {
                if (pendingCapLatch == latch) { pendingCapLatch = null; pendingCapMode = ""; }
            }
            return "失败：等主人点截屏授权超时了（120 秒没点）——这次没截成，等主人准备好再调。";
        }
        String r = pendingCapResult;
        return (r == null || r.isEmpty()) ? "失败：截屏没拿到画面。" : r;
        /* 注：semi 档授权成功后 onProjectionGranted 已当场截完并把结果写进 pendingCapResult
         * （失败也写「失败：…」），这里读出来就是最终答案；auto/live 授权成功时 pendingCapResult
         * 是空串、captureScreenForTool 接着走 grabFrames——所以 auto/live 不能用本方法的返回值判成败，
         * 正确口径由 captureScreenForTool 自己分档处理（上面已写明）。 */
    }

    /**
     * 主人点了「立即开始」：建投屏会话。auto/live 留窗；semi 截一张立刻关窗（授权码用完即弃）。
     * 必须立刻把 ScreenCaptureService 挂前台（安卓 14 硬规矩），然后才建 VirtualDisplay。
     */
    private void onProjectionGranted(Intent data) {
        final String mode = pendingCapMode == null || pendingCapMode.isEmpty() ? "auto" : pendingCapMode;
        final android.media.projection.MediaProjectionManager mpm;
        try {
            mpm = (android.media.projection.MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
        } catch (Throwable e) {
            failPendingCapture("截屏建会话失败：" + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()));
            return;
        }
        if (mpm == null) { failPendingCapture("这台手机没有截屏服务"); return; }
        /* 【2026-12-31 修·顺序】先有 mediaProjection 前台服务再 getMediaProjection（Android 14 硬规矩）。
         * 【2027-01-01 修·FGS 死锁崩溃】主人真机崩溃栈：ForegroundServiceDidNotStartInTimeException
         * (ScreenCaptureService)——1.1.132 把 begin+awaitForegroundStarted 写在了主线程（本方法由
         * onActivityResult 主线程回调）：await 卡住主线程 → onStartCommand（也需主线程）跑不了
         * startForeground → 3 秒必超时、系统 5 秒判「前台服务没起来」直接杀进程（主人回来看到
         * 启动动画、她停了）。现在：begin 照旧在这发；await 挪到工作线程（主线程去跑 onStartCommand），
         * 挂好后再 ui.post 回主线程建会话——不会死等、不会崩。 */
        com.xiaoyu.agent.mobile.net.ScreenCaptureService.begin(this);
        final Intent fData = data;
        new Thread(() -> {
            final boolean fgOk = com.xiaoyu.agent.mobile.net.ScreenCaptureService.awaitForegroundStarted(3000);
            ui.post(() -> {
                if (!fgOk) {
                    com.xiaoyu.agent.mobile.net.ScreenCaptureService.end(this);
                    failPendingCapture("前台服务没挂上（Android 14 要求先有 mediaProjection 前台服务才能建投影会话）——再试一次通常能过");
                    return;
                }
                finishProjectionGranted(mpm, fData, mode);
            });
        }, "xiaoyu-cap-fg-wait").start();
    }

    /** 【2027-01-01 抽】前台服务确认挂好后的建会话主体（原 onProjectionGranted 后半段，逻辑未动）。 */
    private void finishProjectionGranted(android.media.projection.MediaProjectionManager mpm, Intent data, String mode) {
        try {
            android.media.projection.MediaProjection proj = mpm.getMediaProjection(RESULT_OK, data);
            if (proj == null) { failPendingCapture("系统没给出截屏授权"); return; }

            android.util.DisplayMetrics dm = getResources().getDisplayMetrics();
            int w = dm.widthPixels, h = dm.heightPixels, dpi = dm.densityDpi;
            if (w <= 0 || h <= 0) { w = 1080; h = 1920; dpi = 320; }

            /* 旧窗先收（正常不会有：每次要新授权都是无窗或过期时；防御性收干净） */
            if (cap != null) closeCaptureWindow();

            final ScreenCap c = new ScreenCap();
            c.projection = proj;
            c.width = w; c.height = h; c.dpi = dpi;
            c.mode = mode;
            c.windowUntil = System.currentTimeMillis() + CAP_WINDOW_MS;
            /* 【2027-01-01 修·Android 14+ 强制】媒体投屏必须在 createVirtualDisplay 之前
             * registerCallback，否则系统必抛「Must register a callback before starting capture,
             * to manage resources in response to MediaProjection states.」（手机小鱼在 auto/semi
             * 两档必现、截屏彻底用不了）。回调存进 ScreenCap，关窗时 unregisterCallback 再 stop。 */
            c.callback = new android.media.projection.MediaProjection.Callback() {
                @Override public void onStop() {
                    if (cap == c) closeCaptureWindow();
                    com.xiaoyu.agent.mobile.net.ScreenCaptureService.invalidate();
                }
            };
            proj.registerCallback(c.callback, ui);
            c.callbackSet = true;

            android.media.ImageReader reader = android.media.ImageReader.newInstance(
                    w, h, android.graphics.PixelFormat.RGBA_8888, 2);
            android.hardware.display.VirtualDisplay vd = proj.createVirtualDisplay(
                    "xiaoyu-screen", w, h, dpi, android.hardware.display.DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                    reader.getSurface(), null, null);
            if (vd == null) {
                try { reader.close(); } catch (Throwable ignored) {}
                try { if (c.callback != null) proj.unregisterCallback(c.callback); } catch (Throwable ignored) {}
                try { proj.stop(); } catch (Throwable ignored) {}
                com.xiaoyu.agent.mobile.net.ScreenCaptureService.end(this);
                failPendingCapture("投屏显示面建不起来（系统拒绝了）");
                return;
            }
            c.display = vd;
            c.reader = reader;
            cap = c;

            if ("semi".equals(mode)) {
                /* 半自动：当场截一张 → 落盘回填 → 立刻关窗（授权用完即弃） */
                String one = grabOneFrame("半自动截屏");
                pendingCapResult = one;
                closeCaptureWindow();
            } else {
                pendingCapResult = "";
            }
        } catch (Throwable e) {
            failPendingCapture("截屏建会话失败：" + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()));
            return;
        }
        java.util.concurrent.CountDownLatch l = pendingCapLatch;
        if (l != null) { pendingCapLatch = null; l.countDown(); }
    }

    /** 在活着的授权窗里抓帧：auto 一张；live 按间隔连拍 frames 张定帧（上限已夹在入口）。 */
    private String grabFrames(String mode, int frames, int intervalMs) {
        if ("live".equals(mode)) {
            StringBuilder head = new StringBuilder();
            head.append("这是授权窗口内连着截的 ").append(frames).append(" 帧定帧截图（间隔约 ")
                    .append(intervalMs).append("ms，不是真视频流）。按顺序看画面怎么变，别当成连续视频推断中间过程。");
            String acc = null;
            int ok = 0;
            String lastErr = "";
            StringBuilder frameFiles = new StringBuilder();
            for (int i = 0; i < frames; i++) {
                String one = grabOneFrame("实时定帧 " + (i + 1) + "/" + frames);
                if (one.startsWith(ToolLoop.IMG_RESULT_PREFIX)) {
                    /* 多帧拼接：ToolLoop 的 imageToolContent 只认单图前缀——第一帧带前缀出图，
                     * 其余帧的图数据拼在后面同一个结果里会被当成 base64 尾巴污染。
                     * 所以多帧不拼在一个结果里：只回第一帧图 + 文字帧清单，其余帧文件路径写明让模型需要时再 look_at_image。 */
                    if (acc == null) {
                        acc = one;
                        ok = 1;
                        String p1 = framePathOf(one);
                        if (!p1.isEmpty()) frameFiles.append("第1帧 ").append(p1).append(";");
                    } else {
                        ok++;
                        lastErr = one;
                        String pN = framePathOf(one);
                        if (!pN.isEmpty()) frameFiles.append("第").append(i + 1).append("帧 ").append(pN).append(";");
                    }
                } else {
                    lastErr = one;
                }
                if (i + 1 < frames) {
                    try { Thread.sleep(intervalMs); }
                    catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
                }
            }
            if (acc == null) return lastErr.isEmpty()
                    ? "失败：实时定帧一张都没截到（授权窗可能刚失效，换 auto 档重授权再试）。"
                    : lastErr;
            return acc + "\n\n（" + head.toString() + "本轮实际截到 " + ok + " 帧。帧文件清单：" + frameFiles.toString() + "需要细看第几帧用 look_at_image 传对应文件名再看，别跳过清单去猜文件名。）";
        }
        String one = grabOneFrame("全自动截屏");
        if (one.startsWith(ToolLoop.IMG_RESULT_PREFIX)) return one;
        return one.isEmpty() ? "失败：这次没截到画面（授权窗可能刚失效，重新调一次会再问授权）。" : one;
    }

    /**
     * 抓一帧：等 ImageReader 出帧（最新一帧）→ Bitmap 缩到长边 1280 → 落 chat-images → IMG_RESULT_PREFIX 回填。
     * 拿不到帧（黑屏/刚切走）回人话失败，不抛。
     */
    /** 从一帧回填串里抠落盘路径：首行 tab 后那段，没有就空串。 */
    private static String framePathOf(String one) {
        if (one == null) return "";
        int nl = one.indexOf(10);
        String first = nl >= 0 ? one.substring(0, nl) : one;
        int tab = first.indexOf(9);
        if (tab >= 0 && tab + 1 < first.length()) return first.substring(tab + 1).trim();
        return "";
    }

    private String grabOneFrame(String tag) {
        ScreenCap c = cap;
        if (c == null || c.reader == null || c.projection == null) {
            return "失败：现在没有活着的截屏授权窗口（" + tag + "）——重新调一次，系统会再问主人授权。";
        }
        android.media.Image img = null;
        try {
            /* ImageReader 是异步出帧：轮询等最新帧（最多约 1.2 秒），拿到就用 */
            long deadline = System.currentTimeMillis() + 1200L;
            while (img == null && System.currentTimeMillis() < deadline) {
                try { img = c.reader.acquireLatestImage(); } catch (Throwable ignored) {}
                if (img == null) {
                    try { Thread.sleep(60L); } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                }
            }
            if (img == null) return "失败：这次没等到屏幕画面（可能正黑屏/刚切换完）——等一秒再调一次。";
            android.media.Image.Plane[] planes = img.getPlanes();
            if (planes == null || planes.length == 0) return "失败：这帧图读不出来（格式不对）。";
            android.media.Image.Plane plane = planes[0];
            java.nio.ByteBuffer buf = plane.getBuffer();
            int pw = plane.getRowStride() / 4;
            int ph = img.getHeight();
            android.graphics.Bitmap bmp = android.graphics.Bitmap.createBitmap(pw, ph, android.graphics.Bitmap.Config.ARGB_8888);
            buf.rewind();
            bmp.copyPixelsFromBuffer(buf);
            if (pw != c.width) bmp = android.graphics.Bitmap.createBitmap(bmp, 0, 0, c.width, ph);
            /* 缩到长边 1280（复用 scaleDown）：全分辨率截图 base64 太大、也费上下文 */
            Bitmap scaled = scaleDown(bmp, 1280);
            String name = "cap-" + System.currentTimeMillis() + "-" + (int) (Math.random() * 100000) + ".jpg";
            File out = new File(imagesDir(), name);
            try (java.io.FileOutputStream fos = new java.io.FileOutputStream(out)) {
                scaled.compress(Bitmap.CompressFormat.JPEG, 86, fos);
            }
            if (scaled != bmp) scaled.recycle();
            bmp.recycle();
            byte[] raw = readAllBytes(out);
            if (raw == null || raw.length == 0) return "失败：截图落盘读不回来（" + name + "）。";
            if (raw.length > 8 * 1024 * 1024) {
                return "失败：这张截图太大（" + (raw.length / 1024 / 1024) + "MB），直接附图会超上下文；"
                        + "文件在 chat-images/" + name + "，用 look_at_image 传文件名看。";
            }
            String b64 = Base64.encodeToString(raw, Base64.NO_WRAP);
            return ToolLoop.IMG_RESULT_PREFIX + "image/jpeg\t" + out.getAbsolutePath() + "\n" + b64;
        } catch (Throwable e) {
            return "失败：截图没成（" + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()) + "）。";
        } finally {
            try { if (img != null) img.close(); } catch (Throwable ignored) {}
        }
    }
}
