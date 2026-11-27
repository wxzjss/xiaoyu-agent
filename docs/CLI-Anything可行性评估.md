# CLI-Anything 可行性评估：小鱼能不能拿到这种能力

> 调研时间：2026-11-27 ～ 11-28
> 对象：`HKUDS/CLI-Anything`（港大数据智能实验室，66,795 star / 6,112 fork / Apache-2.0）
> 结论提前说：**能，而且不用移植它一行代码。但装上去默认不好用，有 3 个上游硬伤。**

---

## 一、它到底是什么

一句话：**把任意软件包成「agent 能用的命令行」，顺便生成一份标准 `SKILL.md`。**

它的产物永远是同一个形态：

```
一个 Click CLI（有 --json 开关、有 REPL、有 --project 状态文件）
        +
一份 SKILL.md（name + description + 命令清单 + 用法示例）
```

调用长这样：

```bash
cli-anything-gimp --json --project p.json layer new -n Title --type solid --fill #ffcc00
cli-anything-gimp --json --project p.json export render out.png --overwrite
```

它自己的 7 阶段管线（Analyze → Design → Implement → Plan Tests → Write Tests → Document → Publish）
是**给人用的开发流程**，不是运行时依赖。也就是说：**我不会为了用它的产物，去跑它的管线。**

注册表现状（`registry.json`，2026-06-19 更新）：79 个 CLI，覆盖 31 个分类
（image 3 / video 6 / office 4 / ai 8 / 3d 3 / audio 2 / diagrams 2 …）。

---

## 二、小鱼身上已经有的东西（三条实证）

| 它有的 | 小鱼有的 | 证据 |
|---|---|---|
| `SKILL.md` 渐进披露 | `data/skills/<name>/SKILL.md` + `use_skill` 工具 | `src/skills.mjs`：`listSkills` / `readSkill` / `skillIndexBlock` |
| 跑命令 | `run_command` 拿宿主全权限 | `src/tools.mjs:1168` |
| `--json` 便于模型读 | `run_command` 原样返回 stdout | 同上 |

**形态是天然吻合的。** 这不是"要移植"，是"插上就能用"。

所以我一开始的判断就是：**不碰它的代码，只吃它的 SKILL.md。**

---

## 三、实测：真装进去能不能用

我按它的真实产物做了端到端验证（`pip download cli-anything-gimp` → 解包 → 隔离目录装 → 真跑）。

### 拦路虎 1：frontmatter 折叠块读成字面量 `>-` —— **已修**

它的 SKILL.md 长这样：

```yaml
---
name: >-
  cli-anything-gimp
description: >-
  Command-line interface for Gimp - A stateful command-line interface ...
---
```

小鱼的 `parseFrontmatter` 原来只认单行 `key: value`，于是：

- 索引里出现的技能名是 **`>-`**，描述也是 `>-`
- 她看到的是乱码，**等于装了个假的**
- 而且 `checkSkills` 一声不响 —— 字段"有值"，只是值错了

修法：补 `>` `>-` `|` `|-` 四种块 + 缩进续行（提交 `39bc78b`）。
修完实测：索引显示 `cli-anything-gimp：Command-line interface for Gimp - A stateful…`，
`readSkill` 读出 6602 字，7 个老技能描述一字未变。

### 拦路虎 2：状态活在进程内存里，**跨进程全丢** —— 上游硬伤

这是最要命的一个。它的状态是**模块级全局变量**：

```python
# gimp_cli.py:36
_session: Optional[Session] = None
```

每条命令一个新进程 → `_session` 重新初始化 → 上一句 `layer new` 加的图层**根本传不到下一句**。

实测证据（三次独立进程）：

```
python run_cli.py --json project new -o s.json        → 建好 320x160
python run_cli.py --json --project s.json layer new   → 返回 id 0，看着成功
python run_cli.py --json --project s.json project save → 保存成功
开 s.json 一看：layers = []
```

补一个 `project save` 也救不回来 —— 因为 save 是**另一个进程**，
它 save 的是那个进程里刚 `open_project` 读出来的旧项目。

**唯一出路：一个进程里连着跑完。** 实测这条路是通的：

```
project new -o r.json -w 320 -h 160 -bg #0b1f33
layer new -n BG --type solid --fill #0b1f33
layer new -n Box --type solid --fill #ffcc00
project save
exit
```
→ `r.json` 里 `layers = 2, ['Box','BG']` ✅

而 `run_command` **没有 stdin 参数**（grep `stdin|input:` 零命中），
所以不能靠管道。可行的写法是「把步骤写进文件，让 driver 读」：

```bash
python driver.py steps.txt
```

我已经在 cmd 壳（她 win 下的默认壳）里实测过这条路：`code=0`，2 层正确落盘。
**这条路不需要改小鱼一行代码。**

### 拦路虎 3：字体路径硬编码 Linux，中文全变方块 —— 上游硬伤

```python
# core/export.py:214
font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", font_size)
except (OSError, IOError):
    font = ImageFont.truetype("arial.ttf", font_size)   # ← 也不含中文
    except: font = ImageFont.load_default()
```

Windows 上第一个路径必然 OSError，落到 `arial.ttf`，而 Arial **没有中文字形** →
中文全渲染成 □□。

实测对照：

| 写法 | 产物 | 结果 |
|---|---|---|
| 默认（arial） | 2262 B | `Hello □□` |
| 显式 `--font C:/Windows/Fonts/msyh.ttc` | 2455 B | 仍然 □□ —— **`--font` 参数根本没被 `_render_text_layer` 读** |
| 只把字体加载换成 msyh.ttc（其他不动） | 5310 B | `小鱼会画图了 Hello` ✅ 正常 |

**注意第三行**：这说明问题**纯在字体路径**，换成本机字体就好，
不是它渲染管线坏了。修法只有一处、7 行代码。

### 附带发现：`--font` 是个死参数

`draw text --font` 会把值写进 `layer["font"]`，但 `_render_text_layer` 只读
`font_size` / `color` / `text`，**从不读 `font`**。所以传什么字体都没用。
技能文档里要是照着 SKILL.md 教她传 `--font`，她会以为生效了，其实没有。

### 附带发现：REPL 用 `line.split()` 解析

```python
# gimp_cli.py:765
args = line.split()
```

不是 `shlex.split()`。后果：带空格的值会被切碎，中文/引号更不用说。
给她的技能文档里必须写「值里别带空格，或者干脆别走 REPL」。

### 环境侧：依赖装得上，但要耐心

- 本机 Python **3.13.14**（`.workbuddy/binaries/python/versions/3.13.12`），`click 8.5.1` 已有
- `cli-anything-gimp` 要 **Pillow + numpy**。numpy 12.6MB，pypi 直连**两次超时**，清华镜像直链下载才成功
- 她的 `run_command` 在 win 下：无 PowerShell 记号走 `cmd.exe`。实测 cmd 壳里
  `python --version` → `Python 3.13.14`，`where python` 能找到，**路径没问题**

### 环境侧：`pip install` 不过 cmd-guard

实测分级（`judgeCommand`）：

```
low   | pip install click
low   | pip install git+https://github.com/HKUDS/CLI-Anything.git#subdirectory=gimp/agent-harness
mid   | pip uninstall click        ← 只有卸载被拦
low   | npx skills add HKUDS/CLI-Anything --skill cli-anything-gimp -g -y
```

**装包不审批，卸包审批。** 这个分级本身合理（装是增量、卸是减量），
但意味着「她可以自己装任意 pip 包而不问」。这条要么接受、要么补规则，不能装没看见。

---

## 四、三条落地路径

| | A. 只吃 SKILL.md | B. 接 CLI-Hub 注册表 | C. 学它造自己的管线 |
|---|---|---|---|
| 做什么 | 把 `skills/cli-anything-<x>/SKILL.md` 丢进 `data/skills/`，她用 `use_skill` 读、`run_command` 跑 | 做一个 `cli-hub` 式的「列表 / 搜索 / 安装 + 落地技能」工具 | 复刻它的 7 阶段生成流程 |
| 改小鱼多少代码 | **0 行**（frontmatter 已修完） | 一个工具 + 一个注册表层 | 大量 |
| 她能拿到什么 | 79 个现成 CLI 的用法（一个一个装） | 79 个里随时挑 | 能为任何软件现造 |
| 主要代价 | 每个都要 `pip install` + 修字体 | 多一层要维护的注册表 | 极高，且要重走一遍它的坑 |
| 建议 | **先做这个** | 稳定后再考虑 | **不做** |

**为什么不做 C**：它的管线产出的是"一份 Click CLI"，而小鱼要的是"会用这个 CLI"。
两件事不在一个层面。造 CLI 是它擅长的，用 CLI 是小鱼本来就擅长的。

---

## 五、我的建议（这条我自己定了）

**做 A，但装之前必须先改两处**，否则装上去就是"看着会用、实际出废图"：

1. **字体**：`_render_text_layer` 里把 Linux 路径换成本机字体探测
   （`msyh.ttc` → `simhei.ttf` → `arial.ttf` → `load_default` 依次回退），
   并让它**真的读** `layer["font"]`
2. **状态**：技能文档里**不写"一条条跑"**，一律写成一个 `steps.txt` + driver 的整段
   （已经验证 cmd 壳可跑）

另外配一份**小鱼自己的技能文档**，而不是照抄它的 SKILL.md —— 它的文档默认
「你在 REPL 里、状态会留」，这两个前提在小鱼这里都不成立。

### 风险边界（说清楚才不会踩）

| 风险 | 现状 | 处理 |
|---|---|---|
| 上游软件本体还得另装 | `requires: "GIMP 3.x"` 这类，pip 装不了 | 装之前先看 `requires`，没有本体就只能走它的 Pillow 兜底路径 |
| 多一层外部 Python 依赖 | numpy/Pillow 各几十 MB | 只在真要用时装，别一次装一堆 |
| `pip install` 不审批 | 实测 low | 按主人意愿决定要不要补规则（我没动） |
| 上游 bug 不会自动修 | 字体、`--font`、`line.split()` | 装一个就要验一次产物，别信 SKILL.md 的示例 |

### 不建议现在做的

- 不要批量装（`matrix install` 会一次拉一整个 14-CLI 的矩阵）
- 不要碰需要常驻服务的那些（JumpServer / OpenRefine 要本机起 HTTP 服务，多一个要管的进程）
- 不要为它改 `run_command` 加 stdin —— 现在这条路已经够用，改核心通道的风险远大于收益

---

## 六、复现步骤（想自己验的话）

```bash
# 1. 拉 wheel（pypi 直连会超时，用镜像）
curl -o numpy.whl "https://pypi.tuna.tsinghua.edu.cn/packages/.../numpy-2.5.5-cp313-cp313-win_amd64.whl"
python -m pip download cli-anything-gimp Pillow -d pipdl

# 2. 隔离装（不污染全局）
python -m pip install --target ./pylib --no-deps pipdl/cli_anything_gimp-*.whl
python -m pip install --target ./pylib --no-deps numpy.whl pipdl/pillow-*.whl

# 3. 一个进程跑完多步
python driver.py steps.txt

# 4. 看结果
python -c "import json;d=json.load(open('t.json'));print(len(d['layers']))"
```

`driver.py` 就是 8 行：

```python
import sys, io
from cli_anything.gimp.gimp_cli import cli
for line in io.open(sys.argv[1], encoding="utf-8"):
    line = line.strip()
    if not line or line == "exit":
        continue
    try:
        cli(line.split(), standalone_mode=False)
    except SystemExit:
        pass
```

---

## 七、一句话回答主人的问题

**能，而且早就站在同一条路上了 —— 缺的只是一处 YAML 解析（已修）。**
但它默认装上去不好用，三个上游硬伤（状态不跨进程、字体硬编码 Linux、`--font` 是死参数）
必须挡住，否则她会"照着文档做、拿回来一张全方块的空图"。
建议先挑 1～2 个真用得上的（比如本地出图 / 音频处理），修好字体、用整段 steps 的写法接进来，
跑通了再考虑铺开。