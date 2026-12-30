#!/usr/bin/env bash
set -euo pipefail

# Resolve the installed wheel's interpreter, then execute in this same process.
# Isolated mode prevents a module in the task's working directory shadowing the wheel.
is_usable_python() {
    [[ -n "$1" && -x "$1" ]] && "$1" -I -c \
        'import sys; sys.exit(1) if sys.version_info < (3, 10) else None; import ai_doc_paper' \
        >/dev/null 2>&1
}

installed_version() {
    "$1" -I -c 'import ai_doc_paper; print(ai_doc_paper.__version__)' 2>/dev/null | tr -d '\r'
}

# POSIX 与 Windows（Git Bash）的 venv 解释器位置不同，按顺序找第一个可用的。
find_venv_python() {
    local candidate
    for candidate in \
        "$1/venv/bin/python3" \
        "$1/venv/bin/python" \
        "$1/venv/Scripts/python.exe"; do
        if is_usable_python "$candidate"; then
            printf '%s\n' "$candidate"
            return 0
        fi
    done
    return 1
}

# 运行环境就绪 = ready 存在、venv 解释器能导入包，且（有 wheel 时）已装版本与 wheel 一致。
# 只比对版本号，不比内容：升 wheel 必须同时升版本号。
runtime_ready() {
    local runtime_dir="$1" wheel_version="$2" python
    [[ -f "$runtime_dir/ready" ]] || return 1
    python="$(find_venv_python "$runtime_dir")" || return 1
    [[ -z "$wheel_version" || "$(installed_version "$python")" == "$wheel_version" ]]
}

# 锁是否已失效：持锁进程已不存在；或写 pid 前就崩溃（1 分钟仍无 pid）；或超过 10 分钟（兜底 pid 复用 / 跨容器）。
# 10 分钟远大于等锁上限 180 秒，等待方不会把仍在安装的持锁方判死。
lock_is_stale() {
    local pid
    pid="$(cat "$1/pid" 2>/dev/null | tr -d '\r')"
    if [[ -n "$pid" ]]; then
        kill -0 "$pid" 2>/dev/null || return 0
    elif [[ -n "$(find "$1" -maxdepth 0 -mmin +1 2>/dev/null)" ]]; then
        return 0
    fi
    [[ -n "$(find "$1" -maxdepth 0 -mmin +10 2>/dev/null)" ]]
}

release_lock() {
    rm "$1/pid" 2>/dev/null || true
    rmdir "$1" 2>/dev/null || true
}

# 缺环境或 wheel 升级后：用 skill 自带的 wheel 在数据目录建 venv 并离线安装（--no-index --no-deps，不联网）。
# 基础解释器依次试 python3 / python / py -3 / python3.13…3.10 / /usr/bin/python3，取第一个 3.10+。
# Windows 的 python3 常是应用商店占位程序，版本探测失败会被自然跳过。
bootstrap_runtime() {
    local runtime_dir="$1" wheel="$2" wheel_version="$3"
    local base candidate resolved lock wheel_arg waited=0 locked=0 lock_missing=0 venv_python unwritable_hint
    if [[ -z "$wheel" ]]; then
        printf '%s\n' "paper 运行环境不可用：skill 的 cli/ 目录下没有 ai_doc_paper wheel，无法建立运行环境。" >&2
        return 1
    fi
    base=""
    for candidate in python3 python "py -3" python3.13 python3.12 python3.11 python3.10 /usr/bin/python3; do
        resolved="$($candidate -c 'import sys; sys.exit(1) if sys.version_info < (3, 10) else print(sys.executable)' 2>/dev/null | tr -d '\r')" || continue
        if [[ -n "$resolved" ]]; then
            base="$resolved"
            break
        fi
    done
    if [[ -z "$base" ]]; then
        printf '%s\n' "paper 运行环境不可用：PATH 中没有 Python 3.10+，无法建立运行环境。请安装 Python 3.10 或更高版本后重试。" >&2
        return 1
    fi
    unwritable_hint="该目录不可写（常见于沙箱或权限限制）。请放开对它的写权限，或用 WORKBUDDY_CONFIG_DIR 指向可写目录。"
    if ! mkdir -p "$runtime_dir" 2>/dev/null; then
        printf '%s\n' "paper 运行环境建立失败：无法创建 $runtime_dir。$unwritable_hint" >&2
        return 1
    fi
    lock="$runtime_dir/bootstrap.lock"
    while :; do
        if mkdir "$lock" 2>/dev/null; then
            printf '%s\n' "$$" > "$lock/pid" 2>/dev/null || true
            locked=1
            break
        fi
        # mkdir 失败但锁目录并不存在：不是别人持锁，而是这里建不出目录，等多久都一样，直接报错。
        if [[ ! -d "$lock" ]]; then
            lock_missing=$((lock_missing + 1))
            if [[ "$lock_missing" -ge 3 ]]; then
                printf '%s\n' "paper 运行环境建立失败：无法在 $runtime_dir 下创建锁目录。$unwritable_hint" >&2
                return 1
            fi
            continue
        fi
        if runtime_ready "$runtime_dir" "$wheel_version"; then
            break
        fi
        if lock_is_stale "$lock"; then
            # 先原子改名再清理：多个等待方同时发现失效锁时只有一个 mv 成功；改名后复核，避免误清刚被别人重建的新锁。
            if mv "$lock" "$lock.stale.$$" 2>/dev/null; then
                if lock_is_stale "$lock.stale.$$"; then
                    release_lock "$lock.stale.$$"
                else
                    mv "$lock.stale.$$" "$lock" 2>/dev/null || true
                fi
                continue
            fi
            if [[ -d "$lock" ]]; then
                printf '%s\n' "paper 运行环境建立失败：残留锁 $lock 无法清除。$unwritable_hint" >&2
                return 1
            fi
            continue
        fi
        waited=$((waited + 1))
        if [[ "$waited" -gt 180 ]]; then
            printf '%s\n' "paper 运行环境建立超时：另一个 paper 进程仍持有 $lock，请稍后重试。" >&2
            return 1
        fi
        sleep 1
    done
    if [[ "$locked" -eq 1 ]]; then
        if ! runtime_ready "$runtime_dir" "$wheel_version"; then
            printf '%s\n' "[paper] 首次使用或 wheel 已升级，用 $base 与自带 wheel 建立运行环境：$runtime_dir/venv" >&2
            rm "$runtime_dir/ready" 2>/dev/null || true
            wheel_arg="$(cygpath -w "$wheel" 2>/dev/null || printf '%s' "$wheel")"
            if ! "$base" -m venv --clear "$runtime_dir/venv" >&2; then
                release_lock "$lock"
                printf '%s\n' "paper 运行环境建立失败：$base 无法创建 venv（见上方输出）。若报权限错误：$unwritable_hint 若报缺 ensurepip：Debian / Ubuntu 需先安装 python3-venv，其他系统确认该 Python 自带 venv 与 ensurepip。" >&2
                return 1
            fi
            venv_python=""
            for candidate in "$runtime_dir/venv/bin/python" "$runtime_dir/venv/Scripts/python.exe"; do
                if [[ -x "$candidate" ]]; then
                    venv_python="$candidate"
                    break
                fi
            done
            if [[ -z "$venv_python" ]] || ! "$venv_python" -m pip install --no-index --no-deps -q "$wheel_arg" >&2; then
                release_lock "$lock"
                printf '%s\n' "paper 运行环境建立失败：venv 内缺少 pip 或 wheel 安装出错（见上方输出）。" >&2
                return 1
            fi
            touch "$runtime_dir/ready"
        fi
        release_lock "$lock"
    fi
    BOOTSTRAPPED_PYTHON="$(find_venv_python "$runtime_dir")" || {
        printf '%s\n' "paper 运行环境建立后仍无法导入 ai_doc_paper：$runtime_dir/venv" >&2
        return 1
    }
}

skill_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
wheel="$(ls "$skill_dir"/cli/ai_doc_paper-*-py3-none-any.whl 2>/dev/null | grep -v '+online' | sort -V | tail -n 1 || true)"
wheel_version=""
if [[ -n "$wheel" ]]; then
    wheel_version="$(basename "$wheel" | sed -E 's/^ai_doc_paper-(.+)-py3-none-any\.whl$/\1/')"
fi

# 宿主显式指定的解释器也要与 skill 自带 wheel 版本一致，否则忽略它，走下面的自举。
if ! is_usable_python "${AI_DOC_PAPER_PYTHON:-}" \
    || { [[ -n "$wheel_version" ]] && [[ "$(installed_version "$AI_DOC_PAPER_PYTHON")" != "$wheel_version" ]]; }; then
    AI_DOC_PAPER_PYTHON=""
    config_dir="${WORKBUDDY_CONFIG_DIR:-${CODEBUDDY_CONFIG_DIR:-${HOME:?}/${WORKBUDDY_DATA_FOLDER_NAME:-.workbuddy}}}"
    runtime_dir="$config_dir/ai-doc-paper"

    if runtime_ready "$runtime_dir" "$wheel_version"; then
        AI_DOC_PAPER_PYTHON="$(find_venv_python "$runtime_dir")"
    else
        bootstrap_runtime "$runtime_dir" "$wheel" "$wheel_version" || exit 1
        AI_DOC_PAPER_PYTHON="$BOOTSTRAPPED_PYTHON"
    fi
fi

export AI_DOC_PAPER_PYTHON
if [[ "${1:-}" == "--check" ]]; then
    printf '%s\n' "$AI_DOC_PAPER_PYTHON"
    exit 0
fi

exec "$AI_DOC_PAPER_PYTHON" -I -m ai_doc_paper "$@"
