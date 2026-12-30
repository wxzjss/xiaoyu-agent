"""Read-only Windows installation inventory. Never start an application here."""
import json
import os
from pathlib import Path
import re
import shutil

PATTERNS = {
    "blender": ("Blender Foundation/Blender */blender.exe", "blender.exe", r"Blender(?:\s.*)?"),
    "freecad": ("FreeCAD*/bin/FreeCAD.exe", "FreeCAD.exe", r"FreeCAD(?:\s.*)?"),
    "godot": ("Godot*/Godot*.exe", "godot.exe", r"Godot(?:\s.*)?"),
    "max3d": ("Autodesk/3ds Max */3dsmax.exe", "3dsmax.exe", r"Autodesk 3ds Max 20\d\d"),
}


def inventory(key):
    pattern, name, title = PATTERNS[key]
    paths = set()
    def add(p):
        if not p:
            return
        file = Path(p)
        if not file.is_absolute() or file.drive.startswith("\\") or not file.is_file():
            return
        if file.name.lower() == name.lower() or (key == "godot" and re.fullmatch(
                r"Godot[._-]v?4[\w.-]*\.exe", file.name, re.I) and "console" not in file.stem.lower()):
            paths.add(file)
    override = os.getenv("AIHUB_DESKTOP_EXE")
    if override:
        add(override)
        return sorted(paths)
    if key=='blender':
        from portable_host import location
        add(location()/'blender.exe')
    add(shutil.which(name))
    for var in ("ProgramFiles", "ProgramW6432", "LOCALAPPDATA"):
        if os.getenv(var):
            base = Path(os.environ[var])
            for p in (base/"Programs" if var == "LOCALAPPDATA" else base).glob(pattern):
                add(p)
    if os.name == "nt":
        import winreg
        prefix = r"Software\Microsoft\Windows\CurrentVersion"
        for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
            try:
                with winreg.OpenKey(hive, prefix+"\\App Paths\\"+name) as k:
                    add(winreg.QueryValueEx(k, "")[0].strip('"'))
            except OSError:
                pass
            try:
                with winreg.OpenKey(hive, prefix+"\\Uninstall") as root:
                    for i in range(winreg.QueryInfoKey(root)[0]):
                        try:
                            with winreg.OpenKey(root, winreg.EnumKey(root, i)) as sub:
                                if re.fullmatch(title, winreg.QueryValueEx(sub, "DisplayName")[0], re.I):
                                    base = Path(winreg.QueryValueEx(sub, "InstallLocation")[0].strip('"'))
                                    if base.is_absolute():
                                        add(base/name)
                                        if key == "freecad":
                                            add(base/"bin"/name)
                        except OSError:
                            continue
            except OSError:
                pass
    return sorted(paths)


def probe():
    asset = json.loads((Path(__file__).resolve().parents[1]/"platform.json").read_bytes())["asset_id"]
    paths = inventory(asset.removesuffix("-assistant"))
    return dict(asset_id=asset, detected=bool(paths), candidates=list(map(str, paths)), connection="unchecked",
                next_action="stop", message="发现软件，未启动或连接。" if paths else "未发现 Blender。要连接时可确认自动安装官方便携版，也可指定现有安装位置。")


if __name__ == "__main__":
    print(json.dumps(probe(), ensure_ascii=False))

