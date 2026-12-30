// 【1.1.120 门禁】手机版本号同步 + 更新死循环防复发：
//   ① 活代码断言：scripts/release.mjs 的 APK 内部版本守卫、--mobile-version 同步拦截、显式沿用开关都在
//   ② 活代码断言：Updater.java 更新检查确实拿「远端 tag_name vs 本地 versionName」比对（守卫要防的就是这条比对面）
//   ③ 候选 APK 断言：dist/mobile-candidate-<ver>/XiaoyuAgent-<ver>-Mobile.apk 内部 versionName/versionCode
//      必须与 mobile/app/build.gradle 一致（构好在才断言；缺失即 FAIL，提醒先按下一版版号重编候选包）
//   ④ 守卫正反功能验证：import release.mjs 的 assertMobileApkVersion，拿真实 APK 试一致(放行)/不一致(抛错)/显式放行
// 剥注释后判活代码：只留非注释行再匹配，避免注释里的一句口号骗过门禁。
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/** 剥行注释与块注释（不处理字符串内的 //，本仓守卫断言对象都是代码标识符，足够用）。 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => {
      const i = l.indexOf('//');
      return i >= 0 ? l.slice(0, i) : l;
    })
    .join('\n');
}

const RD = (p) => readFileSync(p, 'utf8');
const releaseSrc = stripComments(RD(join(ROOT, 'scripts/release.mjs')));
const updaterSrc = stripComments(RD(join(ROOT, 'mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/Updater.java')));
const gradleSrc = stripComments(RD(join(ROOT, 'mobile/app/build.gradle')));

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

console.log('== ① release.mjs 发版守卫（活代码） ==');
ok('守卫函数 assertMobileApkVersion 存在且导出', /export function assertMobileApkVersion\(/.test(releaseSrc));
ok('读 APK 内部版本号走 aapt2 dump badging', /export function readApkVersionName\(/.test(releaseSrc) && /dump', 'badging'/.test(releaseSrc));
ok('不一致默认抛错拦截（文案含「已拦截发版」）', /内部版本号不一致，已拦截发版/.test(releaseSrc) && /inner !== expectVersion && !allowMismatch/.test(releaseSrc));
ok('发版链真调用守卫（files 里找 Mobile apk 后校验）', /assertMobileApkVersion\(mobileApk\.abs, mobileVersion/.test(releaseSrc));
ok('--mobile-version 与桌面版号不一致拦截', /mobileVersion !== VERSION/.test(releaseSrc) && /桌面版号/.test(releaseSrc) && /不一致，已拦截/.test(releaseSrc));
ok('显式沿用开关名在', /allow-mobile-version-mismatch-in-release/.test(releaseSrc));
ok('import 时不自动跑 main（门禁能借函数）', /_isMain/.test(releaseSrc));

console.log('== ② Updater.java 更新比对面（活代码，守卫防的就是这条） ==');
ok('远端版本取自 tag_name（API 渠道）', /optString\("tag_name"/.test(updaterSrc));
ok('本地版本取自 PackageInfo.versionName', /getPackageInfo\(host\.getPackageName\(\), 0\)\.versionName/.test(updaterSrc));
ok('比对点 compare(remote, local) <= 0 判已最新', /compare\(info\.remoteVersion, info\.localVersion\) <= 0/.test(updaterSrc));
ok('判有新版回执文案在', /有新版本 /.test(updaterSrc) && /现在是 /.test(updaterSrc));
ok('下载后 verify() 还查 versionCode 必须变大', /newCode <= curCode/.test(updaterSrc));

console.log('== ③ build.gradle 与候选 APK 内部版本号 ==');
const vmName = gradleSrc.match(/versionName\s+'([^']+)'/);
const vmCode = gradleSrc.match(/versionCode\s+(\d+)/);
ok('build.gradle 读到 versionName/versionCode', !!vmName && !!vmCode);
const gVer = vmName ? vmName[1] : '';
const gCode = vmCode ? vmCode[1] : '';
console.log(`  build.gradle: versionName=${gVer} versionCode=${gCode}`);
const candDir = join(ROOT, 'dist', `mobile-candidate-${gVer}`);
const candName = `XiaoyuAgent-${gVer}-Mobile.apk`;
const candPath = join(candDir, candName);
ok(`候选包存在 dist/mobile-candidate-${gVer}/${candName}`, existsSync(candPath));

let rel;
try {
  rel = await import(pathToFileURL(join(ROOT, 'scripts/release.mjs')).href);
  ok('release.mjs 可 import 且导出守卫三件', typeof rel?.assertMobileApkVersion === 'function' && typeof rel?.readApkVersionName === 'function' && typeof rel?.findAapt2 === 'function');
} catch (e) {
  ok('release.mjs 可 import（失败：' + e.message + '）', false);
}

if (rel && existsSync(candPath)) {
  let innerName = '', innerOut = '';
  try { innerName = rel.readApkVersionName(candPath); } catch (e) { innerName = 'ERR:' + e.message; }
  ok(`候选 APK 内部 versionName=${innerName} 与 build.gradle 一致`, innerName === gVer);
  console.log('== ④ 守卫正反功能验证（真跑校验函数） ==');
  try {
    const r = rel.assertMobileApkVersion(candPath, gVer, false);
    ok(`正向：期望 ${gVer} 放行，返回 ${r}`, r === gVer);
  } catch (e) { ok('正向放行（抛了：' + e.message + '）', false); }
  const wrongVer = gVer === '1.1.120' ? '1.1.119' : '1.1.120';
  try {
    rel.assertMobileApkVersion(candPath, wrongVer, false);
    ok(`反向：期望 ${wrongVer} 应拦截却放行了`, false);
  } catch (e) {
    ok(`反向：期望 ${wrongVer} 被拦截（${e.message.slice(0, 60)}…）`, /不一致，已拦截发版/.test(e.message));
  }
  try {
    const r2 = rel.assertMobileApkVersion(candPath, wrongVer, true);
    ok(`显式沿用：allowMismatch=true 放行并返回真值 ${r2}`, r2 === gVer);
  } catch (e) { ok('显式沿用放行（抛了：' + e.message + '）', false); }
}

console.log(`\ncheck-mobile-version-sync: ${pass} pass, ${fail} fail`);
if (fail) process.exit(1);
