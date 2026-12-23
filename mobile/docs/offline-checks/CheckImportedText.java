import java.io.*;
import java.lang.reflect.*;
import java.util.Arrays;

class CheckImportedText {
    public static void main(String[] args) throws Exception {
        Method read = Class.forName("com.xiaoyu.agent.mobile.LocalChatActivity")
                .getDeclaredMethod("readImportedText", InputStream.class);
        read.setAccessible(true);
        // 2026-12-23：上限从 32 KiB 放宽到 128 KiB，这里跟着上限走，别再写死旧数
        byte[] text = new byte[128 * 1024 + 1];
        Arrays.fill(text, (byte) 'a');
        String exact = (String) read.invoke(null, new ByteArrayInputStream(text, 0, 128 * 1024));
        if (exact.length() != 128 * 1024) throw new AssertionError("exact limit rejected or truncated");
        try {
            read.invoke(null, new ByteArrayInputStream(text));
            throw new AssertionError("oversized valid UTF-8 accepted");
        } catch (InvocationTargetException e) {
            if (!(e.getCause() instanceof IOException)) throw e;
        }
        System.out.println("PASS 2/2 UTF-8 byte limit checks");
    }
}
