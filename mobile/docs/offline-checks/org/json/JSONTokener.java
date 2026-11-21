package org.json;

/** 够用的 JSON 解析器：对象、数组、字符串、数字、true/false/null。不追求完全合规。 */
public class JSONTokener {
    private final String src;
    private int pos;

    public JSONTokener(String s) {
        this.src = s == null ? "" : s;
        this.pos = 0;
    }

    public Object nextValue() throws JSONException {
        char c = nextClean();
        switch (c) {
            case '{': return readObject();
            case '[': return readArray();
            case '\'': case '"': return readString(c);
            default:
                pos--;
                return readLiteral();
        }
    }

    private char nextClean() throws JSONException {
        while (true) {
            if (pos >= src.length()) throw new JSONException("内容提前结束");
            char c = src.charAt(pos++);
            if (c == ' ' || c == '\t' || c == '\n' || c == '\r') continue;
            return c;
        }
    }

    private JSONObject readObject() throws JSONException {
        JSONObject o = new JSONObject();
        char c = nextClean();
        if (c == '}') return o;
        pos--;
        while (true) {
            char k = nextClean();
            if (k != '"' && k != '\'') throw new JSONException("键必须是字符串 @ " + pos);
            String key = readString(k);
            char colon = nextClean();
            if (colon != ':') throw new JSONException("缺冒号 @ " + pos);
            o.put(key, nextValue());
            char sep = nextClean();
            if (sep == ',') continue;
            if (sep == '}') return o;
            throw new JSONException("对象里出现意外字符 '" + sep + "' @ " + pos);
        }
    }

    private JSONArray readArray() throws JSONException {
        JSONArray a = new JSONArray();
        char c = nextClean();
        if (c == ']') return a;
        pos--;
        while (true) {
            a.put(nextValue());
            char sep = nextClean();
            if (sep == ',') continue;
            if (sep == ']') return a;
            throw new JSONException("数组里出现意外字符 '" + sep + "' @ " + pos);
        }
    }

    private String readString(char quote) throws JSONException {
        StringBuilder b = new StringBuilder();
        while (true) {
            if (pos >= src.length()) throw new JSONException("字符串没结束");
            char c = src.charAt(pos++);
            if (c == quote) return b.toString();
            if (c != '\\') {
                b.append(c);
                continue;
            }
            if (pos >= src.length()) throw new JSONException("转义没结束");
            char e = src.charAt(pos++);
            switch (e) {
                case '"': b.append('"'); break;
                case '\'': b.append('\''); break;
                case '\\': b.append('\\'); break;
                case '/': b.append('/'); break;
                case 'b': b.append('\b'); break;
                case 'f': b.append('\f'); break;
                case 'n': b.append('\n'); break;
                case 'r': b.append('\r'); break;
                case 't': b.append('\t'); break;
                case 'u':
                    if (pos + 4 > src.length()) throw new JSONException("\\u 不完整");
                    String hex = src.substring(pos, pos + 4);
                    pos += 4;
                    try {
                        b.append((char) Integer.parseInt(hex, 16));
                    } catch (NumberFormatException ex) {
                        throw new JSONException("\\u 十六进制不对：" + hex);
                    }
                    break;
                default:
                    throw new JSONException("不认识的转义 \\" + e);
            }
        }
    }

    private Object readLiteral() throws JSONException {
        int start = pos;
        while (pos < src.length()) {
            char c = src.charAt(pos);
            if (c == ',' || c == ']' || c == '}' || c == ' ' || c == '\n' || c == '\r' || c == '\t') break;
            pos++;
        }
        String word = src.substring(start, pos).trim();
        if (word.isEmpty()) throw new JSONException("空值 @ " + pos);
        if ("null".equals(word)) return JSONObject.NULL;
        if ("true".equals(word)) return Boolean.TRUE;
        if ("false".equals(word)) return Boolean.FALSE;
        try {
            if (word.indexOf('.') >= 0 || word.indexOf('e') >= 0 || word.indexOf('E') >= 0) {
                return Double.parseDouble(word);
            }
            return Long.parseLong(word);
        } catch (NumberFormatException e) {
            throw new JSONException("不认识的值：" + word);
        }
    }
}