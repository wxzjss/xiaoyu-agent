"""Fixed Blender entry point. No active listener and no user code."""
import json
import sys
from pathlib import Path
import bpy


def main():
    extension, checkpoint = sys.argv[sys.argv.index('--') + 1:]
    sys.path.insert(0, str(Path(extension).parent))
    from blender_mcp_pro import handlers, registry
    allowed = json.loads(Path(__file__).with_name("profile.json").read_bytes())["tools"]
    if checkpoint:
        status = bpy.ops.wm.open_mainfile(filepath=checkpoint, load_ui=False, use_scripts=False)
        if 'FINISHED' not in status or Path(bpy.data.filepath) != Path(checkpoint):
            raise RuntimeError("无法恢复工作场景")
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
    for line in sys.stdin.buffer:
        req = json.loads(line)
        name = req["tool"]
        if name not in allowed:
            raise ValueError("未登记的本机操作")
        reply = registry.dispatch(name, req["params"])
        if name == "get_blender_info" and reply.get("ok"):
            reply["result"]["transport"] = "private_pipe"
        message = json.dumps(dict(reply, id=req["id"]), ensure_ascii=True, allow_nan=False)
        sys.stdout.buffer.write(b"\nAIHUB:" + message.encode("ascii") + b"\n")
        sys.stdout.buffer.flush()


if __name__ == "__main__":
    main()
