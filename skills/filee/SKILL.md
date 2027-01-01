---
name: filee
description: Filee 文件转换：319 种格式互转、拖放即转、目录监听自动转换的桌面本体驱动说明。
when: 要批量转换文件格式、或监听目录自动转换时用。
hidden: true
priority: 优先
---
【运行前提】本技能依赖 .NET 运行时与 Filee 本体（KnifeLemon/Filee，桌面应用）。本机无 .NET 时如实说「做不了」，不要假装转换成功。319 格式互转、拖放转换、watch 监听目录变化自动转换都靠本体进程，本技能只负责按 SKILL.md 的驱动口径调用它。


# Filee

Filee converts files offline. The `filee` command shares formats, presets and engines with the Filee app. Run `filee agent` to print this guide again.

The command is `filee` on every OS. If the shell can't find it, Filee may be installed but not on PATH. On Linux and macOS the installer links it as `$HOME/.local/bin/filee`, so that folder has to be on PATH. On Windows, run `cli\filee.cmd` (or `filee-cli.exe`) from the Filee folder by its full path.

## 1. Check that Filee is installed

```sh
filee version
```

It prints something like `filee 2.2.0` and exits with 0. If the command doesn't exist and you can't find the install, tell the user to download Filee from https://filee.sh and stop.

## 2. Check the conversion first

Ask Filee what a format can become before you convert:

```sh
filee formats md --json
```

Look at two lists in the result:

- `targets`: formats Filee can make right now.
- `withEngines`: formats Filee can make once the user gets an extra engine in the app.
- `needsEngines`: for each target in `withEngines`, the engines it needs, for example `{ "pptx": [ "pandoc" ] }`. If the user wants one of those targets, tell them which engine to get in Settings → Engines.

If the target is in neither list, Filee can't do this conversion. Say so instead of trying.

## 3. Convert

Always pass `--json --quiet` and `-o <folder>`:

```sh
filee convert <files or folders...> --to <format> -o <folder> --json --quiet
```

Why `--quiet`: without it `--json` also writes progress events to stderr, one object per line, which get in the way when a shell merges stderr into stdout. The JSON result on stdout stays the same.

Why `-o`: results land in one folder you chose instead of wherever the app's output settings put them (usually next to the originals), so you can find them.

Other useful flags: `--preset <preset>` instead of `--to` (see `filee presets --json`), `-r` for sub folders, `--sort <name|name-desc|modified|modified-desc|created|created-desc>` for the order files merge in, `--skip` to leave existing outputs alone, `--overwrite` to replace them. By default Filee adds a number rather than overwriting.

## 4. Read the result

Exit code 0 doesn't mean every file was converted. It means no file failed or was cancelled. Always read the JSON on stdout.

| Exit code | Meaning | What to do |
|---|---|---|
| 0 | No file failed or was cancelled | Check `converted` and each file's `state`. A `skipped` file was not converted. |
| 1 | Some files failed or were cancelled | Read `error` (and `needsEngines`, if any) on each file whose `state` is `failed` or `cancelled`. |
| 2 | Wrong arguments or a missing input | Fix the command. Read `error` and `errorKey` in the JSON on stdout. |
| 3 | Nothing to convert | Check the input paths. The JSON on stdout has `errorKey` `cli.no_files`. |

With exit code 2 or 3 the JSON is only `error` (the message, in English) and `errorKey`:

- `cli.usage`: the command itself is wrong (an unknown option, a missing value, a target that can't be written). Fix it from `error`.
- `cli.not_found`: an input doesn't exist. `paths` lists every missing one. Check them with the user.
- `cli.no_files`: the inputs hold no files to convert.
- `cli.unknown_format`, `cli.unknown_preset`, `cli.unknown_engine`: the name is wrong. Pick one from `filee formats --json`, `filee presets --json` or `filee engines --json`.
- `cli.watch_failed`: `filee watch` couldn't watch the folder. In `watch --json` every error is an `{"event":"error", …}` line with the same fields.

In the JSON:

- `converted`, `skipped`, `failed`: counts for the whole run. `failed` also counts cancelled files.
- `files[].state`: `done`, `skipped`, `failed` or `cancelled` for each source.
- `files[].outputs`: the paths that were written. Use these exactly. Don't guess output names.

A file is converted only when its `state` is `done` and `outputs` isn't empty.

## 5. When a file fails

- If the failed file has `needsEngines`, Filee is missing an engine for this conversion. Tell the user which engine it names and ask them to open Filee, go to Settings → Engines, and get it. Then run the same command again.
- If the file's `state` is `cancelled`, the run was stopped before it finished. Tell the user it wasn't converted.
- Otherwise pass the file's `error` text on to the user. Don't retry blindly.

## Examples

### Convert one file

```sh
filee convert photo.png --to jpg -o converted --json --quiet
```

Output, trimmed to the fields that matter here:

```json
{ "converted": 1, "failed": 0,
  "files": [ { "source": ".../photo.png", "state": "done",
               "outputs": [ ".../converted/photo.jpg" ] } ] }
```

Exit code 0, `state` is `done`, and the new file is the path in `outputs`.

### A conversion that needs an engine

```sh
filee convert notes.md --to pptx -o converted --json --quiet
```

Output, trimmed:

```json
{ "converted": 0, "failed": 1,
  "files": [ { "state": "failed", "outputs": [],
               "errorKey": "error.no_route", "needsEngines": [ "pandoc" ] } ] }
```

Exit code 1. Tell the user something like: "Filee needs the pandoc engine for this. Open Filee, go to Settings → Engines, get it, then I'll try again."


【手机端】手机版（纯 Java，无 Python/Node/.NET 运行时）跑不了本技能的运行时部分：做不了，产物回电脑出——在本技能说明里如实标注「做不了，产物回电脑出」，不许假装。提示词级方法（口径句、检查铁律）可同步进手机版 system 提示。
