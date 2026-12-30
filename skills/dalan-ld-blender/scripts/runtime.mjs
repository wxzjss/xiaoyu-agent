import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {homedir} from 'node:os';
import {win32 as win,posix} from 'node:path';
import * as files from 'node:fs/promises';

const run=promisify(execFile);
const inventory=String.raw`
$ErrorActionPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$roots='HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion','HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion'
$apps=@(foreach($r in $roots){
  $app=Get-Item -LiteralPath "$r\App Paths\blender.exe"
  if ($app) { $app.GetValue('') }
  Get-ItemProperty "$r\Uninstall\*" | Where-Object { $_.DisplayName -match '^Blender(\s+\d+(\.\d+){0,2}( LTS)?)?$' } | ForEach-Object { $_.InstallLocation }
})
$steam=@(
  (Get-ItemProperty 'HKCU:\Software\Valve\Steam').SteamPath
  (Get-ItemProperty 'HKLM:\Software\WOW6432Node\Valve\Steam').InstallPath
  (Get-ItemProperty 'HKLM:\Software\Valve\Steam').InstallPath
)
[ordered]@{apps=$apps;steam=$steam;documents=[Environment]::GetFolderPath('MyDocuments')} | ConvertTo-Json -Compress
`;

// Only local, drive-qualified paths. No shell, network shares, file associations or PATH lookup.
export function localPath(value){
  if(typeof value!=='string')return;
  const path=value.trim().replace(/^"(.*)"$/,'$1').replaceAll('/','\\');
  if(!/^[a-z]:\\/i.test(path)||/[\x00-\x1f"<>|?*:]/.test(path.slice(2))||path.split('\\').includes('..'))return;
  return win.normalize(path);
}

export function childOptions(platform,env,home){
  const windows=platform==='win32';
  const system=localPath(env.SystemRoot)||'C:\\Windows';
  const child={HOME:home,LANG:'en_US.UTF-8',PATH:windows?win.join(system,'System32')+';'+system:'/usr/bin:/bin'};
  if(windows){
    Object.assign(child,{SystemRoot:system,WINDIR:system,USERPROFILE:home});
    for(const k of ['APPDATA','LOCALAPPDATA','TEMP','TMP','ProgramData','ProgramFiles','ProgramFiles(x86)','ProgramW6432']){
      if(env[k])child[k]=env[k];
    }
  }
  return {env:child,timeout:180000,maxBuffer:2**20,windowsHide:true,shell:false};
}

async function windowsInfo(runFile,opts){
  const system32=win.join(opts.env.SystemRoot,'System32');
  const exe=win.join(system32,'WindowsPowerShell','v1.0','powershell.exe');
  try {
    const {stdout}=await runFile(exe,['-NoProfile','-NonInteractive','-Command',inventory],{...opts,cwd:system32,timeout:6000});
    return JSON.parse(stdout.replace(/^\uFEFF/,'')) ?? {};
  }catch{return {};}
}

async function candidates(env,home,info,fs){
  const paths=new Map();
  function add(value){
    const path=localPath(value);
    if(!path)return;
    const exe=win.basename(path).toLowerCase()==='blender.exe'?path:win.join(path,'blender.exe');
    paths.set(exe.toLowerCase(),exe);
  }
  for(const installed of Array.isArray(info.apps)?info.apps:[])add(installed);
  const programs=[env.ProgramW6432,env.ProgramFiles,'C:\\Program Files',win.join(env.LOCALAPPDATA||win.join(home,'AppData','Local'),'Programs')];
  for(const root of new Set(programs.map(localPath).filter(Boolean))){
    const dir=win.join(root,'Blender Foundation');
    const names=await fs.readdir(dir).catch(()=>[]);
    for(const name of names.filter(n=>/^Blender(?: \d+(?:\.\d+){0,2}(?: LTS)?)?$/i.test(n)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true})))add(win.join(dir,name));
  }
  const steam=[...(Array.isArray(info.steam)?info.steam:[]),win.join(env['ProgramFiles(x86)']||'C:\\Program Files (x86)','Steam')];
  for(const root of new Set(steam.map(localPath).filter(Boolean))){
    add(win.join(root,'steamapps','common','Blender'));
    const config=win.join(root,'steamapps','libraryfolders.vdf');
    const size=(await fs.stat(config).catch(()=>null))?.size;
    if(!size||size>1024*1024)continue;
    const text=await fs.readFile(config,'utf8').catch(()=>'');
    for(const match of text.matchAll(/"(?:path|\d+)"\s*"([^"\r\n]+)"/gi)){
      const library=localPath(match[1].replaceAll('\\\\','\\'));
      if(library)add(win.join(library,'steamapps','common','Blender'));
    }
  }
  return [...paths.values()];
}

export async function findBlender({platform=process.platform,env=process.env,home=homedir(),fs=files,runFile=run}={}){
  if(!['darwin','win32'].includes(platform))throw Error('当前支持 Windows 和 macOS');
  const windows=platform==='win32';
  const path=windows?win:posix;
  const opts=childOptions(platform,env,home);
  const info=windows?await windowsInfo(runFile,opts):{};
  let documents=path.join(home,'Documents');
  if(windows){
    if(info.documents && !localPath(info.documents))throw Error('请使用本地文档目录');
    documents=localPath(info.documents)||documents;
  }
  let paths;
  if(windows && env.BLENDER_EXE){
    const explicit=localPath(env.BLENDER_EXE);
    if(!explicit||win.basename(explicit).toLowerCase()!=='blender.exe')throw Error('BLENDER_EXE 必须指向本地 blender.exe');
    paths=[explicit];
  }else if(windows)paths=await candidates(env,home,info,fs);
  else paths=['/Applications/Blender.app/Contents/MacOS/Blender',posix.join(home,'Applications/Blender.app/Contents/MacOS/Blender')];
  const valid=[];
  for(const exe of paths.slice(0,32)){
    const stat=await fs.lstat(exe).catch(()=>null);
    if(!stat?.isFile())continue;
    const cwd=path.dirname(exe);
    if(windows){
      const names=await fs.readdir(cwd).catch(()=>[]);
      if(!names.some(n=>/^[45]\.\d+$/.test(n)))continue;
    }
    try {
      const {stdout}=await runFile(exe,['--version'],{...opts,cwd,timeout:10000});
      const m=/^Blender ([45])\.(\d+)\.(\d+)(?: LTS)?\s*$/m.exec(stdout);
      if(!m||(m[1]==='4'&&Number(m[2])<2))continue;
      valid.push({exe,version:m[0].trim(),documents,opts:{...opts,cwd}});
    }catch{/* A broken installation must not mask a working one. */}
  }
  if(!valid.length)throw Object.assign(Error('未找到可用的 Blender 4.2–5.x，请检查安装位置'),{code:'BLENDER_MISSING'});
  return valid.sort((a,b)=>b.version.localeCompare(a.version,'en',{numeric:true}))[0];
}
