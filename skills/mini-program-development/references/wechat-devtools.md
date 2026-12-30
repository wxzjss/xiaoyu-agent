# 微信开发者工具与真机调试

微信开发者工具（IDE）用于本地加载、编译、模拟器、真机预览和调试。IDE 与云服务可以共存：打开 IDE 或在 IDE 中调试，复用工程已有的应用绑定、配置和数据，不重新创建、不重新激活云服务。

## IDE 信号

出现以下任一表述，视为需要 IDE：微信开发者工具、编译、模拟器、真机预览、真机调试、自动化测试、性能分析。

- 否定或引用语境不算信号，例如「不用开发者工具，直接发布」仍是发布请求。
- 已有小程序工程上的页面新增、功能修改、缺陷修复是普通开发，不属于 IDE 信号。
- 本机已安装 IDE 不构成 IDE 信号，不自动打开，不自动进入 IDE 流程。

## 本机检测

新建项目开始时检测一次。用 `Bash` 只判断文件是否存在，不启动任何进程。按三步顺序检测，任一步命中即为已安装，命中即停止。

### 1. 默认安装位置

| 系统 | 判定为已安装的文件 |
|---|---|
| macOS | `/Applications/wechatwebdevtools.app/Contents/MacOS/cli` 或 `~/Applications/wechatwebdevtools.app/Contents/MacOS/cli` |
| Windows | `%ProgramFiles(x86)%\Tencent\微信web开发者工具\cli.bat`、`%ProgramFiles%\Tencent\微信web开发者工具\cli.bat` 或 `%LOCALAPPDATA%\Programs\Tencent\微信web开发者工具\cli.bat` |

本步只覆盖系统盘默认安装。Windows 列是 `%VAR%` 写法，`Bash` 不展开，不能原样用作路径判断：改写成 `/c/...`、`/d/...` 后判断，或进入第 2 步。

### 2. PATH

`where cli.bat`（Windows）或 `command -v cli`（macOS）：有输出即已安装。装在非默认盘符、安装时写入 PATH 的机器在本步命中。

### 3. 安装记录

Windows 读卸载注册表项：

```bash
powershell -NoProfile -Command 'Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*","HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*","HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match "微信.*开发者工具|WeChat.*(DevTools|Developer Tools)" } | Select-Object InstallLocation, DisplayIcon, UninstallString | Format-List'
```

`InstallLocation`、`DisplayIcon`、`UninstallString` 给出的目录中存在 `cli.bat` 或 `微信开发者工具.exe` 即已安装。命令不可用、超时、无输出或目录不存在时，本步不命中。

macOS 默认位置未命中时，用 Spotlight 反查 app：

```bash
mdfind "kMDItemFSName == wechatwebdevtools.app"
```

有输出即已安装。

### 判定

- 任一步命中：已安装。
- 三步均未命中，或探测命令不可用、超时、无输出：未能确认。未能确认不等于未安装，不给出安装指引。
- 用户明确说明本机未安装：按未安装处理。

其他系统不支持 IDE，判为未能确认。

## 分支

每个分支都照常交付应用卡（SKILL.md 开发流程第 9 步）。微信开发者工具是应用卡之外的另一种打开方式，不替代应用卡；询问是否使用 IDE、进入 IDE 工作流，都在应用卡交付之后。

| IDE 信号 | 本机检测 | 行为 |
|---|---|---|
| 无 | 未能确认 | 只交付应用卡，不提 IDE。 |
| 无 | 已安装 | 用 `AskUserQuestion` 询问一次：是否再用本地 IDE 做模拟器预览、真机预览或调试。选择使用则进入 IDE 工作流；选择不用则到此为止，之后仍可从预览底部的「打开微信开发者工具」打开。 |
| 有 | 已安装 | 进入 IDE 工作流。 |
| 有 | 未能确认 | 先用 `AskUserQuestion` 确认本机是否装过微信开发者工具；用户给出安装目录时按上一节判断该目录。用户确认未安装后才询问是否安装微信开发者工具。同意则进入 IDE 工作流；拒绝则明确说明无法完成编译、调试、模拟器和真机运行时验证。 |

云服务需求与 IDE 需求同时出现时，云服务按 `cloud-service` 处理，IDE 工作流照常进入，两者互不替代。

## IDE 工作流

IDE 工作流由 `wechatide-skill` 提供，以参考资料的方式使用：获取、阅读、照做。

- 不通过 Skill 工具加载，不注册为 skill。
- 不写入 `$WORKBUDDY_CONFIG_DIR/skills/`（默认 `~/.workbuddy/skills/`）及宿主扫描的任何位置。
- 它自带的脚本可以执行。
- 它的路由表中的 `cloudbase-operator` 场景不进入；后端能力按 `cloud-service`。

### 本地已有资料

检查 `$WORKBUDDY_CONFIG_DIR/references/wechatide-skill/`（默认 `~/.workbuddy/references/wechatide-skill/`）。

- 存在：跳过获取，直接阅读。不比较版本，不为刷新而重新下载。
- 不存在：按下一节获取。
- 读到的内容与用户 IDE 的实际行为矛盾时，删除该目录并重新获取一次。

### 获取

版本清单只从下面这个地址取，原样使用，不改主机和路径：

```
https://devtools.wxqcloud.qq.com.cn/WechatWebDev/skills/wechatide-skill/version.json
```

清单请求失败（网络错误、非 200、JSON 无法解析、缺少 `downloadUrl`），停止并告知用户。不循环重试，不换来源，不猜测下载地址。

`downloadUrl` 是唯一的动态值，下载前三项都要通过：

1. 以 `https://` 开头。
2. 前缀为 `https://devtools.wxqcloud.qq.com.cn/WechatWebDev/skills/`。
3. 文件名符合 `wechatide-skill-<semver>.zip`。

任一项不通过：停止并告知用户，不重试，不换来源，不拼接地址。

解压前检查压缩包条目，任一项命中就停止：

- 符号链接：用 `zipinfo <zip>` 查看，权限列以 `l` 开头的条目。检查符号链接不用 `unzip -l`。
- 路径穿越：`zipinfo -1 <zip>` 列出的条目名含 `../` 或以 `/` 开头。

检查通过后只解压到 `$WORKBUDDY_CONFIG_DIR/references/wechatide-skill/`。解压后确认其中存在 `SKILL.md`；缺失或解压失败时删除自己创建的目录并告知用户。

### 使用

把 `$WORKBUDDY_CONFIG_DIR/references/wechatide-skill/SKILL.md` 当作文件读取并照做。只先读根文件，它的子场景（`installer`、`initializer`、`compiler`、`debugger`、`automator`、`previewer`、`project-manager`、`project-config`）由根文件的路由表给出相对路径，一次只读它路由到的那一个，不预读，不跨场景混用原子工具。

按它的文档执行，包括它要求运行的脚本，路径同样相对该参考目录解析。它的安装诊断、IDE 安装指引、就绪检查和场景路由都按这个方式使用。

## 工程要求

- IDE 打开的是应用卡对应的那个工程目录，不为 IDE 复制或另建工程。
- IDE 能打开的工程需要真实的 `appid`；`touristappid` 或空值会被 IDE 拒绝。
- 应用在 WorkBuddy 里绑定了小程序后（发布面板「绑定已有小程序 / 创建试用版小程序」，或用户在预览底部「打开微信开发者工具」时绑定），WorkBuddy 会把绑定的 AppID 写进 `project.config.json`，并以它为准。工程里已是真实 `appid` 时直接使用，不改回 `touristappid`；用户没有要求时也不换成别的 AppID。
- 进入 IDE 时 `appid` 仍是 `touristappid` 或空值，不算打不开，由你在 IDE 工作流里补上 AppID 后打开。不让用户手填 AppID，也不自己编一个：
  1. 用 IDE 工作流的 `get_user_appids`（只取小程序）拿到当前开发者工具登录账号能管理的 AppID。需要用户在开发者工具里授权时，停下等用户完成。
  2. 用 `AskUserQuestion` 让用户选：每个选项写小程序名称和 AppID，另加一项「创建一个试用版小程序」。只有一个可用 AppID 时也问一次，让用户确认用它还是创建试用版。
  3. 选了 AppID：只改 `project.config.json` 的 `appid` 字段，再按 IDE 工作流打开工程。仍被拒绝时按 IDE 工作流的出错处理说明原因并停下，不反复重试。
  4. 选了创建试用版，或列表为空、取不到列表：请用户点开应用卡，在预览底部点「打开微信开发者工具」扫码创建试用版小程序。WorkBuddy 会写入 AppID 并在 IDE 中打开当前工程，之后再继续 IDE 工作流。
- 从开发者工具账号里选的 AppID 只解决用 IDE 打开。在 WorkBuddy 里发布、使用云服务的微信登录，仍要在分享面板绑定小程序（绑定同一个即可）；应用之后绑定了别的小程序，WorkBuddy 会把工程改成绑定的 AppID。
- IDE 的服务端口需要在「设置 → 安全设置」中开启，命令行才能打开工程。
