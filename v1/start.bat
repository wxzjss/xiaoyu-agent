@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem 关键：有些工具会留下这个用户级变量，留着 electron 会退化成 node
set ELECTRON_RUN_AS_NODE=

if not exist "node_modules\electron" (
  echo 正在装依赖...
  call npm install
)

node scripts\start.mjs
if errorlevel 1 pause
