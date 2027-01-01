package com.xiaoyu.agent.mobile.voice;

import android.content.Context;

import com.xiaoyu.agent.mobile.net.EdgeTts;
import com.xiaoyu.agent.mobile.net.ToolRegistry;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.util.Locale;

/**
 * 【1.1.139 加·发语音工具 say】
 *
 * 主人报：手机版她「发语音」不是语音气泡，而是想办法造了个 mp3 文件用 send_file 发过来。
 * 根因：手机端根本没有「发语音」工具——语音气泡只有主人录音那条路（rec-*.m4a）；
 * 她只能拿文件通道凑。
 *
 * 这里照电脑版 src/tools-say.mjs 的口径补上 say：
 *   EdgeTts 合成（内部 prepare 已剥颜文字/括号旁白/markdown）→ 写入 VoiceStore（say-*.mp3）
 *   → 回调 Host.onVoiceMade 记进本轮（收尾落盘 parts.voices / producedVoices）
 *   → 界面按 VoiceBubble 画成可点的语音条（不是文件附件）。
 * 口径同电脑版：只在主人明确要语音时才用（合成要几秒，别自作主张发）。
 */
public final class SayTool implements ToolRegistry.Tool {

    public interface Host {
        /** 主人在设置里选好的那档嗓子（K_TTS_VOICE / EdgeTts.DEFAULT_VOICE）。 */
        String defaultVoice();

        /** 合成好的语音已落盘：记进本轮并（界面按需）画成语音气泡。 */
        void onVoiceMade(String fileName, int durationMs);
    }

    private final Context app;
    private final Host host;

    public SayTool(Context ctx, Host host) {
        this.app = ctx.getApplicationContext();
        this.host = host;
    }

    @Override
    public String name() {
        return "say";
    }

    private static String voiceHint() {
        StringBuilder sb = new StringBuilder();
        for (EdgeTts.Voice v : EdgeTts.VOICES) {
            if (sb.length() > 0) sb.append(" / ");
            sb.append(v.id).append("（").append(v.name).append("）");
        }
        return sb.toString();
    }

    @Override
    public JSONObject definition() {
        return ToolRegistry.define("say",
                "把一段话念成语音，直接以**语音气泡**发到聊天里给主人听（一条能点的语音条，点一下播放）。\n"
                        + "只在主人明确要语音时用：说「说给我听」「发条语音」「用语音回我」「念给我听」这类。"
                        + "主人没要语音就别自己加一段——合成要几秒，他等的是文字本身。\n"
                        + "text 只写要念的话：口语短句，不要写颜文字、不要写括号旁白（会自动清掉）。\n"
                        + "voice 一般不传，不传就用主人在设置里选好的那档；主人明确想换声音时可传：" + voiceHint() + "。\n"
                        + "【必须走 say，不要用 send_file 发 .mp3/.m4a 文件】手机上的「发语音」= 发语音气泡（聊天里出现语音条），"
                        + "不是发音频文件；别自己想办法造 mp3 当附件发给主人。",
                ToolRegistry.props(
                        "text", ToolRegistry.str("要念的话（口语短句，别塞颜文字和括号旁白）"),
                        "voice", ToolRegistry.str("可选：换一档嗓子（" + voiceHint() + "）；不传用设置里选好的那档")),
                "text");
    }

    @Override
    public String run(JSONObject args) {
        String text = args == null ? "" : args.optString("text", "").trim();
        if (text.isEmpty()) return "失败：没给要念的话，text 是空的。";
        String voiceId = args == null ? "" : args.optString("voice", "").trim();
        if (voiceId.isEmpty() && host != null) voiceId = host.defaultVoice();
        if (voiceId == null || voiceId.isEmpty()) voiceId = EdgeTts.DEFAULT_VOICE;

        File out = null;
        try {
            byte[] mp3 = EdgeTts.synthesize(text, voiceId);
            out = VoiceStore.newSpeech(app, voiceId);
            try (FileOutputStream fos = new FileOutputStream(out)) {
                fos.write(mp3);
            }
            int ms = VoiceRecorder.durationMs(out);
            if (host != null) host.onVoiceMade(out.getName(), ms);
            EdgeTts.Voice v = EdgeTts.voiceById(voiceId);
            String vname = v == null ? voiceId : v.name;
            String secs = ms > 0 ? String.format(Locale.US, "，约 %.0f 秒", Math.max(1.0, ms / 1000.0)) : "";
            String said = text.replaceAll("\\s+", " ");
            if (said.length() > 60) said = said.substring(0, 60) + "…";
            return "念好了，已经作为语音气泡发到主人手上：「" + vname + "」这一档" + secs + "。\n念的是：" + said;
        } catch (Throwable t) {
            if (out != null && out.isFile()) {
                try {
                    //noinspection ResultOfMethodCallIgnored
                    out.delete();
                } catch (Throwable ignored) {
                }
            }
            String msg = t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage();
            return "失败：语音没合成出来（" + msg + "）——如实告诉主人这次没发成，可以改用文字回复。";
        }
    }
}
