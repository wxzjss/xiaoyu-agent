# -*- coding: utf-8 -*-
"""
#815 哨兵：手机版子 Agent 柜子与三类可见（承 #811 V6）。

真跑部分（纯 Java 编译 + 真实回调语义）：
  - javac 编译 SubSteps.java（纯 Java 零 android 依赖）+ 临时 Test815，
    按 ToolLoop 的 Progress（累积全文）/ Thinking（增量）/ Listener（工具步）
    三路语义真喂回调，断言：
      ① 三类步进都进卡台账（text 合并一步、think 合并一步、toolstep 一步含参数结果）；
      ② 思考为空（完全不喂）时 hasThink=false 且无假 think 步；
      ③ 正文增量切分正确（基线防重复交付、换轮清基线不串话）；
      ④ 封顶：text 新步被关、toolstep 保底名额、绝对上限钳住；
      ⑤ 工具步 onToolStart 占位 + onToolResult 补结果只计一次 toolCalls。
静态部分（接线断言）：
  - SubAgentTool：subListener 非空才建卡、三路回调接到 book（不再全 null）、
    工具面去掉 spawn_agents 自己（隔离不破）、未挂回调走老路；
  - ToolLoop：progress null 守卫两处（非流式整包/流式交付）；
  - LocalChatActivity：liveTurn 非空才挂子卡回调、partsJson 存 subs、
    renderPartsMessage 重放 subs、tickTurn syncSubCards、
    组装请求剥 parts（subs 不进模型历史）、无思考文案「本轮无思考内容」、
    标题口径（名/状态/轮数/工具数）。
注入验证（双向）：把 SubSteps.onTextCumulative 短路成空转 -> 本探针真跑断言必红；
还原 -> 必绿。用法：python check_ui815.py [--inject-short-text]
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent  # mobile/
APP = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile"
SUBSTEPS = APP / "net/SubSteps.java"
SUBAGENT = APP / "net/SubAgentTool.java"
TOOLLOOP = APP / "net/ToolLoop.java"
CHAT = APP / "LocalChatActivity.java"

INJECT = "--inject-short-text" in sys.argv

passed = 0
failed = 0


def ok(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print("  PASS  " + name)
    else:
        failed += 1
        print("  FAIL  " + name + ("  :: " + detail if detail else ""))


def read(p):
    try:
        return p.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return ""


TEST_JAVA = r"""
import com.xiaoyu.agent.mobile.net.SubSteps;
import com.xiaoyu.agent.mobile.net.SubSteps.Step;
import java.util.List;

public class Test815 {
    static int bad = 0;
    static void ck(String n, boolean c) {
        System.out.println((c ? "T " : "F ") + n);
        if (!c) bad++;
    }
    public static void main(String[] a) {
        // ① 三类回调语义（ToolLoop 真口径：Progress 累积全文、Thinking 增量、Listener 工具步）
        SubSteps b = new SubSteps("小抄鱼");
        b.onRoundStart(0);
        b.onTextCumulative("第一句");
        b.onTextCumulative("第一句第二句");
        b.onThinkDelta("想想");
        b.onThinkDelta(" taxonomy");
        b.onToolStart("read_file", "\u8bfb\uff1afile.txt");
        b.onToolResult("read_file", "\u8bfb\uff1afile.txt", "{\"path\":\"file.txt\"}", "读到了");
        b.onRoundDone(0);
        b.onRoundStart(1);
        b.onTextCumulative("新一轮的话");
        b.finish(SubSteps.ST_DONE);
        List<Step> s = b.snapshot();
        ck("text-steps-merged", b.countKind(SubSteps.KIND_TEXT) == 2
                && s.get(0).text.equals("第一句第二句"));
        ck("think-merged-one-step", b.countKind(SubSteps.KIND_THINK) == 1
                && s.get(1).text.equals("想想 taxonomy"));
        ck("toolstep-one-with-args-result", b.countKind(SubSteps.KIND_TOOL) == 1
                && s.get(2).name.equals("read_file")
                && s.get(2).args.contains("file.txt")
                && s.get(2).result.equals("读到了"));
        ck("rounds-and-tools-counted", b.rounds() == 2 && b.toolCalls() == 1);
        ck("round2-text-not-duplicated", s.get(3).kind.equals(SubSteps.KIND_TEXT)
                && s.get(3).text.equals("新一轮的话"));
        ck("has-think-true", b.hasThink());
        ck("has-text-true", b.hasText());

        // ② 思考为空：绝不合成假步
        SubSteps c = new SubSteps("静默鱼");
        c.onRoundStart(0);
        c.onTextCumulative("只有正文");
        c.onThinkDelta("");
        c.onThinkDelta(null);
        c.onThinkDelta("   ");
        c.finish(SubSteps.ST_DONE);
        ck("empty-think-no-fake-step", !c.hasThink() && c.countKind(SubSteps.KIND_THINK) == 0);
        ck("empty-think-read-need-nothing", "done".equals(c.status()));

        // ③ 空白正文不产生步（基线碎片防刷屏）
        SubSteps d = new SubSteps("空白鱼");
        d.onTextCumulative("");
        d.onTextCumulative("   ");
        d.onTextCumulative("真字");
        ck("blank-text-no-empty-step", d.countKind(SubSteps.KIND_TEXT) == 1
                && d.snapshot().get(0).text.equals("真字"));

        // ④ 封顶：text 保底、toolstep 名额、硬顶钳住
        SubSteps e = new SubSteps("刷屏鱼");
        for (int i = 0; i < SubSteps.MAX_STEPS + 50; i++) {
            e.onThinkDelta("x" + i + " "); // think 每步都新起（中间无 text/tool 分隔，合并则 1 步，故用 tool 交错）
            e.onToolResult("t" + i, "s" + i, "{}", "r" + i);
        }
        int tools = e.countKind(SubSteps.KIND_TOOL);
        ck("cap-hard-limit", e.stepCount() <= SubSteps.MAX_STEPS + SubSteps.TOOL_RESERVE);
        /* 交错喂 550 轮 think+tool：封顶前 think/tool 各半（约 250 think + 250 tool）
         * 就撞 500 上限，之后 think 不再新起、tool 保底名额续进（+100），
         * 所以工具步约 350（不是 500）——断言钉住「封顶后 toolstep 仍在进、总量钳住」 */
        ck("cap-tools-kept", tools >= 300 && tools <= 400);
        ck("cap-flagged", e.capped());

        // ⑤ 工具步占位补结果只计一次
        SubSteps f = new SubSteps("计数鱼");
        f.onToolStart("write_file", "写：a.txt");
        ck("tool-start-pending-step", f.countKind(SubSteps.KIND_TOOL) == 1
                && (f.snapshot().get(0).result == null || f.snapshot().get(0).result.isEmpty()));
        f.onToolResult("write_file", "写：a.txt", "{\"path\":\"a.txt\"}", "写好了");
        ck("tool-result-fills-same-step-once", f.countKind(SubSteps.KIND_TOOL) == 1
                && f.toolCalls() == 1
                && f.snapshot().get(0).result.equals("写好了")
                && f.snapshot().get(0).args.contains("a.txt"));

        // ⑥ skipped 卡无步但状态对
        SubSteps g = new SubSteps("满批鱼");
        g.markSkipped();
        ck("skipped-status", SubSteps.ST_SKIPPED.equals(g.status()) && g.stepCount() == 0);

        System.out.println("BAD=" + bad);
        System.exit(bad == 0 ? 0 : 1);
    }
}
"""


def run_java_probe():
    tmp = tempfile.mkdtemp(prefix="xy815_")
    try:
        # 复制 SubSteps 源码（保持包路径），注入短路时改副本不碰源文件
        src = read(SUBSTEPS)
        if INJECT:
            # 故障注入：正文回调短路（模拟接线断了），探针必须红
            src = src.replace(
                "public synchronized void onTextCumulative(CharSequence cumulative) {",
                "public synchronized void onTextCumulative(CharSequence cumulative) { if (true) return; /*INJECT815*/",
                1,
            )
        pkg = Path(tmp) / "com/xiaoyu/agent/mobile/net"
        pkg.mkdir(parents=True)
        (pkg / "SubSteps.java").write_text(src, encoding="utf-8")
        (Path(tmp) / "Test815.java").write_text(TEST_JAVA, encoding="utf-8")
        javac = shutil.which("javac") or "javac"
        r = subprocess.run([javac, "-encoding", "UTF-8", "-d", tmp,
                            str(pkg / "SubSteps.java"), str(Path(tmp) / "Test815.java")],
                           capture_output=True, text=True)
        if r.returncode != 0:
            ok("javac 编译 SubSteps+Test815", False, r.stderr[-800:])
            return
        ok("javac 编译 SubSteps+Test815", True)
        java = shutil.which("java") or "java"
        r2 = subprocess.run([java, "-cp", tmp, "Test815"], capture_output=True, text=True)
        lines = [l for l in (r2.stdout or "").splitlines() if l.startswith(("T ", "F "))]
        for l in lines:
            ok("java: " + l[2:], l.startswith("T "))
        ok("java 探针退出码 0", r2.returncode == 0,
           "rc=%s out=%s" % (r2.returncode, (r2.stdout or "")[-400:]))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def static_checks():
    sub = read(SUBAGENT)
    loop = read(TOOLLOOP)
    chat = read(CHAT)
    steps = read(SUBSTEPS)

    ok("SubSteps 三 kind 与桌面同名",
       'KIND_TEXT = "text"' in steps and 'KIND_THINK = "think"' in steps
       and 'KIND_TOOL = "toolstep"' in steps)
    ok("SubSteps 封顶常量与理由注释在",
       "MAX_STEPS = 500" in steps and "TOOL_RESERVE = 100" in steps)

    ok("SubAgentTool 有 SubListener 接口（回调口）",
       "interface SubListener" in sub and "onSubStart" in sub and "onSubStep" in sub and "onSubDone" in sub)
    ok("SubAgentTool 三路回调接到 book（progress/thinking/listener 非 null 分支）",
       "subProgress" in sub and "subThinking" in sub and "subListenerForLoop" in sub
       and "book.onTextCumulative" in sub and "book.onThinkDelta" in sub
       and "book.onToolResult" in sub)
    ok("SubAgentTool 未挂回调走老路（book==null 三路传 null）",
       "job.book : null" in sub or ("book == null ? null" in sub))
    ok("SubAgentTool 隔离不破：子路工具面去掉 spawn_agents 自己",
       'registry.without("spawn_agents")' in sub)
    ok("SubAgentTool 卡状态落定（done/failed/skipped）",
       "ST_DONE" in sub and "book.fail()" in sub and "markSkipped()" in sub)
    ok("SubAgentTool 头注点明思考卡点（不拿回填冒充）",
       "reasoning_content" in sub and "冒充" in sub)

    ok("ToolLoop progress null 守卫：非流式整包",
       "progress != null" in loop and "progress.onText(text)" in loop)
    ok("ToolLoop progress null 守卫：流式交付",
       "if (progress != null) progress.onText(content)" in loop)

    ok("LocalChatActivity liveTurn 非空才挂子卡回调",
       "liveTurn != null" in chat and "subListener(" in chat and "onSubStart" in chat)
    ok("LocalChatActivity 子线程只写台账不碰 View（postPump 通知）",
       "subLives.add(new SubLive" in chat and "postPump(_liveTurn)" in chat)
    ok("partsJson 存 subs（只进界面存档）",
       'p.put("subs", subs)' in chat and 'c.put("steps", st)' in chat
       and 'so.put("kind", sp.kind)' in chat)
    ok("历史回放重放 subs（renderPartsMessage）",
       "buildSubCardFromJson" in chat and 'part.optJSONArray("subs")' in chat)
    ok("tickTurn 每拍同步子卡",
       "syncSubCards(turn)" in chat)
    ok("组装请求剥 parts（subs 不进模型历史）",
       'kept.has("parts")' in chat)
    ok("无思考文案口径「本轮无思考内容」",
       "本轮无思考内容" in chat)
    ok("卡标题口径含轮数/工具数（对齐桌面 WorkerCard）",
       "个工具" in chat and "已完成" in chat and "干活中" in chat)
    ok("封顶明写在标题",
       "步数已封顶" in chat)
    ok("beginUiSeg 清子卡记账（切段重画不丢卡）",
       "seg.subSyncedCards = 0" in chat)


def main():
    print("== #815 手机子 Agent 柜子与三类可见 ==")
    if INJECT:
        print("  [故障注入模式] SubSteps.onTextCumulative 短路，探针应红")
    run_java_probe()
    static_checks()
    print("\ncheck_ui815: %d 过 / %d 挂" % (passed, failed))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
