"""Run the installed MCP as-is with a per-batch transport, never resend on disconnect."""
import json
import subprocess
import sys
import threading
from pathlib import Path
from blender_mcp_pro import connection
from blender_mcp_pro.server import main
from blender_mcp_pro.errors import BlenderUnavailable


class SingleSend(connection.BlenderConnection):
    def _once(self, request, timeout):
        try:
            return super()._once(request, timeout)
        except OSError as exc:
            # The installed client would otherwise resend the same edit after a reset.
            self.close()
            raise BlenderUnavailable("BRIDGE_LOST 桌面连接已中断，先检查场景与文件") from exc


class PrivatePipe(SingleSend):
    child = None

    def _once(self, request, timeout):
        if self.child is None:
            exe, plugin, checkpoint = sys.argv[1:]
            worker = Path(__file__).with_name("blender_batch.py")
            self.child = subprocess.Popen(
                [exe, "--background", "--factory-startup", "--disable-autoexec",
                 "--python-exit-code", "5", "--python", str(worker), "--", plugin, checkpoint],
                cwd=Path(exe).parent, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        p = self.child
        alarm = threading.Timer(timeout, p.kill)
        alarm.start()
        try:
            p.stdin.write(json.dumps(request, allow_nan=False).encode("ascii") + b"\n")
            p.stdin.flush()
            # Ignore Blender's own startup, save and render progress messages.
            for line in p.stdout:
                if line.startswith(b"AIHUB:"):
                    reply = json.loads(line[6:])
                    if reply.get("id") == request["id"]:
                        return reply
                    break
        except (OSError, ValueError):
            pass
        finally:
            alarm.cancel()
        raise BlenderUnavailable("BRIDGE_LOST 便携进程退出或超时，请核对上批快照和输出文件")

    def close(self):
        p = self.child
        if p is not None:
            try:
                p.stdin.close()
            except OSError:
                pass
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait()
            p.stdout.close()


if __name__ == "__main__":
    transport = PrivatePipe() if len(sys.argv) > 1 else SingleSend()
    connection._conn = transport
    try:
        main()
    finally:
        transport.close()
