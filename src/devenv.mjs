import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 【本机开发环境】2026-12-24 主人要求：「给她相关的环境」。
 *
 * 为什么要有这一块：她以前不知道 JDK21 在哪儿、Android SDK 在哪儿、gradle 怎么调，
 * 每次要编手机版都得让主人贴一遍路径，或者自己瞎找一圈。
 * 现在把「这台机器上真能用的工具链」探一次、拼成几句话挂进上下文 ——
 * 她照着自己就能跑 gradle / 离线哨兵 / 桌面打包。
 *
 * 三条底线：
 *   1. **只写探到的**：目录/文件不存在就不写那一条，绝不编一个看起来像样的路径；
 *   2. **写明坑**：环境变量 JAVA_HOME 现在指向的如果不是 JDK21，要点出来
 *      （编 Android 必须显式 export，不然 AGP 会报 JDK 版本不够）；
 *   3. **别每轮都扫盘**：结果 10 分钟内不会变，缓存住；放在恒定块区（_docs 旁边），
 *      不许排到会变的块后面，否则每说一句话就废一次前缀缓存。
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TTL_MS = 10 * 60 * 1000;
let _cache = { at: 0, text: '' };

const isDir = (p) => { try { return !!p && fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = (p) => { try { return !!p && fs.statSync(p).isFile(); } catch { return false; } };

/** Windows 盘符路径 → Git Bash 认的 /d/... 写法（只给命令示例用，展示仍用原路径）。 */
function toMsys(p) {
  const m = /^([A-Za-z]):\\(.*)$/.exec(String(p || ''));
  if (!m) return String(p || '');
  return '/' + m[1].toLowerCase() + '/' + m[2].replace(/\\/g, '/');
}

/** 在目录下列出子目录，出错当空。 */
function subdirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch { return []; }
}

/** 找 JDK：优先名字里带 21 的；JDK 根目录判断靠 bin/javac(.exe) 或 release 文件。 */
function findJdk21() {
  const looksJdk = (p) => isFile(path.join(p, 'bin', 'javac.exe')) || isFile(path.join(p, 'bin', 'javac'));
  const envJh = process.env.JAVA_HOME || '';
  const cands = [];
  /* D:\jdk21\* 与 D:\jdk* —— 这台机器实际就是这么放的 */
  for (const base of ['D:\\', 'C:\\']) {
    for (const name of subdirs(base)) {
      if (/^jdk/i.test(name)) cands.push(path.join(base, name));
    }
  }
  for (const sub of subdirs('D:\\jdk21')) cands.push(path.join('D:\\jdk21', sub));
  /* 按「21」优先 + 版本号大的优先 */
  const scored = cands
    .filter(looksJdk)
    .map((p) => ({ p, score: /21/.test(path.basename(p)) ? 2 : 0 }))
    .sort((a, b) => b.score - a.score || b.p.localeCompare(a.p, 'en', { numeric: true }));
  const pick = (scored[0] && scored[0].p) || '';
  return { pick, envJh };
}

/** 找 Android SDK：ANDROID_HOME / ANDROID_SDK_ROOT / mobile/local.properties 的 sdk.dir / 常见路径。 */
function findSdk() {
  const tryList = [];
  if (process.env.ANDROID_HOME) tryList.push(process.env.ANDROID_HOME);
  if (process.env.ANDROID_SDK_ROOT) tryList.push(process.env.ANDROID_SDK_ROOT);
  try {
    const lp = fs.readFileSync(path.join(ROOT, 'mobile', 'local.properties'), 'utf8');
    const m = /^\s*sdk\.dir\s*=\s*(.+?)\s*$/m.exec(lp);
    if (m) tryList.push(m[1].replace(/\\\\/g, '\\'));
  } catch {}
  tryList.push('D:\\AndroidSdk', path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk'));
  for (const p of tryList) {
    if (isDir(p) && isDir(path.join(p, 'platforms'))) {
      let platforms = [];
      try { platforms = fs.readdirSync(path.join(p, 'platforms')).filter((x) => /^android-\d+$/.test(x)).sort(); } catch {}
      return { dir: p, platforms };
    }
  }
  return { dir: '', platforms: [] };
}

/** 找 gradle：先项目自带 wrapper，再 ~/.gradle/wrapper/dists 下各 gradle 分发包的 bin/gradle（命令都在 Git Bash 里跑，优先不带 .bat 的）。 */
function findGradle() {
  const local = path.join(ROOT, 'mobile', 'gradlew');
  if (isFile(local)) return { kind: 'wrapper', path: local };
  const dists = path.join(os.homedir(), '.gradle', 'wrapper', 'dists');
  for (const d of subdirs(dists).filter((x) => /^gradle-/i.test(x)).sort().reverse()) {
    const d1 = path.join(dists, d);
    for (const h of subdirs(d1)) {
      for (const g of subdirs(path.join(d1, h)).filter((x) => /^gradle-/i.test(x)).sort().reverse()) {
        const bin = path.join(d1, h, g, 'bin', 'gradle');
        if (isFile(bin)) return { kind: 'dist', path: bin };
        const bat = path.join(d1, h, g, 'bin', 'gradle.bat');
        if (isFile(bat)) return { kind: 'dist', path: bat };
      }
    }
  }
  return { kind: '', path: '' };
}

/** 拼「本机开发环境」那一段。拿不到关键东西（Windows 或 node 之外全无）时返回空串，别塞噪声。 */
function build() {
  if (process.platform !== 'win32') {
    return [
      '【本机开发环境】',
      '· 系统：' + process.platform + '（' + process.arch + '），Node ' + process.version,
      '· 项目根目录：' + ROOT,
    ].join('\n');
  }
  const jdk = findJdk21();
  const sdk = findSdk();
  const gr = findGradle();
  const lines = ['【本机开发环境】下面这些是这台机器上真探到的路径，自己编 / 跑这个项目直接照用，不用再问主人。'];
  lines.push('· 系统：Windows（命令用 Git Bash；/d/xxx 就是 D:\\xxx）；Node ' + process.version + '。');
  lines.push('· 项目根目录：' + ROOT + '。');
  if (jdk.pick) {
    lines.push('· JDK 21：' + jdk.pick + (jdk.envJh && path.resolve(jdk.envJh).toLowerCase() !== path.resolve(jdk.pick).toLowerCase()
      ? '。⚠️ 当前环境变量 JAVA_HOME 指向 ' + jdk.envJh + '（不是 21），编 Android 必须显式 export JAVA_HOME=' + toMsys(jdk.pick) + '。'
      : '。'));
  } else {
    lines.push('· 没探到 JDK 21（编 Android 需要它）。');
  }
  if (sdk.dir) {
    lines.push('· Android SDK：' + sdk.dir + (sdk.platforms.length ? '（' + sdk.platforms.join('、') + '）' : '') + '。');
  } else {
    lines.push('· 没探到 Android SDK（ANDROID_HOME 和 mobile/local.properties 都没有）。');
  }
  if (gr.path) {
    lines.push('· Gradle：' + gr.path + (gr.kind === 'dist' ? '（wrapper 分发的二进制，直接调它；加 --offline）。' : '。'));
  }
  if (jdk.pick && sdk.dir && gr.path) {
    lines.push('· 编手机版：cd ' + toMsys(path.join(ROOT, 'mobile')) + ' && export JAVA_HOME=' + toMsys(jdk.pick)
      + ' ANDROID_HOME=' + toMsys(sdk.dir) + ' && ' + toMsys(gr.path) + ' :app:assembleRelease --offline -q');
    lines.push('· 离线哨兵：cd ' + toMsys(path.join(ROOT, 'mobile', 'docs', 'offline-checks')) + ' && JAVA_HOME=' + toMsys(jdk.pick) + ' bash run.sh');
  }
  lines.push('· 打包桌面端：cd ' + toMsys(ROOT) + ' && rm -rf dist/installer/win-unpacked && npm run pack:exe');
  return lines.join('\n');
}

/** 取「本机开发环境」块（带 10 分钟缓存）；任何异常都返回空串，绝不让它拖垮这一轮。 */
export function devEnvText() {
  const now = Date.now();
  if (_cache.at && now - _cache.at < TTL_MS) return _cache.text;
  let text = '';
  try { text = build(); } catch (e) {
    try { console.warn('[devenv] 探测失败（不影响这一轮）：' + String((e && e.message) || e)); } catch {}
    text = '';
  }
  _cache = { at: now, text };
  return text;
}
