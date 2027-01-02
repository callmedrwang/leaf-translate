# 页译 · Leaf Translate

页译是一款面向 Chrome 和 Edge 的本地加载翻译扩展。它使用你自己的 OpenAI 兼容 API，可翻译普通英文网页、技术文档、选中文字和电子书阅读页面。

## 功能

- 普通网页双语对照、仅看译文、阅读侧栏（支持原生 Side Panel）
- 标题、按钮文字、菜单文字、placeholder、alt 和 aria-label 翻译
- 当前可见区域翻译，适合 Python 文档和长篇技术页面
- 划词翻译、右键菜单、快捷键
- Z-Library / LITERA Reader 阅读侧栏
- 图片书页全屏截图和拖动框选翻译（非隐私窗口支持后台任务与重开弹窗恢复结果）
- SSE 流式输出（文本直译、截图翻译实时展示，不支持时自动回退）
- API Key、模型、目标语言和提示词自定义
- 本地译文缓存，按网站、模型、语言和翻译要求区分（上限 5,000 条 / 90 天自动淘汰）
- 暂停、继续、每批自动暂停、失败重试和强制重译
- 集中式站点规则管理与常见敏感网站（网银、支付、密码管理器等）默认保护

## 1.4.2 更新内容

- **Leaf 三件套配置互通（`leaf-suite/v1`）**：设置页新增统一 JSON 配置导出/导入（默认不含密钥，可勾选包含 API Key 用于本机备份），可与姐妹项目 **[页读 · Leaf Read](https://github.com/callmedrwang/LeafRead)**、**[页题 · Leaf Quiz](https://github.com/callmedrwang/leaf-quiz)** 一键互相导入复用；更换服务商域名且导入文件未含密钥时自动清空旧密钥以防错发

## 1.4.1 更新内容

- **同步分层源码目录并配置自动化校验**：对齐仓库分支与 `1.4.x` 分层目录结构，新增 GitHub Actions 自动校验 `manifest.json` / `worker.js` 文件完整性并运行单元测试
- **修复原生侧栏在普通顶层网页中的阅读同步**：顶层页面（非 iframe）开启原生侧栏「阅读侧栏」时实时同步译文，且不再重复弹出页内悬浮阅读框
- **优化「仅看译文」内联聚合与还原**：合并同一段落内的非交互内联格式节点（如加粗、强调及 SSR 分片文本），保留超链接可点击性并支持逐节点无损恢复原文
- **增强批量 JSON 解析容错与渐进降级**：采用括号平衡提取与对象兼容解析，防止译文内含方括号导致误判；单次超长时先折半批次重试，不再首次失败即永久退化为逐段请求
- **体验打磨**：支持快捷键 / 右键划词结果就近定位、后台直译 / 截图任务一键取消、全界面深色模式（Dark Mode）适配，以及 Azure OpenAI `api-version` 参数兼容与 DeepSeek `deepseek-chat` 预设修正

## 1.4.0 更新内容

- **流式输出（Streaming）**：`background/api.js` 新增 SSE 流式解析与空闲超时重置，文本直译和截图翻译支持边生成边显示，服务返回普通 JSON 时自动回退；设置页可手动开关
- **浏览器原生侧栏（Side Panel）**：新增 `sidePanel` 权限与 `ui/sidepanel.html`，整合阅读侧栏实时同步、流式文本直译和截图翻译；弹窗顶部新增「侧栏」一键打开入口
- **站点规则管理与敏感域名保护**：新增 `background/sites.js` 与设置页「站点与隐私」标签，支持增删自定义规则（暂停/强制允许）并默认保护常见网银、支付、密码管理器与账号登录域名
- **分层目录重构与自动化测试**：代码按 `background/`、`content/`、`ui/`、`icons/`、`tests/` 分层整理，保持零构建依赖；新增 `tests/run-tests.js` 基础单元测试

## 1.3.0 更新内容

- 修复 `content.js` 中属性翻译（`title`、`aria-label`、`placeholder`、`alt`）位于 `return` 之后的死代码问题，并优化还原与去重逻辑
- 统一普通网页模式与阅读侧栏的自动降级行为：遇到超长或 JSON 数组解析失败时自动切换逐段请求
- 对齐 `visibleOnly` 设置：开启「普通网页只翻译当前可见区域」后，普通网页模式与属性翻译均真正按可见区域过滤
- 解耦 Popup 文本直译和截图翻译对弹窗保持打开的依赖（非隐私窗口通过后台 `chrome.storage.session` 持久化状态与结果，重开弹窗自动恢复，并新增「清除结果」按钮）
- 为 IndexedDB 本地缓存添加 5,000 条容量上限与 90 天有效期，超限自动淘汰最久未使用的记录

## 目录结构

```text
LeafTranslate/
├── manifest.json
├── worker.js
├── background/      # API、流式解析、截图、缓存、站点保护、消息调度
├── content/         # 页面采集、双语/替换渲染、悬浮框、框选截图
├── ui/              # Popup、原生侧栏、设置页、公共样式与脚本
├── icons/           # 扩展图标
└── tests/           # 零依赖 Node.js 单元测试
```

## 安装

1. 下载并解压发布包。
2. 打开 `edge://extensions/` 或 `chrome://extensions/`。
3. 开启开发者模式。
4. 点击“加载解压缩的扩展”，选择包含 `manifest.json` 的 `LeafTranslate` 文件夹。
5. 打开扩展设置，填写自己的 API 地址、API Key 和模型 ID。

## 运行测试

在仓库根目录执行（需安装 Node.js）：

```bash
node tests/run-tests.js
```

## DeepSeek 示例

```text
API 地址: https://api.deepseek.com
文本模型: deepseek-chat
```

API 地址使用 OpenAI 兼容的 Chat Completions 格式。截图翻译需要所选服务商与模型支持 `image_url` 视觉输入（如 `gpt-4o-mini`、`qwen-vl-max` 等），请以服务商文档为准。

## 隐私说明

- API Key 只保存在本机浏览器扩展存储中，不包含在发布包里。
- 翻译文本和截图只会发送到你在设置中填写的 API 地址。
- 本地缓存保存在浏览器 IndexedDB 中，包含译文和用于匹配的摘要。
- 隐身窗口不读写长期译文缓存，也不会在后台会话中暂存直译结果。
- 网页译文会插入原页面，页面脚本可能读取插入的译文。不要在银行、密码管理器和其他敏感页面启动翻译。
- 扩展需要访问 HTTP、HTTPS 网页和内嵌页面才能工作。

## 开源许可证

本项目使用 MIT License。请查看 `LICENSE`。
