"""Local stdio client. A job owns one process and a bounded series of typed calls."""
import base64, json, os, re, subprocess, threading
from pathlib import Path
from setup import command, KEY, PROFILE

TOOLS=PROFILE['tools']

def check(ok,message):
    if not ok:raise ValueError(message)

def prepare(raw):
    check(isinstance(raw,dict) and raw.get('action') in ('inspect','edit','export'),'缺少操作分类')
    if 'catalog' in raw:
        names=raw['catalog']
        check(set(raw)=={'action','catalog'} and raw['action']=='inspect' and isinstance(names,list) and len(names)<=10
              and all(n in TOOLS for n in names),'仅可查询本机已登记工具')
        return raw
    check(raw.get("scene","desktop") in ("portable","desktop"),"请核对场景类型")
    steps=raw.get('steps')
    check(set(raw)<={'action','steps','confirmed','scene'} and isinstance(steps,list) and 1<=len(steps)<=20,'需要 1 至 20 个操作')
    actions=set()
    for step in steps:
        check(isinstance(step,dict) and set(step)=={'name','arguments'} and isinstance(step['arguments'],dict),'需要 name、arguments')
        n=step['name']
        check(n in TOOLS,'未登记的本机操作')
        actions.add(TOOLS[n])
        if n.startswith(('delete','remove_','purge_','close_','gh_clear','gh_delete','revit_delete','revit_remove','revit_purge','revit_unload','revit_manage_checkpoints')) or n in ('save_current_document','run_feature_tool','find_replace_text','apply_operations','data_merge'):
            check(raw.get('confirmed') is True,'请确认修改对象和范围')
    kind='export' if 'export' in actions else 'edit' if 'edit' in actions else 'inspect'
    check(kind==raw['action'],'请使用 '+kind+' 申请本次操作')
    check(kind=='inspect' or raw.get('confirmed') is True,'请先确认写入目标、范围和保存方式')
    return raw

def bind(v,results):
    if isinstance(v,list):return [bind(x,results) for x in v]
    if not isinstance(v,dict):return v
    if set(v)=={'$result'}:
        parts=v['$result'].split('.')
        check(parts[0].isdigit() and int(parts[0])<len(results),'步骤引用无效')
        value=results[int(parts[0])]
        for part in parts[1:]:
            value=value[int(part)] if isinstance(value,list) else value[part]
        return value
    return {k:bind(x,results) for k,x in v.items()}

def inputs(name,args,schema):
    props=schema.get('properties',{})
    check(set(schema.get('required',()))<=args.keys() and (not props or args.keys()<=props.keys()),'请按本次工具定义核对必填项和参数名')
    def validate(value,key=''):
        if isinstance(value,dict):
            for k,v in value.items():
                check(k.lower() not in ('__proto__','prototype','constructor','eval_ruby','script','javascript','python_code','csharp_code','shell_command'),'不支持脚本参数')
                validate(v,k.lower())
        elif isinstance(value,list):
            for i in value:validate(i,key)
        elif isinstance(value,str):
            check('\x00' not in value,'输入包含无效字符')
            if key.endswith(('path','folder','directory','filename','_file')) and value:
                p=Path(value)
                check(not value.startswith(('\\\\','//')) and '..' not in p.parts and not re.match('^[a-z]+://',value,re.I),'请使用本机路径')
                check(p.suffix.lower() not in {'.py','.js','.bat','.cmd','.ps1','.jsx','.exe','.dll','.vbs','.scr','.lnk','.msi','.com','.hta','.rb','.jar','.reg'},'不允许使用该文件类型')
                if TOOLS[name]=='export' and key in ('path','filepath','destination_path','output_path','save_as_path'):
                    check(p.is_absolute() and p.parent.is_dir() and not os.path.lexists(p),'请指定已有目录中的新文件名')
    validate(args)
    if KEY=='godot':
        if args.get('path'):
            dest=resource(args['path'])
            if name in ('scene.save_as','scene.create'):
                check(dest.suffix=='.tscn' and dest.parent.is_dir() and not dest.exists(),'请另存为新 .tscn 场景')
        check(name!='scene.create' or not args.get('path'),'先在内存创建，再另存场景')
    elif TOOLS[name]=='export':
        dest=Path(args.get('path') or args.get('output_path') or '')
        suffix={'scene_save_as':{'.max'},'save_blend':{'.blend'},'save_document_safe':{'.fcstd'},
                'techdraw_export_page':{'.pdf','.svg'},'render_image':{'.png','.jpg','.jpeg','.exr'},
                'render_still':{'.png','.jpg','.jpeg','.exr'}}.get(name,
                {'.step','.stp','.stl','.3mf','.obj','.dxf','.svg','.iges','.igs','.fbx','.gltf','.glb','.ply','.usd','.usdz'})
        check(dest.is_absolute() and dest.parent.is_dir() and not os.path.lexists(dest) and dest.suffix.lower() in suffix,'仅允许另存到新文件，核实输出格式')
    if name in ('import_file','exchange_import','import_obj','import_fbx','import_gltf'):
        p=Path(args.get('path',''))
        check(p.is_absolute() and p.is_file() and p.suffix.lower() in ('.stp','.step','.stl','.3mf','.fbx','.glb','.gltf','.obj','.svg','.dxf','.ply','.igs','.iges'),'仅导入本机可信模型')
    check(not args.get('overwrite'),'不覆盖已有文件')

def project():
    p=Path(os.environ.get('AIHUB_GODOT_PROJECT',''))
    check(p.is_absolute() and not str(p).startswith(('\\\\','//')) and (p/'project.godot').is_file(),'请给本次进程设置可信 Godot 工程的绝对目录 AIHUB_GODOT_PROJECT')
    return p.resolve()

def resource(value):
    check(value.startswith('res://') and not any(v in value[6:] for v in ('..',':','\\')),'仅使用工程内 res:// 路径')
    root=project()
    p=(root/value[6:]).resolve()
    check(p.is_relative_to(root),'资源不属于当前工程')
    return p

class Bridge:
    def __init__(self,args=None):
        self.args=args

    def __enter__(self):
        cwd,cmd,env=command()
        if self.args is not None:
            cmd=[cmd[0],'-I','-B',str(Path(__file__).with_name('batch_client.py')),*self.args]
        self.p=subprocess.Popen(cmd,cwd=cwd,env=env,stdin=-1,stdout=-1,stderr=-3,creationflags=subprocess.CREATE_NO_WINDOW)
        self.seq=0
        self.limit=threading.Timer(40,self.p.kill)
        self.limit.start()
        try:
            info=self.rpc('initialize',dict(protocolVersion='2025-11-25',capabilities={},clientInfo=dict(name='aihub-desktop',version='1.0.0')))
            srv=info['serverInfo']
            check(srv['name']==PROFILE['server'] and srv.get('version')==PROFILE['version'],'组件身份或版本不匹配')
            self.rpc('notifications/initialized',{},True)
            self.tools={}
            params={}
            for _ in range(50):
                page=self.rpc('tools/list',params)
                for t in page['tools']:
                    if t['name'] in TOOLS:self.tools[t['name']]=t
                if not page.get('nextCursor'):break
                params={'cursor':page['nextCursor']}
            check(self.tools,'未发现已登记的本机工具')
            self.limit.cancel()
            self.limit=threading.Timer(1200,self.p.kill)
            self.limit.start()
            return self
        except BaseException:
            self.__exit__()
            raise

    def __exit__(self,*exc):
        self.limit.cancel()
        try:self.p.stdin.close()
        except OSError:pass
        try:self.p.wait(timeout=8)
        except subprocess.TimeoutExpired:self.p.kill();self.p.wait()
        self.p.stdout.close()

    def rpc(self,method,params,notify=False):
        self.seq+=1
        data=dict(jsonrpc='2.0',method=method,params=params)
        if not notify:data['id']=self.seq
        self.p.stdin.write((json.dumps(data,allow_nan=False)+'\n').encode())
        self.p.stdin.flush()
        while not notify:
            line=self.p.stdout.readline(32*1024*1024)
            if not line.endswith(b'\n'):raise TimeoutError('未收到完整回执，请检查本机状态，勿重复操作')
            obj=json.loads(line)
            if 'id' not in obj:continue
            if 'method' in obj:
                reply={'jsonrpc':'2.0','id':obj['id'],'result':{}} if obj['method']=='ping' else {'jsonrpc':'2.0','id':obj['id'],'error':{'code':-32601,'message':'Unavailable'}}
                self.p.stdin.write((json.dumps(reply)+'\n').encode());self.p.stdin.flush();continue
            check(obj['id']==self.seq and 'result' in obj,'组件拒绝了请求 '+str(obj.get('error',''))[:240])
            return obj['result']

    def call(self,name,args):
        tool=self.tools[name]
        inputs(name,args,tool['inputSchema'])
        r=self.rpc('tools/call',dict(name=name,arguments=args))
        content=r.get('content',[])
        text='\n'.join(c['text'] for c in content if c['type']=='text')
        if r.get('isError') and 'BRIDGE_LOST' in text:
            raise TimeoutError(text[:250])
        check(not r.get('isError'),text[:450] or '本机工具未完成')
        value=r.get('structuredContent')
        if value is None:
            try:value=json.loads(text)
            except ValueError:value=text
        if isinstance(value,dict):
            check(value.get('ok') is not False and value.get('success') is not False and not value.get('error') and value.get('status') not in ('failed','error'),str(value.get('error') or value.get('message') or '操作失败')[:350])
        if isinstance(value,str):
            check(not re.match(r'^\s*(error|failed|could not|unable to|exception|失败|错误)',value,re.I),value[:350])
        images=[]
        for c in content:
            if c.get('type')=='image' and c.get('mimeType') in ('image/png','image/jpeg'):
                import tempfile
                with tempfile.NamedTemporaryFile(prefix='aihub-view-',suffix='.png' if c['mimeType']=='image/png' else '.jpg',delete=False) as f:
                    f.write(base64.b64decode(c['data'],validate=True))
                    images.append(f.name)
        if images:return {'data':value,'local_previews':images}
        check(value is not None and value!='','未收到可核实的本机返回值')
        return value

def run(bridge,job):
    if 'catalog' in job:
        if not job['catalog']:return {n:TOOLS[n] for n in bridge.tools}
        return {n:{'description':bridge.tools[n].get('description',''),'schema':bridge.tools[n]['inputSchema'],'action':TOOLS[n]} for n in job['catalog']}
    if KEY=='godot':
        # Each job starts a new bridge. The project addon reconnects asynchronously.
        # Only poll the read-only session status, never replay a user command.
        import time
        deadline=time.monotonic()+60
        while True:
            status=bridge.call('session.status',{})
            check(isinstance(status,dict) and Path(status.get('projectRoot') or '').resolve()==project(),
                  'Godot 编辑器工程不匹配，请重新核对目标')
            if status.get('editorConnected') is True:
                check(status.get('addonVersion')==PROFILE['version'],'Godot 插件版本不同，请先核对')
                break
            check(time.monotonic()<deadline,'未连接 Godot 编辑器，请确认选定工程已经打开，尚未提交操作')
            time.sleep(0.75)
    results=[]
    check(all(s['name'] in bridge.tools for s in job['steps']),'本次未发现所需工具')
    for index,step in enumerate(job['steps']):
        try:
            args=bind(step['arguments'],results)
            value=bridge.call(step['name'],args)
            if TOOLS[step['name']]=='export':
                path=Path(args.get('path') or args['output_path'])
                if not path.is_file() or not path.stat().st_size:
                    raise TimeoutError("导出未产生非空目标文件")
            results.append(value)
        except Exception as exc:
            if index or isinstance(exc,(TimeoutError,ConnectionError,OSError)):
                raise TimeoutError('已返回 %d 步，第 %d 步需人工核对，勿重放。%s'%(index,index+1,str(exc)[:250])) from exc
            raise
    return results


def desktop_listening():
    import socket
    try:
        with socket.create_connection(('127.0.0.1',9877), timeout=0.45):
            return True
    except OSError:
        return False


def scope(folder,origin):
    import hashlib
    return hashlib.sha256(json.dumps([origin,str(Path(folder).resolve()).casefold()]).encode()).hexdigest()


def handshake(bridge,exe,managed,source):
    info=bridge.call('get_blender_info',{})
    check(isinstance(info,dict) and Path(info.get('binary',''))==exe and info.get('addon_version')=='0.1.0',
          'Blender 实例或插件版本不符，未提交操作')
    if managed:
        check(info.get('background') and info.get('transport')=='private_pipe' and
              info.get('version')==[5,2,6] and (info.get('file') or '')==source,
              '未正确恢复便携场景，未提交操作')
    else:
        check(not info.get('background') and info.get('server',{}).get('running'),
              '请检查选定的桌面窗口和插件')
    return info


def execute(job,workspace=None):
    # Only entered after a successful claim. Catalog never starts Blender.
    if 'catalog' in job:
        with Bridge() as bridge:return run(bridge,job)
    from setup import HOME, ASSET, inspect, host, portable
    from desktop_setup import checked
    from contextlib import ExitStack
    import msvcrt, secrets, time
    state=inspect()
    check(state.get('ready'),state.get('message','请重新检查本机安装'))
    exe=Path(state['selected'])
    workspace=workspace or scope(Path.cwd(),ASSET)
    check(re.fullmatch('[0-9a-f]{64}',workspace),'任务目录无效')
    folder=checked(HOME/'sessions'/workspace)
    folder.mkdir(parents=True,exist_ok=True)
    with checked(folder/'lock').open('a+b') as lock, ExitStack() as stack:
        lock.seek(0)
        try:msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
        except OSError:raise ValueError('同一任务有尚未结束的操作，请等待结果') from None
        target=checked(folder/'target.json')
        scene=checked(folder/'scene.blend')
        previous=json.loads(target.read_bytes()) if target.exists() else None
        mode=job.get('scene')
        if previous:
            check(previous['exe']==str(exe) and mode in (None,previous['mode']),'任务已绑定其他实例，请核对原工程')
            mode=previous['mode']
        is_portable=exe==portable.location()/'blender.exe'
        if not mode:
            mode='portable' if is_portable and not desktop_listening() else 'desktop'
        managed=mode=='portable'
        check(not managed or is_portable,'请指定已配置的官方便携版')
        check(managed or host.running(KEY),'原桌面实例已关闭，请重新打开并核对原工程，不能改用空场景')
        source=str(scene) if managed and scene.is_file() else ''
        if previous and previous.get('saved'):
            check(source and scene.stat().st_size>0,'工作快照缺失，请核实已交付的副本，未创建空场景')
        args=[str(exe),state['target'],source] if managed else []
        for attempt in range(2):
            try:
                bridge=stack.enter_context(Bridge(args))
                handshake(bridge,exe,managed,source)
                break
            except (ValueError,TimeoutError,OSError) as exc:
                stack.close()
                if attempt:
                    raise ValueError('两次只读握手均失败，未提交业务步骤。停止重试，核对安装、插件与工程。'+str(exc)[:170]) from exc
                time.sleep(1)
        def record(saved):
            tmp=folder/(secrets.token_hex(12)+'.tmp')
            with tmp.open('x',encoding='ascii') as f:
                json.dump(dict(mode=mode,exe=str(exe),saved=saved),f)
            os.replace(tmp,target)
        if not previous:record(bool(source))
        results=run(bridge,job)
        if managed and any(TOOLS[s['name']]=='edit' for s in job['steps']):
            stage=folder/(secrets.token_hex(12)+'.blend')
            try:
                bridge.call('save_blend',{'path':str(stage)})
                check(stage.is_file() and stage.stat().st_size>0,'未写入工作快照')
                os.replace(stage,scene)
                record(True)
            except Exception as exc:
                raise TimeoutError('快照提交未确认，请先检查文件和上批场景，勿重放。'+str(exc)[:160]) from exc
        return results
