# 手机版离机验证

没有真机、没有模拟器时，这里是**唯一能真跑起来**的证据。`adb devices` 为空时，
「编译通过」只证明语法对，不证明逻辑对 —— 这些断言补的就是这一段。

## 怎么跑

```bash
bash run.sh
```

两步，任一挂掉退出码非 0：

1. `check_sync.py` —— 核对 `Pure.java` 里的副本与 `LocalChatActivity.java` 的真身是否逐字一致
2. `javac` + `java` —— 真跑 `CheckBootLogic.java` 里的断言（当前 39 项）

## 为什么要有「一致性校验」

`LocalChatActivity` 继承 `android.app.Activity`，离了 Android 运行时连
`Class.forName` 都炸，所以不能反射调真身。只能把纯函数**逐字复制**成 `Pure.java`。

但复制品会过期：源码改了、副本忘了跟，跑出来的全绿是假的 —— 测的是昨天的代码。
`check_sync.py` 把两边的函数体去注释、去空白、归一化全限定名之后对比，
不一致就退出码 1 并指出第一处差异。

这条护栏本身也验过：故意把副本里 `[图片]` 改成 `[图]`，脚本确实报 DRIFT、退出码 1。

## 目录内容

| 文件 | 作用 |
| --- | --- |
| `run.sh` | 一条命令跑全流程 |
| `check_sync.py` | 副本 / 源码一致性校验 |
| `Pure.java` | 从 `LocalChatActivity` 逐字搬出的纯函数副本 |
| `CheckBootLogic.java` | 断言（图片 content 两种形态、flatText、forModel、读档校验、存档体积、长文折叠边界、emoji 截断） |
| `org/json/*.java` | 自写的最小 `org.json` 实现 |
| `CheckImportedText.java` | 历史遗留：导入文本的 32KB 字节上限校验，独立运行 |

## 为什么要自写 org.json

`$ANDROID_HOME/.../android-stubs-src.jar` 里的 `org.json` 方法体全是
`throw new RuntimeException("Stub!")`，不能拿来跑。所以这里有一份只实现
本项目用到的那几个方法的极简版。

## 覆盖了什么 / 没覆盖什么

覆盖到了的：

- 无图消息的 `content` 必须是纯字符串（不少中转站只认这个）
- 有图消息是 OpenAI 那套 `[{type:text},{type:image_url}]` 数组
- `flatText` 不把 base64 漏到界面
- **`validateMessages` 接受数组形态** —— 这条是致命回归：以前只认字符串，
  发过一张图之后读存档就判「消息无效」，整个存档变只读，聊天记录全废
- 存档里不写 base64（体积断言 <200 字节）
- `forModel` 把结尾的图片占位符改写成说明，且**不改主人句中自己打的方括号**
- `clip` 截断不把 emoji 切成半个码点
- `shouldCollapse` 的四条边界：超长才折、正好等于阈值不折、错误提示不折、流式临时气泡不折

没覆盖到的（**必须如实说**）：

- 任何真实界面交互：点击、滑动、长按、浮层层级、返回键
- 白屏修复（`MainActivity` 跳转后 `finish()`）—— 只有代码级证据
- 发图给真实模型、相机 / 相册回调、`FileProvider` 授权
- 流式回复、`onSaveInstanceState` 恢复、低内存重建
- 真机安装升级（版本号、覆盖安装、存档兼容）

这些都需要设备。等接了设备再补。