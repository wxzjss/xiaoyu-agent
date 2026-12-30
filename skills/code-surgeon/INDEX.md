# 文档地图

68 份参考资料，三个维度找。**不要从头读，按症状定位。**

---

## 一、按症状找（最常用）

| 你看到的现象 / 关键词 | 读这个 |
|---|---|
| 报错、异常、堆栈、TypeError、无响应 | [debugging.md](references/debugging.md) |
| 能跑但结果不对、数据错、边界漏了 | [debugging.md](references/debugging.md) |
| 性能慢、卡顿、内存涨、首屏慢 | [architecture-performance.md](references/architecture-performance.md) |
| 接口对不上、字段缺失、跨域、鉴权失败 | [backend-data.md](references/backend-data.md) |
| 状态不同步、渲染不更新、白屏 | [web-ui.md](references/web-ui.md) |
| 样式错位、布局塌陷、响应式 | [web-ui.md](references/web-ui.md) |
| 依赖装不上、下载超时、镜像源 | [dependency-downloads.md](references/dependency-downloads.md) |
| 构建失败、打包报错、产物缺失 | [operations.md](references/operations.md) |
| 部署后 502/404、环境变量丢失 | [operations.md](references/operations.md) |
| 要评审别人代码 / 自查改动风险 | [review.md](references/review.md) |
| 重构、迁移、技术选型 | [architecture-performance.md](references/architecture-performance.md) |
| 任务太长要中断、要并行、要交接 | [continuity.md](references/continuity.md) |
| 不确定这是什么项目 / 跨好几个端 | [platforms.md](references/platforms.md) |

### 平台专属症状

| 现象 | 读这个 |
|---|---|
| ArkTS 编译报错、`arkts-no-*` 规则冲突 | [arkui/quick-rules/_index.md](references/harmonyos-arkui-quick-rules-_index.md)、[compile-errors.md](references/harmonyos-compile-errors.md) |
| 鸿蒙组件用法、属性、枚举查不到 | [arkui/quick-apis/_index.md](references/harmonyos-arkui-quick-apis-_index.md) |
| 鸿蒙运行时崩溃、JS crash、OOM、URI 错误 | [runtime/index.md](references/harmonyos-runtime-index.md) |
| 状态装饰器不生效、@State/@Prop/@Link 混乱 | [08-state-decorators.md](references/harmonyos-arkui-quick-apis-08-state-decorators.md)、[quick-rules/05-state.md](references/harmonyos-arkui-quick-rules-05-state.md) |
| 小程序编译、预览、上传、AppID 配错 | [wechat-devtools/index.md](references/wechat-devtools-index.md) |
| 小程序云开发（云函数/数据库/存储） | [cloudbase.md](references/wechat-devtools-cloudbase.md) |
| 小程序自动化调试、真机联调 | [automation-debugging.md](references/wechat-devtools-automation-debugging.md) |
| 不知道开发者工具支持什么命令/参数 | [tool-index.md](references/wechat-devtools-tool-index.md)、[tools.yaml](references/wechat-devtools-tools.yaml) |

---

## 二、按任务阶段找

| 阶段 | 主文件 | 什么时候看 |
|---|---|---|
| **摸底** | [platforms.md](references/platforms.md) | 不知道技术栈、多端混杂 |
| **定契约** | [implementation.md](references/implementation.md) | 改接口、改数据结构前 |
| **动手改** | [implementation.md](references/implementation.md) | 写代码阶段 |
| **排查** | [debugging.md](references/debugging.md) | 出错了 |
| **自查** | [review.md](references/review.md) | 交付前 |
| **跑起来** | [operations.md](references/operations.md) | 构建、部署、上线 |
| **卡住了** | [continuity.md](references/continuity.md) | 长任务、要交接、要并行 |

---

## 三、按平台找

| 平台 | 入口 |
|---|---|
| Web 前端 / 浏览器 | [web-ui.md](references/web-ui.md) |
| 后端 / API / 数据库 | [backend-data.md](references/backend-data.md) |
| 鸿蒙 / ArkTS / ArkUI | [harmonyos.md](references/harmonyos.md) → `harmonyos-*` 系列 |
| 微信小程序 / 小游戏 | [miniprogram.md](references/miniprogram.md) → `wechat-devtools-*` 系列 |
| 脚本 / CLI / 其他 | [implementation.md](references/implementation.md) |

---

## 四、全量清单

### 通用（12 份，顶层）

| 文件 | 一句话 |
|---|---|
| `implementation.md` | 实现与契约：调用链、接口一致性、最小完整实现 |
| `debugging.md` | 定位与修复：复现、第一条错、改后对照 |
| `review.md` | 代码审查：风险面、安全检查 |
| `web-ui.md` | 视觉、布局、交互、状态 |
| `backend-data.md` | API、数据库、鉴权、异步任务 |
| `architecture-performance.md` | 架构、选型、重构、性能 |
| `platforms.md` | 平台识别与跨端判断 |
| `harmonyos.md` | 鸿蒙总入口 |
| `miniprogram.md` | 小程序总入口 |
| `operations.md` | 部署、环境、上线故障 |
| `dependency-downloads.md` | 依赖源、镜像、二进制下载 |
| `continuity.md` | 长任务、并行、中断恢复 |

### 鸿蒙（39 份）

- `harmonyos.md` 总入口 → `arkui/index.md`、`compile-errors.md`、`runtime/index.md`
- `harmonyos-arkui-quick-apis-*`（18 篇 API 卡片 + `_index`）：布局、基础组件、数据展示、选择器、媒体、高级、安全、状态装饰器、动画、手势、弹窗菜单、导航、渲染、扩展、主题样式、枚举、资源、错误码
- `harmonyos-arkui-quick-rules-*`（14 条硬规则 + `_index`）：ArkTS 语法、import、UIContext、组件、build、状态、渲染、属性参数、导航、弹窗、样式、扩展、布局、性能、废弃 API
- `harmonyos-runtime-*`（9 份）：错误模式库、故障模式库、按错误类型分篇（Type/Range/Reference/Syntax/URI/Business/OOM）

### 微信开发者工具（9 份）

`index.md`、`environment.md`、`project-config.md`、`project-workflows.md`、`cloudbase.md`、`automation-debugging.md`、`tool-index.md`、`tools.yaml`、`sources.md`

### 脚本（2 份）

| 脚本 | 用途 |
|---|---|
| `scripts/preflight.py` | 能力自检 + 工程线索探测（先跑这个） |
| `scripts/project_probe.py` | 深度工程探测，输出锁文件、包管理器、候选命令 JSON |

---

## 五、按需检索技巧

找不到时，先在 `references/` 里按关键词 grep，别一个个点：

```bash
grep -rn "关键词" references/ --include="*.md" | head -20
```

高频有效关键词：`复现` `退出码` `锁文件` `幂等` `状态提升` `ArkTS` `基础库` `域名校验` `镜像源`。
