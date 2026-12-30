# 开源库 README 范例

`展示如何用 [一句话定位 + 30 秒上手 + 可信证据] 写一个能被采用的开源库 README`

## 范例：`tiny-slug` —— 零依赖的短链生成库（仿真节选）

%% 标题策略：库名 + 一句话定位；徽章只放能证明质量的，不堆装饰
%% 第一屏必须回答：这是什么、解决什么问题、怎么装

### 标题与徽章

```markdown
# tiny-slug

> 零依赖、可预测的短链生成库，Node.js / 浏览器通用。

[![npm](https://img.shields.io/npm/v/tiny-slug)](https://www.npmjs.com/package/tiny-slug)
[![CI](https://github.com/example/tiny-slug/actions/workflows/ci.yml/badge.svg)](https://github.com/example/tiny-slug/actions)
[![license](https://img.shields.io/npm/l/tiny-slug)](./LICENSE)
```

### 一句话说明与特性

```markdown
## 为什么用它

- 零依赖，压缩后 < 1KB
- 同样的输入与盐，永远得到同样的短码（可测试、可复现）
- 支持自定义字母表与最短长度
- 不依赖 Node API，浏览器 / Edge Runtime 可直接用

## 安装

```bash
npm install tiny-slug
```
```

%% "为什么用它"用可验证的事实，不写"高性能、易使用"这类空话

### 30 秒上手

```markdown
## 快速开始

```ts
import { slug } from "tiny-slug";

slug("https://example.com/articles/hello-world");
// => "a1b2c3d4"

slug("https://example.com/articles/hello-world", { salt: "v2", length: 8 });
// => "f7e2c9ab"
```

浏览器直接引入：

```html
<script type="module">
  import { slug } from "https://esm.sh/tiny-slug";
  console.log(slug("https://example.com"));
</script>
```
```

%% 快速开始必须能复制即跑；先给最常见的默认用法，再给定制项

### API 摘要

```markdown
## API

### `slug(input, options?)`

| 参数 | 类型 | 默认值 | 说明 |
|--|--|--|--|
| input | string | — | 原始链接或任意字符串 |
| options.salt | string | `""` | 盐值；改变盐值会改变短码 |
| options.length | number | `8` | 输出长度，范围 6–32 |
| options.alphabet | string | Base62 | 自定义字母表 |

返回 `string`。输入为空时抛 `TypeError`。
```

### 兼容性与质量证据

```markdown
## 兼容性

- Node.js 20+
- Chrome / Firefox / Safari 最近两个大版本
- Cloudflare Workers / Vercel Edge

## 测试与基准

```bash
npm test        # 单元测试 + 边界用例
npm run bench   # 1,000,000 次生成的耗时
```

当前基准：M2 MacBook Air 单线程约 1.2s / 百万次。
```

%% 兼容性写具体版本；性能给可复现命令与测试环境

### 贡献与许可证

```markdown
## 贡献

欢迎 Issue 与 PR。提交前请运行：

```bash
npm run lint && npm test
```

## License

MIT © 2026 tiny-slug contributors
```

## Quality Checklist

- [ ] 第一屏是否说清了"是什么 / 解决什么问题 / 怎么装"？
- [ ] Quick Start 是否能直接复制运行？
- [ ] 是否给出可验证的质量证据（测试、基准、兼容版本）？
- [ ] Badge 是否真实且有意义？
- [ ] 是否包含 Contributing 与 License？
