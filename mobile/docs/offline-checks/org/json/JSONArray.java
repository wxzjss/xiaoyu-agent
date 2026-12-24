package org.json;

import java.util.ArrayList;
import java.util.List;

/** 最小 JSONArray：put / opt / optJSONObject / getJSONObject / length / toString。 */
public class JSONArray {
    private final List<Object> list = new ArrayList<>();

    public JSONArray() {}

    public JSONArray(String json) throws JSONException {
        Object v = new JSONTokener(json).nextValue();
        if (!(v instanceof JSONArray)) throw new JSONException("不是 JSONArray");
        list.addAll(((JSONArray) v).list);
    }

    public JSONArray put(Object value) {
        list.add(value == null ? JSONObject.NULL : value);
        return this;
    }

    public JSONArray put(int index, Object value) {
        while (list.size() <= index) list.add(JSONObject.NULL);
        list.set(index, value == null ? JSONObject.NULL : value);
        return this;
    }

    public int length() { return list.size(); }

    public Object opt(int i) {
        if (i < 0 || i >= list.size()) return null;
        Object v = list.get(i);
        return v == JSONObject.NULL ? null : v;
    }

    public JSONObject optJSONObject(int i) {
        Object v = opt(i);
        return v instanceof JSONObject ? (JSONObject) v : null;
    }

    public JSONObject getJSONObject(int i) throws JSONException {
        Object v = opt(i);
        if (!(v instanceof JSONObject)) throw new JSONException("第 " + i + " 项不是对象");
        return (JSONObject) v;
    }

    public JSONArray getJSONArray(int i) throws JSONException {
        Object v = opt(i);
        if (!(v instanceof JSONArray)) throw new JSONException("第 " + i + " 项不是数组");
        return (JSONArray) v;
    }

    public List<Object> raw() { return list; }

    @Override
    public String toString() {
        StringBuilder b = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) b.append(',');
            b.append(JSONObject.write(list.get(i)));
        }
        return b.append(']').toString();
    }
}