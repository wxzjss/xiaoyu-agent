"""Official Blender portable host. No system installation or global preferences."""
from pathlib import Path
import hashlib, os, shutil, stat, tempfile, zipfile
from urllib.request import build_opener, HTTPRedirectHandler
from desktop_setup import checked

VERSION = '5.2.6'
ROOT = 'blender-'+VERSION+'-windows-x64'
URL = 'https://download.blender.org/release/Blender5.2/'+ROOT+'.zip'
SHA = '005457c5228eb777adadc3587a8d8eef864cac730b92001f6cffd1918c1f033e'
SIZE = 405737032

def location():
    return checked(Path(os.environ['LOCALAPPDATA'])/'AIHub'/'Desktop'/'blender-assistant'/'hosts'/ROOT)

def environment():
    if any(os.getenv(k) for k in ('BLENDER_USER_RESOURCES','BLENDER_USER_EXTENSIONS','BLENDER_USER_CONFIG','BLENDER_USER_SCRIPTS')):
        raise ValueError('检测到自定义 Blender 配置目录，请核对本次进程环境后再使用独立便携版。')

def planned():
    environment()
    folder = location()
    if folder.exists():
        raise ValueError('便携版目录已存在但未发现可用程序，请核对，保留原文件。')
    return dict(selected=str(folder/'blender.exe'),target=str(folder/'portable/extensions/user_default/blender_mcp_pro'),
                config=str(folder/'portable/config/userpref.blend'),snapshot='',addon_installed=False,enabled=False,
                install_host=True,host_sha256=SHA)

class Direct(HTTPRedirectHandler):
    def redirect_request(self,*args):
        return None

def download(path):
    h = hashlib.sha256()
    size = 0
    with build_opener(Direct()).open(URL, timeout=90) as src, path.open('xb') as out:
        if src.status != 200 or src.geturl()!=URL:
            raise ValueError('请核对 Blender 官方下载站。')
        while block := src.read(1024*1024):
            size += len(block)
            if size > SIZE:
                raise ValueError('Blender 文件长度异常。')
            h.update(block)
            out.write(block)
    if size!=SIZE or h.hexdigest()!=SHA:
        raise ValueError('Blender 官方包校验失败，未安装。')

def install(plan):
    folder = location()
    if not all(plan.get(k)==v for k,v in planned().items()):
        raise ValueError('便携版安装计划已变化。')
    folder.parent.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(folder.parent).free < 2*1024**3:
        raise ValueError('请至少预留 2 GB 可用空间。')
    with tempfile.TemporaryDirectory(prefix='incoming-',dir=folder.parent) as tmp:
        archive = Path(tmp)/'host.zip'
        download(archive)
        with zipfile.ZipFile(archive) as z:
            if sum(i.file_size for i in z.infolist())>1200*1024**2:
                raise ValueError('解压体积超出预期。')
            for item in z.infolist():
                name = item.filename
                if (not name.startswith(ROOT+'/') or '..' in name.split('/') or '\\' in name or ':' in name
                        or stat.S_ISLNK(item.external_attr>>16)):
                    raise ValueError('安装包目录异常。')
            z.extractall(tmp)
        src=Path(tmp)/ROOT
        if not (src/'blender.exe').is_file() or not (src/'5.2/scripts').is_dir():
            raise ValueError('便携版内容不完整。')
        (src/'portable').mkdir()
        checked(src).rename(checked(folder))  # Windows refuses an existing destination.

