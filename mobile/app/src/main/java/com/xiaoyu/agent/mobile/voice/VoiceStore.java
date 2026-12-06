package com.xiaoyu.agent.mobile.voice;

import android.content.Context;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * 【2026-11-23 新·语音文件的家】
 *
 * 手机版发语音会产出两类文件，都放在**应用私有目录**下：
 *
 *   voice/rec-*.m4a   —— 主人按住说话的录音（前台录的）
 *   voice/say-*.mp3   —— 小鱼念出来的声音（edge-tts 合成）
 *
 * 为什么不用 getExternalFilesDir：那个目录会被系统的存储清理策略扫掉
 * （小米/华为的「清理加速」尤其激进），语音消息隔几天点开就变成「文件不见了」。
 * getFilesDir 是应用私有、卸载才清，正好用来放聊天里要长期回放的东西。
 */
public final class VoiceStore {

    private VoiceStore() {
    }

    public static File dir(Context c) {
        File d = new File(c.getFilesDir(), "voice");
        if (!d.exists() && !d.mkdirs()) {
            // 建不出来就让调用方自己处理 —— 但至少别把后续 File 构造搞崩
            return d;
        }
        return d;
    }

    /** 一次录音的目标文件。**每次都要新名字**，否则两条语音会互相覆盖。 */
    public static File newRecording(Context c) {
        return new File(dir(c), "rec-" + System.currentTimeMillis() + ".m4a");
    }

    /** 一段合成语音的目标文件。 */
    public static File newSpeech(Context c, String voiceId) {
        String safe = (voiceId == null || voiceId.isEmpty()) ? "v" : voiceId.replaceAll("[^\\w.-]", "_");
        return new File(dir(c), "say-" + safe + "-" + System.currentTimeMillis()
                + "-" + Integer.toHexString((int) (Math.random() * 0xFFFF)) + ".mp3");
    }

    /** 名字 → 绝对路径。找不到返回 null（气泡那边就知道该显示「文件不在了」）。 */
    public static File resolve(Context c, String name) {
        if (name == null || name.isEmpty()) return null;
        // 只认裸文件名，防止存档里被塞 ../ 之类的路径穿越
        if (name.contains("/") || name.contains("\\") || name.contains("..")) return null;
        File f = new File(dir(c), name);
        return f.isFile() ? f : null;
    }

    /**
     * 清掉没人引用的语音文件。
     *
     * 删除会话时调用：存档里那一串 filename 已经没人指向它们了，
     * 留着只是白占空间（每条几十 KB，攒一年也就是几兆，但没必要）。
     *
     * @param keep 还要留着的文件名（其它会话正在引用的）
     */
    public static int gc(Context c, List<String> keep) {
        File d = dir(c);
        File[] all = d.listFiles();
        if (all == null) return 0;
        List<String> keepList = keep == null ? new ArrayList<>() : keep;
        int removed = 0;
        for (File f : all) {
            if (keepList.contains(f.getName())) continue;
            // 只清我们自己命名的，别误删别的东西
            String n = f.getName();
            if (!n.startsWith("rec-") && !n.startsWith("say-")) continue;
            if (f.delete()) removed++;
        }
        return removed;
    }
}
