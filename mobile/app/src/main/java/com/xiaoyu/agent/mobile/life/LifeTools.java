package com.xiaoyu.agent.mobile.life;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Address;
import android.location.Geocoder;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Looper;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * 【2026-12-23 1.1.10 加·把主人让小鱼自己做的小工具收编成内置能力】
 *
 * 原来这三个（get_time / get_weather / get_location）是她自己写的 Python 脚本
 * （tools.py，纯标准库）：手机上根本跑不了 Python，电脑上也依赖「这台机器装了 Python」。
 * 主人要求整合进安装包，并指出位置只能看到大概 —— 想要精确位置，需要位置权限时弹窗。
 *
 * 所以这里用原生 API 重写：
 *   · get_time      —— 直接读系统时钟 + 时区（不依赖外网接口，离线也能用；可选 tz 换时区）
 *   · get_weather   —— wttr.in（中文），city 可留空 = 按手机定位查当前所在地（【2026-12-26】原来留空走 IP 猜，
 *                      常偏到别的城市且 wttr 只回坐标不回城市名）；没权限弹授权，定不到才退回 IP 估并标注
 *   · get_location  —— 手机 GPS/网络定位（ACCESS_FINE/COARSE_LOCATION 运行时权限）：
 *                      没权限 → 回调界面弹窗请主人授权，返回说明；
 *                      有权限 → 取 last known + 必要时等一次实时定位（最多 8 秒），
 *                      返回纬度/经度（WGS-84）、精度（米）、来源、时间、反查地址；
 *                      系统定位没开/定不到 → 退回公网 IP 的城市级定位并注明误差量级。
 *                      拿不到精确权限时（只有粗略权限）也会如实说你只有几百米级。
 */
public final class LifeTools {

    private LifeTools() {
    }

    /* ─────────────────────── 工具声明 ─────────────────────── */

    public static List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> tools(final Context ctx) {
        return tools(ctx, null);
    }

    /**
     * @param askLocation 没位置权限时界面层用来弹窗请主人授权的回调（可为 null）
     */
    /**
     * 【1.1.72 改】askLocation 由 Runnable 升为「请求并等结果」：
     * 没权限时界面层弹窗请主人授权、等主人点完才返回 true/false；
     * 拿到权限本次就接着定位/查天气，不再让模型等主人点完再重调一次。
     */
    public static List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> tools(
            final Context ctx, final java.util.function.BooleanSupplier askLocation) {
        List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> list = new ArrayList<>();

        list.add(new ToolSpec() {
            public String name() { return "get_time"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("get_time",
                        "看现在几点：年、月、日、时、分、秒、星期、时区（默认手机本地时区，也可以传 tz 查别的时区，"
                                + "如 Asia/Shanghai、UTC、America/New_York）。读的是手机系统时钟，离线也能用。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "tz", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "可选：时区名，如 Asia/Shanghai；留空=手机当前时区")),
                        new String[0]);
            }

            public String run(JSONObject args) throws Exception {
                return time(args.optString("tz", ""));
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "get_weather"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("get_weather",
                        "查实时天气（地点、天气状况、气温、体感、湿度、风速，中文）。"
                                + "city 留空 = 按你现在的位置查：优先用手机定位（GPS/网络，需要位置权限，没给会代主人弹窗请求并等主人点完），"
                                + "定不到才退回按公网 IP 估城市（可能偏到别的城市，结果里会写明是估算）；"
                                + "也可以传城市名（中文或拼音都行，如 上海 / Shanghai）查指定城市。数据来源 wttr.in，需要联网。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "city", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "可选：城市名，如 上海 / Beijing；留空=按手机定位查当前位置（定不到才按网络 IP 估）")),
                        new String[0]);
            }

            public String run(JSONObject args) throws Exception {
                return weather(ctx, args.optString("city", ""), askLocation);
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "get_location"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("get_location",
                        "看主人现在在哪：优先用手机 GPS/网络定位拿精确坐标（纬度、经度、精度多少米、反查到的地址）。"
                                + "没给位置权限时，会代主人弹窗请求定位权限并等主人点完；主人给了，本次就直接拿到米级位置。"
                                + "如果系统定位没开或暂时定不到，会退回按公网 IP 估的城市级位置，并明确标注误差量级。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(),
                        new String[0]);
            }

            public String run(JSONObject args) throws Exception {
                return location(ctx, askLocation);
            }
        });

        return list;
    }

    private abstract static class ToolSpec
            implements com.xiaoyu.agent.mobile.net.ToolRegistry.Tool {
    }

    /* ─────────────────────── get_time ─────────────────────── */

    private static String time(String tzArg) {
        TimeZone tz = TimeZone.getDefault();
        String tzName = tz.getID();
        if (tzArg != null && !tzArg.trim().isEmpty()) {
            tz = TimeZone.getTimeZone(tzArg.trim());
            tzName = tzArg.trim();
            if (!tz.getID().equals(tzName) && !tzName.toUpperCase(Locale.ROOT).startsWith("GMT")
                    && !tzName.equalsIgnoreCase("UTC")) {
                // TimeZone.getTimeZone 对不认识的 ID 会默默返回 GMT，得当心别把错时区当真
                return "失败：认不出这个时区「" + tzArg.trim() + "」。用 IANA 名字，如 Asia/Shanghai、UTC、America/New_York";
            }
        }
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss EEEE", Locale.CHINA);
        f.setTimeZone(tz);
        int rawOffset = tz.getRawOffset() + tz.getDSTSavings();
        String sign = rawOffset >= 0 ? "+" : "-";
        int mins = Math.abs(rawOffset) / 60000;
        return "现在时间：" + f.format(new Date()) + "（时区 " + tz.getID() + "，UTC" + sign
                + String.format(Locale.ROOT, "%02d:%02d", mins / 60, mins % 60) + "）";
    }

    /* ─────────────────────── get_weather ─────────────────────── */

    /**
     * 【2026-12-26 修·主人开了定位，问天气还是报错地点】
     *
     * 原来 city 留空就直接 wttr.in 空路径 —— 那是让 wttr 按公网 IP 猜城市：
     *   · 手机流量/宽带的出口 IP 常落在别的城市（运营商网关），IP 定位本身就会偏；
     *   · 而且 wttr.in 的 %l 在按 IP 查时返回的是经纬度（"34.77,113.72"），不是城市名，
     *     模型拿到一串坐标只能自己猜是哪儿 → 答出错误的地点。
     * 现在 city 留空 = 按手机定位查（跟 get_location 同一套：last known + 必要时等一次实时定位）：
     *   · 拿到坐标 → wttr.in/&lt;lat&gt;,&lt;lon&gt; 查天气，地点名用 Geocoder 反查的地址；
     *   · 没权限 → 弹授权提示并明确告诉模型「授权后再调一次」；
     *   · 定不到（定位开关关/室内没信号）→ 才退回按公网 IP 估，并写明「估算，可能偏」。
     * 传了 city 就照旧按城市名查。
     */
    private static String weather(Context ctx, String city, java.util.function.BooleanSupplier askLocation) {
        String c = city == null ? "" : city.trim();
        try {
            if (c.isEmpty()) {
                boolean fine = ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                        == PackageManager.PERMISSION_GRANTED;
                boolean coarse = ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
                        == PackageManager.PERMISSION_GRANTED;
                Location fix = deviceFix(ctx);
                if (fix == null && !fine && !coarse) {
                    // 【1.1.72 改】代主人请求定位并等结果；给了就当场接着定位查天气
                    boolean grantedNow = false;
                    if (askLocation != null) {
                        try { grantedNow = askLocation.getAsBoolean(); } catch (Throwable ignored) {}
                    }
                    if (grantedNow) {
                        fix = deviceFix(ctx);
                        fine = ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                                == PackageManager.PERMISSION_GRANTED;
                        coarse = ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
                                == PackageManager.PERMISSION_GRANTED;
                    }
                    if (fix == null && !fine && !coarse) {
                        return "失败：还没拿到位置权限，读不到手机定位，不知道主人现在在哪个城市。"
                                + "刚才已经代主人发起了定位授权请求，但主人这次没给（或正在等另一个授权处理完）。"
                                + "不用反复重调：主人不想给权限，就把城市名传给 city（如 city=上海）按城市查。";
                    }
                }
                if (fix != null) {
                    String place = addressName(ctx, fix.getLatitude(), fix.getLongitude());
                    String latlon = String.format(Locale.ROOT, "%.4f,%.4f", fix.getLatitude(), fix.getLongitude());
                    // 按坐标查：不用 %l（按坐标查时它只会把坐标原样回显，不是地名），地点名我们自己给
                    String body = httpText("https://wttr.in/" + latlon + "?format=%C+%t+%f+%h+%w&lang=zh");
                    if (body == null || body.trim().isEmpty()) return "失败：天气服务没返回内容（网络不通或 wttr.in 暂时抽风）";
                    String acc = fix.hasAccuracy() ? "，定位精度约 " + Math.round(fix.getAccuracy()) + " 米" : "";
                    return "天气（当前定位" + (place.isEmpty() ? "" : "：" + place) + "）：" + body.trim()
                            + "\n（来源 wttr.in，中文；按手机定位 " + latlon + " 查的" + acc + "）";
                }
                // 有权限但定不到：退回按公网 IP 估，必须写明是估算
                String body = httpText("https://wttr.in/?format=%C+%t+%f+%h+%w&lang=zh");
                if (body == null || body.trim().isEmpty()) return "失败：天气服务没返回内容（网络不通或 wttr.in 暂时抽风）";
                String guess = ipCityName();
                return "天气（按公网 IP 估算" + (guess.isEmpty() ? "" : "：" + guess) + "）：" + body.trim()
                        + "\n（手机定位暂时没定到，这份是按公网 IP 估的城市，可能偏到别的城市；回答时要如实告诉主人这是估算）";
            }
            String path = URLEncoder.encode(c, "UTF-8");
            // wttr.in 的 format 里用 + 当空格：%l 地点 %C 文字天气 %t 气温 %f 体感 %h 湿度 %w 风
            String url = "https://wttr.in/" + path + "?format=%l+%C+%t+%f+%h+%w&lang=zh";
            String body = httpText(url);
            if (body == null || body.trim().isEmpty()) return "失败：天气服务没返回内容（网络不通或 wttr.in 暂时抽风）";
            String t = body.trim();
            if (t.contains("Unknown location") || t.contains("要查询的地点")) {
                return "失败：wttr.in 不认这个城市「" + c + "」，换个写法（如 上海 / Shanghai / Beijing）再试";
            }
            return "天气（" + c + "）：" + t
                    + "\n（来源 wttr.in，中文；气温/体感含单位，风为风速风向）";
        } catch (Exception e) {
            return "失败：查天气没成（" + (e.getMessage() == null ? e.toString() : e.getMessage()) + "）";
        }
    }

    /** 公网 IP 估出来的城市名（ip-api；失败返回空串，不抛）。 */
    private static String ipCityName() {
        try {
            String body = httpText("http://ip-api.com/json/?lang=zh-CN");
            if (body == null) return "";
            JSONObject d = new JSONObject(body);
            if (!"success".equals(d.optString("status"))) return "";
            StringBuilder sb = new StringBuilder();
            String region = d.optString("regionName", "");
            String city = d.optString("city", "");
            if (region != null && !region.isEmpty()) sb.append(region);
            if (city != null && !city.isEmpty()) {
                if (sb.length() > 0) sb.append(" ");
                sb.append(city);
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /* ─────────────────────── get_location ─────────────────────── */

    private static String location(Context ctx, java.util.function.BooleanSupplier askLocation) {
        boolean fine = ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        if (!fine && !coarse) {
            // 【1.1.72 改】代主人请求定位并等结果；给了就当场接着定位
            boolean grantedNow = false;
            if (askLocation != null) {
                try { grantedNow = askLocation.getAsBoolean(); } catch (Throwable ignored) {}
            }
            if (grantedNow) {
                fine = ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                        == PackageManager.PERMISSION_GRANTED;
                coarse = ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
                        == PackageManager.PERMISSION_GRANTED;
            }
            if (!fine && !coarse) {
                return "失败：还没拿到位置权限，读不到手机定位。"
                        + "刚才已经代主人发起了定位授权请求，但主人这次没给（或正在等另一个授权处理完），所以读不到。\n"
                        + "不用反复重调 get_location：主人随后明确同意给权限后可以再试；"
                        + "不想给权限的话，也可以先用 get_weather 按城市查天气。";
            }
        }

        Location best = deviceFix(ctx);

        if (best == null) {
            // 定不到：明确说原因 + 退回 IP 粗略定位
            String why = "没定到位（系统定位开关可能没开，或室内没信号）";
            if (!fine) why = "只有粗略位置权限（没给「精确位置」），而且网络定位暂时也拿不到";
            return "失败：" + why + "。\n\n退回公网 IP 粗略定位：" + ipLocation();
        }

        long ageSec = Math.max(0, (System.currentTimeMillis() - best.getTime()) / 1000);
        StringBuilder out = new StringBuilder();
        out.append("位置：纬度 ").append(String.format(Locale.ROOT, "%.6f", best.getLatitude()))
                .append("，经度 ").append(String.format(Locale.ROOT, "%.6f", best.getLongitude())).append("\n");
        if (best.hasAccuracy()) {
            out.append("精度：约 ").append(Math.round(best.getAccuracy())).append(" 米");
        } else {
            out.append("精度：未知");
        }
        out.append("（来源 ").append(best.getProvider() == null ? "?" : best.getProvider());
        out.append(ageSec <= 5 ? "，刚拿到" : "，" + ageSec + " 秒前").append("）\n");
        out.append("坐标体系：WGS-84（国内地图软件按 GCJ-02 显示时可能有几百米偏移，属坐标系差异）\n");
        if (!fine) {
            out.append("提示：当前只给了粗略位置权限，精度只有几百米到几公里；要米级精度得在系统设置里给「精确位置」。\n");
        }

        // 反查地址（Geocoder 依赖系统服务/网络，失败不影响坐标）
        String addr = addressName(ctx, best.getLatitude(), best.getLongitude());
        if (!addr.isEmpty()) out.append("地址：").append(addr).append("\n");
        return out.toString().trim();
    }

    /**
     * 取当前设备定位（有位置权限时）：先看各 provider 的 last known，没有近 30 秒的就当场等一次实时定位（最多 8 秒）。
     * 没权限 / 拿不到 → 返回 null。get_location 和 get_weather 共用（【2026-12-26】从 location 里抽出来）。
     */
    private static Location deviceFix(Context ctx) {
        boolean fine = ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        if (!fine && !coarse) return null;
        Location best = null;
        LocationManager lm = null;
        try {
            lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        } catch (Exception ignored) {
        }
        if (lm != null) {
            List<String> providers = null;
            try {
                providers = lm.getProviders(true);
            } catch (Exception ignored) {
            }
            if (providers != null) {
                for (String p : providers) {
                    Location loc = null;
                    try {
                        loc = lm.getLastKnownLocation(p);
                    } catch (Exception ignored) {
                        // 没权限的 provider 会抛 SecurityException，跳过
                    }
                    if (loc == null) continue;
                    if (best == null) {
                        best = loc;
                    } else {
                        long ageA = System.currentTimeMillis() - loc.getTime();
                        long ageB = System.currentTimeMillis() - best.getTime();
                        if (ageA < 120_000 && ageB < 120_000) {
                            if (loc.getAccuracy() < best.getAccuracy()) best = loc;
                        } else if (ageA < ageB) {
                            best = loc;
                        }
                    }
                }
            }
            boolean fresh = best != null && (System.currentTimeMillis() - best.getTime()) < 30_000;
            if (!fresh) {
                // 没有近 30 秒内的定位：当场等一次实时定位（最多 8 秒）
                String provider = null;
                try {
                    if (fine && lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                        provider = LocationManager.GPS_PROVIDER;
                    } else if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                        provider = LocationManager.NETWORK_PROVIDER;
                    }
                } catch (Exception ignored) {
                }
                if (provider != null) {
                    Location got = waitForFix(lm, provider, fine);
                    if (got != null) best = got;
                }
            }
        }
        return best;
    }

    /** 经纬度反查地址名（Geocoder；失败/没结果返回空串，不抛）。 */
    private static String addressName(Context ctx, double lat, double lon) {
        try {
            Geocoder gc = new Geocoder(ctx, Locale.CHINA);
            List<Address> addrs = gc.getFromLocation(lat, lon, 1);
            if (addrs == null || addrs.isEmpty()) return "";
            Address a = addrs.get(0);
            StringBuilder sb = new StringBuilder();
            if (a.getCountryName() != null) sb.append(a.getCountryName());
            if (a.getAdminArea() != null) sb.append(a.getAdminArea());
            if (a.getLocality() != null) sb.append(a.getLocality());
            if (a.getSubLocality() != null) sb.append(a.getSubLocality());
            if (a.getThoroughfare() != null) sb.append(a.getThoroughfare());
            if (a.getFeatureName() != null && !a.getFeatureName().equals(a.getThoroughfare())) {
                sb.append(a.getFeatureName());
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /** 等一次实时定位，最多 8 秒；等不到返回 null。 */
    private static Location waitForFix(LocationManager lm, String provider, boolean fine) {
        final Location[] holder = new Location[1];
        final CountDownLatch latch = new CountDownLatch(1);
        LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location loc) {
                if (loc != null) {
                    holder[0] = loc;
                    latch.countDown();
                }
            }

            @Override
            public void onStatusChanged(String p, int s, Bundle b) {
            }

            @Override
            public void onProviderEnabled(String p) {
            }

            @Override
            public void onProviderDisabled(String p) {
            }
        };
        try {
            lm.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper());
            latch.await(8, TimeUnit.SECONDS);
        } catch (SecurityException e) {
            return null;
        } catch (Exception ignored) {
        } finally {
            try {
                lm.removeUpdates(listener);
            } catch (Exception ignored) {
            }
        }
        return holder[0];
    }

    /* ─────────────────────── 公网 IP 粗略定位（兜底） ─────────────────────── */

    private static String ipLocation() {
        try {
            String body = httpText("http://ip-api.com/json/?lang=zh-CN");
            if (body == null) return "（IP 定位服务也连不上）";
            JSONObject d = new JSONObject(body);
            if (!"success".equals(d.optString("status"))) {
                return "（IP 定位也失败：" + d.optString("message") + "）";
            }
            StringBuilder sb = new StringBuilder();
            sb.append(d.optString("country")).append(" ").append(d.optString("regionName")).append(" ")
                    .append(d.optString("city")).append(" ").append(d.optString("district")).append("\n");
            sb.append("纬度 ").append(String.format(Locale.ROOT, "%.4f", d.optDouble("lat")))
                    .append("，经度 ").append(String.format(Locale.ROOT, "%.4f", d.optDouble("lon")))
                    .append("，运营商 ").append(d.optString("isp")).append("\n");
            sb.append("这是按公网 IP 推的城市级位置（误差几十公里），不是 GPS；要精确位置请让主人开启系统定位并给位置权限。");
            return sb.toString();
        } catch (Exception e) {
            return "（IP 定位也失败：" + (e.getMessage() == null ? e.toString() : e.getMessage()) + "）";
        }
    }

    /* ─────────────────────── HTTP 小工具 ─────────────────────── */

    private static String httpText(String urlStr) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(10_000);
        conn.setReadTimeout(15_000);
        // 【2026-12-26】不能冒充浏览器 UA：原来写 Mozilla/5.0 (XiaoyuAgent Mobile)，
        // 实测 wttr.in 会当浏览器返回整页 HTML（剥标签只剩经纬度和温度、没有地名），
        // ip-api 也会空回/连不上。非浏览器 UA 两边才稳定回纯文本。
        conn.setRequestProperty("User-Agent", "XiaoyuAgent/1.0");
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new Exception("HTTP " + code);
            }
            try (InputStream in = conn.getInputStream();
                 ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                return new String(out.toByteArray(), "UTF-8");
            }
        } finally {
            conn.disconnect();
        }
    }
}
