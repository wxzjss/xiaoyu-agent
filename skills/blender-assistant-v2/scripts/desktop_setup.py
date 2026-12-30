"""AIHub desktop setup. No host writes before explicit consent and refreshed access."""
from contextlib import ExitStack
from pathlib import Path
import hashlib
import json
import os
import tempfile

CONFIRM = "同意下载并安装"
CONNECTION = "unchecked"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def checked(path):
    path = Path(path)
    if not path.is_absolute() or path.drive.startswith("\\") or ".." in path.parts or ":" in str(path)[2:]:
        raise ValueError("需要本机绝对路径")
    for p in (path, *path.parents):
        if p.is_symlink() or p.is_junction():
            raise ValueError("请选择实际路径，不能通过链接或目录联接写入")
    return path


def atomic(path, data, expected):
    """Commit only if the target still matches the reviewed snapshot."""
    checked(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        tmp = Path(stream.name)
        stream.write(data)
    try:
        if expected is None:
            tmp.rename(path)  # Windows rename refuses an existing destination.
        elif path.read_bytes() == expected:
            tmp.replace(path)
        else:
            raise ValueError("配置已被其他程序修改，请重新检测")
    finally:
        tmp.unlink(missing_ok=True)


def restore(path, installed, previous):
    if not checked(path).exists() or path.read_bytes() != installed:
        return
    if previous is None:
        path.unlink()
    else:
        atomic(path, previous, installed)


def empty(path):
    try:
        checked(path).rmdir()
    except OSError:
        pass


class Changes(ExitStack):
    def put(self, path, data, previous=None):
        if previous == data:
            return
        for parent in reversed(path.parents):
            if not checked(parent).exists():
                parent.mkdir()
                self.callback(empty, parent)
        atomic(path, data, previous)
        self.callback(restore, path, data, previous)

    def commit(self):
        self.pop_all()


def first_use(adapter, result, decision=None, plan_id=None):
    stop = adapter.access(result)
    if stop:
        return stop
    state = adapter.state
    if decision is not None and decision != CONFIRM:
        return state("cancelled", "未下载或配置。")
    plan = adapter.inspect()
    if plan["next_action"] != "confirm_install":
        return plan
    scope = [adapter.ASSET, adapter.CONNECTOR, result["asset_id"], adapter.PROFILE["component"], plan]
    token = digest(json.dumps(scope, ensure_ascii=False, sort_keys=True).encode())[:24]
    if decision is None:
        from dialog_widget import card
        widget = card("single_select", "安装并配置 " + adapter.PROFILE["title"] + "？",
                      "按下列范围下载、校验及配置软件和插件。保留已有文件，不自动关闭软件或上传工程。",
                      facts=plan["facts"], options=[CONFIRM, "暂不安装"], product_name=adapter.PROFILE["title"])
        return dict(plan, widget_input=widget, plan_id=token)
    if plan_id != token:
        return state("recheck", "安装目标或状态已变化，请重新检查并确认。")
    root = checked(adapter.HOME)
    root.mkdir(parents=True, exist_ok=True)
    lock = root / "configure.lock"
    lock.touch(exist_ok=False)
    try:
        adapter.install()
        with Changes() as changes:
            adapter.configure(plan, changes)
            after = adapter.inspect()
            if not after.get("ready") or after.get("target") != plan["target"]:
                raise ValueError("软件端插件复检未通过，已尝试恢复本次变更")
            changes.commit()
        return dict(after, configured_now=True)
    finally:
        lock.unlink(missing_ok=True)

