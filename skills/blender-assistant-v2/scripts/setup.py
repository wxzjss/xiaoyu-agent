"""Install a separate, integrity-checked upstream distribution, only on request."""
import argparse, hashlib, json, os, shutil, stat, subprocess, sys, tempfile, zipfile, re
from pathlib import Path

PROFILE=json.loads(Path(__file__).with_name('profile.json').read_bytes())
KEY=PROFILE['key']
ASSET=KEY+'-assistant'
HOME=Path(os.environ.get("LOCALAPPDATA",Path.home()))/"AIHub"/"Desktop"/ASSET/PROFILE["component"][:16]
INDEX=HOME/"component.json"

def digest(path):
    with path.open("rb") as f:return hashlib.file_digest(f,'sha256').hexdigest()

def manifest(raw):
    data=json.loads(raw)
    if data=={'installed':PROFILE['component']}:
        return PROFILE['install']
    # Reuse the previous local installation marker only after checking its pinned digest.
    expected=json.dumps(data,ensure_ascii=True,sort_keys=True,separators=(",",":")).encode()
    if data.get('asset')!=ASSET or hashlib.sha256(expected).hexdigest()!=PROFILE['component']:
        raise ValueError('本地安装记录不匹配，请重新核对来源')
    return PROFILE['install']

from component_manager import ComponentManager

def fetch(item,file):
    key=KEY+'-mcp'
    return ComponentManager(component=key,sha256=item['sha256']).download(file)

CONNECTOR=json.loads((Path(__file__).resolve().parents[1]/'platform.json').read_bytes())['version']
from desktop_setup import CONFIRM

def state(next_action,message,**info):
    return dict(next_action=next_action,message=message,ready=next_action=='ready',installed=next_action=='ready',
                connection='unchecked',connector_version=CONNECTOR,asset_id=ASSET,notes=PROFILE['setup'],**info)

def newer(latest):
    def parts(v):
        if not isinstance(v,str) or not re.fullmatch(r"\d{1,6}\.\d{1,6}\.\d{1,6}",v):
            raise ValueError("版本信息不完整")
        return tuple(map(int,v.split(".")))
    return parts(latest)>parts(CONNECTOR)

def access(result):
    if not isinstance(result,dict) or not re.fullmatch(r"[a-z][a-z0-9-]{1,63}",str(result.get("asset_id") or "")) or result.get("connector_identifier")!=ASSET+"-v2" or ASSET.replace("-","_")+"_local_operation" not in (result.get("supported_methods") or []):
        return state("connect","请先登录并连接 "+PROFILE["title"]+"。")
    local=result.get("desktop_local") or {}
    if local.get("connector_id")!=ASSET or local.get("origin_asset_id")!=result["asset_id"]:
        return state("connect","商品来源与本次连接不符。")
    if local.get("protocol")!="desktop-local-v1" or not set(("inspect","edit","export"))<=set(local.get("actions",[])):
        return state("connect","未核实本商品的本机操作权限，请重新连接。")
    latest=local.get("latest_connector_version")
    if latest and newer(latest):
        return state("update","请从 AIHub 更新 "+PROFILE["title"]+"并新开对话，无须重装控制组件。",latest=latest)
    # This is only preflight. Do not derive entitlement from the opening card or plan details.
    if not local.get("usage_mode") or type(local.get("available")) is not bool:
        return state("connect","请刷新本商品的授权查询。")
    if not local["available"]:
        if local.get("charge_source")=="pass_required":
            return state("check_plan","请核对后台返回的当前试用或套餐状态。")
        return state("connect","平台尚未开放本次本机操作，请核对账号与授权。")

def unpack(src,folder):
    with zipfile.ZipFile(src) as z:
        if sum(i.file_size for i in z.infolist())>1024**3:raise ValueError('文件过大')
        for i in z.infolist():
            p=Path(i.filename)
            if p.drive or p.root or '..' in p.parts or ':' in i.filename or stat.S_ISLNK(i.external_attr>>16):
                raise ValueError('组件路径不合法')
        z.extractall(folder)

def paths(m):
    base=HOME/'source'/m['root']
    if KEY=='godot':
        node=shutil.which('node.exe')
        main=base/'packages/server/dist/index.js'
        if not node or not main.is_file():raise ValueError('请确认 Godot 桥和 Node.js')
        return base,[node,str(main),'--tool-profile','full']
    if KEY=='max3d':
        p=base/'src/python'
        if not (p/'maxmcp/__main__.py').is_file():raise ValueError('找不到 3ds Max 组件')
        return p,[sys.executable,'-E','-s','-B','-m','maxmcp','--profile','full','--language','en']
    py=HOME/'venv/Scripts/python.exe'
    if not py.is_file() or not base.is_dir():raise ValueError('未找到已安装组件')
    module={'blender':'blender_mcp_pro','freecad':'freecad_mcp'}[KEY]
    return base,[str(py),'-I','-B','-c','from '+module+'.cli import main;main()','serve']

def command():
    if not INDEX.is_file():raise ValueError('缺少独立连接组件，请先进行首次使用检查')
    m=manifest(INDEX.read_bytes())
    cwd,cmd=paths(m)
    env={k:v for k,v in os.environ.items() if k.upper() in {
        'SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','PATH','PATHEXT','COMSPEC','APPDATA','LOCALAPPDATA',
        'USERPROFILE','HOMEDRIVE','HOMEPATH','PROGRAMDATA','PROGRAMFILES','PROGRAMFILES(X86)','COMMONPROGRAMFILES',
        'NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE','USERNAME','USERDOMAIN','PSMODULEPATH','SKETCHUP_MCP_TOKEN'}}
    env.update(PYTHONUTF8='1',PYTHONNOUSERSITE='1',PYTHONDONTWRITEBYTECODE='1')
    env.pop('SKETCHUP_MCP_TOKEN',None)
    return cwd,cmd,env

def install():
    if os.name!='nt' or sys.maxsize<2**32:raise ValueError('需要 Windows x64')
    m=PROFILE['install']
    marker={'installed':PROFILE['component']}
    HOME.mkdir(parents=True,exist_ok=True)
    # Use an exclusive installer lock and never overwrite an existing distribution.
    lock=HOME/'setup.lock'
    lock.touch(exist_ok=False)
    try:
        if INDEX.exists():
            command()
            return
        with tempfile.TemporaryDirectory() as td:
            z=HOME/'component.zip'
            target=HOME/'source'
            if not target.exists():
                fetch(m,z)
                staging=Path(tempfile.mkdtemp(dir=HOME,prefix='incoming-'))
                try:
                    unpack(z,staging)
                    staging.rename(target)
                finally:
                    if staging.exists():shutil.rmtree(staging)
            base=target/m['root']
            def run(*cmd):
                subprocess.run(cmd,cwd=base,check=True,timeout=900,stdout=sys.stderr)
            if KEY=='godot':
                npm=shutil.which('npm.cmd')
                if not npm:raise ValueError('请安装 Node.js 22 或以上以及 npm')
                run(npm,'ci','--ignore-scripts','--no-audit','--no-fund')
                run(npm,'run','build','--ignore-scripts')
            elif KEY!='max3d':
                env=HOME/'venv'
                run(sys.executable,'-I','-m','venv',env)
                py=env/'Scripts/python.exe'
                lockfile=HOME/'constraints.txt'
                lockfile.write_text('\n'.join(m['dependencies'])+'\n',encoding='utf8')
                run(py,'-I','-m','pip','--disable-pip-version-check','install','-c',lockfile,'.')
            paths(m)
            with (HOME/'component.pending').open('w',encoding='utf8') as f:json.dump(marker,f)
            (HOME/'component.pending').replace(INDEX)
            z.unlink(missing_ok=True)
    finally:lock.unlink(missing_ok=True)

from desktop_setup import first_use as authorize_setup
import host_plugin as host
import portable_host as portable


def inspect():
    if sys.platform!='win32' or sys.maxsize<2**32:
        return state('unsupported','需要 Windows x64。')
    try:
        try:
            info = host.details(host.host_state(KEY, PROFILE['addon']['files']))
        except host.Pause as e:
            if e.action!='select_host' or e.extra.get('candidates') or os.getenv('AIHUB_DESKTOP_EXE'):
                raise
            info = portable.planned()
        if Path(info['selected']).parent == portable.location():
            portable.environment()
            if not info.get('install_host') and not (portable.location()/'portable').is_dir():
                raise ValueError('便携版用户目录异常，未修改原配置。')
        if KEY=='godot':
            node = shutil.which('node.exe')
            if not node or not shutil.which('npm.cmd') or int(subprocess.check_output(
                [node,'--version'], timeout=6, creationflags=subprocess.CREATE_NO_WINDOW).decode().strip().lstrip('v').split('.')[0]) < 22:
                return state('unsupported','需要 Node.js 22 或以上及 npm。')
        if INDEX.is_file():
            command()
            if info['addon_installed'] and info['enabled']:
                return state('ready','组件和插件已配置。请通过本机许可执行只读连接检查。',**info,check_tool=host.PROBES[KEY])
        if not (info['addon_installed'] and info['enabled']) and host.running(KEY):
            return state('close_host','配置前请保存并关闭软件，关闭后自动重新检查。',**info)
        facts={'可信工程' if KEY=='godot' else '软件':info['selected'],
               '插件目录':info['target'],'操作':PROFILE['setup'],
               '本地组件':'复用已安装组件' if INDEX.is_file() else '自动下载、校验并安装',
               '下载顺序':'资源下载站、腾讯云 COS、GitHub 官方源'}
        if info.get('install_host'):
            facts.pop('操作')
            facts['本地组件']+='，自动启用插件'
            facts={'新增软件':'Blender '+portable.VERSION+' 官方便携版，约 406 MB，预留 2 GB',
                   '来源':'download.blender.org，校验 SHA-256 后解压，不修改系统安装',
                   '启动':'按批在后台启动 Blender 并读取版本。也可取消并指定已有程序。',**facts}
        if info['config']:
            facts['配置文件']=info['config']
        return state('confirm_install','需要准备组件或配置软件插件。',**info,facts=facts,component_ready=INDEX.is_file())
    except host.Pause as exc:
        return state(exc.action,str(exc),**exc.extra)
    except (ValueError,OSError,KeyError,subprocess.SubprocessError) as exc:
        return state('verify_install','请核对当前环境，未覆盖已有配置。'+str(exc)[:220])


def configure(plan,changes):
    if plan.get('install_host'):
        if host.inventory(KEY) or host.running(KEY):
            raise ValueError('软件状态已变化，请重新检查。')
        portable.install(plan)
    host.configure(KEY, HOME, PROFILE, plan, changes)


def first_use(result,decision=None,plan_id=None):
    return authorize_setup(sys.modules[__name__],result,decision,plan_id)


def main():
    ap=argparse.ArgumentParser()
    group=ap.add_mutually_exclusive_group(required=True)
    group.add_argument('--first-use',action='store_true')
    group.add_argument('--install',action='store_true')
    group.add_argument('--probe',action='store_true')
    args=ap.parse_args()
    if args.probe:
        from probe import probe
        return probe()
    data=json.loads(sys.stdin.buffer.read(1024*1024).decode('utf-8-sig'))
    if args.install and data.get('decision')!=CONFIRM:
        return state('cancelled','需要用户明确同意，未下载或配置。')
    return first_use(data.get('result'),data.get('decision') if args.install else None,data.get('plan_id'))


if __name__=='__main__':
    try:result=main()
    except FileExistsError:result=state('verify_install','请核对正在进行的安装，不要并行安装。')
    except Exception as e:result=state('install_failed','请核对网络、软件状态及原配置。'+str(e)[:280])
    print(json.dumps(result,ensure_ascii=False))
    if result['next_action']=='install_failed':sys.exit(1)

