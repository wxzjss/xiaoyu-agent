/**
 * 安全桥 —— 只暴露必要能力，多一个都不给。
 *
 * 渲染进程不需要 Node：所有数据走 HTTP。
 * 这里只留「窗口」和「系统通知」两件事 —— 无边框窗口之后，
 * 最小化/最大化/关闭必须由渲染进程发指令过来。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  /** 应用信息 */
  info: () => ({ platform: process.platform, version: process.versions.electron }),

  /** 窗口控制 */
  win: {
    minimize: () => ipcRenderer.send('win:minimize'),
    maximize: () => ipcRenderer.send('win:maximize'),
    close: () => ipcRenderer.send('win:close'),
    fullscreen: () => ipcRenderer.send('win:fullscreen'),
    state: () => ipcRenderer.invoke('win:state'),
  },

  /** 系统通知（审批提醒用） */
  notify: (title, body) => {
    try {
      ipcRenderer.send('xy:notify', { title, body });
    } catch {
      /* noop */
    }
  },
});
