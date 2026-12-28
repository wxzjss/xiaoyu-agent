// 【1.1.73 门禁】DevKit 造包「装不上」根治三件套守门（手机版 DevKit）
//   背景：桌面复刻（aapt2 34 + 真 Java assembleApk + 真 ApkSigner）三层 badging/apksigner v2 全绿、
//        偏移对齐正常——即桌面工具链那条路没问题；手机端包来自随包 arm64 aapt2/zipalign，
//        桌面无法复现，故防线改为「封口自检」：成品落盘后、报成功/拉安装器之前，
//        用与系统安装器同一条路的 getPackageArchiveInfo 自检，读不通就不许交付。
//   ① copyFile 原子写（临时文件+fsync+字节数核对+rename），杜绝截断成品冒充成功
//   ② verifyBuiltApk 封口自检两关：ZIP 结构逐条读通 + resources.arsc 不压缩 + 系统解析非空（包名/签名）
//   ③ 构建收尾与安装入口两处都接自检；校验器权限正则修掉字符类 bug（[^")+] 把闭括号写进了类里）
import { readFileSync } from 'node:fs';

const RD = (p) => readFileSync(p, 'utf8');
const devkit = RD('mobile/app/src/main/java/com/xiaoyu/agent/mobile/self/DevKit.java');

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

console.log('== ① copyFile 原子写 ==');
ok('临时文件写 + fsync + 字节核对 + rename',
  devkit.includes('.tmp-') && /getFD\(\)\.sync\(\)/.test(devkit) && devkit.includes('copied != expected') && /\.renameTo\(dst\)/.test(devkit));
ok('拷贝失败抛错不静默（throw new IOException 字节数）',
  /throw new IOException\("拷贝不完整/.test(devkit));

console.log('== ② verifyBuiltApk 封口自检 ==');
ok('自检函数在', /private static String verifyBuiltApk\(Context c, File apk\)/.test(devkit));
ok('① ZIP 逐条目读通（ZipFile + drain）', /new java\.util\.zip\.ZipFile\(apk\)/.test(devkit));
ok('resources.arsc 必须 STORED 不压缩', /e\.getMethod\(\) != ZipEntry\.STORED/.test(devkit));
ok('缺 manifest/dex/arsc 逐项报错', devkit.includes('缺 AndroidManifest.xml') && devkit.includes('缺 classes.dex') && devkit.includes('缺 resources.arsc'));
ok('② 系统解析关：getPackageArchiveInfo + MATCH_ALL',
  /getPackageArchiveInfo\(/.test(devkit) && /MATCH_ALL/.test(devkit));
ok('包名为空拦、签名为空拦',
  devkit.includes('包名为空') && /signatures == null/.test(devkit));

console.log('== ③ 两处接线 ==');
ok('构建收尾接自检（不过不报成功）', devkit.includes('verifyBuiltApk(c, finalApk)'));
ok('installApk 入口接自检', devkit.includes('verifyBuiltApk(c, apk)'));

console.log('== ④ 校验器正则 bug 已修 ==');
ok('旧坏正则 [^")+] 已消除', !devkit.includes('[^")+]'));
ok('权限正则为正确的 [^"]+', devkit.includes('android:name=\\"([^\\"]+)\\"'));

console.log(`\n结果: ${pass} 过 / ${fail} 败`);
process.exit(fail > 0 ? 1 : 0);
