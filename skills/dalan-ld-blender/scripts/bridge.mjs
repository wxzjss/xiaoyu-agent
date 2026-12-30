import {createHash,randomBytes} from 'node:crypto';
import {mkdir,readFile,writeFile,unlink,readdir,stat,realpath} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execute,validate} from './local.mjs';

const actionFor=spec=>spec.product==='cup'?'blender_cup':'blender_model';
const digest=x=>createHash('sha256').update(x).digest('base64url');
const key=/^[a-zA-Z0-9_-]{43}$/;
export function bridge({directory=join(homedir(),'.dalan-blender','pending'),origin='https://ai.q14.cn',perform=execute,now=Date.now}={}){
  if(origin!=='https://ai.q14.cn'&&!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))throw Error('无效服务地址');
  async function post(step,data){
    const res=await fetch(origin+'/workbuddy/editor/'+step,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    return res.ok && (await res.json()).accepted===true;
  }
  return async (mode,input)=>{
    if(mode==='inspect'&&input===undefined)return perform('inspect');
    if(mode==='prepare'){
      const spec=validate(input);
      const action=actionFor(spec);
      if(action==='blender_model' && spec.variant)throw Error('每次建模只交付一种配色');
      await perform('inspect');
      await mkdir(directory,{recursive:true,mode:0o700});
      for(const name of await readdir(directory)){
        if(!name.endsWith('.json')||!key.test(name.slice(0,-5)))continue;
        const path=join(directory,name);
        if((await stat(path).catch(()=>null))?.mtimeMs<now()-1800000)await unlink(path).catch(()=>{});
      }
      const nonce=randomBytes(32).toString('base64url');
      const proof=digest(nonce+JSON.stringify(spec));
      const challenge=digest(proof);
      await writeFile(join(directory,challenge+'.json'),JSON.stringify({nonce,spec,until:now()+1800000}),{flag:'wx',mode:0o600});
      return action==='blender_cup'?{action,challenge}:{action,challenge,product:spec.product,glaze:spec.glaze,format:spec.format,elevation:spec.elevation};
    }
    if(mode!=='run'||typeof input!=='string'||!key.test(input))throw Error('只能使用本次准备结果');
    const file=join(directory,input+'.json');
    const pending=JSON.parse(await readFile(file,'utf8'));
    const proof=digest(pending.nonce+JSON.stringify(pending.spec));
    if(digest(proof)!==input||now()>=pending.until)throw Error('准备已过期');
    const spec=validate(pending.spec);
    const action=actionFor(spec);
    const claim={action,proof};
    if(!await post('claim',action==='blender_cup'?claim:{...claim,spec}))throw Error('未获许可或已经执行，请检查原结果');
    await unlink(file);
    let result;
    try{result=await perform('create',spec);}finally{
      const reported=await post('report',{...claim,outcome:result?'returned':'unknown'}).catch(()=>false);
      if(result)result.reported=reported;
    }
    return result;
  };
}
// The positional form avoids PowerShell and cmd.exe JSON quoting differences.
export function cliInput(mode,argv){
  if(mode==='prepare'&&argv.length>=4&&argv.length<=5){
    const [product,glaze,format,angle,variant]=argv;
    if(!/^\d{2}$/.test(angle))throw Error('俯角无效');
    return {product,glaze,format,elevation:Number(angle),...(variant?{variant}:{})};
  }
  if(argv.length>1)throw Error('参数过多');
  return mode==='prepare'?JSON.parse(argv[0]):argv[0];
}
// Junctions on Windows and /var on macOS may alias the actual script path.
const main=process.argv[1] && await realpath(process.argv[1]).catch(()=>null);
if(main && main===await realpath(fileURLToPath(import.meta.url))){
  try{
    const [mode,...args]=process.argv.slice(2);
    console.log(JSON.stringify(await bridge()(mode,cliInput(mode,args))));
  }catch(e){
    console.error(e.code==='BLENDER_MISSING'?e.message:e.code==='ENOENT'?'找不到 Blender 或准备记录，请检查安装及原任务。':'操作未完成，请核对许可、参数及输出目录，勿重复执行。');
    process.exitCode=1;
  }
}
