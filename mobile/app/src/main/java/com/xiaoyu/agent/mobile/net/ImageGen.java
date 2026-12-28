package com.xiaoyu.agent.mobile.net;

import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Random;

/**
 * 【2026-12-23 加·手机版生图 / 改图】
 *
 * 跟桌面端 src/gen-image.mjs 同一套口径：
 *   · 纯文字画图 → POST {base}/images/generations，body {model, prompt, n:1}
 *   · 带参考图（或「把最近那张改成…」）→ POST {base}/images/edits，multipart：
 *     model / prompt / n / image（单张用 image，多张才 image[]，跟桌面端一致）
 *
 * 为什么单独一个类而不是塞进 LocalChatActivity：生图模型会话和 generate_image 工具
 * 两条路都要用它，塞进 Activity 里工具就拿不到了（工具只认 net 包）。
 *
 * 返回的是「图片原始字节」，落盘由调用方决定（Activity 那边要存进 chat-images）。
 */
public final class ImageGen {

    private ImageGen() {}

    public static final int TIMEOUT_MS = 180000;

    /**
     * 【1.1.88】多参考图上限：跟电脑版 src/gen-image.mjs 的 MAX_REF_IMAGES 同值（16）。
     * OpenAI Images edits 支持 1~16 张图片数组，字段 image / image[]；A6API 本机双图
     * image[] 实测 200。两边口径必须一致。
     */
    public static final int MAX_REF_IMAGES = 16;

    /**
     * 这句话是不是在「改已有的图」。
     *
     * 判据照抄桌面端 src/media-state.mjs 的 looksLikeEditPrompt —— 两边口径必须
     * 一样，不然同一句话在电脑上会改图、在手机上却重新画一张，主人会疯。
     *
     * 【1.1.89·主人令：没发图、只说文字要求「根据之前的图改」，也要能改】
     * 跟 ChatGPT/Gemini「上一张图在上下文里、模型自己消解指代」同一体验的字面落地：
     * 在生图会话里、且本会话已有最近图时，这句话默认就是在指代它。
     * 两层判据：① 强「画新」表达优先否决（重新画一张新的/从头画/不要参考上一张…）；
     * ② 其余命中指代词/编辑动词/续接词/子句承接（把…改、让它…）/对比调整（再亮一点…）
     * 任一类即算改图；都不命中才算纯文字画新图（「画一只鲸鱼」保持原样）。
     * 三个正则与桌面版 FRESH_GEN_RE / EDIT_HINT_RE / EDIT_CLAUSE_RE / EDIT_COMPARE_RE 逐字同口径。
     */
    public static boolean looksLikeEditPrompt(String prompt) {
        if (prompt == null) return false;
        String p = prompt.trim();
        if (p.isEmpty()) return false;
        if (p.matches("(?s).*(重新画|重画|重新画一张|从头画|从零画|凭空画|全新(的|一张)|一张新的|不要参考|不参考(上一张|这张|那张)|别参考|不用参考|自由发挥|任意发挥|fresh|from scratch|brand new|new image).*")) return false;
        if (p.matches("(?s).*(改|修|优化|调整|换成|换为|变成|加上|加个|去掉|删除|移除|替换|改成|改一下|继续改|继续修|继续调|继续完善|接着改|接着调|接着完善|再改|再调|再修一下|这张|那张|上一张|上张|原图|刚才那张|刚刚那张|最近那张|最近一张|最近的图|刚画的|刚生成的|图里|图中|背景|细节|它|其|顺便).*")) return true;
        String lower = p.toLowerCase(Locale.ROOT);
        String[] enKeys = {"edit", "modify", "change", "redraw", "continue", "this image", "that image",
                "previous", "last image", "the image", "make it"};
        for (String k : enKeys) if (lower.contains(k)) return true;
        if (p.matches("(?s).*(把|让|将)[^，。！？\\n]{0,24}(改|换|调|修|变成|换成|调整|优化).*")) return true;
        if (p.matches("(?s).*(再|更)(大|小|亮|暗|清楚|清晰|柔和|浓|淡|鲜艳|高|低)(一点|些)?.*")) return true;
        return false;
    }

    /** 拼生图端点：base 可能填到 /v1，也可能已经带 /chat/completions，这里都兜住。 */
    public static String endpoint(String base, boolean edit) {
        String url = base == null ? "" : base.trim();
        while (url.endsWith("/")) url = url.substring(0, url.length() - 1);
        if (url.endsWith("/chat/completions")) url = url.substring(0, url.length() - "/chat/completions".length());
        if (url.endsWith("/images/generations") || url.endsWith("/images/edits")) {
            url = url.substring(0, url.lastIndexOf("/images/"));
        }
        return url + (edit ? "/images/edits" : "/images/generations");
    }

    /** 纯文字生图。 */
    public static byte[] generate(String base, String key, String model, String prompt) throws Exception {
        JSONObject body = new JSONObject()
                .put("model", model)
                .put("prompt", prompt)
                .put("n", 1);
        byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
        HttpURLConnection c = open(endpoint(base, false), "application/json; charset=utf-8", key, payload.length);
        try {
            try (OutputStream os = c.getOutputStream()) {
                os.write(payload);
            }
            return readImage(c, key);
        } finally {
            c.disconnect();
        }
    }

    /** 带参考图改图（单张）。imageBytes 是参考图原始字节。 */
    public static byte[] edit(String base, String key, String model, String prompt,
                              byte[] imageBytes, String fileName) throws Exception {
        List<byte[]> imgs = new ArrayList<>();
        List<String> names = new ArrayList<>();
        imgs.add(imageBytes);
        names.add(fileName);
        return editMulti(base, key, model, prompt, imgs, names);
    }

    /**
     * 【1.1.88】多参考图改图：images 按顺序全部传，上限 MAX_REF_IMAGES（超出截断、保顺序）。
     * 单张仍发字段 image（跟电脑版 editImage 同口径，兼容只认单图的网关），
     * 多张发 image[] 数组（一份 part 一个 image[]）。names[i] 是第 i 张的原文件名（定 mime 用）。
     */
    public static byte[] editMulti(String base, String key, String model, String prompt,
                                   List<byte[]> images, List<String> names) throws Exception {
        if (images == null || images.isEmpty()) {
            throw new IllegalArgumentException("没有参考图，走不了改图");
        }
        int count = Math.min(images.size(), MAX_REF_IMAGES);
        String boundary = "----xyimg" + Long.toHexString(new Random().nextLong());
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        addField(body, boundary, "model", model);
        addField(body, boundary, "prompt", prompt);
        addField(body, boundary, "n", "1");
        String field = count > 1 ? "image[]" : "image";
        for (int i = 0; i < count; i++) {
            String fileName = names != null && i < names.size() ? names.get(i) : "";
            String safeName = (fileName == null || fileName.isEmpty() ? "image" : fileName).replaceAll("[\"\\r\\n]", "_");
            String mime = mimeOf(safeName);
            body.write(("--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"" + field + "\"; filename=\"" + safeName + "\"\r\n"
                    + "Content-Type: " + mime + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            body.write(images.get(i));
            body.write("\r\n".getBytes(StandardCharsets.UTF_8));
        }
        body.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        byte[] payload = body.toByteArray();
        HttpURLConnection c = open(endpoint(base, true), "multipart/form-data; boundary=" + boundary, key, payload.length);
        try {
            try (OutputStream os = c.getOutputStream()) {
                os.write(payload);
            }
            return readImage(c, key);
        } finally {
            c.disconnect();
        }
    }

    private static void addField(ByteArrayOutputStream out, String boundary, String name, String value)
            throws Exception {
        out.write(("--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n"
                + value + "\r\n").getBytes(StandardCharsets.UTF_8));
    }

    private static HttpURLConnection open(String url, String contentType, String key, int length) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod("POST");
        c.setConnectTimeout(20000);
        c.setReadTimeout(TIMEOUT_MS);
        c.setInstanceFollowRedirects(false);
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", contentType);
        if (key != null && !key.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + key);
        c.setRequestProperty("Accept", "application/json, image/*");
        c.setFixedLengthStreamingMode(length);
        return c;
    }

    private static byte[] readImage(HttpURLConnection c, String key) throws Exception {
        int code = c.getResponseCode();
        InputStream in = code >= 200 && code < 300 ? c.getInputStream() : c.getErrorStream();
        byte[] raw = in == null ? new byte[0] : readAll(in);
        String text = new String(raw, StandardCharsets.UTF_8);
        if (code < 200 || code >= 300) {
            throw new Exception("接口返回 " + code + (text.isEmpty() ? "" : "：" + briefError(text)));
        }
        /* 有的中转直接回图片二进制，有的回 OpenAI 那套 JSON {data:[{b64_json|url}]} */
        int firstNonWs = 0;
        while (firstNonWs < text.length() && Character.isWhitespace(text.charAt(firstNonWs))) firstNonWs++;
        if (firstNonWs < text.length() && text.charAt(firstNonWs) == '{') {
            JSONObject json = new JSONObject(text);
            Object err = json.opt("error");
            if (err != null && err != JSONObject.NULL) {
                String msg = err instanceof JSONObject ? ((JSONObject) err).optString("message", "") : String.valueOf(err);
                throw new Exception(msg.isEmpty() ? "生图接口返回了错误" : msg);
            }
            JSONArray data = json.optJSONArray("data");
            if (data == null || data.length() == 0) throw new Exception("生图接口没回图片");
            JSONObject one = data.optJSONObject(0);
            if (one == null) throw new Exception("生图接口没回图片");
            String b64 = one.optString("b64_json", "").trim();
            if (!b64.isEmpty()) {
                if (b64.startsWith("data:")) {
                    int comma = b64.indexOf(',');
                    if (comma >= 0) b64 = b64.substring(comma + 1);
                }
                return Base64.decode(b64, Base64.DEFAULT);
            }
            String u = one.optString("url", "").trim();
            if (!u.isEmpty()) return download(u, key);
            throw new Exception("生图接口没回图片（既没有 b64_json 也没有 url）");
        }
        if (looksLikeImage(raw)) return raw;
        throw new Exception("生图接口回的不是图片：" + briefError(text));
    }

    private static byte[] download(String url, String key) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(20000);
        c.setReadTimeout(TIMEOUT_MS);
        c.setInstanceFollowRedirects(true);
        if (key != null && !key.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + key);
        try {
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) throw new Exception("下载生成的图失败：HTTP " + code);
            try (InputStream in = c.getInputStream()) {
                return readAll(in);
            }
        } finally {
            c.disconnect();
        }
    }

    private static byte[] readAll(InputStream in) throws Exception {
        try (InputStream src = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = src.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    private static String briefError(String text) {
        try {
            JSONObject json = new JSONObject(text);
            Object err = json.opt("error");
            if (err instanceof JSONObject) {
                String m = ((JSONObject) err).optString("message", "");
                if (!m.isEmpty()) return m.substring(0, Math.min(300, m.length()));
            }
            if (err != null && err != JSONObject.NULL) return String.valueOf(err);
            String m = json.optString("message", "");
            if (!m.isEmpty()) return m.substring(0, Math.min(300, m.length()));
        } catch (Exception ignored) {
        }
        String one = text.replaceAll("\\s+", " ").trim();
        return one.substring(0, Math.min(300, one.length()));
    }

    private static boolean looksLikeImage(byte[] b) {
        if (b == null || b.length < 4) return false;
        boolean png = (b[0] & 0xFF) == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G';
        boolean jpg = (b[0] & 0xFF) == 0xFF && (b[1] & 0xFF) == 0xD8;
        boolean webp = b.length >= 12 && b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F'
                && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P';
        return png || jpg || webp;
    }

    private static String mimeOf(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".png")) return "image/png";
        return "image/png";
    }

    /**
     * 把生成的图落进 chat-images，返回裸文件名。
     * 文件名以 gen- 开头，跟主人发的 img- 区分开，一眼看得出哪来的。
     */
    public static String save(File dir, byte[] bytes) throws Exception {
        if (dir == null) throw new Exception("图片目录不可用");
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("图片目录建不起来");
        String ext = "png";
        if (bytes.length >= 2 && (bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xFF) == 0xD8) ext = "jpg";
        else if (bytes.length >= 12 && bytes[8] == 'W' && bytes[9] == 'E') ext = "webp";
        String name = "gen-" + System.currentTimeMillis() + "-" + Integer.toHexString(new Random().nextInt(0xffff)) + "." + ext;
        File out = new File(dir, name);
        try (FileOutputStream fos = new FileOutputStream(out)) {
            fos.write(bytes);
        }
        return name;
    }
}
