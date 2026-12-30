import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {findBlender} from './runtime.mjs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const run=promisify(execFile);
const here=fileURLToPath(new URL('.',import.meta.url));
const base=['--background','--factory-startup','--disable-autoexec','--threads','6','--python-exit-code','2'];
export function validate(input){
  if (!input || Array.isArray(input) || typeof input!=='object' || Object.keys(input).some(k=>!['product','glaze','format','elevation','variant'].includes(k))) throw Error('仅接受产品、配色、画幅和俯角');
  const {product='cup',glaze='jade',format='square'}=input;
  if(!['cup','perfume','can'].includes(product))throw Error('暂不支持该产品');
  const {elevation=product==='cup'?38:product==='can'?20:14}=input;
  const [low,high]=product==='cup'?[25,67]:[12,35];
  if (!['jade','cobalt','clay','ivory'].includes(glaze)||!['square','portrait'].includes(format)||!Number.isInteger(elevation)||elevation<low||elevation>high) throw Error(`请核对配色、画幅和 ${low} 至 ${high} 度的整数俯角`);
  const {variant}=input;
  if (variant!==undefined && (variant===glaze || !['jade','cobalt','clay','ivory'].includes(variant))) throw Error('请指定另一种釉色');
  return {product,glaze,format,elevation,variant};
}
export function checkGLB(data,product='cup'){
  if(data.toString('ascii',0,4)!=='glTF'||data.readUInt32LE(4)!==2||data.readUInt32LE(8)!==data.length||data.toString('ascii',16,20)!=='JSON') throw Error('GLB 文件不完整');
  const doc=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
  const [part,count,mm]={cup:['Saucer',6,149],perfume:['Flacon',12,66],can:['Can',17,66]}[product];
  if(doc.meshes?.length!==count||doc.cameras?.length||doc.buffers.some(b=>b.uri))throw Error('模型对象或依赖不符');
  const body=doc.nodes.find(n=>n.name===part);
  const position=doc.meshes[body.mesh].primitives[0].attributes.POSITION;
  const {max,min}=doc.accessors[position];
  const diameter=(max[0]-min[0])*(body.scale?.[0]??1);
  if(!Number.isFinite(diameter)||Math.abs(diameter*1000-mm)>1)throw Error('GLB 单位不符');
  return Math.round(diameter*1000);
}
export async function execute(action,input={}){
  if(!['inspect','create'].includes(action))throw Error('未知操作');
  const spec=validate(input);
  const {exe:blender,opts,documents,version}=await findBlender();
  if(action==='inspect')return {version,platform:process.platform};
  const root=join(documents,'Blender自动化助手');
  await mkdir(root,{recursive:true});
  const folder=await mkdtemp(join(root,spec.product+'-'+spec.glaze+'-'));
  await writeFile(join(folder,'recipe.json'),JSON.stringify(spec),{flag:'wx'});
  await run(blender,[...base,'--python',join(here,'scene.py'),'--',folder],opts);
  const blend=join(folder,'studio.blend');
  const hash=async()=>createHash('sha256').update(await readFile(blend)).digest('hex');
  const initial=await hash();
  await run(blender,[...base,blend,'--python',join(here,'verify.py'),'--',folder],opts);
  if(initial!==await hash())throw Error('导出改变了原件');
  async function checkFiles(folder){
    const png=await readFile(join(folder,'preview.png'));
    const dims=[png.readUInt32BE(16),png.readUInt32BE(20)];
    if(png.readUInt32BE(0)!==0x89504e47||dims.join('x')!==(spec.format==='square'?'960x960':'864x1080'))throw Error('预览尺寸错误');
    const diameter=checkGLB(await readFile(join(folder,'product.glb')),spec.product);
    return {folder,product:spec.product,dims,diameter_mm:diameter,...JSON.parse(await readFile(join(folder,'check.json'),'utf8'))};
  }
  const result=await checkFiles(folder);
  if(spec.variant){
    const copy=join(folder,'variant');
    await mkdir(copy);
    await writeFile(join(copy,'recipe.json'),JSON.stringify({...spec,glaze:spec.variant,variant:undefined}),{flag:'wx'});
    await run(blender,[...base,blend,'--python',join(here,'recolor.py'),'--',copy],opts);
    await run(blender,[...base,join(copy,'studio.blend'),'--python',join(here,'verify.py'),'--',copy],opts);
    result.variant=await checkFiles(copy);
    if(initial!==await hash()||result.color.join()===result.variant.color.join()||result.geometry!==result.variant.geometry)throw Error('改色复验失败');
  }
  return result;
}
