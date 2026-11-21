import java.io.*;
import java.lang.reflect.*;
import java.util.Arrays;

class CheckImportedText {
    public static void main(String[] args) throws Exception {
        Method read = Class.forName("com.xiaoyu.agent.mobile.LocalChatActivity")
                .getDeclaredMethod("readImportedText", InputStream.class);
        read.setAccessible(true);
        byte[] text = new byte[32769];
        Arrays.fill(text, (byte) 'a');
        String exact = (String) read.invoke(null, new ByteArrayInputStream(text, 0, 32768));
        if (exact.length() != 32768) throw new AssertionError("exact limit rejected or truncated");
        try {
            read.invoke(null, new ByteArrayInputStream(text));
            throw new AssertionError("oversized valid UTF-8 accepted");
        } catch (InvocationTargetException e) {
            if (!(e.getCause() instanceof IOException)) throw e;
        }
        System.out.println("PASS 2/2 UTF-8 byte limit checks");
    }
}
