import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** 手机版 0.9.52 新逻辑的离机验证。 */
class CheckBootLogic {

    static int pass = 0;
    static int fail = 0;

    static void check(String name, boolean ok, String detail) {
        if (ok) {
            pass++;
            System.out.println("PASS " + name);
        } else {
            fail++;
            System.out.println("FAIL " + name + "  ← " + detail);
        }
    }

    public static void main(String[] args) throws Exception {

        // ── 1. 无图：content 必须是纯字符串（不少中转只认这个） ──
        Object plain = Pure.contentOf("你好", null);
        check("无图(null) → 纯字符串", plain instanceof String && "你好".equals(plain), "得到 " + plain);

        Object plainEmpty = Pure.contentOf("你好", new ArrayList<String>());
        check("无图(空 list) → 纯字符串", plainEmpty instanceof String, "得到 " + plainEmpty);

        // ── 2. 有图：OpenAI 多模态数组，text 在前、image_url 在后 ──
        List<String> one = new ArrayList<>();
        one.add("data:image/jpeg;base64,AAA");
        Object multi = Pure.contentOf("看看这张图", one);
        check("有图 → JSONArray", multi instanceof JSONArray, "得到 " + (multi == null ? "null" : multi.getClass()));
        JSONArray arr = (JSONArray) multi;
        check("有图 → 两个 part", arr.length() == 2, "长度 " + arr.length());
        check("有图 → [0] 是 text", "text".equals(arr.getJSONObject(0).optString("type")), arr.toString());
        check("有图 → [0].text 内容对", "看看这张图".equals(arr.getJSONObject(0).optString("text")), arr.toString());
        check("有图 → [1] 是 image_url", "image_url".equals(arr.getJSONObject(1).optString("type")), arr.toString());
        check("有图 → [1].image_url.url 是 data URL",
                "data:image/jpeg;base64,AAA".equals(
                        arr.getJSONObject(1).getJSONObject("image_url").optString("url")), arr.toString());

        // ── 3. flatText：两种形状都能取到能读的字，且不把 base64 漏到界面 ──
        check("flatText(字符串)", "你好".equals(Pure.flatText("你好")), "");
        String flat = Pure.flatText(multi);
        check("flatText(数组) 含文字", flat.contains("看看这张图"), "得到 " + flat);
        check("flatText(数组) 含[图片]", flat.contains("[图片]"), "得到 " + flat);
        check("flatText(数组) 不漏 base64", !flat.contains("base64"), "界面会显示一长串 base64：" + flat);
        check("flatText(null) 安全", "".equals(Pure.flatText(null)), "");
        check("flatText(数字) 安全", "".equals(Pure.flatText(123)), "");

        List<String> two = new ArrayList<>();
        two.add("data:image/jpeg;base64,AAA");
        two.add("data:image/jpeg;base64,BBB");
        String flat2 = Pure.flatText(Pure.contentOf("两张", two));
        check("flatText(两张) → [图片 ×2]", flat2.contains("[图片 ×2]"), "得到 " + flat2);

        // ── 4. validateMessages：最容易埋雷的地方 ──
        JSONArray okPlain = new JSONArray()
                .put(new JSONObject().put("role", "user").put("content", "纯文字"))
                .put(new JSONObject().put("role", "assistant").put("content", "回复"));
        check("校验：纯字符串历史通过", accepted(okPlain), "老存档都过不了了");

        JSONArray withArray = new JSONArray()
                .put(new JSONObject().put("role", "user").put("content", multi))
                .put(new JSONObject().put("role", "assistant").put("content", "图片里是只鲸鱼"));
        check("校验：带图数组历史通过", accepted(withArray),
                "发过图之后存档会被判损坏 → 全部变只读，这是致命回归");

        JSONArray badRole = new JSONArray()
                .put(new JSONObject().put("role", "system").put("content", "x"));
        check("校验：非法 role 被拒", !accepted(badRole), "system 角色被放过去了");

        JSONArray badContent = new JSONArray()
                .put(new JSONObject().put("role", "user").put("content", 123));
        check("校验：数字 content 被拒", !accepted(badContent), "content=123 被放过去了");

        // ── 5. 存档往返：存的是 flatText，读回来还得合法、体积不能爆 ──
        JSONArray stored = new JSONArray()
                .put(new JSONObject().put("role", "user").put("content", flat2))
                .put(new JSONObject().put("role", "assistant").put("content", "好的"));
        String disk = stored.toString();
        JSONArray back = new JSONArray(disk);
        check("存档往返：读完仍合法", accepted(back), "重读被判损坏");
        // 存档里存的是 flatText 的结果，也就是「两张 + 换行 + [图片 ×2]」，不是裸的「两张」
        check("存档往返：原文字还在", flat2.contains("两张") && !flat2.contains("base64"),
                "得到 " + flat2);
        check("存档往返：体积没被 base64 撑大", disk.getBytes("UTF-8").length < 200,
                "存档 " + disk.getBytes("UTF-8").length + " 字节 —— 可能把 base64 写进存档了");

        // 反面：万一真的把带图的数组写进存档，也不该让整个存档报废
        JSONArray badSave = new JSONArray()
                .put(new JSONObject().put("role", "user").put("content", multi));
        check("兜底：真写进数组也不判损坏", accepted(badSave), "数组形态存档被判死");

        // ── 5b. forModel：占位符不能当成正文发给模型 ──
        String sent = Pure.forModel(flat2);
        check("forModel：不带方括号占位符", !sent.contains("[图片]") && !sent.contains("[图片 ×2]"),
                "模型会把「[图片 ×2]」当成主人真打出的文字：" + sent);
        check("forModel：原话保留", sent.contains("两张"), "得到 " + sent);
        check("forModel：会说明当时有图", sent.contains("原有一张图片"), "得到 " + sent);
        check("forModel：纯文字不动", "你好".equals(Pure.forModel("你好")), "得到 " + Pure.forModel("你好"));
        // 用户自己真的在**句中**打了方括号：那是他自己的话，一个字都不许改
        check("forModel：句中[图片]不动", "我想发[图片]给你".equals(Pure.forModel("我想发[图片]给你")),
                "把主人自己的话改掉了：" + Pure.forModel("我想发[图片]给你"));
        // 但主人打了「[图片]」结尾时，和占位符长得一样，只能按占位符处理
        check("forModel：结尾[图片]当作占位符", !Pure.forModel("我想发[图片]").contains("[图片]"),
                "得到 " + Pure.forModel("我想发[图片]"));

        // ── 7. shouldCollapse：折叠的三条边界（0.9.53 P2） ──
        String longText = repeat("鲸", Pure.COLLAPSE_CHARS + 1);
        check("折叠：超长又来自历史 → 折", Pure.shouldCollapse("assistant", longText, 3), "长文没被折起来");
        check("折叠：正好等于阈值不折", !Pure.shouldCollapse("assistant",
                repeat("鲸", Pure.COLLAPSE_CHARS), 3), "边界差一位就折了，短回复也加展开键");
        check("折叠：短回复不折", !Pure.shouldCollapse("assistant", "好的", 3), "短回复也折了");
        // 错误提示再长也不能折 —— 报错就是要让人一眼看全
        check("折叠：错误提示不折", !Pure.shouldCollapse("error", longText, -1), "错误被折起来了");
        // 流式里的临时气泡不在历史里（msgIndex = -1），它一会儿还要变长
        check("折叠：临时气泡不折", !Pure.shouldCollapse("assistant", longText, -1), "等待中的气泡被折了");
        check("折叠：null content 安全", !Pure.shouldCollapse("assistant", null, 0), "空内容被判成要折");

        // ── 8. clip：会话标题截断不能切坏 emoji ──
        String clipped = Pure.clip("一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十", 24);
        check("clip：24 字截断", clipped.codePointCount(0, clipped.length()) == 25, "得到 " + clipped);
        String emoji = Pure.clip("🐳🐳🐳🐳🐳", 3);
        check("clip：emoji 不被切成半个", emoji.codePointCount(0, emoji.length()) == 4, "得到 " + emoji);
        check("clip：空白返回空串", Pure.clip("   ", 10).isEmpty(), "得到 [" + Pure.clip("   ", 10) + "]");
        check("clip：null 安全", Pure.clip(null, 10).isEmpty(), "");

        System.out.println("\n结果：" + pass + " 过 / " + fail + " 败");
        if (fail > 0) System.exit(1);
    }

    private static boolean accepted(JSONArray input) {
        try {
            Pure.validate(input);
            return true;
        } catch (org.json.JSONException e) {
            return false;
        }
    }

    /** 造一段指定长度的字符串（Java 8 没有 String.repeat） */
    private static String repeat(String unit, int times) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < times; i++) sb.append(unit);
        return sb.toString();
    }
}