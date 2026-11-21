package org.json;

/** 只为离机测试用的最小实现：行为对齐 Android 自带的那份，够测我们用到的几个方法。 */
public class JSONException extends Exception {
    public JSONException(String s) { super(s); }
    public JSONException(Throwable c) { super(c); }
}