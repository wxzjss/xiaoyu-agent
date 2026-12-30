"""Configure the reviewed upstream addon for one Windows user or Godot project."""
from pathlib import Path
import csv
import os
import re
import shutil
import subprocess
import tempfile
import zipfile

from desktop_setup import checked, digest, restore
from probe import inventory

PLUGIN = 'res://addons/godot_mcp/plugin.cfg'
BLENDER = 'bl_ext.user_default.blender_mcp_pro'
PROBES = dict(blender='get_blender_info', freecad='get_status', max3d='bridge_ping', godot='session.status')


class Pause(Exception):
    def __init__(self, action, message, **extra):
        super().__init__(message)
        self.action = action
        self.extra = extra


def read(path):
    return checked(path).read_bytes() if path.exists() else None


def running(key):
    exe = Path(os.environ['SystemRoot'])/'System32/tasklist.exe'
    out = subprocess.run([exe, '/FO', 'CSV', '/NH'], capture_output=True, check=True,
                         timeout=20, creationflags=subprocess.CREATE_NO_WINDOW)
    names = [row[0].lower() for row in csv.reader(out.stdout.decode('utf8','replace').splitlines()) if row]
    if not names:
        raise ValueError('无法核实软件是否已关闭')
    if key == 'godot':
        return any(n.startswith('godot') and n.endswith('.exe') for n in names)
    return dict(blender='blender.exe', freecad='freecad.exe', max3d='3dsmax.exe')[key] in names


def godot_config(raw):
    """Patch the single enabled property. Reject ambiguous syntax, preserve other bytes."""
    if b'\0' in raw or len(raw) > 8*1024*1024:
        raise ValueError('请核对 project.godot')
    text = raw.decode('utf8')
    nl = '\r\n' if '\r\n' in text else '\n'
    if not re.search(r'(?m)^\s*config_version\s*=\s*5\s*(?:;.*)?$',text.lstrip('\ufeff')):
        raise ValueError('请选择 Godot 4 的可信工程')
    headers = list(re.finditer(r'(?m)^[ \t]*\[([^\]\r\n]+)\][ \t]*(?:;[^\r\n]*)?\r?$',text))
    sections = [i for i,m in enumerate(headers) if m[1].strip() == 'editor_plugins']
    prop = 'enabled=PackedStringArray("'+PLUGIN+'")'
    if not sections:
        if '[editor_plugins]' in text:
            raise ValueError('工程插件配置格式不明确')
        return (text+nl+nl+'[editor_plugins]'+nl+nl+prop+nl).encode()
    if len(sections) != 1:
        raise ValueError('存在重复插件配置')
    i = sections[0]
    begin = headers[i].end()+1
    end = headers[i+1].start() if i+1<len(headers) else len(text)
    body = text[begin:end]
    if not re.search(r'(?m)^[ \t]*enabled\b',body):
        return (text[:end]+nl+prop+nl+text[end:]).encode()
    m = re.search(r'(?m)^[ \t]*enabled[ \t]*=[ \t]*PackedStringArray\(([^()]*)\)[ \t]*(?:;[^\r\n]*)?\r?$',body)
    if not m or len(re.findall(r'(?m)^[ \t]*enabled\b',body)) != 1:
        raise ValueError('已有插件设置无法安全合并，工程保持原样')
    values = m[1].strip()
    if values and not re.fullmatch(r'"[^"\r\n]*"(?:\s*,\s*"[^"\r\n]*")*', values):
        raise ValueError('无法识别已有插件列表')
    if '"'+PLUGIN+'"' in values:
        return raw
    offset = begin+m.end(1)
    return (text[:offset]+(', ' if values else '')+'"'+PLUGIN+'"'+text[offset:]).encode()


def target(key):
    if key == 'godot':
        project = os.getenv('AIHUB_GODOT_PROJECT')
        if not project or not (checked(Path(project))/'project.godot').is_file():
            raise Pause('select_project','请选择本次要配置的可信 Godot 4 工程。')
        root = checked(Path(project))
        return root, root/'addons/godot_mcp', root/'project.godot'
    paths = inventory(key)
    if not paths:
        raise Pause('select_host','没有发现软件，请核实安装位置或指定本机安装的可执行文件。')
    if len(paths) != 1:
        raise Pause('select_host','请选择要配置的软件版本。',candidates=list(map(str, paths)))
    exe = checked(paths[0])
    app = checked(Path(os.environ['APPDATA']))
    if key == 'freecad':
        versions = [p for p in (app/'FreeCAD').glob('v*-*') if p.is_dir() and re.fullmatch('v[0-9]+-[0-9]+',p.name)]
        version = re.search(r'freecad\s*(\d+)\.(\d+)',str(exe),re.I)
        if version:
            root = app/'FreeCAD'/('v'+version[1]+'-'+version[2])
        elif len(versions)==1:
            root = versions[0]
        elif not versions:
            raise Pause('initialize_host','请先启动一次 FreeCAD 并退出，以确认用户配置目录。')
        else:
            name = os.getenv('AIHUB_FREECAD_PROFILE','')
            match = [p for p in versions if p.name == name]
            if not match:
                raise Pause('select_profile','请选择 FreeCAD 用户版本。',candidates=[p.name for p in versions])
            root = match[0]
        return exe, root/'Mod/FreecadAIBridge', None
    if key == 'max3d':
        year = re.search(r'20(?:2[0-7])\b',str(exe.parent))
        folders = set()
        for parent in (Path(os.environ['LOCALAPPDATA']),app):
            for scripts in (parent/'Autodesk/3dsMax').glob('20?? - 64bit/???/scripts'):
                if (not year or scripts.parents[1].name[:4]==year[0]) and scripts.is_dir():
                    folders.add(scripts)
        if not folders:
            raise Pause('initialize_host','请先启动一次目标 3ds Max 并退出，以创建用户脚本目录。')
        if len(folders)>1:
            selected = Path(os.getenv('AIHUB_MAX_SCRIPTS',''))
            if selected not in folders:
                raise Pause('select_profile','请选择 3ds Max 版本和语言目录。',candidates=sorted(map(str,folders)))
            scripts = selected
        else:
            scripts = folders.pop()
        return exe, scripts/'3dsmax-mcp', scripts/'startup/3dsmax-mcp-bridge.ms'
    versions = [p.name for p in exe.parent.iterdir() if p.is_dir() and re.fullmatch(r'\d+\.\d+',p.name) and (p/'scripts').is_dir()]
    if len(versions)!=1 or tuple(map(int, versions[0].split('.'))) < (5,2):
        raise Pause('unsupported','请核实 Blender 版本和安装位置，扩展要求 Blender 5.2 或以上。')
    portable = exe.parent/'portable'
    root = Path(os.environ.get('BLENDER_USER_RESOURCES') or (portable if portable.is_dir() else app/'Blender Foundation/Blender'/versions[0]))
    extensions = Path(os.environ.get('BLENDER_USER_EXTENSIONS') or root/'extensions')
    prefs = Path(os.environ.get('BLENDER_USER_CONFIG') or root/'config')/'userpref.blend'
    return exe,extensions/'user_default/blender_mcp_pro',prefs


def files_match(folder, pins, strict=False):
    checked(folder)
    if not folder.exists():
        return False
    if not folder.is_dir():
        raise ValueError('插件目标已有同名文件')
    for name, expected in pins.items():
        data = read(folder/name)
        if data is None or digest(data)!=expected:
            raise ValueError('现有插件不完整或与登记版本不同，已保留，请先核实 '+name)
    if strict:
        for f in folder.rglob('*'):
            checked(f)
            if f.suffix.lower() in ('.ms','.py','.pyd','.dll','.gd','.gdextension','.pyw') and f.relative_to(folder).as_posix() not in pins:
                raise ValueError('发现未登记的插件代码，请核实原安装')
    return True


def host_state(key, pins):
    selected, dest, config = target(key)
    installed = files_match(dest,pins,True)
    before = read(config) if config else None
    after = before
    if key=='godot':
        if before is None:
            raise ValueError('未找到工程配置')
        after = godot_config(before)
    elif key=='max3d':
        after = b'-- AIHub 3ds Max MCP\r\nfileIn ((getDir #userScripts) + "\\\\3dsmax-mcp\\\\mcp_bridge.ms")\r\n'
        if before is not None and before != after:
            if installed and b'mcpLoaderBridgeFile' in before and str(dest/'mcp_bridge.ms').lower() in before.decode('utf8').lower():
                after = before
            else:
                raise ValueError('启动脚本已存在，保留原文件并暂停')
    enabled = (before == after) if key!='blender' else BLENDER.encode() in (before or b'')
    return selected,dest,config,before,after,installed,enabled


def details(state):
    selected,dest,config,before,after,installed,enabled = state
    return dict(target=str(dest), selected=str(selected), config=str(config or ''),
                snapshot=digest(before) if before is not None else '', addon_installed=installed, enabled=enabled)


def blender_install(exe, source, dest, config, pins, previous, installed, changes, home):
    # The CLI changes preferences. Keep the previous bytes and independently verify on restart.
    if previous is not None:
        backup(home,config,previous)
    with tempfile.TemporaryDirectory(dir=home) as td:
        work = Path(td)
        def run(*args):
            r = subprocess.run([str(exe), *args], cwd=work, capture_output=True,
                               creationflags=subprocess.CREATE_NO_WINDOW, timeout=150)
            if r.returncode:
                raise ValueError('Blender 扩展操作失败，已尝试恢复偏好')
            return r.stdout
        try:
            if not installed:
                package = work/'blender_mcp_pro.zip'
                with zipfile.ZipFile(package,'w',zipfile.ZIP_DEFLATED) as z:
                    for name in pins:
                        z.writestr(name, (source/name).read_bytes())
                run('--command','extension','install-file','-r','user_default','-e',str(package))
            else:
                run('-b','--disable-autoexec','--python-exit-code','5','--python-expr',
                    'import bpy; bpy.ops.preferences.addon_enable(module="'+BLENDER+'"); bpy.ops.wm.save_userpref()')
        finally:
            if not installed and dest.is_dir():
                from desktop_setup import empty
                for parent in sorted([dest]+[p for p in dest.rglob('*') if p.is_dir()],key=lambda p:len(p.parts)):
                    changes.callback(empty,parent)
                for name,sha in pins.items():
                    data = read(dest/name)
                    if data and digest(data)==sha:
                        changes.callback(restore,dest/name,data,None)
            now = read(config)
            if now is not None and now!=previous:
                changes.callback(restore,config,now,previous)
        result = run('-b','--disable-autoexec','--python-exit-code','5','--python-expr',
                     'import bpy; a=bpy.context.preferences.addons["'+BLENDER+'"]; assert a.preferences.autostart; print("AIHUB_ADDON_ENABLED")')
        if b'AIHUB_ADDON_ENABLED' not in result:
            raise ValueError('Blender 未确认插件启用，已尝试恢复')


def backup(home,path,data):
    dest = checked(home/'backups'/digest(str(path).encode())[:16]/(digest(data)+'-'+path.name))
    dest.parent.mkdir(parents=True,exist_ok=True)
    if not dest.exists():
        from desktop_setup import atomic
        atomic(dest,data,None)
    if dest.read_bytes()!=data:
        raise ValueError('无法验证原配置备份')


def configure(key,home,profile,plan,changes):
    addon = profile['addon']
    pins = addon['files']
    source = checked(home/'source'/profile['install']['root']/addon['source'])
    if not files_match(source,pins,True):
        raise ValueError('控制组件缺少软件插件')
    current = host_state(key,pins)
    if any(plan[k]!=v for k,v in details(current).items()):
        raise ValueError('目标发生变化，请重新确认')
    selected,dest,config,before,after,installed,enabled = current
    if installed and enabled:
        return
    if running(key):
        raise ValueError('软件已启动，请保存、关闭后重新检测')
    if key=='blender':
        blender_install(selected,source,dest,config,pins,before,installed,changes,home)
        return
    if before!=after and before is not None:
        backup(home,config,before)
    if not installed:
        # Write the entry point last so partial copies cannot load.
        for name in sorted(pins,key=lambda n:n in ('InitGui.py','plugin.cfg','mcp_bridge.ms')):
            data = (source/name).read_bytes()
            if digest(data)!=pins[name]:
                raise ValueError('软件插件摘要变化')
            changes.put(dest/name,data)
    if before!=after:
        changes.put(config,after,before)

