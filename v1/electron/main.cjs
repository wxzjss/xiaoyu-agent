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

/* 关掉一堆没用的警告，留真正的错误 */
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = '';

let mainWindow = null;
let backend = null;

/** 起后端（ESM，动态 import） */
async function bootBackend() {
  const mod = await import(path.join(__dirname, '..', 'src', 'main.mjs'));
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
