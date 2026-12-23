package com.xiaoyu.agent.mobile.net;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.ByteArrayOutputStream;

/**
 * 【2026-12-23 加·手机版 generate_image 工具】
 *
 * 语言模型会话里，主人说「帮我画只鲸鱼」「把最近那张图改成水彩」时，
 * 模型可以调这个工具直接生图 / 改图，画完的图会挂在这条回复下面显示。
 *
 * 口径跟桌面端 src/tools-image.mjs 对齐：
 *   · prompt 必填
 *   · reference 可选："last" = 用本会话最近一张图；也可以给 chat-images 里的文件名；
 *     不给时，如果 prompt 像在说「改/最近那张/背景…」，且本会话有最近一张图，自动拿它改
 *   · 改完 / 画完都把这张记成会话新的最近一张图（host.onImageMade）
 *
 * 工具本身不碰界面也不碰存档：生图配置、目录、最近图从 Host 拿，
 * 防止这个 net 包反向依赖 LocalChatActivity。
 */
public final class ImageGenTool implements ToolRegistry.Tool {

    public interface Host {
        String imageBase();
        String imageKey();
        String imageModel();
        /** 本会话最近一张图的绝对路径；没有就空串 */
        String lastImagePath();
        File imagesDir();
        /** 画好了：把这个文件名交给调用方（更新最近图 + 挂到本轮回复上） */
        void onImageMade(String fileName);
    }

    private final Host host;

    public ImageGenTool(Host host) {
        this.host = host;
    }

    @Override
    public String name() {
        return "generate_image";
    }

    @Override
    public JSONObject definition() {
        return ToolRegistry.define("generate_image",
                "用生图模型画一张图，或者按主人要求改一张已有的图。主人要画图、生成图片、"
                        + "改图、P图、换背景、把某张图改成某种风格时调用。"
                        + "改图时如果主人说的是「这张/最近那张/刚才那张」，reference 填 last；"
                        + "如果要改的是这次消息里刚发的图，也直接填 last（会话最近一张图就是它）。",
                ToolRegistry.props(
                        "prompt", ToolRegistry.str("要画什么 / 要怎么改，写清楚具体画面描述"),
                        "reference", ToolRegistry.str("可选。改图时的参考图：\"last\" 表示本会话最近一张图，"
                                + "或填图片文件名（chat-images 里的）。纯文字画新图不用填。")),
                "prompt");
    }

    @Override
    public String run(JSONObject args) {
        try {
            String prompt = args.optString("prompt", "").trim();
            if (prompt.isEmpty()) return "失败：prompt 是空的，要画什么？";
            String base = host.imageBase();
            String key = host.imageKey();
            String model = host.imageModel();
            if (model == null || model.trim().isEmpty()) {
                return "失败：还没配生图模型。去设置里填「生图模型名」（比如 gpt-image-1 / doubao-seedream-3-0-t2i-250415）。";
            }
            if (key == null || key.trim().isEmpty()) {
                return "失败：生图密钥没填。去设置里填「生图密钥」或主密钥。";
            }
            String reference = args.optString("reference", "").trim();
            String last = host.lastImagePath();
            String refPath = "";
            if (!reference.isEmpty() && !"last".equalsIgnoreCase(reference)) {
                File f = resolveFile(host.imagesDir(), reference);
                if (f == null) return "失败：找不到参考图「" + reference + "」。";
                refPath = f.getAbsolutePath();
            } else {
                boolean wantLast = "last".equalsIgnoreCase(reference) || ImageGen.looksLikeEditPrompt(prompt);
                if (wantLast && last != null && !last.isEmpty()) {
                    File f = new File(last);
                    if (f.isFile()) refPath = f.getAbsolutePath();
                }
                if ("last".equalsIgnoreCase(reference) && refPath.isEmpty()) {
                    return "失败：这个会话还没有可改的图（最近一张图不存在）。";
                }
            }
            byte[] out;
            if (refPath.isEmpty()) {
                out = ImageGen.generate(base, key, model.trim(), prompt);
            } else {
                File rf = new File(refPath);
                byte[] bytes = readFile(rf);
                if (bytes.length < 50) return "失败：参考图是空的。";
                out = ImageGen.edit(base, key, model.trim(), prompt, bytes, rf.getName());
            }
            String name = ImageGen.save(host.imagesDir(), out);
            host.onImageMade(name);
            return "画好了，图片已经直接发给主人了（文件名：" + name + "）。"
                    + (refPath.isEmpty() ? "" : "这张是在参考图基础上改的。")
                    + "回复里简单说一句画好了就行，不用把文件名念出来。";
        } catch (Exception e) {
            String msg = e.getMessage();
            return "失败：" + (msg == null || msg.isEmpty() ? e.getClass().getSimpleName() : msg);
        }
    }

    /** 只认文件名（防止 ../ 穿越）；也容忍直接给了绝对路径且文件存在。 */
    private static File resolveFile(File dir, String ref) {
        String r = ref.replace("\\", "/");
        if (r.contains("..")) return null;
        if (r.contains("/")) {
            File abs = new File(ref);
            return abs.isFile() ? abs : null;
        }
        File f = new File(dir, r);
        return f.isFile() ? f : null;
    }

    private static byte[] readFile(File f) throws Exception {
        try (FileInputStream in = new FileInputStream(f); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }
}
