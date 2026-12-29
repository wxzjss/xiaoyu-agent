import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 从 LocalChatActivity 里原样搬出来的纯函数副本，只为离机验证。
 *
 * 为什么是副本而不是反射调真身：LocalChatActivity 继承 android.app.Activity，
 * 整个类离了 Android 运行时连加载都加载不了（不是「调不通」，是 Class.forName 就炸）。
 * 所以这里保留函数体一字不改，再用 CheckSync 那段脚本核对「副本 == 源码」，
 * 源码一改就报警 —— 免得副本漂移成假测试。
 */
final class Pure {

    private Pure() {}

    /** 与 LocalChatActivity.contentOf 逐字一致 */
    static Object contentOf(String text, java.util.List<String> images) throws org.json.JSONException {
        if (images == null || images.isEmpty()) return text;
        JSONArray parts = new JSONArray();
        parts.put(new JSONObject().put("type", "text").put("text", text));
        for (String url : images) {
            parts.put(new JSONObject().put("type", "image_url")
                    .put("image_url", new JSONObject().put("url", url)));
        }
        return parts;
    }

    /** 与 LocalChatActivity.flatText 逐字一致 */
    static String flatText(Object content) {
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

    /** 与 LocalChatActivity.validateMessages 逐字一致（含 return messages） */
    static JSONArray validate(JSONArray messages) throws org.json.JSONException {
        for (int i = 0; i < messages.length(); i++) {
            JSONObject message = messages.getJSONObject(i);
            Object role = message.opt("role");
            if (!"user".equals(role) && !"assistant".equals(role)) {
                throw new org.json.JSONException("无效的聊天消息");
            }
            Object content = message.opt("content");
            if (!(content instanceof String) && !(content instanceof JSONArray)) {
                throw new org.json.JSONException("无效的聊天消息");
            }
        }
        return messages;
    }

    /**
     * 存档里给眼睛看的占位符，塞给模型前换成它能读懂的话。
     *
     * 存档为了体积和可读性，图片只留 "[图片]" / "[图片 ×2]"（见 flatText）。
     * 下次请求把这段历史发回去时，模型会以为主人真的打了这几个方括号字，
     * 回复里就可能冒出「你发的[图片]我看不到」这种怪话。这里改成一句陈述。
     * 只改请求副本，不动存档本体。
     */
    static String forModel(Object content) {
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

    /** 与源码一致：多长算长文 / 收起时露几行 */
    static final int COLLAPSE_CHARS = 600;
    static final int COLLAPSED_LINES = 12;

    /** 与 LocalChatActivity.clip 逐字一致 */
    static String clip(String raw, int limit) {
        String text = raw == null ? "" : raw.replaceAll("\\s+", " ").trim();
        if (text.isEmpty()) return "";
        int n = Math.min(limit, text.codePointCount(0, text.length()));
        int end = text.offsetByCodePoints(0, n);
        return end == text.length() ? text : text.substring(0, end) + "…";
    }
}