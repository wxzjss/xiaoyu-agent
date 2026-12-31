# -*- coding: utf-8 -*-
"""
#834 哨兵：手机版子 Agent 分批真跑全 + 超时真取消（承 #831 P1-4）。

真跑部分（javac 真编译真 SubAgentTool.java + 真 SubSteps.java，在系统临时目录配最小桩）：
  ① 分批：输入 5 个任务（含同名不同任务），MAX_PARALLEL=3 —— 两批严格先后执行
     （前 3 个全部结束后第 2 批 2 个才开始）、执行总次数=5、并发峰值<=3、结果顺序=输入顺序、
     子卡 cardKey 5 张全局唯一互不覆盖、全部落 done；
  ② 超时真取消：1 个快任务 + 1 个无限循环挂起任务（子循环忽略 thread interrupt，只靠
     ToolLoop 真口径 cancel.cancelled() 停轮）跑 runJobs(jobs, 250ms) —— 断言超时 job
     cancelled=true、timedOut=true、独享 ToolLoop.disconnect 被调、runJobs 返回后模拟轮数
     不再增长（不再烧 token）、子卡落 failed（非 done）、快任务兄弟不受误伤（done + 正常结果）；
  ③ 边界：0 任务明确失败、超 MAX_TASKS_PER_CALL(24) 明确报错且 0 执行（不静默截断）、
     空 task 项如实标未执行不混进已完成。
注入红绿（默认全流程自带）：
  把临时副本里的分批循环上限改成 Math.min(jobs.size(), MAX_PARALLEL)（只跑第一批），
  全程只改系统临时目录副本 —— 探针必须 EXIT!=0（红）；核对工作区源文件 sha256 不变后再跑绿 EXIT0。
覆盖边界如实说明：Android 真机网络 socket/ToolLoop.readStream 由 Gradle assembleDebug 编译兜底，
本探针用桩 ToolLoop 忠实模拟「检查 CancelCheck + disconnect 断流 + 忽略 interrupt 的阻塞读」契约。
"""
import hashlib
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent  # mobile/
APP = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile"
SUBAGENT = APP / "net/SubAgentTool.java"
SUBSTEPS = APP / "net/SubSteps.java"
TOOLLOOP = APP / "net/ToolLoop.java"


def write(rel, content, base):
    p = Path(base) / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content, encoding="utf-8")
    return p


ORG_JSON = r"""
package org.json;
import java.util.*;
public class JSONObject {
    public static final Object NULL = new Object();
    private final Map<String, Object> m = new LinkedHashMap<>();
    public JSONObject put(String k, Object v) { m.put(k, v); return this; }
    public Object opt(String k) { return m.get(k); }
    public String optString(String k, String def) {
        Object v = m.get(k);
        return (v instanceof String) ? (String) v : def;
    }
    public JSONArray optJSONArray(String k) { return (JSONArray) m.get(k); }
    public JSONObject optJSONObject(String k) { return (JSONObject) m.get(k); }
}
"""

ORG_JSON_ARRAY = r"""
package org.json;
import java.util.*;
public class JSONArray {
    private final List<Object> l = new ArrayList<>();
    public JSONArray put(Object v) { l.add(v); return this; }
    public int length() { return l.size(); }
    public JSONObject optJSONObject(int i) {
        Object v = (i >= 0 && i < l.size()) ? l.get(i) : null;
        return (v instanceof JSONObject) ? (JSONObject) v : null;
    }
}
"""

TOOL_REGISTRY_STUB = r"""
package com.xiaoyu.agent.mobile.net;
import org.json.JSONObject;
public final class ToolRegistry {
    public static abstract class Tool {
        public abstract String name();
        public abstract JSONObject definition();
        public abstract String run(JSONObject args);
    }
    public ToolRegistry without(String name) { return new ToolRegistry(); }
    public static JSONObject define(String n, String d, JSONObject p, String... r) { return new JSONObject(); }
    public static JSONObject str(String d) { return new JSONObject(); }
    public static JSONObject arr(String d, JSONObject items) { return new JSONObject(); }
    public static JSONObject obj(String d, JSONObject p, String... r) { return new JSONObject(); }
    public static JSONObject props(Object... kv) { return new JSONObject(); }
}
"""

API_PROTOCOL_STUB = r"""
package com.xiaoyu.agent.mobile.net;
public final class ApiProtocol {
    public static String norm(String v) { return v == null ? "chat" : v; }
    public static String normFallback(String v) { return v == null ? "" : v; }
}
"""

CONTEXT_METER_STUB = r"""
package com.xiaoyu.agent.mobile;
import org.json.JSONArray;
public final class ContextMeter {
    public static void setLiveBattery(int[] b) {}
    public static int windowOf(String m) { return 0; }
    public static boolean windowKnown(String m) { return false; }
    public static int estimateTokens(JSONArray a) { return 0; }
    public static String thousands(long n) { return String.valueOf(n); }
    public static String batterySeg(int p, int k) { return ""; }
}
"""

# 桩 ToolLoop：实现 SubAgentTool 用到的全部口，并用「检查 CancelCheck 才停轮」模拟真 ToolLoop 契约。
# 故意忽略 Thread.interrupt()（模拟阻塞 HTTP socket 不被 interrupt 唤醒），证明取消靠的是 cancel 标志+disconnect。
TOOL_LOOP_STUB = r"""
package com.xiaoyu.agent.mobile.net;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONObject;

public class ToolLoop {
    /* 【2027-01-01 同步】真 ToolLoop 新增的工作线程栈常量（stub 与真实现保持同形） */
    public static final long WORK_STACK_BYTES = 32L * 1024L * 1024L;
    public static final int MAX_ROUNDS = 0;
    public interface CancelCheck { boolean cancelled(); }
    public interface Progress { void onText(String s); }
    public interface Thinking { void onThought(String s); }
    public interface Listener {
        void onTool(String name, String summary);
        void onToolResult(String name, String result);
        void onToolDetail(String name, String summary, String args, String result);
        void onRoundDone(int round);
        void onRoundStart(int round);
        void onSendFile(String path);
    }
    public static final class CancelledException extends Exception {
        public CancelledException() { super("请求已取消"); }
    }

    /* ── 测试遥测口 ── */
    public static final List<String> events = Collections.synchronizedList(new ArrayList<String>());
    public static final AtomicInteger started = new AtomicInteger(0);
    public static final AtomicInteger active = new AtomicInteger(0);
    public static final AtomicInteger maxActive = new AtomicInteger(0);
    public static final AtomicInteger rounds = new AtomicInteger(0);
    public static final AtomicInteger totalDisconnects = new AtomicInteger(0);
    public static volatile long fastSleepMs = 120L;

    public static void resetTelemetry() {
        events.clear(); started.set(0); active.set(0); maxActive.set(0); rounds.set(0); totalDisconnects.set(0);
    }

    private final JSONArray messages;
    private final CancelCheck cancel;
    public volatile int disconnectCount = 0;

    public ToolLoop(String url, String key, JSONArray messages, boolean enableTools,
                    CancelCheck cancel, Progress progress, Thinking thinking, Listener listener,
                    ToolRegistry registry, JSONObject extraBody) {
        this.messages = messages;
        this.cancel = cancel;
    }
    public ToolLoop model(String v) { return this; }
    public ToolLoop protocol(String v) { return this; }
    public ToolLoop fallbackProtocol(String v) { return this; }
    public ToolLoop modelId(String v) { return this; }
    public void disconnect() {
        disconnectCount++;
        totalDisconnects.incrementAndGet();
    }

    private String task() {
        return messages.optJSONObject(1).optString("content", "");
    }

    public String run() throws Exception {
        String t = task();
        int n = active.incrementAndGet();
        while (true) {
            int m = maxActive.get();
            if (n <= m || maxActive.compareAndSet(m, n)) break;
        }
        started.incrementAndGet();
        events.add("S:" + t);
        try {
            if (t.startsWith("hang")) {
                /* 无限模拟多轮子循环：只认 cancel.cancelled()，忽略 interrupt */
                while (!cancel.cancelled()) {
                    rounds.incrementAndGet();
                    try { Thread.sleep(15L); } catch (InterruptedException ignored) {}
                }
                throw new CancelledException();
            }
            long end = System.currentTimeMillis() + fastSleepMs;
            while (System.currentTimeMillis() < end) {
                if (cancel.cancelled()) throw new CancelledException();
                try { Thread.sleep(10L); } catch (InterruptedException ignored) {}
            }
            return "OUT(" + t + ")";
        } finally {
            active.decrementAndGet();
            events.add("E:" + t);
        }
    }
}
"""

TEST_JAVA = r"""
package com.xiaoyu.agent.mobile.net;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

public class Test834 {
    static int bad = 0;
    static int passed = 0;

    static void ck(String name, boolean cond, String detail) {
        if (cond) { passed++; System.out.println("T " + name); }
        else { bad++; System.out.println("F " + name + " :: " + detail); }
    }

    static final class RecListener implements SubAgentTool.SubListener {
        final List<String> startKeys = java.util.Collections.synchronizedList(new ArrayList<String>());
        final List<String> doneKeys = java.util.Collections.synchronizedList(new ArrayList<String>());
        final java.util.Map<String, SubSteps> books = new java.util.concurrent.ConcurrentHashMap<>();
        public void onSubStart(String key, SubSteps book) { startKeys.add(key); books.put(key, book); }
        public void onSubStep(String key, SubSteps book) {}
        public void onSubDone(String key, SubSteps book) { doneKeys.add(key); books.put(key, book); }
    }

    static SubAgentTool newTool(RecListener l) {
        SubAgentTool t = new SubAgentTool("http://stub", "k", "", null, null);
        return l == null ? t : t.subListener(l);
    }

    static JSONObject taskObj(String name, String task) {
        return new JSONObject().put("name", name).put("task", task);
    }

    public static void main(String[] args) throws Exception {
        // ① 5 任务两批真跑（同名 name 验证 cardKey 跨批唯一）+ 顺序保持 + 并发上限 3
        ToolLoop.resetTelemetry();
        RecListener l1 = new RecListener();
        SubAgentTool tool1 = newTool(l1);
        JSONArray arr = new JSONArray();
        for (int i = 0; i < 5; i++) arr.put(taskObj("同名", "task-" + i));
        String out1 = tool1.asTool().run(new JSONObject().put("tasks", arr));

        ck("batch-all-5-executed", ToolLoop.started.get() == 5,
                "started=" + ToolLoop.started.get() + " out=" + out1);
        boolean allResults = true;
        int prevPos = -1;
        boolean orderOk = true;
        for (int i = 0; i < 5; i++) {
            int pos = out1.indexOf("OUT(task-" + i + ")");
            if (pos < 0 || out1.indexOf("OUT(task-" + i + ")", pos + 1) >= 0) allResults = false;
            if (pos <= prevPos) orderOk = false;
            prevPos = pos;
        }
        ck("batch-no-drop-no-dup", allResults, out1);
        ck("batch-result-input-order", orderOk, out1);
        ck("batch-max-parallel-3", ToolLoop.maxActive.get() <= 3 && ToolLoop.maxActive.get() >= 2,
                "maxActive=" + ToolLoop.maxActive.get());

        // 第一批 E 事件全部早于第二批 S 事件（严格一批 join 完再开下一批）
        List<String> ev = new ArrayList<>(ToolLoop.events);
        int lastBatch1End = -1, firstBatch2Start = -1;
        for (int i = 0; i < ev.size(); i++) {
            String e = ev.get(i);
            if (e.matches("E:task-[0-2]")) lastBatch1End = Math.max(lastBatch1End, i);
            if (e.matches("S:task-[34]") && firstBatch2Start < 0) firstBatch2Start = i;
        }
        ck("two-batches-sequential", lastBatch1End >= 0 && firstBatch2Start > lastBatch1End,
                "events=" + ev);
        Set<String> uniqStart = new HashSet<>(l1.startKeys);
        Set<String> uniqDone = new HashSet<>(l1.doneKeys);
        ck("card-keys-globally-unique", l1.startKeys.size() == 5 && uniqStart.size() == 5
                && l1.doneKeys.size() == 5 && uniqDone.size() == 5 && uniqDone.equals(uniqStart),
                "starts=" + l1.startKeys + " dones=" + l1.doneKeys);
        boolean allDoneCards = l1.books.size() == 5;
        for (SubSteps b : l1.books.values()) if (!SubSteps.ST_DONE.equals(b.status())) allDoneCards = false;
        ck("batch-cards-all-done", allDoneCards, "cards=" + l1.books.size());

        // ② 超时真取消：1 快任务 + 1 挂起任务（只认 cancel.cancelled()，忽略 interrupt）
        ToolLoop.resetTelemetry();
        RecListener l2 = new RecListener();
        SubAgentTool tool2 = newTool(l2);
        List<SubAgentTool.Job> jobs = new ArrayList<>();
        SubAgentTool.Job fast = new SubAgentTool.Job("快鱼", "fast-ok");
        fast.index = 0;
        SubAgentTool.Job hang = new SubAgentTool.Job("挂起鱼", "hang-forever");
        hang.index = 1;
        jobs.add(fast);
        jobs.add(hang);
        String out2 = tool2.runJobs(jobs, 250L);

        ck("timeout-cancel-flag-set", hang.cancelled.get() && hang.timedOut,
                "cancelled=" + hang.cancelled.get() + " timedOut=" + hang.timedOut);
        ck("timeout-disconnect-called-on-own-loop", hang.loop != null && hang.loop.disconnectCount > 0
                && ToolLoop.totalDisconnects.get() > 0, "disconnects=" + ToolLoop.totalDisconnects.get());
        int roundsAtReturn = ToolLoop.rounds.get();
        Thread.sleep(160L);
        ck("timeout-loop-stops-no-more-rounds", ToolLoop.rounds.get() == roundsAtReturn,
                "atReturn=" + roundsAtReturn + " after=" + ToolLoop.rounds.get());
        ck("timeout-output-honest", out2.contains("超时取消") && !out2.contains("OUT(hang-forever)"), out2);
        ck("timeout-sibling-unaffected", !fast.cancelled.get() && !fast.timedOut
                && ("OUT(fast-ok)").equals(fast.result) && out2.contains("OUT(fast-ok)"),
                "fast.err=" + fast.error + " fast.cancelled=" + fast.cancelled.get() + " out=" + out2);
        boolean hangCardFailed = false, fastCardDone = false;
        for (SubSteps b : l2.books.values()) {
            if ("挂起鱼".equals(b.name()) && SubSteps.ST_FAILED.equals(b.status())) hangCardFailed = true;
            if ("快鱼".equals(b.name()) && SubSteps.ST_DONE.equals(b.status())) fastCardDone = true;
        }
        ck("timeout-card-failed-not-done", hangCardFailed && fastCardDone, "books=" + l2.books.size());
        ck("timeout-onSubDone-once-each", l2.doneKeys.size() == 2 && new HashSet<>(l2.doneKeys).size() == 2,
                "doneKeys=" + l2.doneKeys);

        // ③ 边界：0、超安全上限 24（明确报错 0 执行）、空 task 如实标未执行
        ToolLoop.resetTelemetry();
        String empty = newTool(null).asTool().run(new JSONObject().put("tasks", new JSONArray()));
        ck("edge-empty-tasks-clear-fail", empty.startsWith("失败：没有给任务") && ToolLoop.started.get() == 0, empty);

        JSONArray tooMany = new JSONArray();
        for (int i = 0; i < SubAgentTool.MAX_TASKS_PER_CALL + 1; i++) tooMany.put(taskObj("n" + i, "t" + i));
        ToolLoop.fastSleepMs = 5L;
        String over = newTool(null).asTool().run(new JSONObject().put("tasks", tooMany));
        ck("edge-over-cap-explicit-no-truncation", over.contains("最多派 24") && over.contains("25")
                && over.contains("一个都没跑") && ToolLoop.started.get() == 0, "out=" + over);

        JSONArray mixed = new JSONArray();
        for (int i = 0; i < 4; i++) mixed.put(taskObj("n" + i, "valid-" + i));
        mixed.put(taskObj("空", "   "));
        RecListener l3 = new RecListener();
        ToolLoop.resetTelemetry();
        ToolLoop.fastSleepMs = 20L;
        String mixedOut = newTool(l3).asTool().run(new JSONObject().put("tasks", mixed));
        boolean validAll4 = true;
        for (int i = 0; i < 4; i++) if (!mixedOut.contains("OUT(valid-" + i + ")")) validAll4 = false;
        ck("edge-invalid-item-explicit-valid-run", validAll4 && mixedOut.contains("task 为空，未执行")
                && ToolLoop.started.get() == 4, "started=" + ToolLoop.started.get() + " out=" + mixedOut);

        System.out.println("SUMMARY java passed=" + passed + " bad=" + bad);
        System.exit(bad == 0 ? 0 : 1);
    }
}
"""


def sha256(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def compile_and_run(inject_first_batch=False):
    tmp = tempfile.mkdtemp(prefix="xy834_")
    try:
        sub_src = SUBAGENT.read_text(encoding="utf-8")
        if inject_first_batch:
            old = "for (int from = 0; from < jobs.size(); from += MAX_PARALLEL)"
            new = "for (int from = 0; from < Math.min(jobs.size(), MAX_PARALLEL); from += MAX_PARALLEL)"
            if old not in sub_src:
                return 99, "注入锚未找到（分批循环写法已变，请同步探针）"
            sub_src = sub_src.replace(old, new, 1)

        base = Path(tmp)
        src_dir = base / "src"
        out_dir = base / "classes"
        out_dir.mkdir(parents=True, exist_ok=True)
        sources = [
            write("org/json/JSONObject.java", ORG_JSON, src_dir),
            write("org/json/JSONArray.java", ORG_JSON_ARRAY, src_dir),
            write("com/xiaoyu/agent/mobile/net/ToolRegistry.java", TOOL_REGISTRY_STUB, src_dir),
            write("com/xiaoyu/agent/mobile/net/ApiProtocol.java", API_PROTOCOL_STUB, src_dir),
            write("com/xiaoyu/agent/mobile/ContextMeter.java", CONTEXT_METER_STUB, src_dir),
            write("com/xiaoyu/agent/mobile/net/ToolLoop.java", TOOL_LOOP_STUB, src_dir),
            write("com/xiaoyu/agent/mobile/net/SubAgentTool.java", sub_src, src_dir),
            write("com/xiaoyu/agent/mobile/net/SubSteps.java", SUBSTEPS.read_text(encoding="utf-8"), src_dir),
            write("com/xiaoyu/agent/mobile/net/Test834.java", TEST_JAVA, src_dir),
        ]
        javac = shutil.which("javac") or "javac"
        r = subprocess.run([javac, "-encoding", "UTF-8", "-J-Dfile.encoding=UTF-8",
                            "-J-Duser.language=en", "-d", str(out_dir)] + [str(p) for p in sources],
                           capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=90)
        if r.returncode != 0:
            return 90, "javac 失败 rc=%s\n%s" % (r.returncode, (r.stderr or "")[-2000:])
        java = shutil.which("java") or "java"
        r2 = subprocess.run([java, "-Dfile.encoding=UTF-8", "-cp", str(out_dir), "com.xiaoyu.agent.mobile.net.Test834"],
                            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)
        return r2.returncode, (r2.stdout or "") + (r2.stderr or "")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def static_checks():
    sub = SUBAGENT.read_text(encoding="utf-8")
    loop = TOOLLOOP.read_text(encoding="utf-8")
    checks = [
        ("静态：外层按 MAX_PARALLEL 分批循环", "for (int from = 0; from < jobs.size(); from += MAX_PARALLEL)" in sub),
        ("静态：取消回调接入 job.cancelled 与 deadline", "job.cancelled.get() || System.currentTimeMillis() > deadline" in sub),
        ("静态：超时调 ToolLoop.disconnect 真断流", "l.disconnect()" in sub and "job.cancelled.set(true)" in sub),
        ("静态：超时卡落 fail 且 doneNotified 原子防重", "job.book.fail()" in sub and "job.doneNotified.compareAndSet" in sub),
        ("静态：cardKey 用全局 job.index 跨批唯一", "job.index" in sub and '"call-" + token + "-" + job.index' in sub),
        ("静态：ToolLoop 已有 CancelCheck 与 disconnect（无需改 ToolLoop）",
         "public interface CancelCheck" in loop and "public void disconnect()" in loop
         and "private volatile HttpURLConnection connection" in loop),
    ]
    bad = 0
    for name, ok in checks:
        print(("  PASS  " if ok else "  FAIL  ") + name)
        if not ok:
            bad += 1
    return bad


def run_once(label, inject=False):
    print("== 跑 Java 真编译执行探针（%s）==" % label)
    rc, out = compile_and_run(inject)
    lines = [l for l in out.splitlines() if l.startswith(("T ", "F "))]
    for l in lines:
        print(("  PASS  java: " + l[2:]) if l.startswith("T ") else ("  FAIL  java: " + l[2:]))
    summary = [l for l in out.splitlines() if l.startswith("SUMMARY")]
    if summary:
        print("  " + summary[-1])
    elif rc != 0:
        print(out[-1500:])
    return rc, lines


def main():
    before_hash = sha256(SUBAGENT)
    # 1) 未注入绿跑
    rc_green1, lines_green1 = run_once("未注入·绿", False)
    static_bad = static_checks()
    green_pass_cnt = sum(1 for l in lines_green1 if l.startswith("T "))
    green_fail_cnt = sum(1 for l in lines_green1 if l.startswith("F "))

    # 2) 临时副本注入「只跑第一批」→ 必须红（EXIT!=0），源文件 sha256 核对不变
    rc_inj, lines_inj = run_once("故障注入：只跑第一批·应红", True)
    after_hash = sha256(SUBAGENT)
    hash_same = (before_hash == after_hash)
    inj_failed_java = [l for l in lines_inj if l.startswith("F ")]
    inj_red = (rc_inj != 0 and len(inj_failed_java) > 0)

    print("\n== 注入红→绿核对 ==")
    print(("  PASS  " if inj_red else "  FAIL  ")
          + "注入后探针红 rc=%d（失败 Java 断言 %d 条）" % (rc_inj, len(inj_failed_java)))
    print(("  PASS  " if hash_same else "  FAIL  ") + "源文件 sha256 未变 " + before_hash[:16] + "…")
    # 3) 注入核对完再跑一次真绿 EXIT0
    rc_green2, lines_green2 = run_once("注入核对后再跑·绿", False)
    green2_pass = sum(1 for l in lines_green2 if l.startswith("T "))
    green2_fail = sum(1 for l in lines_green2 if l.startswith("F "))

    # 精确汇总：Python 静态 6 项 + 两轮绿 Java 断言 + 注入核验 2 项；注入轮的红不计入「通过」
    static_pass = 6 - static_bad
    total_pass = static_pass + green_pass_cnt + green2_pass + 2
    total_fail = static_bad + green_fail_cnt + green2_fail + (0 if inj_red else 1) + (0 if hash_same else 1)
    print("\ncheck_ui834: %d 过 / %d 挂（含两轮绿跑 + 注入红核验 + 静态接线）" % (total_pass, total_fail))
    sys.exit(1 if total_fail else 0)


if __name__ == "__main__":
    main()
