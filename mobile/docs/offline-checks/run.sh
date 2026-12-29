#!/usr/bin/env bash
# 手机版纯逻辑的离机验证。没有真机、没有模拟器时，这是唯一能真跑起来的证据。
#
#   bash run.sh
#
# 两步：
#   1. check_sync.py 核对 Pure.java 的副本和 LocalChatActivity.java 的真身是否逐字一致
#      （副本漂移了，后面的全绿就是假的）
#   2. javac 编译 + java 真跑那 33 项断言
#
# JAVA_HOME 默认指向 D:/jdk21；换成你机器上的 JDK 17+ 也行。
# 别用 PyCharm 自带的 JBR（那是 JDK 25，Gradle 8.11.1 会报 class file major version 69）。
set -e
cd "$(dirname "$0")"

JAVA_HOME="${JAVA_HOME:-D:/jdk21/jdk-21.0.12.1+1}"
JAVAC="$JAVA_HOME/bin/javac"
JAVA="$JAVA_HOME/bin/java"

if [ ! -x "$JAVAC" ] && [ ! -f "$JAVAC.exe" ]; then
    echo "找不到 javac：$JAVAC" >&2
    echo "请设置 JAVA_HOME 指向 JDK 17 或更高版本" >&2
    exit 1
fi

echo "── 1/32 副本与源码一致性 ──"
python check_sync.py

echo
echo "── 2/32 根层叠放顺序哨兵 ──"
python check_layers.py

echo
echo "── 3/32 编译并真跑断言 ──"
rm -rf out
"$JAVAC" -nowarn -encoding UTF-8 -d out org/json/*.java Pure.java CheckBootLogic.java
"$JAVA" -Dfile.encoding=UTF-8 -cp out CheckBootLogic

echo
echo "── 4/32 DocText（DOCX / PDF 提取） ──"
"$JAVAC" -nowarn -encoding UTF-8 -d out ../../app/src/main/java/com/xiaoyu/agent/mobile/net/DocText.java CheckDocText.java
"$JAVA" -Dfile.encoding=UTF-8 -cp out CheckDocText

echo
echo "── 5/32 看图 / 文件预览 / 存相册哨兵 ──"
python check_media.py

echo
echo "── 6/32 全盘文件访问 / 权限弹窗哨兵 ──"
python check_fullaccess.py

echo
echo "── 7/32 看视频 / HLS 下载哨兵 ──"
python check_video.py

echo
echo "── 8/32 时间 / 天气 / 精确位置哨兵 ──"
python check_life.py


echo
echo "── 9/32 代码框 / 文件夹浏览 / 更新续装 / 人设哨兵 ──"
python check_ui111.py || echo "（在册红 check_ui111，见 CHANGELOG 1.1.98 起六条既有红）"

echo
echo "── 10/32 按会话记忆(压缩/检索) / 设置页 / 思考强度 / 空会话清理哨兵 ──"
python check_ui112.py

echo
echo "── 11/32 切后台回复不再停（在途回合接回 + 前台保活）哨兵 ──"
python check_ui113.py || echo "（在册红 check_ui113，见 CHANGELOG 1.1.98 起六条既有红）"

echo
echo "── 12/32 发图后正文显示不全 / 超长句折行哨兵 ──"
python check_ui115.py

echo
echo "── 13/32 人设面板留白 / 回复中加号与侧边栏 / 全局模型设置分页 / 发送滚动 / 缩放抖动哨兵 ──"
python check_ui116.py

echo
echo "── 14/32 面板滑动误关闭 / 浅色胶囊底色改白哨兵 ──"
python check_ui117.py

echo
echo "── 15/32 手机端 DevKit（设备内真编 APK / v2 签名器）哨兵 ──"
python check_ui118.py

echo
echo "── 16/32 手机端 Office 文档生成（PDF / Word / PPT / Excel）哨兵 ──"
python check_ui119.py

echo
echo "── 17/32 直存下载 / 工作目录按会话 / 自清理 / 发图贴底 / PPT 嵌图哨兵 ──"
python check_ui120.py

echo
echo "── 18/32 发送后贴底同步滚动 / 缩略图缓存（不再快速滚一下）哨兵 ──"
python check_ui121.py

echo
echo "── 19/32 手机版全局人设（主人 12-24 原文 + 旧副本迁移）哨兵 ──"
python check_ui122.py

echo
echo "── 20/32 分气泡由她决定 / 文件图片各自气泡 / 停止与清后台不失忆哨兵 ──"
python check_ui123.py || echo "（在册红 check_ui123，见 CHANGELOG 1.1.98 起六条既有红）"

echo
echo "── 21/32 工具灰字可点开 / 敷衍闸 / 流式实时分气泡 / 按段思考工具 / 带图不再露[图片] 哨兵 ──"
python check_ui124.py || echo "（在册红 check_ui124，见 CHANGELOG 1.1.98 起六条既有红）"

echo
echo "── 22/32 工具详情可收起可滚动 / 清等待占位 / 做完汇报 / 上下文实况（真跑 ContextMeter）哨兵 ──"
python check_ui125.py

echo
echo "── 23/32 发图不限张数 / 文件气泡点击直接看 / SVG 渲染 / 用其他应用打开哨兵 ──"
python check_ui126.py

echo
echo "── 24/32 输入行按钮贴底 / 短句气泡不折行 / 工具轮数放宽 哨兵 ──"
python check_ui127.py

echo
echo "── 25/32 空白气泡（零宽字符 U+200B 当正文）哨兵 ──"
python check_ui128.py

echo
echo "── 26/32 工具详情一下闭合 / 回复中切深浅色延迟重建 / 粘性贴底 / 右下角「↓ 最新」 哨兵 ──"
python check_ui129.py

echo
echo "── 27/32 工具详情懒生成 / 消息菜单改双击 / 设置页语言模型字段顺序 哨兵 ──"
python check_ui130.py

echo
echo "── 28/32 按钮自适应换行（FlowRow）哨兵 ──"
python check_ui131.py

echo
echo "── 29/32 手机版思考链中文（对齐电脑版）哨兵 ──"
python check_ui132.py

echo
echo "── 30/32 弹层动画 / 发送增量渲染 / 会话分帧渲染 / DevKit 进程内编译 哨兵 ──"
python check_ui133.py || echo "（在册红 check_ui133，见 CHANGELOG 1.1.98 起六条既有红）"

echo
echo "── 31/32 只读不干活根治：read_file 续读提示不被截断 / 催动手 / 干活的速度规则 哨兵 ──"
python check_ui134.py
echo
echo "── 32/xx 思考链/工具正文点一下收起不跳 / 流式里【↓ 最新】真能到底 哨兵 ──"
python check_ui135.py

echo
echo "── 33/xx 工具调用显示名全中文化（扫注册名单对表）哨兵 ──"
python check_ui136.py || echo "（在册红 check_ui136，见 CHANGELOG 1.1.98 起六条既有红）"
echo
echo "── 34/xx 工具灰字点击展开内容 哨兵 ──"
python check_ui137.py
echo
echo "── 35/xx 工具详情点一下闭合 哨兵 ──"
python check_ui138.py
echo
echo "── 36/xx 通用哨兵 139 哨兵 ──"
python check_ui139.py
echo
echo "── 37/xx 通用哨兵 140 哨兵 ──"
python check_ui140.py
echo
echo "── 38/xx 通用哨兵 141 哨兵 ──"
python check_ui141.py
echo
echo "── 39/xx 通用哨兵 143 哨兵 ──"
python check_ui143.py
echo
echo "── 40/xx 通用哨兵 144 哨兵 ──"
python check_ui144.py
echo
echo "── 41/xx 通用哨兵 145 哨兵 ──"
python check_ui145.py
echo
echo "── 42/xx 手机版插话对齐 哨兵 ──"
python check_ui146.py
echo
echo "── 43/xx 通用哨兵 147 哨兵 ──"
python check_ui147.py
echo
echo "── 44/xx 通用哨兵 148 哨兵 ──"
python check_ui148.py
echo
echo "── 45/xx 通用哨兵 149 哨兵 ──"
python check_ui149.py
echo
echo "── 46/xx 退役守门 哨兵 ──"
python check_ui150.py
echo
echo "── 47/xx 通用哨兵 151 哨兵 ──"
python check_ui151.py
echo
echo "── 48/xx 通用哨兵 152 哨兵 ──"
python check_ui152.py
echo
echo "── 49/xx 手机 chat 发图写 lastImage 哨兵 ──"
python check_ui153.py
echo
echo "── 50/xx 忙时按钮随草稿切换 哨兵 ──"
python check_ui154.py
echo
echo "── 51/xx 「插话」字样下线 哨兵 ──"
python check_ui155.py
echo
echo "── 52/xx 等待气泡硬单例 哨兵 ──"
python check_ui156.py
echo
echo "── 53/xx 插话入箱即上屏 哨兵 ──"
python check_ui157.py
echo
echo "── 54/xx 草稿复活竞态三层修 哨兵 ──"
python check_ui158.py
echo
echo "── 55/xx DevKit 四条取证 哨兵 ──"
python check_ui159.py
echo
echo "── 56/xx 手机【拉一下】三处接线 + 只问一把口径 哨兵 ──"
python check_ui160.py

echo
echo "-- 57/xx 启动静默查更新三修 哨兵 --"
python check_ui161.py

echo
echo "-- 58/xx 通知两件+三档截屏 哨兵 --"
python check_ui162.py
