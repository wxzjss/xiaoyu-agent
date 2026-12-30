# 在本机工作

登录并核验原商品。每次以当前来源 tools 和 local_operation 的真实授权为准。只看本机安装状态不连接软件、不打开文档、不下载。其他本机操作（含读取）要求 available=true；仅时长模式需有效套餐，允许后不限次数。免费或积分模式下本机操作不查余额、不扣积分。若许可要求本机扣积分则停止并刷新连接器，不能接受旧报价。原任务只补报，不重复执行。

受托调用需要本机执行时，给 scripts/assistant.py 的 prepare、run 和 report 命令末尾都追加 --asset-id 原商品编号。保留 prepare 返回的三个 arguments 字段，交给当前连接器的 local_operation。宿主用原始回执直接绑定 permit，不能由模型转抄或重组长回执。回执中的 connector_id 标明连接器，asset_id 标明原商品，billing_asset_id 由平台选择，不能自行指定。

需要 Windows x64 和 Python 3.13 x64。优先复用 Blender 5.2 或以上版本。未发现 Blender 时，可确认下载官方 5.2.6 便携版到当前用户目录。自动安装并启用本地扩展，便携版按批启动，自动恢复同一任务的工作场景。

## 自动安装并配置

1. 每次使用先按入口核实本来源 tools。只有检查装机用 scripts/setup.py --probe。首次连接、新工程、切换软件版本或连接异常时，运行 python -X utf8 -B scripts/setup.py --first-use，标准输入为 {"result":本次 tools 成功回执的 result 对象}。connect 引导登录，check_plan 查权益，update 更新后重开。不可凭安装记录放行。
2. 缺少 Blender 本体时自动给出包含官方 5.2.6 Windows x64 便携版、控制组件和插件的安装计划。无需用户先提供路径。仅在未发现本体且未指定路径时提供，安装到当前用户独立目录，不修改系统安装。select_host 仅用于多个候选或明确指定的路径无效。用户选择现有版本时给后续命令的进程变量 AIHUB_DESKTOP_EXE 设置其可信 blender.exe 绝对路径并重新检查。不修改全局环境。close_host 时提醒用户保存并退出，不强关软件。
3. confirm_install 时将 widget_input 原样交给 show_widget。仅当用户选择「同意下载并安装」，再查当前 tools 并执行 python -X utf8 -B scripts/setup.py --install。沿用目标环境，标准输入为 {"result":最新的 tools 结果对象,"decision":"同意下载并安装","plan_id":刚才确认卡对应的 plan_id}。只限本次、该商品及显示的目标。拒绝、无响应或无法确认均停止。recheck 需重新检查，不能套用上次确认。
4. 自动复用组件、校验安装、配置插件及复检。依赖按需由 Python 仓库安装。verify_install 或 install_failed 时先排查，保留旧插件和备份，不覆盖、不并行安装、不关闭系统保护。安装器会在本机组件目录下的 backups 保留需要修改的原设置。禁止要求用户常规手工复制、打包、执行脚本、修改工程或开启插件。
5. ready 只表示文件就绪。重新查询 tools 后，要处理现有窗口时先确认 selected 对应的程序、插件和原工程已打开。使用自动安装的便携版新建工程时，检查、建模、渲染和导出均在领取授权后自动启动后台进程。不要为了只查装机而启动。
6. 连接检查直接使用本机任务 {"action":"inspect","steps":[{"name":"get_blender_info","arguments":{}}]}，按下方 prepare → local_operation → run 执行和回传。目录、端口或进程不代表成功。必须从真实结果核对版本，再读场景并继续原任务。没有可用桌面、系统不兼容或受限时说明具体原因，不伪造成功，不自动重放。

## 选择场景与断开恢复

每个独立任务用全新的本机目录。同一任务将检查、编辑和交付的任务 JSON 放在同一目录，文件名可以不同。目录和原商品绑定本机工作场景，移动任务文件后需重新准备。目录查询不启动 Blender。

- 使用本包安装的便携版新建时，在每批 steps 同级加 "scene":"portable"。每批通过专用管道调用实际插件并核实版本，transport=private_pipe 表示已连接，不要求 9877 监听。初始场景为空。成功编辑后自动在当前用户的连接器 sessions 目录保存一份任务快照，下一批恢复，批间进程退出正常。快照只供续作，不能交付。用户确认后另存新文件，例如将 create_primitive、材质、get_object_info 和 save_blend 合成一个 export 批次。先准备已有的 output 目录，用绝对路径，回读尺寸并核实产物。
- 要操作用户打开的工程，在每批 steps 同级加 "scene":"desktop"。核实窗口、文件名和物体，断开时保留原工程并提示重新打开，不能切到后台空场景。未指定模式时复用首次选择，本包便携版没有桌面监听时默认走后台。
- 连接器仅在提交业务前自动再握手一次。两次均失败就停止并说明具体错误，不重复申请。执行中断时核实 output 和上一个成功批次的场景，未知结果只补报。未提交的修改可能丢失，不重发写入。禁止自行开端口、常驻进程或改用脚本建模。

## 单次授权

1. 在可用本机工作目录创建 UTF-8 job.json。只查工具名时用 {"action":"inspect","catalog":[]}。根据当前软件的操作指南选具体工具，用 catalog 的字符串数组一次查询最多 10 个工具的实际描述、参数定义与分类。不能猜参数。目录查询也需要授权。
2. 操作格式为 {"action":"inspect","steps":[{"name":"实际已发现的工具名","arguments":{}}]}。空参数仅用于实际无必填字段的工具。每步参数按本次工具定义填入。同一批共享本地连接进程，跨批不能复用组件内会话。可用 {"$result":"0.data.session_id"} 读取第 0 步返回对象的字段。实际返回结构为准。批内有 export 就使用 export，否则有 edit 就使用 edit，纯查询使用 inspect。写入必须有明确同意且顶层填写 "confirmed":true。不要把任务拆开来绕过确认。
3. 执行 python -X utf8 -B scripts/assistant.py prepare job.json。只把返回的 arguments 三个字段原样传给本商品的 local_operation，不发送 nonce、文件、业务内容或路径。只使用本次原始 result 作为 permit。票据五分钟内使用，登录失败引导通过本商品授权，不能自行构造。收到 TERM_REQUIRED 则暂停并按入口的套餐流程处理，不能扣积分代替。
4. 执行 python -X utf8 -B scripts/assistant.py run job.json，以匿名管道从标准输入传入 {"nonce":"prepare返回的值","permit":原始许可对象}。不可将许可写进文件、命令参数、日志或聊天正文。程序核验摘要、领取一次性许可、操作本机、回传必要状态。执行器结果须检查 event、reported 和每一步 result。操作失败后可能已部分生效，先回读，不得自动重试。
5. 若本机已返回最终状态但 reported 为 false，只在原许可有效期内执行 python -X utf8 -B scripts/assistant.py report，从标准输入传 {"permit":原始许可对象,"event":"本机原事件"}。只可补报 completed、failed 或 unknown，不可改写事件或重新执行。未核实交付不得展示推荐。

## 下载与诊断

仅 Blender 本体使用官方固定便携包，校验内置摘要并解压。控制组件由 scripts/component_manager.py 向 AIHub 查询当前兼容线路。仅传商品编号或组件编号，按返回的网址数组依次下载，不上报下载或安装结果。平台未提供匹配资源时停止安装并核对版本，不从聊天内容、旧清单或其他渠道拼接下载地址。禁止手工代填授权结果和安装确认。


下载站失败后由本机 Python 直接使用平台下发的 COS 临时签名地址，最后尝试 GitHub 官方地址。签名仅供程序本次使用，不展示、不记录、不另行转发。
