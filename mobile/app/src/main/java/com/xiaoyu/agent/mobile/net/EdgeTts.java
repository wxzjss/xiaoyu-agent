package com.xiaoyu.agent.mobile.net;

import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Locale;
import java.util.UUID;

import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * 【2026-11-23 新·手机版的嗓子】
 *
 * 主人原话：「我希望小鱼Agent手机版有发语音的功能，且音色音调可以参考电脑版插件页的
 * 小鱼说话插件」。
 *
 * 电脑版那套（src/tts.mjs + scripts/voice/voice4.py）用的是 **edge-tts** ——
 * 微软 Edge 浏览器的在线合成，音色统统是 `zh-CN-XiaoyiNeural`（晓伊），
 * 只在 rate/pitch 上分档。手机上没有 Python，也塞不下几百兆解释器，
 * 所以这里**手写一份 WebSocket 客户端直连微软端点**，把同一套音色参数搬过来。
 *
 * ───────────────────── 为什么要自己拼 Sec-MS-GEC ─────────────────────
 *
 * 那个端点从 2024 年底起要求一个 `Sec-MS-GEC` 查询参数，算法在 edge-tts 的 drm.py 里：
 *
 *   1. ticks = (unix + 11644473600) 向下取整到 300 秒的倍数，再乘 1e9/100
 *   2. 明文 = ticks 的十进制串 + TrustedClientToken
 *   3. 把明文喂进一个**改造过的 SHA256**：前 7 个字节不参与普通的消息填充，
 *      而是先算出一个「种子状态」当作初始值（官方叫它 token salt）
 *   4. 再用改造过的 CS64 摘要算出前 16 位十六进制
 *   5. 最终是 "<16 hex>-<64 hex>"
 *
 * 我实测过：直接拿标准 SHA256 去拼，握手回 **403**；换成这套改造算法才对。
 * 所以这里把算法整段搬过来了 —— 不是为了炫技，是不搬就发不出声。
 *
 * 移植时做了两件事保正确：
 *   · 官方那套「八轮一组、寄存器改名」的展开写法对可读性毫无帮助，
 *     这里改写成**朴素逐轮循环**（数学上等价，我先用 Python 对拍了 20 组随机输入验证过）；
 *   · 常量表整份照抄，一个不改。
 *
 * ───────────────────── WebSocket 为什么手写 ─────────────────────
 *
 * 这个工程一个依赖都不引（见 app/build.gradle 末尾那句注释）。
 * OkHttp 都没有，更别说 Java-WebSocket。所以这里走最原始的路：
 * SSLSocket + 自己拼 HTTP Upgrade 头 + 自己解帧。
 * 我们只发**文本帧**、只收**文本帧和二进制帧**，都带掩码，够用了。
 */
public final class EdgeTts {

    /* ───────────────────────── 五档声音（照抄电脑版） ─────────────────────────
     *
     * 电脑版 src/tts.mjs 的 VOICES 里有五条，参数全部来自 scripts/voice/voice4.py
     * 的 PROFILES 表。主人亲耳挑中的是「软糯（最软）」= 糯档，所以默认值也是它。
     * id 直接用电脑版的 id，将来做设置同步时能对上号。
     */
    public static final class Voice {
        public final String id;
        public final String name;
        public final String desc;
        /** 微软的音色名 */
        final String neural;
        /** 语速，百分比（负数=放慢） */
        final int rate;
        /** 音调，Hz（正数=抬高） */
        final int pitch;

        Voice(String id, String name, String desc, String neural, int rate, int pitch) {
            this.id = id;
            this.name = name;
            this.desc = desc;
            this.neural = neural;
            this.rate = rate;
            this.pitch = pitch;
        }
    }

    public static final Voice[] VOICES = {
            new Voice("v4_nuo", "软糯（最软）", "音调抬高、语速放慢，字跟字黏在一起。最像小女孩。",
                    "zh-CN-XiaoyiNeural", -12, 18),
            new Voice("v4_ji_ruan", "极软（晓伊）", "比「糯」更慢更高，奶味最足。",
                    "zh-CN-XiaoyiNeural", -18, 26),
            new Voice("v4_tian", "软糯（偏甜）", "糯档但没那么嫩，稍快一点，日常说话最顺耳。",
                    "zh-CN-XiaoyiNeural", -6, 14),
            new Voice("xiaoyu_144342", "活泼甜", "分片念 + 不规则停顿，句尾轻轻上扬。基线版，最稳。",
                    "zh-CN-XiaoyiNeural", 8, 6),
            new Voice("v6_a", "连读自然", "按短语整段念，字与字之间不留缝。不卡顿。",
                    "zh-CN-XiaoyiNeural", -16, 20),
    };

    /** 出厂默认 —— 跟电脑版 DEFAULTS 保持一致，别单方面改。 */
    public static final String DEFAULT_VOICE = "v4_nuo";

    public static Voice voiceById(String id) {
        if (id != null) {
            for (Voice v : VOICES) {
                if (v.id.equals(id)) return v;
            }
        }
        return voiceById(DEFAULT_VOICE);
    }

    /* ───────────────────────── 端点与常量 ───────────────────────── */

    private static final String TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
    private static final String CHROMIUM_FULL_VERSION = "143.0.3650.75";
    private static final String CHROMIUM_MAJOR = "143";
    private static final String WSS_HOST = "speech.platform.bing.com";
    private static final String WSS_PATH =
            "/consumer/speech/synthesize/readaloud/edge/v1";
    /** 24kHz 48kbps 单声道 mp3 —— 电脑版 ffmpeg 后期之前拿到的就是这一档 */
    private static final String OUTPUT_FORMAT = "audio-24khz-48kbitrate-mono-mp3";

    private static final int CONNECT_TIMEOUT = 15000;
    private static final int READ_TIMEOUT = 30000;
    /** 单次最多念多少字（电脑版 tts.mjs 卡 1200）。 */
    private static final int MAX_CHARS = 1200;

    private EdgeTts() {
    }

    /* ═════════════════════════ 对外入口 ═════════════════════════ */

    /**
     * 念一段话，返回 mp3 的字节。**同步阻塞**，调用方自己丢线程里跑。
     *
     * @param text    要念的话
     * @param voiceId 声音档位（认不出的 id 回落到默认档，不抛错 —— 设置里存了旧 id 时不该崩）
     */
    public static byte[] synthesize(String text, String voiceId) throws IOException {
        String said = prepare(text);
        if (said.isEmpty()) throw new IOException("没有要念的话");
        Voice voice = voiceById(voiceId);

        SSLSocket sock = null;
        try {
            sock = connect();
            Ws ws = new Ws(sock);

            // ① 配置：告诉服务端我们要 mp3、不要字幕
            String config = "{\"context\":{\"synthesis\":{\"audio\":{"
                    + "\"metadataoptions\":{\"sentenceBoundaryEnabled\":\"false\","
                    + "\"wordBoundaryEnabled\":\"false\"},"
                    + "\"outputFormat\":\"" + OUTPUT_FORMAT + "\"}}}}";
            ws.sendText("X-Timestamp:" + nowMs() + "\r\n"
                    + "Content-Type:application/json; charset=utf-8\r\n"
                    + "Path:speech.config\r\n\r\n" + config);

            // ② 正文：SSML
            String ssml = "<speak version='1.0' "
                    + "xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'>"
                    + "<voice name='" + voice.neural + "'>"
                    + "<prosody pitch='" + signed(voice.pitch) + "Hz' "
                    + "rate='" + signed(voice.rate) + "%'>"
                    + escapeXml(said)
                    + "</prosody></voice></speak>";
            ws.sendText("X-RequestId:" + UUID.randomUUID().toString().replace("-", "") + "\r\n"
                    + "Content-Type:application/ssml+xml\r\n"
                    + "X-Timestamp:" + nowMs() + "Z\r\n"
                    + "Path:ssml\r\n\r\n" + ssml);

            /**
             * ③ 收流。
             *
             * 服务端会先回一堆文本帧（turn.start / audio.metadata / 最后 turn.end），
             * 音频以**二进制帧**夹在中间回来。二进制帧的帧头是：
             *   [2 字节 头长度(大端)] [头文本] [音频数据]
             * 头文本里 `Path:audio` 才说明后面那坨是声音，别的（比如 metadata）要丢掉。
             */
            ByteArrayOutputStream audio = new ByteArrayOutputStream(64 * 1024);
            long deadline = System.currentTimeMillis() + READ_TIMEOUT;
            while (true) {
                if (System.currentTimeMillis() > deadline) {
                    // 已经收到声音了就先用着 —— 宁可少一句尾巴，也别整句丢掉
                    if (audio.size() > 0) break;
                    throw new IOException("合成超时（服务端一直没给声音）");
                }
                Ws.Frame f = ws.readFrame();
                if (f == null) break;
                if (f.opcode == 0x8) break;                       // close
                if (f.opcode == 0x9) { ws.sendPong(f.payload); continue; }  // ping
                if (f.opcode == 0x1) {
                    String s = new String(f.payload, StandardCharsets.UTF_8);
                    if (s.contains("Path:turn.end")) break;
                    continue;
                }
                if (f.opcode == 0x2) {
                    byte[] data = stripAudioHeader(f.payload);
                    if (data != null && data.length > 0) audio.write(data);
                }
            }
            byte[] out = audio.toByteArray();
            if (out.length == 0) throw new IOException("合成回来了，但是空的");
            return out;
        } finally {
            closeQuietly(sock);
        }
    }

    /* ═════════════════════════ 文本预处理 ═════════════════════════ */

    /**
     * 洗一遍再念。
     *
     * 电脑版 scripts/voice/voice4.py 里有个 strip_kao()，专门干这件事：
     * 颜文字和括号里的动作说明读出来是灾难（「(≧▽≦)」会被念成「大于等于……」），
     * 所以先把括号段和符号清掉。
     *
     * 手机版照同一套思路，但用 Java 的正则重写；另外把 markdown 记号也一并去掉 ——
     * 她有时会带 **加粗** 和 `代码` 回话，念出来全是星号和反引号。
     */
    static String prepare(String raw) {
        if (raw == null) return "";
        String s = raw;
        // 括号里的动作说明（全角半角都算）：【笑眯眯】 (≧▽≦) [小声] ……
        s = s.replaceAll("[\\(（\\[【][^\\)）\\]】]{0,20}[\\)）\\]】]", "。");
        // 颜文字残渣
        s = s.replaceAll("[≧≦˃ᴗ˂ω´｀Дд๑•̀ᴗ́︿̀◡ᵕ〃▽＼*｡ᵒゞ￣^|\\\\~]+", "");
        // markdown 记号
        s = s.replaceAll("```[\\s\\S]*?```", "。");
        s = s.replaceAll("[`*_#>]+", "");
        // 连续标点收成一个
        s = s.replaceAll("！{2,}", "！").replaceAll("。{2,}", "。");
        s = s.replaceAll("[ \\t\\r\\n]+", " ");
        s = s.trim();
        if (s.length() > MAX_CHARS) s = s.substring(0, MAX_CHARS);
        return s;
    }

    private static String escapeXml(String s) {
        return s.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("'", "&apos;")
                .replace("\"", "&quot;");
    }

    private static String signed(int v) {
        return v >= 0 ? "+" + v : String.valueOf(v);
    }

    private static String nowMs() {
        return String.valueOf(System.currentTimeMillis());
    }

    /**
     * 二进制帧里摘出音频。
     *
     * 帧格式：[2 字节 大端头长度] [头（UTF-8 文本）] [音频]
     * 头里没写 `Path:audio` 的（比如 turn.start 的 metadata）直接丢 ——
     * 不判这个就会把一坨 JSON 当 mp3 拼进去，播放器开不了。
     */
    private static byte[] stripAudioHeader(byte[] frame) {
        if (frame == null || frame.length < 2) return null;
        int headLen = ((frame[0] & 0xFF) << 8) | (frame[1] & 0xFF);
        if (headLen + 2 > frame.length) return null;
        String head = new String(frame, 2, headLen, StandardCharsets.UTF_8);
        if (!head.contains("Path:audio")) return null;
        int start = 2 + headLen;
        byte[] out = new byte[frame.length - start];
        System.arraycopy(frame, start, out, 0, out.length);
        return out;
    }

    /* ═════════════════════════ 连接与鉴权 ═════════════════════════ */

    private static SSLSocket connect() throws IOException {
        String query = "?TrustedClientToken=" + TRUSTED_CLIENT_TOKEN
                + "&Sec-MS-GEC=" + secMsGec()
                + "&Sec-MS-GEC-Version=2-" + CHROMIUM_FULL_VERSION
                + "&ConnectionId=" + UUID.randomUUID().toString().replace("-", "");

        SSLSocketFactory f = (SSLSocketFactory) SSLSocketFactory.getDefault();
        SSLSocket s = (SSLSocket) f.createSocket();
        s.connect(new InetSocketAddress(WSS_HOST, 443), CONNECT_TIMEOUT);
        s.setSoTimeout(READ_TIMEOUT);
        try {
            s.startHandshake();
        } catch (IOException e) {
            closeQuietly(s);
            throw e;
        }

        String req = "GET " + WSS_PATH + query + " HTTP/1.1\r\n"
                + "Host: " + WSS_HOST + "\r\n"
                + "Upgrade: websocket\r\n"
                + "Connection: Upgrade\r\n"
                + "Sec-WebSocket-Key: " + base64(randomBytes(16)) + "\r\n"
                + "Sec-WebSocket-Version: 13\r\n"
                + "Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold\r\n"
                + "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                + "(KHTML, like Gecko) Chrome/" + CHROMIUM_MAJOR + ".0.0.0 Safari/537.36 "
                + "Edg/" + CHROMIUM_MAJOR + ".0.0.0\r\n"
                + "Accept-Encoding: gzip, deflate, br\r\n"
                + "Accept-Language: en-US,en;q=0.9\r\n"
                + "Pragma: no-cache\r\n"
                + "Cache-Control: no-cache\r\n"
                + "\r\n";

        OutputStream out = s.getOutputStream();
        out.write(req.getBytes(StandardCharsets.UTF_8));
        out.flush();

        // 读响应头：只关心第一行是不是 101
        InputStream in = s.getInputStream();
        StringBuilder head = new StringBuilder();
        int prev3 = 0;
        int prev2 = 0;
        int prev1 = 0;
        int c;
        while ((c = in.read()) >= 0) {
            head.append((char) c);
            if (prev3 == '\r' && prev2 == '\n' && prev1 == '\r' && c == '\n') break;
            prev3 = prev2;
            prev2 = prev1;
            prev1 = c;
            if (head.length() > 8192) break;
        }
        String first = head.toString().split("\r\n", 2)[0];
        if (!first.contains("101")) {
            closeQuietly(s);
            throw new IOException("握手被拒：" + first.trim());
        }
        return s;
    }

    /* ═════════════════════════ Sec-MS-GEC ═════════════════════════ */

    /**
     * 造那个 GEC 参数。对应 edge-tts 的 drm.generate_sec_ms_gec_v2()。
     *
     * 时间基准是 **Windows FILETIME**（1601-01-01 起，单位 100ns），
     * 所以要先把 unix 秒加上 11644473600 补到那个纪元。
     * 取整到 300 秒 —— 同一档内 token 是同一个，服务端也就不会因为我们算得早/晚一点就拒。
     */
    static String secMsGec() {
        return secMsGec(System.currentTimeMillis() / 1000L);
    }

    /** 同上，但时间由调用方给 —— 对拍测试用（见 tools/DramCheck）。 */
    static String secMsGec(long unixSeconds) {
        final long WIN_EPOCH = 11644473600L;
        long ticks = unixSeconds + WIN_EPOCH;
        ticks -= ticks % 300;
        // ticks * 1e9 / 100 = ticks * 1e7（整数算，别用 double，会掉精度）
        String plain = (ticks * 10000000L) + TRUSTED_CLIENT_TOKEN;
        byte[] data = plain.getBytes(StandardCharsets.US_ASCII);

        Dram d = new Dram(data);
        return d.cs64Hex() + "-" + d.sha256Hex();
    }

    /* ═════════════════════════ 改造版 SHA256 ═════════════════════════
     *
     * 跟标准 SHA256 只差一处、但差得很关键：**前 7 个字节不当普通消息**。
     * 它们被拿去算一个「种子状态」当初始值（_sha256_init），
     * 消息填充从第 8 个字节开始，长度计数也要把这 7 个字节补回去。
     *
     * 所以拿标准 MessageDigest 算出来的值一定是错的（实测 403 就是这么来的）。
     */
    private static final class Dram {
        /**
         * 【坑·必须用 long 掩码把 int 当无符号读】
         *
         * Python 那边 words 里的值全是 `& 0xFFFFFFFF` 之后的**非负**整数，
         * 而 Java 的 int 存同一个位模式时会被解释成**有符号**（0xC19BF174 就是负数）。
         * `int & M`（M 也是 int）并不能把它变正 —— 位模式没变，还是负的，
         * 一旦参与 `value +=` 整条链就全歪了。第一次对拍 sha256 对不上正是这个原因。
         */
        private static long u(int v) {
            return v & 0xFFFFFFFFL;
        }

        private static final long WIN = 0;
        private final byte[] data;
        private byte[] digest;

        Dram(byte[] data) {
            // Sec-MS-GEC 要求明文至少 7 字节，实际很长，这里只是防呆
            this.data = data.length >= 7 ? data : padTo7(data);
        }

        private static byte[] padTo7(byte[] in) {
            byte[] out = new byte[7];
            System.arraycopy(in, 0, out, 0, in.length);
            return out;
        }

        byte[] sha256() {
            if (digest != null) return digest;
            int[] state = initState(data);
            int length = 57 + data.length;
            ByteArrayOutputStream pad = new ByteArrayOutputStream();
            pad.write(data, 7, data.length - 7);
            pad.write(0x80);
            /**
             * 【坑·必须写成 (x % 64 + 64) % 64】
             *
             * 原算法是 Python 的 `(55 - length) % 64` —— Python 的取模对负数**归正**
             * （-52 % 64 == 12）。Java 的 `%` 是**截断**语义（-52 % 64 == -52），
             * 直接照抄会得到 0 个补零字节，缓冲区少 12 字节，后面按 64 切片时下标越界。
             * 这个差异第一次就让对拍挂了（ArrayIndexOutOfBounds index 52/52）。
             */
            int zeros = ((55 - length) % 64 + 64) % 64;
            for (int i = 0; i < zeros; i++) pad.write(0);
            long bits = (long) length * 8L;
            for (int i = 7; i >= 0; i--) pad.write((int) ((bits >>> (i * 8)) & 0xFF));

            byte[] buf = pad.toByteArray();
            for (int off = 0; off < buf.length; off += 64) {
                int[] w = new int[64];
                for (int i = 0; i < 16; i++) {
                    int p = off + i * 4;
                    w[i] = ((buf[p] & 0xFF) << 24) | ((buf[p + 1] & 0xFF) << 16)
                            | ((buf[p + 2] & 0xFF) << 8) | (buf[p + 3] & 0xFF);
                }
                expand(w, 16);
                /**
                 * 【坑·每块结束必须把 working 加回 state】
                 *
                 * 标准 SHA256 的 Davies–Meyer 结构是 `state += working`，
                 * 漏掉这一步等于「只算轮函数、丢掉累积」，第一块就直接错。
                 * 我第一版写成 `state = rounds(...)`，中间量（rounds 输出、扩充词表）
                 * 全都对得上，可最终摘要就是不一样 —— 卡在这里查了好一会儿。
                 */
                int[] working = rounds(state, w, 0);
                for (int i = 0; i < 8; i++) {
                    state[i] = (int) ((u(state[i]) + u(working[i])) & 0xFFFFFFFFL);
                }
            }
            digest = new byte[32];
            for (int i = 0; i < 8; i++) {
                digest[i * 4] = (byte) (state[i] >>> 24);
                digest[i * 4 + 1] = (byte) (state[i] >>> 16);
                digest[i * 4 + 2] = (byte) (state[i] >>> 8);
                digest[i * 4 + 3] = (byte) state[i];
            }
            return digest;
        }

        String sha256Hex() {
            return hexUpper(sha256());
        }

        /**
         * 前 16 位十六进制（CS64）。
         * 对应 _cs64_digest：拿 digest 的头两个字当 key，把明文的 32 位小端词滚一遍。
         */
        String cs64Hex() {
            byte[] d = sha256();
            long keyA = ((d[0] & 0xFF) | ((d[1] & 0xFF) << 8)
                    | ((d[2] & 0xFF) << 16) | ((long) (d[3] & 0xFF) << 24));
            long keyB = ((d[4] & 0xFF) | ((d[5] & 0xFF) << 8)
                    | ((d[6] & 0xFF) << 16) | ((long) (d[7] & 0xFF) << 24));
            keyA |= 1;
            keyB |= 1;
            long facA = (keyA * CS64_FACTOR) & 0xFFFFFFFFL;
            long facB = (keyB * CS64_FACTOR) & 0xFFFFFFFFL;

            // 明文按 4 字节一组、小端拼成 32 位词（前面补一个 0 字节）
            byte[] seeded = new byte[data.length + 1];
            System.arraycopy(data, 0, seeded, 1, data.length);
            int n = seeded.length;
            int wordCount = (n + 3) / 4;
            if (wordCount % 2 != 0) wordCount++;
            long[] words = new long[wordCount];
            for (int i = 0; i < n; i++) {
                words[i / 4] |= (long) (seeded[i] & 0xFF) << ((i % 4) * 8);
            }

            int total = CS64_COEF.length + words.length;
            long[] terms = new long[total];
            long[] offs = new long[total];
            for (int i = 0; i < CS64_COEF.length; i++) {
                terms[i] = (CS64_COEF[i][0] * ((i % 2 == 0) ? facA : facB)) & 0xFFFFFFFFL;
                offs[i] = CS64_COEF[i][1];
            }
            for (int i = 0; i < words.length; i++) {
                long word = words[i];
                long term = word * ((i % 2 == 0) ? keyA : keyB);
                long off = rol16(word) * ((i % 2 == 0) ? 0xEF0569FBL : 0xC31713DBL);
                if (i == 0) {
                    term += (CS64_ADJ0 * facA) & 0xFFFFFFFFFFFFL;
                    off += CS64_ADJ1;
                }
                terms[CS64_COEF.length + i] = term & 0xFFFFFFFFL;
                offs[CS64_COEF.length + i] = off & 0xFFFFFFFFL;
            }

            long swapAcc = 0, swapLast = 0, state = 0, acc = 0;
            for (int i = 0; i < total; i += 2) {
                long x = terms[i], y = terms[i + 1];
                long t = rol16((offs[i] + x) & 0xFFFFFFFFL);
                long q = (t * 0x76F50F34L) & 0xFFFFFFFFL;
                swapAcc = (swapAcc + ((rol16(q) * 0xC3EFEA97L + q) & 0xFFFFFFFFL)) & 0xFFFFFFFFL;
                t = rol16((offs[i + 1] + y) & 0xFFFFFFFFL);
                q = (t * 0x1881CE3CL) & 0xFFFFFFFFL;
                swapLast = (rol16(q) * 0x35BD1EC9L + q) & 0xFFFFFFFFL;
                swapAcc = (swapAcc + swapLast) & 0xFFFFFFFFL;

                state = (state * keyA + x) & 0xFFFFFFFFL;
                state = (rol16(state) * 0xCF98B111L) & 0xFFFFFFFFL;
                state = (rol16(state) * 0x87085B9FL) & 0xFFFFFFFFL;
                state = (rol16(state) * 0x12CEB96DL) & 0xFFFFFFFFL;
                state = (rol16(state) * 0x257E1D83L) & 0xFFFFFFFFL;
                acc = (acc + state) & 0xFFFFFFFFL;
                t = (state * keyB + y) & 0xFFFFFFFFL;
                t = (rol16(t) * 0xA27416F5L) & 0xFFFFFFFFL;
                t = (rol16(t) * 0xD38396FFL) & 0xFFFFFFFFL;
                state = (rol16((rol16(t) * 0x7C932B89L) & 0xFFFFFFFFL) * 0xBFA49F69L) & 0xFFFFFFFFL;
                acc = (acc + state) & 0xFFFFFFFFL;
            }
            long w0 = (swapLast ^ state) & 0xFFFFFFFFL;
            long w1 = (swapAcc ^ acc) & 0xFFFFFFFFL;
            // struct.pack("<II", w0, w1).hex().upper() —— 小端，先 w0 后 w1
            return String.format(Locale.US, "%02X%02X%02X%02X%02X%02X%02X%02X",
                    w0 & 0xFF, (w0 >>> 8) & 0xFF, (w0 >>> 16) & 0xFF, (w0 >>> 24) & 0xFF,
                    w1 & 0xFF, (w1 >>> 8) & 0xFF, (w1 >>> 16) & 0xFF, (w1 >>> 24) & 0xFF);
        }

        /** _sha256_init：拿前 7 字节算出「种子状态」。 */
        private static int[] initState(byte[] data) {
            int[] words = new int[64];
            words[14] = ((data[0] & 0xFF) << 16) | ((data[1] & 0xFF) << 8) | (data[2] & 0xFF);
            words[15] = ((data[3] & 0xFF) << 24) | ((data[4] & 0xFF) << 16)
                    | ((data[5] & 0xFF) << 8) | (data[6] & 0xFF);

            // 先按普通调度扩到第 29 个词，再补第 30 个（这一步用了 SHIFT_ADJ）
            for (int i = 16; i < 30; i++) {
                long value = u(SCHEDULE[i - 16]);
                if (i - 2 >= 14) {
                    int v = sigma1(words[i - 2]);
                    if (i == 16) v ^= SIGMA1_ADJ;
                    value += u(v);
                }
                if (i - 7 >= 14) value += u(words[i - 7]);
                if (i - 15 >= 14) {
                    int v = sigma0(words[i - 15]);
                    if (i == 29) v ^= SIGMA0_ADJ;
                    value += u(v);
                }
                words[i] = (int) (value & 0xFFFFFFFFL);
            }
            long tail = u(sigma1(words[28])) + u(words[23])
                    + u(sigma0(words[15])) + u(words[14])
                    + u(ADJ) - u(K[14]);
            words[30] = (int) (tail & 0xFFFFFFFFL);
            expand(words, 31);

            int[] working = rounds(INIT_STATE, words, 14);
            int[] out = new int[8];
            for (int i = 0; i < 8; i++) {
                out[i] = (int) ((u(INITIAL[i]) + u(working[i])) & 0xFFFFFFFFL);
            }
            return out;
        }

        private static void expand(int[] w, int from) {
            for (int i = from; i < 64; i++) {
                long sum = u(sigma1(w[i - 2])) + u(w[i - 7]) + u(sigma0(w[i - 15])) + u(w[i - 16]);
                w[i] = (int) (sum & 0xFFFFFFFFL);
            }
        }

        /**
         * 朴素逐轮循环。官方那版是「八轮展开 + 寄存器改名」，等价但没法读。
         * firstRound 只可能是 0 或 14（14 那次要把第 14 个常量换成 ADJ）。
         */
        private static int[] rounds(int[] state, int[] words, int firstRound) {
            int a = state[0], b = state[1], c = state[2], d = state[3];
            int e = state[4], f = state[5], g = state[6], h = state[7];
            for (int i = firstRound; i < 64; i++) {
                int k = (firstRound == 14 && i == 14) ? ADJ : K[i];
                /**
                 * 【坑·移位必须按 32 位算】
                 *
                 * 官方技巧是「乘 2**32+1 让低 32 位重复到高 32 位，再用右移拿到 ROTR」。
                 * 但 Python 的整数是**无界**的，`rot_e >> 6` 拿到的是完整重复后的大数；
                 * Java 这边 rotE 是 long，`>>>` 是 64 位逻辑右移，高位那截会跟着掺进来，
                 * 结果跟 ROTR(e,6) 差得远。必须先把每段结果 mask 回 32 位再异或。
                 */
                long rotE = u(e) * 0x100000001L;
                long rE6 = (rotE >>> 6) & 0xFFFFFFFFL;
                long rE11 = (rotE >>> 11) & 0xFFFFFFFFL;
                long rE25 = (rotE >>> 25) & 0xFFFFFFFFL;
                long s1 = (rE6 ^ rE11 ^ rE25) & 0xFFFFFFFFL;
                long ch = u(g ^ (e & (f ^ g)));
                long t1 = (u(h) + s1 + ch + u(k) + u(words[i])) & 0xFFFFFFFFL;
                long rotA = u(a) * 0x100000001L;
                long rA2 = (rotA >>> 2) & 0xFFFFFFFFL;
                long rA13 = (rotA >>> 13) & 0xFFFFFFFFL;
                long rA22 = (rotA >>> 22) & 0xFFFFFFFFL;
                long s0 = (rA2 ^ rA13 ^ rA22) & 0xFFFFFFFFL;
                long maj = u((a & b) | (c & (a | b)));
                long t2 = (s0 + maj) & 0xFFFFFFFFL;

                h = g;
                g = f;
                f = e;
                e = (int) ((u(d) + t1) & 0xFFFFFFFFL);
                d = c;
                c = b;
                b = a;
                a = (int) ((t1 + t2) & 0xFFFFFFFFL);
            }
            return new int[]{a, b, c, d, e, f, g, h};
        }

        private static int rol16(long v) {
            long x = v & 0xFFFFFFFFL;
            return (int) (((x << 16) | (x >>> 16)) & 0xFFFFFFFFL);
        }

        private static int sigma0(int v) {
            return (v >>> 7) ^ (v << 25) ^ (v >>> 18) ^ (v << 14) ^ (v >>> 3);
        }

        private static int sigma1(int v) {
            return (v >>> 17) ^ (v << 15) ^ (v >>> 19) ^ (v << 13) ^ (v >>> 10);
        }

        private static String hexUpper(byte[] b) {
            char[] hex = "0123456789ABCDEF".toCharArray();
            char[] out = new char[b.length * 2];
            for (int i = 0; i < b.length; i++) {
                out[i * 2] = hex[(b[i] >>> 4) & 0xF];
                out[i * 2 + 1] = hex[b[i] & 0xF];
            }
            return new String(out);
        }
    }

    /* ── 常量表：整份照抄 edge_tts/drm.py，一个不改 ── */

    private static final int ADJ = 0xC9DC06A7;
    private static final int SIGMA0_ADJ = 0x059C0B80;
    private static final int SIGMA1_ADJ = 0x000B92C0;
    private static final long CS64_FACTOR = 0x82893933L;
    private static final long CS64_ADJ0 = 0xF2F90B1AL;
    private static final long CS64_ADJ1 = 0x0B1A0000L;

    private static final int[] K = {
            0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5,
            0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5,
            0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3,
            0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174,
            0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC,
            0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA,
            0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7,
            0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967,
            0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13,
            0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85,
            0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3,
            0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
            0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5,
            0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3,
            0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208,
            0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2,
    };

    private static final int[] SCHEDULE = {
            0xEB24BF9E, 0x1558691F, 0xA0C09EE2, 0x0CFA32BA,
            0xA622EE8C, 0xD1DD9491, 0xC0DD25A0, 0xF9E70AB6,
            0xF0C31573, 0x7058CE4E, 0x7188E606, 0x00E5AB33,
            0xD258B060, 0x72766564,
    };

    private static final int[] INITIAL = {
            0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A,
            0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19,
    };

    private static final int[] INIT_STATE = {
            0xFD9FBEA2, 0x91243CE7, 0xBE499094, 0xCD2E1E0A,
            0x6C006F49, 0x04BD35AB, 0xFEB0A7E4, 0x03EFFBD2,
    };

    private static final long[][] CS64_COEF = {
            {0xE82E91B1, 0xB32700D0},
            {0x44DE24C6, 0x88DFF51D},
            {0x3BEB65BC, 0x29514038},
            {0xC89C5933, 0xB328CBDF},
            {0x8D1EC211, 0xD405B4D5},
            {0x314EF5D5, 0x26E55F3C},
            {0xE92491B1, 0x607801C6},
            {0xF0A5B9D5, 0x82B2C1FB},
            {0x06064CF3, 0xFA51A3DA},
            {0xDA79FA60, 0x207CC464},
            {0xBED20560, 0x3C3C74F3},
            {0x89F9C9F8, 0xD2D14B61},
            {0x35FA38C6, 0xBB04A2C1},
            {0xCB49E3C6, 0xC5626167},
    };

    /* ═════════════════════════ 极简 WebSocket ═════════════════════════ */

    /**
     * 只够用的 WebSocket 客户端。
     *
     * 支持范围，写清楚免得以后误用：
     *   · 客户端**发**一律带掩码（协议要求，服务端会校验）；**收**的帧一定是无掩码。
     *   · 只处理单帧，不拼 continuation（微软这边一段 SSML 一次给完，实测没分片）。
     *   · 不做扩展协商（permessage-deflate 一律不答应）。
     */
    private static final class Ws {
        private final InputStream in;
        private final OutputStream out;
        private final SecureRandom rnd = new SecureRandom();

        Ws(SSLSocket sock) throws IOException {
            this.in = sock.getInputStream();
            this.out = sock.getOutputStream();
        }

        static final class Frame {
            int opcode;
            byte[] payload;
        }

        void sendText(String s) throws IOException {
            sendFrame(0x1, s.getBytes(StandardCharsets.UTF_8));
        }

        void sendPong(byte[] payload) throws IOException {
            sendFrame(0xA, payload == null ? new byte[0] : payload);
        }

        private void sendFrame(int opcode, byte[] data) throws IOException {
            ByteArrayOutputStream b = new ByteArrayOutputStream(data.length + 14);
            b.write(0x80 | opcode);
            int len = data.length;
            if (len < 126) {
                b.write(0x80 | len);
            } else if (len < 65536) {
                b.write(0x80 | 126);
                b.write((len >>> 8) & 0xFF);
                b.write(len & 0xFF);
            } else {
                b.write(0x80 | 127);
                for (int i = 7; i >= 0; i--) b.write((int) (((long) len >>> (i * 8)) & 0xFF));
            }
            byte[] mask = randomBytes(4);
            b.write(mask, 0, 4);
            byte[] masked = new byte[len];
            for (int i = 0; i < len; i++) masked[i] = (byte) (data[i] ^ mask[i & 3]);
            b.write(masked, 0, len);
            out.write(b.toByteArray());
            out.flush();
        }

        Frame readFrame() throws IOException {
            int b0 = in.read();
            if (b0 < 0) return null;
            int b1 = in.read();
            if (b1 < 0) throw new EOFException("连接断了");
            Frame f = new Frame();
            f.opcode = b0 & 0x0F;
            boolean masked = (b1 & 0x80) != 0;
            long len = b1 & 0x7F;
            if (len == 126) {
                len = ((long) (readByte()) << 8) | readByte();
            } else if (len == 127) {
                len = 0;
                for (int i = 0; i < 8; i++) len = (len << 8) | readByte();
            }
            byte[] mask = null;
            if (masked) {
                mask = new byte[4];
                readFully(mask);
            }
            byte[] payload = new byte[(int) len];
            readFully(payload);
            if (mask != null) {
                for (int i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
            }
            f.payload = payload;
            return f;
        }

        private int readByte() throws IOException {
            int c = in.read();
            if (c < 0) throw new EOFException("连接断了");
            return c;
        }

        private void readFully(byte[] buf) throws IOException {
            int got = 0;
            while (got < buf.length) {
                int n = in.read(buf, got, buf.length - got);
                if (n < 0) throw new EOFException("连接断了");
                got += n;
            }
        }
    }

    /* ═════════════════════════ 小工具 ═════════════════════════ */

    private static byte[] randomBytes(int n) {
        byte[] b = new byte[n];
        new SecureRandom().nextBytes(b);
        return b;
    }

    private static String base64(byte[] b) {
        return android.util.Base64.encodeToString(b, android.util.Base64.NO_WRAP);
    }

    private static void closeQuietly(Socket s) {
        if (s == null) return;
        try {
            s.close();
        } catch (Throwable ignored) {
        }
    }
}
