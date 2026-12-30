# 基础访问统计接入

在工程的 `package.json` 所在目录执行 `npm install @tencent-ai/workbuddy-analytics`；没有 `package.json` 时先创建最小的一个。

安装成功后，在入口 `app.js`（TS 工程为 `app.ts`）的 `App(...)` 之前加入：

```js
try {
  require('@tencent-ai/workbuddy-analytics').init({ applicationId: '__WORKBUDDY_APPLICATION_ID__' });
} catch (_) {}
```

`__WORKBUDDY_APPLICATION_ID__` 原样保留，不要替换成任何值：面板发布时会在上传副本中填入该应用的 ID。不重复初始化，`App(...)` 留在 try/catch 外。

发布流程会完成 npm 构建，不要求用户手动构建。安装失败时不写入口代码、移除未装成的依赖，继续开发。
