package com.xiaoyu.agent.mobile.ui;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;

/**
 * 所有界面都是手搓的 —— 不引 AndroidX、不写 XML 布局，
 * 因为这台机器上 gradle 拉依赖不一定通，纯 SDK 的 View 写死了就能编。
 */
public final class Ui {
    private Ui() {}

    /**
     * 主题色。
     *
     * 【0.9.54·深色模式】
     *
     * 这几个原来是 `static final`，全App 一百多处引用都直接读它们。
     * 现在改成 `static`（可变）—— 切换主题时把值换掉，再让 Activity 重建一遍界面，
     * 所有控件就都拿到新色了。
     *
     * 为什么不走「每个 View 自己带主题参数」那条路：这个壳是纯手搓 View、
     * 没有 AndroidX、也没有 XML 主题体系，一百多处调用点全是 `Ui.TEXT` 这种直接取值。
     * 改成可切换的静态变量，改动面最小、也不会漏某个角落。
     *
     * 代价（写清楚，免得以后踩）：**换主题必须重建界面**，光改变量不会自动重绘 ——
     * 已经建好的控件是拿旧色画的。所以 LocalChatActivity 那边保存完设置会 recreate()。
     */
    public static int BG = 0xFFF9FAFC;
    public static int PANEL = 0xFFFFFFFF;
    public static int LINE = 0xFFE5EAF0;
    public static int TEXT = 0xFF202A36;
    public static int DIM = 0xFF687789;
    public static final int ACCENT = 0xFF46A9F5;
    public static final int RED = 0xFFE2564A;
    public static int GRID = 0xFFF0F3F6;

    /**
     * 错误提示的三色（气泡底 / 描边 / 文字）。
     *
     * 【0.9.54·深色】这三个原来是散在 LocalChatActivity 里写死的 0xFFFFF2E8 之类。
     * 浅色下是「淡橘底 + 琥珀描边 + 褐字」，放进深色界面就是**整块发亮的白斑** ——
     * 夜里看像有人拿手电照你。这里收进主题里，深色版改成「暗红棕底 + 暗描边 + 亮橘字」，
     * 意思还在（一眼看出是坏的），但不再刺眼。
     */
    public static int ERR_BG = 0xFFFFF2E8;
    public static int ERR_LINE = 0xFFE2A06A;
    public static int ERR_TEXT = 0xFFAE5B25;

    /** 浅色（默认） */
    private static final int L_BG = 0xFFF9FAFC;
    private static final int L_PANEL = 0xFFFFFFFF;
    private static final int L_LINE = 0xFFE5EAF0;
    private static final int L_TEXT = 0xFF202A36;
    private static final int L_DIM = 0xFF687789;
    private static final int L_GRID = 0xFFF0F3F6;
    private static final int L_ERR_BG = 0xFFFFF2E8;
    private static final int L_ERR_LINE = 0xFFE2A06A;
    private static final int L_ERR_TEXT = 0xFFAE5B25;

    /**
     * 深色。
     *
     * 不是把浅色反相 —— 那样出来的蓝灰会发脏。这里是照着「夜间看手机」重新选的：
     *  · BG 用近黑的蓝灰而不是纯黑：纯黑在 OLED 上滚动时容易有拖影，而且和白字对比太硬；
     *  · PANEL 比 BG 亮一档（不是更暗）：卡片要「浮起来」，暗底上更亮才像浮起来；
     *  · TEXT 用近白但不到纯白（#E8EDF3）：纯白在暗底上会刺眼、也显脏；
     *  · LINE 只比 PANEL 亮一点点 —— 分隔线在暗色里稍微一过就变成「发光的框」。
     */
    private static final int D_BG = 0xFF14171C;
    private static final int D_PANEL = 0xFF1E2228;
    private static final int D_LINE = 0xFF2E343D;
    private static final int D_TEXT = 0xFFE8EDF3;
    private static final int D_DIM = 0xFF9AA6B5;
    private static final int D_GRID = 0xFF1A1E24;
    /* 错误提示：底要比 PANEL 再暗一点，把这块「压下去」；描边和字要亮，才读得出是警告 */
    private static final int D_ERR_BG = 0xFF2A1E19;
    private static final int D_ERR_LINE = 0xFF7A4A2A;
    private static final int D_ERR_TEXT = 0xFFF0A76A;

    private static boolean dark = false;

    public static boolean isDark() {
        return dark;
    }

    /**
     * 切主题。传 true = 深色。
     *
     * 只改字段值，**不重绘** —— 调用方改完要自己重建界面（见上面那段说明）。
     */
    public static void applyTheme(boolean darkOn) {
        dark = darkOn;
        BG = darkOn ? D_BG : L_BG;
        PANEL = darkOn ? D_PANEL : L_PANEL;
        LINE = darkOn ? D_LINE : L_LINE;
        TEXT = darkOn ? D_TEXT : L_TEXT;
        DIM = darkOn ? D_DIM : L_DIM;
        GRID = darkOn ? D_GRID : L_GRID;
        ERR_BG = darkOn ? D_ERR_BG : L_ERR_BG;
        ERR_LINE = darkOn ? D_ERR_LINE : L_ERR_LINE;
        ERR_TEXT = darkOn ? D_ERR_TEXT : L_ERR_TEXT;
    }

    /**
     * 底色（带透明度）。BG 是不透明的，压在视频背景上会把画面全糊掉，
     * 所以铺在背景上的那几层得用这个 —— 0xC4 ≈ 77%，字还看得清，画面也透得出来。
     * 外观面板里那个「背景暗度」滑杆调的就是这最后一个字节。
     */
    public static int bgAlpha(int alpha0to100) {
        int a = Math.max(0, Math.min(100, alpha0to100));
        int byteA = Math.round(a * 255f / 100f);
        return (byteA << 24) | (BG & 0x00FFFFFF);
    }

    /**
     * 【2026-11-23 加】出厂默认背景暗度（百分比）。
     *
     * 主人 2026-11-23 连着改过两次：先说 40%，随后定成 15%。
     * 15% 意味着背景几乎原样透出来 —— 配套的那个内置默认背景是浅色系插画，
     * 压得太狠反而糊成一片灰，15% 刚好让字看得清、画面也还在。
     *
     * 集中成常量而不是散在各处写 15 / 85：这东西以前在 4 个地方各写一次，
     * 改默认值要改 4 处，只要有 1 处漏了就会出现「滑杆显示 15% 但实际 85%」。
     */
    public static final int DEFAULT_VEIL = 15;

    /** 面板色（带透明度），道理同 bgAlpha */
    public static int panelAlpha(int alpha0to100) {
        int a = Math.max(0, Math.min(100, alpha0to100));
        int byteA = Math.round(a * 255f / 100f);
        return (byteA << 24) | (PANEL & 0x00FFFFFF);
    }

    /**
     * 胶囊/淡底按钮的底色。
     *
     * 【0.9.54·深色】这个问题只在深色下才露出来，但一旦露出来整个界面就平了：
     *
     * 浅色时这些地方用的是 `bgAlpha(78)` —— 拿 BG（#F9FAFC）盖一层 78% 的白！
     * 盖在白底上当然看得出「比周围亮一点点」，胶囊的形状就出来了。
     * 可深色下 BG 已经是 #14171C（比 PANEL 还暗），**拿暗色盖暗色等于什么都没有**，
     * 胶囊、会话行高亮、空状态卡片会集体消失，只剩文字漂在背景上。
     *
     * 所以深色下改用 PANEL 系（比 BG 亮一档）当底 —— 跟浅色时「比背景亮」的直觉一致，
     * 只是方向反过来了。alpha 也跟着提一点：暗底上对比本来就弱，太透就等于没画。
     */
    public static int chipBg() {
        return dark ? panelAlpha(92) : bgAlpha(78);
    }

    /**
     * 【2026-11-23 加·主人报「手机版左下角的加号有些灰，与背景不搭」】
     *
     * 病根就是上面 chipBg()：浅色下它是 `BG@78%` —— **拿背景色盖背景**。
     * 压在 #F9FAFC 的网格底上，等于什么都没画，只剩一块被压暗的灰白；
     * 而它右边紧挨着的输入框是「实白 + #E5EAF0 描边」，反差全落在加号身上。
     * 于是整条输入栏里，加号是唯一「不白、也没边」的东西 —— 看着就像脏了一块。
     *
     * 这里给一个**实心**的淡底：浅色取 #EEF2F7（比 BG 深一档、比 PANEL 浅一档，
     * 正好卡在两者中间，既不像背景也不抢输入框），深色取 #262C34（比 PANEL 亮一档，
     * 跟深色下「卡片要浮起来」的直觉一致）。
     *
     * 用它的地方记得配 `roundStroke(..., LINE, ...)` 给一圈细描边 ——
     * 光有实心底没有边，在纯色区域上仍然会「糊」进去，这是 0.9.54 淡底方案漏掉的一步。
     */
    public static int chipSolid() {
        return dark ? 0xFF262C34 : 0xFFEEF2F7;
    }

    /**
     * 【1.1.18 加·主人要求】浅色模式下加号、顶栏「模型」「思考强度」这几个胶囊
     * 的底色要跟输入框一样白（PANEL），不再用 chipSolid 的淡灰蓝；深色模式保持原样。
     */
    public static int fieldSolid() {
        return dark ? chipSolid() : PANEL;
    }

    public static Drawable patternedBackground(Context c) {
        return new Drawable() {
            private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override public void draw(Canvas canvas) {
                android.graphics.Rect b = getBounds();
                canvas.drawColor(BG);
                paint.setColor(GRID);
                paint.setStrokeWidth(dp(c, 1));
                float step = dp(c, 42);
                float extent = b.width() + b.height();
                for (float x = -extent; x < extent; x += step) {
                    Path path = new Path();
                    path.moveTo(x, 0); path.lineTo(x + extent, extent);
                    canvas.drawPath(path, paint);
                    Path reverse = new Path();
                    reverse.moveTo(x, extent); reverse.lineTo(x + extent, 0);
                    canvas.drawPath(reverse, paint);
                }
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(android.graphics.ColorFilter filter) {}
            @Override public int getOpacity() { return android.graphics.PixelFormat.OPAQUE; }
        };
    }

    public static int dp(Context c, float v) {
        return (int) (v * c.getResources().getDisplayMetrics().density + 0.5f);
    }

    public static GradientDrawable round(int color, float radiusDp, Context c) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(c, radiusDp));
        return d;
    }

    public static GradientDrawable roundStroke(int color, int strokeColor, float radiusDp, Context c) {
        GradientDrawable d = round(color, radiusDp, c);
        d.setStroke(dp(c, 1), strokeColor);
        return d;
    }

    /**
     * 【0.9.52 加】只圆上面两个角 —— 底部弹出的面板用。
     * 底边贴着屏幕，圆了反而露出背景，看着像没铺满。
     */
    public static GradientDrawable roundTop(int color, float radiusDp, Context c) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        float r = dp(c, radiusDp);
        d.setCornerRadii(new float[]{r, r, r, r, 0, 0, 0, 0});
        return d;
    }

    public static TextView text(Context c, String s, float sp, int color, boolean bold) {
        TextView t = new TextView(c);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return t;
    }

    /**
     * 【1.1.15 加】可选中、但不抢外层滚动的手势（见 SelTextView）。
     * 放在 ScrollView 里的正文一律用它：长按还能选字，竖向拖动照样能滚。
     */
    public static TextView selectable(Context c, String s, float sp, int color, boolean bold) {
        TextView t = new com.xiaoyu.agent.mobile.SelTextView(c);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return t;
    }

    /**
     * 通用按钮。
     *
     * 【0.9.54·primary=false 那条分支别再用在普通按钮上】
     *
     * 这里的非主按钮是「白底 + 一圈灰描边」。0.9.54 之前它被用在几乎所有次要按钮上，
     * 于是整个界面上每一个按钮都框着同样一个方框 —— 主人原话「为什么几乎所有按钮
     * 都有同样的方形边框框住」，页面看上去像一张填好的表格。
     *
     * 现在规则是：
     *   · 真正的主操作（发送、连上、重试）→ primary=true，蓝底白字；
     *   · 次要操作（+、⋯、模型胶囊、选文件…）→ **不要用这个方法**，
     *     在 LocalChatActivity 里走 compactButton()（透明）或 quietChip()（淡底胶囊）；
     *   · 只有输入框和错误提示框该有描边 —— 那两处是 roundStroke 直接调的，跟这里无关。
     *
     * 这条分支留着不删：万一以后真有「需要明确边界的按钮」，别再去手抄一遍圆角参数。
     */
    public static Button button(Context c, String label, boolean primary) {
        Button b = new Button(c);
        b.setText(label);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        b.setAllCaps(false);
        b.setTextColor(primary ? 0xFFffffff : TEXT);
        b.setBackground(primary ? round(ACCENT, 10, c) : roundStroke(PANEL, LINE, 10, c));
        int px = dp(c, 14);
        b.setPadding(px, dp(c, 10), px, dp(c, 10));
        b.setMinHeight(dp(c, 46));
        return b;
    }

    /**
     * 【2026-11-23 加·人设面板要用】
     *
     * input() 是给「地址 / 密钥 / 模型名」这种一行值准备的：singleLine + IME_ACTION_DONE。
     * 人设是一大段话，塞进单行框里会横向滚、看不见自己写了啥，回车也直接收键盘。
     *
     * 这里单独给一个多行版：最少 5 行高、自动换行、可以回车换行，
     * 但**不**给 IME_ACTION_DONE —— 多行框上按回车就该换行，不是提交。
     */
    public static EditText inputMultiline(Context c, String hint, int minLines) {
        EditText e = new EditText(c);
        e.setHint(hint);
        e.setHintTextColor(DIM);
        e.setTextColor(TEXT);
        e.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        e.setBackground(roundStroke(PANEL, LINE, 10, c));
        int px = dp(c, 12);
        e.setPadding(px, dp(c, 10), px, dp(c, 10));
        e.setSingleLine(false);
        e.setMinLines(minLines);
        e.setGravity(Gravity.TOP | Gravity.START);
        e.setInputType(InputType.TYPE_CLASS_TEXT
                | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        return e;
    }

    public static EditText input(Context c, String hint, boolean mono) {
        EditText e = new EditText(c);
        e.setHint(hint);
        e.setHintTextColor(DIM);
        e.setTextColor(TEXT);
        e.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        e.setBackground(roundStroke(PANEL, LINE, 10, c));
        int px = dp(c, 12);
        e.setPadding(px, dp(c, 10), px, dp(c, 10));
        e.setSingleLine(true);
        e.setImeOptions(EditorInfo.IME_ACTION_DONE);
        e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        if (mono) e.setTypeface(Typeface.MONOSPACE);
        return e;
    }

    /**
     * 【2026-12-31 加·密钥不外显】密钥输入框：密码掩码 + 「显示/隐藏」切换。
     *
     * 主人报：手机版 API 密钥是外显的 —— 明文躺在输入框里，旁边人瞟一眼就看到。
     * 桌面端一直是 &lt;input type="password"&gt;（保存后清空不回显），手机版补齐同一口径：
     *   · 输入框一律密码掩码（TYPE_TEXT_VARIATION_PASSWORD），预填的已存密钥也只显示圆点；
     *   · 配 {@link #secretRow} 的「显示/隐藏」按钮，主人要看时点一下才露出；
     *   · 切 inputType 会重置 typeface，secretRow 里切换后补回等宽。
     *
     * @return 掩码好的 EditText；挂面板时用 {@link #secretRow} 的返回行，别直接 addView 它。
     */
    public static EditText secretInput(Context c, String hint, boolean mono) {
        EditText e = input(c, hint, mono);
        e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD
                | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        return e;
    }

    /**
     * 掩码输入框的「显示 / 隐藏」切换行：横向布局（输入框占满 + 按钮在右）。
     * 切换时保住光标位置并把等宽字体补回去（setInputType 会重置 typeface）。
     */
    public static LinearLayout secretRow(final Context c, final EditText e) {
        LinearLayout row = new LinearLayout(c);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.addView(e, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        final Button eye = button(c, "显示", false);
        eye.setOnClickListener(v -> {
            boolean hidden = (e.getInputType() & InputType.TYPE_TEXT_VARIATION_PASSWORD) != 0;
            int sel = e.getSelectionEnd();
            if (hidden) {
                e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
                eye.setText("隐藏");
            } else {
                e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD
                        | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
                eye.setText("显示");
            }
            e.setTypeface(Typeface.MONOSPACE);
            if (sel >= 0 && sel <= e.getText().length()) e.setSelection(sel);
        });
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bp.leftMargin = dp(c, 8);
        row.addView(eye, bp);
        return row;
    }

    /**
     * 勾选框，自带主题染色。
     *
     * 【0.9.54·深色】`new CheckBox(this)` 出来的是**系统原生样式**：那个小方块和勾
     * 是拿系统主题色画的。深色底上它还是浅灰白方块 —— 能用，但一眼看得出「这不是
     * 这套界面的东西」，像贴了个补丁。用 buttonTintList 把它染成 ACCENT，
     * 深色下就融进去了。24 起支持，不用判版本。
     */
    public static CheckBox checkbox(Context c, String label) {
        CheckBox b = new CheckBox(c);
        b.setText(label);
        b.setTextColor(TEXT);
        b.setButtonTintList(new ColorStateList(
                new int[][]{
                        new int[]{android.R.attr.state_checked},
                        new int[]{}
                },
                new int[]{ACCENT, DIM}));
        return b;
    }

    /**
     * 滑杆，自带主题染色。
     *
     * 【0.9.54·深色】同上：系统滑杆的轨道在深色下是浅灰白的一条，特别扎眼。
     * 只染真实存在的那两条 —— progressTint（已走过的段）和 thumbTint（那个圆钮）；
     * thumb 用 ACCENT 以外的浅一点的色，不然整个圆钮糊成一团蓝。
     */
    public static SeekBar seekBar(Context c) {
        SeekBar s = new SeekBar(c);
        ColorStateList accent = ColorStateList.valueOf(ACCENT);
        ColorStateList track = ColorStateList.valueOf(LINE);
        try {
            s.setProgressTintList(accent);
            s.setThumbTintList(ColorStateList.valueOf(dark ? 0xFFFFFFFF : ACCENT));
            s.setProgressBackgroundTintList(track);
        } catch (Throwable ignored) {
            // 极老的 ROM 上个别 tint 方法可能没有实现，退化成系统样式也能用
        }
        return s;
    }

    /** 竖着的普通容器 */
    public static LinearLayout column(Context c, int padDp) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.VERTICAL);
        int p = dp(c, padDp);
        l.setPadding(p, p, p, p);
        return l;
    }

    /** 横排、居中的一行按钮 */
    public static LinearLayout row(Context c) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.HORIZONTAL);
        l.setGravity(Gravity.CENTER_VERTICAL);
        return l;
    }

    /**
     * 【1.1.30 加·主人要求「适配任意屏幕 · 按钮挤的要按钮自适应调整」】
     *
     * 会换行的按钮行：一行放得下就跟 Ui.row 一模一样；放不下（窄屏 / 大字号 /
     * 按钮太多）就自动折到下一行，按钮保持自己文字的自然宽度，不再互相挤或截断。
     * 默认行内靠右（与原来 flex + 按钮的对话框底栏一致），需要靠左传 lineGravity=Gravity.START。
     */
    public static FlowRow flowRow(Context c) {
        return new FlowRow(c);
    }

    public static FlowRow flowRow(Context c, int lineGravity) {
        FlowRow f = new FlowRow(c);
        f.setLineGravity(lineGravity);
        return f;
    }

    public static LinearLayout.LayoutParams lp(int w, int h, int weight) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(w, h);
        p.weight = weight;
        return p;
    }

    public static LinearLayout.LayoutParams lpMT(int w, int h, int topDp, Context c) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(w, h);
        p.topMargin = dp(c, topDp);
        return p;
    }

    public static View spacer(Context c, int h) {
        View v = new View(c);
        v.setLayoutParams(new LinearLayout.LayoutParams(1, dp(c, h)));
        return v;
    }

    /**
     * 横向「弹性空档」：塞在横排里把后面的东西顶到右边去，自己不占可见宽度。
     *
     * 为什么不用 spacer(c, 0)：那个宽度写死 1px、高度写死 dp(h)，在横排里是
     * 一个有 1px 宽的死块，不会把邻居挤过去。这里要的是 weight —— 宽度 0 +
     * weight 1，剩余空间全归它，既不占位也不留痕迹。
     */
    public static View flex(Context c) {
        View v = new View(c);
        v.setLayoutParams(new LinearLayout.LayoutParams(0, 1, 1f));
        return v;
    }

    public static View divider(Context c) {
        View v = new View(c);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, dp(c, 1)));
        p.topMargin = dp(c, 12);
        p.bottomMargin = dp(c, 12);
        v.setLayoutParams(p);
        v.setBackgroundColor(LINE);
        return v;
    }

    /** 把内容装进可滚动的 FrameLayout，外面套顶部/底部内边距 */
    public static ScrollView scroll(Context c, View child, boolean bottomPad) {
        ScrollView s = new ScrollView(c);
        s.setFillViewport(true);
        s.setBackground(patternedBackground(c));
        FrameLayout wrap = new FrameLayout(c);
        int p = dp(c, 22);
        wrap.setPadding(p, dp(c, 40), p, bottomPad ? dp(c, 120) : p);
        wrap.addView(child, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        s.addView(wrap, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return s;
    }
}
