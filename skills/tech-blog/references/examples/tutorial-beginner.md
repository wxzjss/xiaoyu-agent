# 入门教程范例

`展示如何用 [最短可运行路径 + 每步可验证 + 提前踩坑] 写零基础教程`

## 范例：用 Vite 创建第一个 React 应用（仿真节选）

%% 标题策略：动作 + 产物 + 版本。读者搜的是"怎么创建"，不是"浅谈 React"
%% 目标读者与前置条件写在最前，读者能立刻判断是否适合自己

### 标题
> 30 分钟跑通第一个 React 应用：Vite + React 19 入门（2026）

### 适用读者与前置条件

```markdown
## 适合谁

- 会基本 HTML / CSS，没写过 React
- 电脑已装 Node.js 20+（`node -v` 能输出版本号）
- 会打开终端执行命令

## 你将得到

一个本地可运行、支持热更新的 React 应用；改一行代码，浏览器立即刷新。
```

%% 前置条件必须可检查：版本号、命令、网络要求，不写"有一定基础"

### Step 1：创建项目

%% 每个 Step 只做一件事；命令与预期输出分开放，读者能对照
%% 踩坑点放在动作旁边，不集中到最后

```markdown
### Step 1：创建项目

```bash
pnpm create vite my-app --template react-ts
cd my-app
pnpm install
```

预期输出：最后一行出现 `Done in ...`，目录下生成 `package.json` 与 `src/App.tsx`。

> ⚠️ 公司网络下 `pnpm install` 可能卡住；先确认 registry 可访问，或临时切到官方源。
```

### Step 2：启动开发服务器

```markdown
### Step 2：启动开发服务器

```bash
pnpm dev
```

终端会打印：

```text
  VITE v7.x  ready in 320 ms
  ➜  Local:   http://localhost:5173/
```

打开浏览器访问该地址，看到 Vite + React 的默认页面即成功。
```

%% 每步结束给一个"看到什么算成功"的判断标准，避免读者带着错误继续

### Step 3：改出第一个交互

```markdown
### Step 3：改出第一个交互

打开 `src/App.tsx`，把文件内容替换为：

```tsx
import { useState } from "react";

export default function App() {
  const [count, setCount] = useState(0);
  return (
    <button onClick={() => setCount(count + 1)}>
      点我：{count}
    </button>
  );
}
```

保存后浏览器自动刷新；点击按钮，数字递增。

> 热更新没有生效时，先看终端是否报编译错误，再刷新页面。
```

### 常见问题 FAQ

```markdown
## 常见问题

### `pnpm: command not found`

先安装 pnpm：`npm install -g pnpm`，再重开终端。

### 端口 5173 被占用

Vite 会自动换到 5174，以终端打印的地址为准；不要照抄旧地址。

### 页面白屏但终端无报错

打开浏览器控制台看红色报错，多半是 `App.tsx` 改坏了。
```

%% FAQ 只收真实高频问题，每条给可执行动作，不写"请自行排查"

### 下一步

```markdown
## 下一步

- 学组件与 props：把按钮拆成 `<Counter />`
- 学状态管理：用 `useReducer` 重写计数器
- 部署：`pnpm build` 后把 `dist/` 传到任意静态托管
```

## Quality Checklist

- [ ] 前置条件是否可检查（版本号 / 命令 / 网络）？
- [ ] 每个 Step 是否有"看到什么算成功"？
- [ ] 命令是否可直接复制运行，且输出与正文一致？
- [ ] 踩坑点是否放在对应步骤旁边？
- [ ] 是否提供了可继续学习的下一步？
