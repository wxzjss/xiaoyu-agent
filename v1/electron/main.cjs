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
const { pathToFileURL } = require('node:url');

/**
 * 防御：如果不是在 Electron 里跑，说明 ELECTRON_RUN_AS_NODE 之类的变量在作祟。
 * 直接说清楚，别让用户对着「Cannot read properties of undefined (reading 'whenReady')」发呆。
 */
if (!process.versions.electron) {
  console.error(
    '\n[启动失败] 当前进程不是 Electron。\n' +
      '原因：环境变量 ELECTRON_RUN_AS_NODE 被设置了。\n' +
      '解决：用 start.bat，或者 `npm start`（会自己清掉这个变量）。\n'
  );
  process.exit(1);
}

/* 关掉一堆没用的警告，留真正的错误 */
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = '';

let mainWindow = null;
let backend = null;

/** 起后端（ESM，动态 import）
 *
 * 注意：Windows 上不能把 `D:\...` 直接丢给 import()，
 * ESM loader 只认 file:// URL，否则报 ERR_UNSUPPORTED_ESM_URL_SCHEME。
 * 这个坑实测踩过一次。
 */
async function bootBackend() {
  const entry = path.join(__dirname, '..', 'src', 'main.mjs');
  const mod = await import(pathToFileURL(entry).href);
  return mod.start();
}

function createWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 880,
    minHeight: 560,
    show: false,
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

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadURL(url);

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
    createWindow(backend.url);
  } catch (e) {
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
