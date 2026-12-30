---
name: text
description: Text 文本组件规范：字体、富文本、换行、渐变文字、map 映射
---

# Text 组件规范

Text 承载页面文字，样式写在 style 中，局部样式使用 span。

## 基础用法

```jsx
<Text style={{ fontFamily: '方正雅意黑 GB18030L2 R', eaFontFamily: '方正雅意黑 GB18030L2 R', fontSize: 20, color: '#0F172A', lineHeight: 1.6 }}>
    这是一段标准文本
</Text>
```

## 字体设置与嵌入

| 属性 | 用途 |
|---|---|
| `style.fontFamily` | 西文字体，默认 `Microsoft YaHei, Arial`；字体栈只取第一项，不自动回退 |
| `style.eaFontFamily` | 东亚字体，独立默认 `Microsoft YaHei`；必须是非空单个字体名 |
| `eaFontFamily` | 与 style.eaFontFamily 相同，同节点同时设置时 prop 优先 |

两个字体独立继承。只设置 `fontFamily: 'Arial'` 时，中文使用默认东亚字体 `Microsoft YaHei`；需要改变中文风格时设置 `eaFontFamily`。

```jsx
<Text style={{ fontFamily: 'Arial', eaFontFamily: '方正等线-简', fontSize: 24 }}>
    同比增长 12.4%，销售额 52.6 亿元
</Text>
```

可以在 Slide 或 Box 上统一设置中西文字体，子 Text 和 span 会继承。子节点只覆盖 `fontFamily` 时，已有的 `eaFontFamily` 仍保留；中文需要换字体时覆盖 `eaFontFamily`。使用同一中文字体处理中西文时，可将两个字段设为同一个字体名。

```jsx
<Box style={{ fontFamily: 'Arial', eaFontFamily: '腾讯体 W3' }}>
    <Text style={{ fontSize: 24 }}>客户数 200 家</Text>
    <Text style={{ fontSize: 18 }}>同比增长 12.4%</Text>
</Box>
```

未设置且未继承 fontWeight 时，保留所选字体的自身字重，例如雅意黑 B 为粗体。`'normal'` 或数值小于 600 请求普通字重，`'bold'` 或数值 600 及以上请求粗体。同系列存在对应变体时自动选择，例如雅意黑 R 加粗选择 B；没有对应样式或缺字时按 error 修改字体或样式，关闭嵌入不能解决这些错误。

所有可用字体都可使用，无需按嵌入状态选字体或切换生成模式。字体自动尝试嵌入，无法嵌入时自动跳过，接收端需安装该字体。需要选字体时用 `slidep tools fonts` 查看字体名列表；确认候选的可用样式时用 `slidep tools fonts --name "Arial"`。示例字体以当前可用资源为准，参数见 [CLI 字体命令](../cli/slidep-cli.md#slidep-tools-fonts)和[字体参数](../cli/slidep-cli.md#写页与-lint-共用参数)。

## 富文本内联

```jsx
<Text style={{ fontFamily: '方正雅意黑 GB18030L2 R', eaFontFamily: '方正雅意黑 GB18030L2 R', fontSize: 20, lineHeight: 1.6 }}>
    这是 <span style={{ fontWeight: 'bold' }}>加粗</span> 和
    <span style={{ color: '#2563EB', textDecoration: 'underline' }}>蓝色强调</span>
    <br />
    第二行内容
</Text>
```

局部加粗、变色、下划线统一用 `<span style={{...}}>`；换行用小写自闭合的 `<br />`，不用 `\n`。避免使用 strong/em/u 等 HTML 语义标签。

## 渐变文字

```jsx
<Text style={{
    fontSize: 48,
    backgroundClip: 'text',
    backgroundImage: 'linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%)',
    color: 'transparent',
}}>
    渐变标题
</Text>
```

## 文字阴影

```jsx
<Text style={{ fontSize: 32, color: '#ffffff', textShadow: '2px 2px 8px rgba(0, 0, 0, 0.3)' }}>
    带阴影的白字
</Text>
```

## 在 map 映射中使用富文本

```jsx
<Box style={{ gap: 12 }}>
    {items.map(item => (
        <Text style={{ fontSize: 16 }}>
            <><span style={{ fontWeight: 'bold' }}>{item.label}</span>：{item.desc}</>
        </Text>
    ))}
</Box>
```

## 常用样式

| 类别 | 属性与取值 |
|---|---|
| 字体 | `fontFamily` / `eaFontFamily` |
| 字号字重 | `fontSize` / `fontWeight`（normal、bold、100-900，选择规则见上文） |
| 颜色 | `color` / `opacity` |
| 间距 | `lineHeight`（推荐 1.5-1.6）/ `letterSpacing` |
| 对齐 | `textAlign`（left、center、right） |
| 装饰 | `textDecoration`（underline、line-through）/ `textShadow` |
| 换行 | `whiteSpace: 'nowrap'` 禁止自动换行 |

## 最佳实践

颜色与文字层级按项目 DESIGN.md 设置，同一层级保持统一。字号、行长与文字密度规则见 [design-principle.md](../design-principle.md)。

## 扩展能力

- 整段超链接：`<Text href="...">`，段内 span 不支持，见 [hyperlink.md](./hyperlink.md)。
- 入场、退出、强调动画：用 `<Animation>` 包裹，见 [animation.md](./animation.md)。
