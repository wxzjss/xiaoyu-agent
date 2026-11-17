/**
 * 安全桥 —— 只暴露两个方法，多一个都不给。
 *
 * 渲染进程不需要 Node 能力：所有数据走 HTTP，所有文件走接口。
 * 这里只留「桌面端才有的能力」：窗口控制、系统通知。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  /** 应用信息 */
  info: () => ({ platform: process.platform, version: process.versions.electron }),
  /** 系统通知（审批提醒用） */
  notify: (title, body) => {
    try {
      ipcRenderer.send('xy:notify', { title, body });
    } catch {
      /* noop */
    }
  },
});
