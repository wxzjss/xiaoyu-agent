package org.json;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 最小 JSONObject：put / opt / optString / getJSONObject / optJSONObject / toString。 */
public class JSONObject {
    private final Map<String, Object> map = new LinkedHashMap<>();

    public JSONObject() {}

    public JSONObject(String json) throws JSONException {
        Object v = new JSONTokener(json).nextValue();
        if (!(v instanceof JSONObject)) throw new JSONException("不是 JSONObject");
        map.putAll(((JSONObject) v).map);
    }

    public JSONObject put(String key, Object value) throws JSONException {
        if (key == null) throw new JSONException("key 为空");
        map.put(key, value == null ? NULL : value);
        return this;
    }

    /** 不做异常检查的 put，测试里更顺手（Android 那份没这个，但我们只用它构建） */
    public JSONObject putUnsafe(String key, Object value) {
        map.put(key, value == null ? NULL : value);
        return this;
    }

    public boolean has(String key) { return map.containsKey(key) && map.get(key) != NULL; }

    public Object opt(String key) {
        Object v = map.get(key);
        return v == NULL ? null : v;
    }

    public String optString(String key) { return optString(key, ""); }

    public String optString(String key, String fallback) {
        Object v = opt(key);
        if (v == null) return fallback;
        if (v instanceof String) return (String) v;
        return String.valueOf(v);
    }

    public JSONObject optJSONObject(String key) {
        Object v = opt(key);
        return v instanceof JSONObject ? (JSONObject) v : null;
    }

    public JSONObject getJSONObject(String key) throws JSONException {
        Object v = opt(key);
        if (!(v instanceof JSONObject)) throw new JSONException("不是对象：" + key);
        return (JSONObject) v;
    }

    public JSONArray optJSONArray(String key) {
        Object v = opt(key);
        return v instanceof JSONArray ? (JSONArray) v : null;
    }

    public JSONArray getJSONArray(String key) throws JSONException {
        Object v = opt(key);
        if (!(v instanceof JSONArray)) throw new JSONException("不是数组：" + key);
        return (JSONArray) v;
    }

    public boolean optBoolean(String key, boolean fallback) {
        Object v = opt(key);
        return v instanceof Boolean ? (Boolean) v : fallback;
    }

    public int optInt(String key, int fallback) {
        long v = optLong(key, fallback);
        return (int) v;
    }

    public long optLong(String key, long fallback) {
        Object v = opt(key);
        if (v instanceof Number) return ((Number) v).longValue();
        if (v instanceof String) {
            try { return Long.parseLong((String) v); } catch (NumberFormatException e) { return fallback; }
        }
        return fallback;
    }

    public Map<String, Object> raw() { return map; }

    @Override
    public String toString() {
        StringBuilder b = new StringBuilder("{");
        boolean first = true;
        for (Map.Entry<String, Object> e : map.entrySet()) {
            if (!first) b.append(',');
            first = false;
            b.append(quote(e.getKey())).append(':').append(write(e.getValue()));
        }
        return b.append('}').toString();
    }

    static final Object NULL = new Object() {
        @Override public String toString() { return "null"; }
    };

    static String write(Object v) {
        if (v == null || v == NULL) return "null";
        if (v instanceof String) return quote((String) v);
        if (v instanceof JSONObject || v instanceof JSONArray) return v.toString();
        if (v instanceof Boolean || v instanceof Number) return String.valueOf(v);
        return quote(String.valueOf(v));
    }

    static String quote(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default:
                    if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
                    else b.append(c);
            }
        }
        return b.append('"').toString();
    }

    /** 给 JSONTokener 用 */
    static Map<String, Object> newMap() { return new LinkedHashMap<>(); }
    static List<Object> newList() { return new ArrayList<>(); }
}