/**
 * Electron 主进程 —— 起服务、开窗口、兜异常。
 *
 * 安全基线（不商量）：
 *   contextIsolation: true   —— 渲染进程碰不到 Node
 *   nodeIntegration: false   —— 同上
 *   sandbox: true            —— 渲染进程跑在 OS 沙箱里
 *   webSecurity: true        —— 别关，关了 CSP 就白写了
 */
const { app, BrowserWindow, shell, dialog, ipcMain, Notification } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

/**
 * 启动日志 —— GUI 程序没有 stderr，出问题只能靠这个文件。
 * 位置：%APPDATA%/小鱼Agent/startup.log
 */
const BOOT_LOG = path.join(process.env.APPDATA || process.env.HOME || '.', '小鱼Agent-v1', 'startup.log');
function bootLog(msg) {
  try {
    fs.mkdirSync(path.dirname(BOOT_LOG), { recursive: true });
    fs.appendFileSync(BOOT_LOG, `${new Date().toISOString()} [${process.pid}] ${msg}\n`);
  } catch {
    /* noop */
  }
}
bootLog('=== main.cjs 开始加载 ===');
bootLog('resourcesPath=' + (process.resourcesPath || 'n/a') + ' defaultApp=' + String(process.defaultApp) + ' execPath=' + process.execPath);

/**
 * 防御：如果不是在 Electron 里跑，说明 ELECTRON_RUN_AS_NODE 之类的变量在作祟。
 * 直接说清楚，别让用户对着「Cannot read properties of undefined (reading 'whenReady')」发呆。
 */
if (!process.versions.electron) {
  bootLog('FATAL: 不是 electron 进程');
  console.error(
    '\n[启动失败] 当前进程不是 Electron。\n' +
      '原因：环境变量 ELECTRON_RUN_AS_NODE 被设置了。\n' +
      '解决：用 start.bat，或者 `npm start`（会自己清掉这个变量）。\n'
  );
  process.exit(1);
}
bootLog('electron ok, version=' + process.versions.electron);

/* 关掉一堆没用的警告，留真正的错误 */
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = '';

let mainWindow = null;
let backend = null;
let pendingClose = false;

/* 窗口状态文件：记住大小和位置，下次照着开 */
const WIN_STATE = path.join(process.env.APPDATA || process.env.HOME || '.', '小鱼Agent-v1', 'window.json');

function loadWinState() {
  try {
    return JSON.parse(fs.readFileSync(WIN_STATE, 'utf8'));
  } catch {
    return null;
  }
}

function saveWinState(win) {
  try {
    if (!win || win.isDestroyed()) return;
    const b = win.getNormalBounds ? win.getNormalBounds() : win.getBounds();
    const state = { ...b, maximized: win.isMaximized() };
    fs.mkdirSync(path.dirname(WIN_STATE), { recursive: true });
    fs.writeFileSync(WIN_STATE, JSON.stringify(state), 'utf8');
  } catch {
    /* noop */
  }
}

/**
 * 单实例锁 —— 防止开两个窗口抢同一个端口。
 * 第二个实例直接把已有窗口叫到前面然后退出。
 */
const gotLock = app.requestSingleInstanceLock();
bootLog('singleInstanceLock=' + gotLock);
if (!gotLock) {
  bootLog('已有实例在跑，本实例退出');
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

/** 起后端（ESM，动态 import）
 *
 * 注意：Windows 上不能把 `D:\...` 直接丢给 import()，
 * ESM loader 只认 file:// URL，否则报 ERR_UNSUPPORTED_ESM_URL_SCHEME。
 * 这个坑实测踩过一次。
 */
async function bootBackend() {
  const entry = path.join(__dirname, '..', 'src', 'main.mjs');
  bootLog('bootBackend entry=' + entry + ' exists=' + fs.existsSync(entry));
  const mod = await import(pathToFileURL(entry).href);
  bootLog('模块已加载，开始 start()');
  const r = await mod.start();
  bootLog('start() 返回 url=' + r.url);
  return r;
}

function createWindow(url) {
  const st = loadWinState();
  const isFirst = !st;

  mainWindow = new BrowserWindow({
    width: st?.width || 1180,
    height: st?.height || 800,
    x: st?.x,
    y: st?.y,
    minWidth: 900,
    minHeight: 600,
    show: false,
    /* 无边框：系统灰边在深色界面上割裂感太强，自绘 */
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#000000',
    title: '小鱼Agent',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    /* 首次启动：最大化（不是真全屏，保留任务栏）
       之后：按上次记的状态 */
    if (isFirst || st?.maximized) mainWindow.maximize();
    mainWindow.show();
    bootLog('窗口已显示 maximized=' + mainWindow.isMaximized());
  });

  mainWindow.loadURL(url);

  mainWindow.on('resize', () => saveWinState(mainWindow));
  mainWindow.on('move', () => saveWinState(mainWindow));
  mainWindow.on('maximize', () => saveWinState(mainWindow));
  mainWindow.on('unmaximize', () => saveWinState(mainWindow));

  /* 外链一律走系统浏览器，不在应用里开新窗 */
  mainWindow.webContents.setWindowOpenHandler(({ url: u }) => {
    if (/^https?:/i.test(u)) shell.openExternal(u);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  bootLog('app.whenReady 触发');

  /* ---- 窗口控制：无边框后必须自己实现 ---- */
  ipcMain.on('win:minimize', () => mainWindow?.minimize());
  ipcMain.on('win:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('win:close', () => mainWindow?.close());
  ipcMain.on('win:fullscreen', () => {
    if (!mainWindow) return;
    mainWindow.setFullScreen(!mainWindow.isFullScreen());
  });
  /* 渲染进程问当前是不是最大化，用来换图标 */
  ipcMain.handle('win:state', () => ({
    maximized: mainWindow?.isMaximized() || false,
    fullscreen: mainWindow?.isFullScreen() || false,
  }));

  /* 系统通知：审批提醒用 */
  ipcMain.on('xy:notify', (e, { title, body }) => {
    try {
      if (Notification.isSupported()) new Notification({ title: String(title || ''), body: String(body || '') }).show();
    } catch {
      /* noop */
    }
  });

  try {
    backend = await bootBackend();
    bootLog('后端就绪，开始建窗口');
    createWindow(backend.url);
    bootLog('窗口已创建');
  } catch (e) {
    bootLog('FATAL 启动失败: ' + String(e?.stack || e?.message || e));
    dialog.showErrorBox('启动失败', String(e?.stack || e?.message || e));
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && backend) createWindow(backend.url);
});

app.on('before-quit', async () => {
  try {
    await backend?.close?.();
  } catch {
    /* noop */
  }
});

/* 主进程兜底：别让一个未捕获异常把整个应用带走 */
process.on('uncaughtException', (e) => {
  console.error('[main] uncaught', e);
});
process.on('unhandledRejection', (e) => {
  console.error('[main] unhandledRejection', e);
});
