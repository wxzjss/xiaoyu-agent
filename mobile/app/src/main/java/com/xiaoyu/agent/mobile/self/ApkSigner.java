package com.xiaoyu.agent.mobile.self;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.PKCS8EncodedKeySpec;

/**
 * 【1.1.19 加·手机端 DevKit 的 APK v2 签名器】
 *
 * 为什么自己写：
 *  - 主人在手机上编译出来的 APK 要能直接安装，Android 7.0+ 起安装包必须有 v2 签名；
 *  - 官方 apksigner 是个要 Java 运行时的 jar（还依赖 bouncycastle 等），在手机上靠
 *    dalvikvm 跑不确定因素太多；v2 签名本身只是「算摘要 + 做一次 SHA256withRSA +
 *    按固定二进制格式拼块」，纯 java.security 几十行就够，ART 和桌面 JVM 都能跑。
 *
 * 只实现 APK Signature Scheme v2（算法 RSASSA-PKCS1-v1_5 + SHA2-256，ID 0x0103）：
 *  - v2 是 Android 7.0（API 24）引入的，正好等于本 App 的 minSdk，不用再写 v1；
 *  - 不碰 META-INF 里的旧签名文件 —— 调用方应传入「干净」的未签名 APK。
 *
 * 纯 Java、不 import 任何 android.*：既能在手机上跑，也能在电脑 JVM 上跑单测
 * （用 Android SDK 的 apksigner verify 对照校验）。
 */
public final class ApkSigner {

    private ApkSigner() {
    }

    /** 0x0103 = RSASSA-PKCS1-v1_5 with SHA2-256 */
    private static final int ALG_RSA_PKCS1_SHA256 = 0x0103;
    /** APK Signature Scheme v2 块 ID */
    private static final int V2_BLOCK_ID = 0x7109871a;
    /** 防剥离属性：告诉系统这个包要求的最低 SDK（本实现只签 v2，按官方做法不写这条） */
    private static final byte[] APK_SIG_BLOCK_MAGIC = "APK Sig Block 42".getBytes();
    private static final int CHUNK_SIZE = 1024 * 1024;

    /**
     * 给「已经 zipalign 好的未签名 APK」加上 v2 签名。
     *
     * @param in    未签名 APK
     * @param out   签名后的输出（不能和 in 是同一个文件）
     * @param key   私钥（RSA）
     * @param cert  证书（自签或 CA 签发均可）
     * @param minSdk 写进防剥离属性的 minSdk
     */
    public static void signV2(File in, File out, PrivateKey key, X509Certificate cert, int minSdk)
            throws Exception {
        if (in == null || out == null || key == null || cert == null) {
            throw new IllegalArgumentException("signV2: 参数为空");
        }
        if (in.getCanonicalPath().equals(out.getCanonicalPath())) {
            throw new IllegalArgumentException("signV2: 输出不能和输入是同一个文件");
        }

        /* ── 1. 读 EOCD，拿到中央目录区间 ── */
        long[] zip = readZipLayout(in);
        long cdOffset = zip[0], cdSize = zip[1], eocdPos = zip[2], eocdLen = zip[3];
        byte[] eocd = readRegion(in, eocdPos, (int) eocdLen);

        /* ── 2. 分块算摘要（1MB 一块，按 v2 规范） ── */
        long sec1Len = cdOffset;
        long sec2Len = cdSize;
        long sec3Len = eocdLen; // 第 3 段是 EOCD（把 CD 偏移字段换成签名块偏移后）
        long chunks1 = chunksOf(sec1Len), chunks2 = chunksOf(sec2Len), chunks3 = chunksOf(sec3Len);
        long totalChunks = chunks1 + chunks2 + chunks3;

        MessageDigest top = MessageDigest.getInstance("SHA-256");
        top.update((byte) 0x5a);
        updateU32(top, totalChunks);

        RandomAccessFile raf = new RandomAccessFile(in, "r");
        try {
            digestSection(raf, 0, sec1Len, top);
            digestSection(raf, cdOffset, sec2Len, top);
            /* 第 3 段：EOCD 里 16..20 字节（相对 EOCD 起点）是「CD 起始偏移」，
             * 算摘要时替换为「签名块起始偏移」= 原 CD 偏移（签名块就插在这儿）。 */
            digestChunkWithPatch(top, eocd, eocd.length, 16, cdOffset);
        } finally {
            raf.close();
        }
        byte[] contentDigest = top.digest();

        /* ── 3. 拼 signed data ── */
        // 3.1 digests: 只放一个算法（SHA256）
        ByteArrayOutputStream digestsSeq = new ByteArrayOutputStream();
        ByteArrayOutputStream oneDigest = new ByteArrayOutputStream();
        writeU32(oneDigest, ALG_RSA_PKCS1_SHA256);
        writeLenPrefixed(oneDigest, contentDigest);
        writeLenPrefixed(digestsSeq, oneDigest.toByteArray());

        // 3.2 certificates
        ByteArrayOutputStream certsSeq = new ByteArrayOutputStream();
        writeLenPrefixed(certsSeq, cert.getEncoded());

        // 3.3 additional attributes：只签 v2 时不写（官方 apksigner --v3-signing-enabled false
        // 实测也是空的；写防剥离属性反而会被当成「声称还有别的 scheme 签名」）
        ByteArrayOutputStream attrsSeq = new ByteArrayOutputStream();

        ByteArrayOutputStream signedData = new ByteArrayOutputStream();
        writeLenPrefixed(signedData, digestsSeq.toByteArray());
        writeLenPrefixed(signedData, certsSeq.toByteArray());
        writeLenPrefixed(signedData, attrsSeq.toByteArray());
        byte[] signedDataBytes = signedData.toByteArray();

        /* ── 4. 签名 ── */
        Signature sig = Signature.getInstance("SHA256withRSA");
        sig.initSign(key);
        sig.update(signedDataBytes);
        byte[] sigBytes = sig.sign();

        ByteArrayOutputStream signaturesSeq = new ByteArrayOutputStream();
        ByteArrayOutputStream oneSig = new ByteArrayOutputStream();
        writeU32(oneSig, ALG_RSA_PKCS1_SHA256);
        writeLenPrefixed(oneSig, sigBytes);
        writeLenPrefixed(signaturesSeq, oneSig.toByteArray());

        /* ── 5. 公钥（SubjectPublicKeyInfo DER，直接取证书里的） ── */
        byte[] pubDer = cert.getPublicKey().getEncoded();

        /* ── 6. 拼 signer → v2 块 → 整个签名块 ── */
        ByteArrayOutputStream signer = new ByteArrayOutputStream();
        writeLenPrefixed(signer, signedDataBytes);
        writeLenPrefixed(signer, signaturesSeq.toByteArray());
        writeLenPrefixed(signer, pubDer);

        ByteArrayOutputStream v2Value = new ByteArrayOutputStream();
        /* 规范：value = 长度前缀( 长度前缀(signer) 序列 )—— 这里要包两层 */
        ByteArrayOutputStream signersSeq = new ByteArrayOutputStream();
        writeLenPrefixed(signersSeq, signer.toByteArray());
        writeLenPrefixed(v2Value, signersSeq.toByteArray());

        ByteArrayOutputStream pair = new ByteArrayOutputStream();
        writeU64(pair, 4L + v2Value.size()); // id(4) + value
        writeU32(pair, V2_BLOCK_ID);
        pair.write(v2Value.toByteArray());
        byte[] pairs = pair.toByteArray();

        long blockSizeField = pairs.length + 8L + 16L; // pairs + 第二个 size(8) + magic(16)
        ByteArrayOutputStream block = new ByteArrayOutputStream();
        writeU64(block, blockSizeField);
        block.write(pairs);
        writeU64(block, blockSizeField);
        block.write(APK_SIG_BLOCK_MAGIC);
        byte[] blockBytes = block.toByteArray();

        /* ── 7. 写出：in[0, cdOffset) + 签名块 + in[cdOffset, eocdPos) + 改过 CD 偏移的 EOCD ── */
        byte[] newEocd = eocd.clone();
        writeU32At(newEocd, 16, cdOffset + blockBytes.length);

        FileOutputStream fos = new FileOutputStream(out);
        try {
            FileInputStream fis = new FileInputStream(in);
            try {
                copyRange(fis, fos, cdOffset);
                fos.write(blockBytes);
                long rest = eocdPos - cdOffset;
                copyRange(fis, fos, rest);
                fos.write(newEocd);
            } finally {
                fis.close();
            }
            fos.flush();
        } finally {
            fos.close();
        }
    }

    /* ─────────────────────── 读密钥 / 证书（纯 DER 文件） ─────────────────────── */

    /** 读 PKCS#8 格式的私钥 DER（keytool/openssl 都能导出）。 */
    public static PrivateKey loadPrivateKey(File der) throws Exception {
        byte[] b = readAll(der);
        PKCS8EncodedKeySpec spec = new PKCS8EncodedKeySpec(b);
        try {
            return KeyFactory.getInstance("RSA").generatePrivate(spec);
        } catch (Exception e) {
            return KeyFactory.getInstance("EC").generatePrivate(spec);
        }
    }

    /** 读 X.509 证书 DER。 */
    public static X509Certificate loadCert(File der) throws Exception {
        CertificateFactory cf = CertificateFactory.getInstance("X.509");
        InputStream is = new FileInputStream(der);
        try {
            Certificate c = cf.generateCertificate(is);
            return (X509Certificate) c;
        } finally {
            is.close();
        }
    }

    /* ─────────────────────── 内部：ZIP 解析与摘要 ─────────────────────── */

    /** 返回 [cdOffset, cdSize, eocdPos, eocdLen] */
    private static long[] readZipLayout(File f) throws IOException {
        RandomAccessFile raf = new RandomAccessFile(f, "r");
        try {
            long len = raf.length();
            if (len < 22) throw new IOException("不是合法的 APK/ZIP：文件太小");
            int tailLen = (int) Math.min(len, 65557L);
            byte[] tail = new byte[tailLen];
            raf.seek(len - tailLen);
            raf.readFully(tail);
            // 从后往前找 EOCD 签名 0x06054b50
            int found = -1;
            for (int i = tailLen - 22; i >= 0; i--) {
                if (tail[i] == 0x50 && tail[i + 1] == 0x4b
                        && tail[i + 2] == 0x05 && tail[i + 3] == 0x06) {
                    found = i;
                    break;
                }
            }
            if (found < 0) throw new IOException("找不到 ZIP 目录结尾（EOCD），不是合法 APK");
            long eocdPos = len - tailLen + found;
            long eocdLen = tailLen - found;
            long cdSize = readU32(tail, found + 12);
            long cdOffset = readU32(tail, found + 16);
            if (cdOffset == 0xFFFFFFFFL || cdSize == 0xFFFFFFFFL) {
                throw new IOException("不支持 ZIP64 格式的 APK");
            }
            if (cdOffset + cdSize > eocdPos) {
                throw new IOException("ZIP 中央目录越界（文件可能已损坏）");
            }
            return new long[]{cdOffset, cdSize, eocdPos, eocdLen};
        } finally {
            raf.close();
        }
    }

    private static long chunksOf(long len) {
        return (len + CHUNK_SIZE - 1) / CHUNK_SIZE;
    }

    /** 对文件 [off, off+len) 区间按 1MB 分块算块摘要，再喂给 top。 */
    private static void digestSection(RandomAccessFile raf, long off, long len, MessageDigest top)
            throws Exception {
        byte[] buf = new byte[CHUNK_SIZE];
        long pos = off, end = off + len;
        while (pos < end) {
            int n = (int) Math.min(CHUNK_SIZE, end - pos);
            raf.seek(pos);
            raf.readFully(buf, 0, n);
            digestChunkWithPatch(top, buf, n, -1, 0);
            pos += n;
        }
    }

    /**
     * 算一块的摘要并喂给 top。
     * 若 patchOff >= 0，则把这一块里 [patchOff, patchOff+4) 替换成 patchVal（小端）再算。
     */
    private static void digestChunkWithPatch(MessageDigest top, byte[] data, int len,
                                             int patchOff, long patchVal) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        md.update((byte) 0xa5);
        md.update(intLe(len));
        if (patchOff >= 0 && patchOff + 4 <= len) {
            md.update(data, 0, patchOff);
            md.update(intLe(patchVal));
            md.update(data, patchOff + 4, len - patchOff - 4);
        } else {
            md.update(data, 0, len);
        }
        top.update(md.digest());
    }

    private static byte[] intLe(long v) {
        return new byte[]{(byte) (v & 0xff), (byte) ((v >> 8) & 0xff),
                (byte) ((v >> 16) & 0xff), (byte) ((v >> 24) & 0xff)};
    }

    private static void updateU32(MessageDigest md, long v) {
        md.update(intLe(v));
    }

    private static void writeU32(ByteArrayOutputStream o, long v) {
        o.write((int) (v & 0xff));
        o.write((int) ((v >> 8) & 0xff));
        o.write((int) ((v >> 16) & 0xff));
        o.write((int) ((v >> 24) & 0xff));
    }

    private static void writeU64(ByteArrayOutputStream o, long v) {
        writeU32(o, v);
        writeU32(o, v >>> 32);
    }

    private static void writeLenPrefixed(ByteArrayOutputStream o, byte[] b) {
        writeU32(o, b.length);
        o.write(b, 0, b.length);
    }

    private static void writeU32At(byte[] a, int off, long v) {
        a[off] = (byte) (v & 0xff);
        a[off + 1] = (byte) ((v >> 8) & 0xff);
        a[off + 2] = (byte) ((v >> 16) & 0xff);
        a[off + 3] = (byte) ((v >> 24) & 0xff);
    }

    private static long readU32(byte[] a, int off) {
        return (a[off] & 0xffL) | ((a[off + 1] & 0xffL) << 8)
                | ((a[off + 2] & 0xffL) << 16) | ((a[off + 3] & 0xffL) << 24);
    }

    private static byte[] readRegion(File f, long off, int len) throws IOException {
        RandomAccessFile raf = new RandomAccessFile(f, "r");
        try {
            byte[] b = new byte[len];
            raf.seek(off);
            raf.readFully(b);
            return b;
        } finally {
            raf.close();
        }
    }

    private static void copyRange(InputStream in, java.io.OutputStream out, long n) throws IOException {
        byte[] buf = new byte[65536];
        long left = n;
        while (left > 0) {
            int r = in.read(buf, 0, (int) Math.min(buf.length, left));
            if (r < 0) throw new IOException("复制 APK 时源文件提前结束");
            out.write(buf, 0, r);
            left -= r;
        }
    }

    private static byte[] readAll(File f) throws IOException {
        FileInputStream is = new FileInputStream(f);
        try {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int r;
            while ((r = is.read(buf)) > 0) bo.write(buf, 0, r);
            return bo.toByteArray();
        } finally {
            is.close();
        }
    }
}
