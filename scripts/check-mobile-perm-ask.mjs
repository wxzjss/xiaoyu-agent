// 【1.1.72 门禁】手机版「AI 代主人请求权限并等结果」四路守门：
//   ① 存储：工具路走 askAllFilesAccessAndWait（等结果），拒绝时如实失败不假装「再调一次就行」
//   ② 定位：工具路走 askLocationAccessAndWait，天气/位置给了就当场往下干
//   ③ 省电：首次启动自动请求无限制（只弹一次，清单有 REQUEST_IGNORE_BATTERY_OPTIMIZATIONS）
//   ④ APK 规范：DevKit 构建前回读校验（根标签三件套、icon 资源真实存在、零无用权限白名单）
// 静态核对源码接线：方法名、注册点、回路放 latch 点、Manifest 声明、DevKit 校验函数。
import { readFileSync } from 'node:fs';

const RD = (p) => readFileSync(p, 'utf8');
const local = RD('mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java');
const mfiles = RD('mobile/app/src/main/java/com/xiaoyu/agent/mobile/files/MobileFiles.java');
const life = RD('mobile/app/src/main/java/com/xiaoyu/agent/mobile/life/LifeTools.java');
const video = RD('mobile/app/src/main/java/com/xiaoyu/agent/mobile/video/VideoTools.java');
const devkit = RD('mobile/app/src/main/java/com/xiaoyu/agent/mobile/self/DevKit.java');
const manifest = RD('mobile/app/src/main/AndroidManifest.xml');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

console.log('== ① 界面层：等结果的两条路 ==');
ok('存储等结果方法存在', /boolean askAllFilesAccessAndWait\(\)/.test(local));
ok('定位等结果方法存在', /boolean askLocationAccessAndWait\(\)/.test(local));
ok('pending latch 字段在', /pendingPermLatch/.test(local) && /pendingPermKind/.test(local));
ok('latch 等待带 120 秒硬超时', /latch\.await\(120,/.test(local));
ok('同一时刻只允许一个 pending（撞车直接 false）',
  /pendingPermLatch != null && pendingPermLatch\.getCount\(\) > 0\) return false/.test(local));
ok('releasePendingPerm 只放对应 kind',
  /kind != null && !kind\.equals\(pendingPermKind\)\) return/.test(local));
ok('定位弹窗两个按钮 + 取消都放 latch',
  (local.match(/releasePendingPerm\("location"\)/g) || []).length >= 3);
ok('存储弹窗两个按钮 + 跳页失败都放 latch',
  (local.match(/releasePendingPerm\("files"\)/g) || []).length >= 4);
ok('运行时权限结果回路放 latch（存储）',
  /REQ_STORAGE_PERM[\s\S]{0,600}releasePendingPerm\("files"\)/.test(local));
ok('运行时权限结果回路放 latch（定位）',
  /REQ_LOCATION_PERM[\s\S]{0,900}releasePendingPerm\("location"\)/.test(local));
ok('onResume 从系统页回来放 files latch',
  /onResume\(\)[\s\S]{0,1200}"files"\.equals\(pendingPermKind\)\) releasePendingPerm\("files"\)/.test(local));
ok('老路 Fire 保留（界面按钮走只弹不等）',
  /askAllFilesAccessFire\(\)/.test(local) && /askLocationAccessFire\(\)/.test(local));
ok('兼容别名 askAllFilesAccess/askLocationAccess 还在（老调用点可编译）',
  /private void askAllFilesAccess\(\)/.test(local) && /private void askLocationAccess\(\)/.test(local));

console.log('== ② 工具注册改走等结果 ==');
ok('MobileFiles 注册走 AndWait', local.includes('MobileFiles.tools(this, this::askAllFilesAccessAndWait)'));
ok('VideoTools 注册走 AndWait', local.includes('VideoTools.tools(this, this::askAllFilesAccessAndWait)'));
ok('LifeTools 注册走 AndWait', local.includes('LifeTools.tools(this, this::askLocationAccessAndWait)'));
ok('旧 Runnable 注册无残留', !local.includes('this::askAllFilesAccess)') && !local.includes('this::askLocationAccess)'));

console.log('== ③ MobileFiles：拿到权限当场续跑 ==');
ok('签名升为 BooleanSupplier', /final java\.util\.function\.BooleanSupplier askAccess/.test(mfiles));
ok('ensureAccess 等结果口在', /private static boolean ensureAccess\(java\.util\.function\.BooleanSupplier askAccess\)/.test(mfiles));
ok('失败话术改成如实拒绝（不再喊再调一次）', /noAccessRefusedMsg/.test(mfiles) && !/开完再调一次/.test(mfiles));
ok('无权限分支都先 ensureAccess 再决定', (mfiles.match(/if \(!ensureAccess\(askAccess\)\)/g) || []).length >= 7);
ok('download 签名带 askAccess 且内部先等再落盘', /download\(Context c, String urlStr, String pathArg,\s*\n?\s*java\.util\.function\.BooleanSupplier askAccess\)/.test(mfiles));
ok('HLS 转发带 askAccess', mfiles.includes('downloadHls(c, urlStr.trim(), pathArg, askAccess)'));
ok('notifyAsk 旧口已删净', !mfiles.includes('notifyAsk'));

console.log('== ④ LifeTools：定位给了当场往下干 ==');
ok('签名升为 BooleanSupplier', /final java\.util\.function\.BooleanSupplier askLocation/.test(life));
ok('天气：等到权限重新 deviceFix', /grantedNow[\s\S]{0,200}fix = deviceFix\(ctx\)/.test(life));
ok('位置：等到权限重新查权限位', /grantedNow[\s\S]{0,400}ACCESS_FINE_LOCATION/.test(life));
ok('拒绝话术如实（不再喊再调一次）', !/再调一次 get_weather/.test(life) && !/再调一次 get_location/.test(life));
ok('工具说明同步「等主人点完」', life.includes('等主人点完'));

console.log('== ⑤ VideoTools：checkAccess 等结果 ==');
ok('签名升为 BooleanSupplier', /final java\.util\.function\.BooleanSupplier askAccess/.test(video));
ok('checkAccess 等结果且复查权限', /granted = askAccess\.getAsBoolean\(\)/.test(video) && /!MobileFiles\.hasAllFilesAccess\(ctx\)/.test(video));
ok('downloadHls 签名带 askAccess', /downloadHls\(Context ctx, String urlStr, String pathArg,\s*\n?\s*java\.util\.function\.BooleanSupplier askAccess\)/.test(video));
ok('工具内 HLS 调用转发 askAccess', video.includes('downloadHls(ctx, args.optString("url", ""), args.optString("path", ""), askAccess)'));

console.log('== ⑥ 省电无限制首启请求 ==');
ok('maybeAskBatteryUnrestricted 方法在', /private void maybeAskBatteryUnrestricted\(\)/.test(local));
ok('onCreate 调了（紧挨 DevKit seedRecipe）',
  /seedRecipe\(this\);\s*\n\s*\/\* 【1\.1\.72 加】首次启动自动请求把省电策略改为无限制[\s\S]{0,120}maybeAskBatteryUnrestricted\(\)/.test(local));
ok('已豁免（isIgnoringBatteryOptimizations）就不再弹', /isIgnoringBatteryOptimizations\(getPackageName\(\)\)/.test(local));
ok('只弹一次记账 batAskDone', /K_BAT_ASK = "batAskDone"/.test(local) && /putBoolean\(K_BAT_ASK, true\)/.test(local));
ok('跳系统电池页 ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  local.includes('ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'));
ok('Manifest 声明 REQUEST_IGNORE_BATTERY_OPTIMIZATIONS 权限',
  manifest.includes('android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'));

console.log('== ⑦ APK 制作规范（DevKit） ==');
ok('validateProjectManifest 校验函数在', /private static String validateProjectManifest\(/.test(devkit));
ok('buildApk 开头调校验（manifest 存在后）',
  /if \(!manifest\.isFile\(\)\)[^\n]*\n[\s\S]{0,600}validateProjectManifest\(proj, manifest\)/.test(devkit));
ok('根标签缺 package 硬报错', /根标签上缺 package 属性/.test(devkit));
ok('根标签缺 versionCode 硬报错', /根标签上缺 android:versionCode/.test(devkit));
ok('根标签缺 versionName 硬报错', /根标签上缺 android:versionName/.test(devkit));
ok('icon 指向不存在硬报错（含 mipmap 分支）',
  /@mipmap\//.test(devkit) && /指向的图标不存在/.test(devkit) && /resourceExists\(proj, "mipmap"/.test(devkit));
ok('drawable 图标同样核对', /resourceExists\(proj, "drawable"/.test(devkit));
ok('零无用权限白名单外硬报错', /APK_PERM_WHITELIST/.test(devkit) && /零无用权限/.test(devkit));
ok('骨架 Manifest 根上带 versionCode/versionName',
  devkit.includes('android:versionCode=') && devkit.includes('android:versionName='));
ok('配方含 APK 制作规范整节', (devkit.match(/APK 制作规范/g) || []).length >= 3);
ok('老配方没有规范节时下次启动刷新（版本号守门）',
  /prev\.contains\("APK 制作规范"\)/.test(devkit));

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
