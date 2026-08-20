# DSH Bridge — Obsidian × DeepSeek Harness 桥接插件

在 Obsidian 中直接调用 **DeepSeek Harness（DSH）** 的智能体来**撰写 / 续写 / 修正文档**，
并把 DSH **工作区生成的文件**与**会话内容**一键导入 Obsidian 库。

## 功能

| 功能 | 说明 |
|---|---|
| ✍️ 撰写文档 | 基于你的指令（+ 已有内容/选区）让 DSH 生成完整 Markdown 文档 |
| ➕ 续写文档 | 在现有笔记基础上自然续写 |
| 🔧 修正 / 润色 | 修正错别字、语法，改善表达与逻辑，保持原结构 |
| 🎛 自定义任务 | 自由输入指令 + 可编辑模板（支持自定义模板） |
| 📥 导入工作区文件 | 浏览 DSH 工作区（如 `E:\dsh_workspace`）中的文件，一键复制为笔记或插入链接 |
| 💬 从会话导入 | 列出 DSH 历史会话（标题/时间/工作区），读取最终回答并导入为笔记 |

## 工作原理

- **撰写/修正**：插件以子进程方式运行 `dsh --profile headless "<任务>"`。
  DSH 的 headless 模式会执行一次完整智能体任务并把**最终回答**打印到 stdout 后退出，
  插件捕获该输出并在结果面板中预览，可选择：
  *替换选区* / *插入光标处* / *追加文末* / *保存为新笔记* / *复制* / *重新生成*。
- **工作区导入**：直接扫描 DSH 工作区目录（默认自动从 DSH 数据中检测，如 `E:\dsh_workspace`），
  按修改时间排序；已导入过的文件会被标记，可"仅显示未导入"。
- **会话导入**：从 `$DSH_HOME/storages/workspace.json` + `session_projcache.json` 列出会话，
  并用内置的 zstd 解压（`fzstd`，纯 JS，随插件打包）读取 `session.jsonl.zstd`，
  提取原始问题、最终回答、工具使用情况。

> 需要本机已安装并能运行 `dsh`（DeepSeek Harness CLI）与 Node.js。

## 安装

### 1. 获取插件文件

方式 A（直接使用构建产物）：把以下三个文件放入你的库中
`.obsidian/plugins/dsh-bridge/` 目录：

```
dsh-bridge/
├── manifest.json
├── main.js
└── styles.css
```

方式 B（自行构建）：

```bash
cd obsidian-dsh-bridge
npm install --ignore-scripts
npm run build        # 需要本机 Node.js；构建时会生成 main.js
```

### 2. 启用插件

1. 打开 Obsidian → 设置 → **第三方插件** → 关闭"安全模式"（如需要）
2. 启用 **DSH Bridge (DeepSeek Harness)**

### 3. 检测环境（首次使用）

打开命令面板（`Ctrl+P`）→ 运行 **“检测 DSH 环境”**。
插件会自动定位 Node.js 与 dsh CLI（也可在设置中手动指定），
并自动回填 DSH 工作区路径（从 DSH 数据目录读取）。

## 使用

### 撰写 / 修正文档

- 命令面板：
  - `撰写文档（DSH）`
  - `续写文档（DSH）`（需要打开笔记）
  - `修正 / 润色文档（DSH）`
  - `自定义任务（DSH）`
- 侧边栏 Ribbon 图标：
  - 🤖 机器人图标 → 撰写/修正
  - ⬇️ 下载图标 → 导入 DSH 内容

在弹出的任务窗口中选择任务类型、填写指令、选择处理范围（选区 / 整篇），
点击"开始运行"。运行期间状态栏会显示进度；完成后弹出结果面板，
选择如何应用结果。

### 导入 DSH 工作区文件

命令 `导入 DSH 工作区文件`：
- 搜索、勾选文件（默认只显示未导入的新文件）
- **导入为笔记**：把文件内容复制进库中 `DSH导入/` 文件夹
- **插入链接到当前笔记**：在光标处插入指向该文件的链接

### 从 DSH 会话导入

命令 `从 DSH 会话导入`：
- 列表展示所有会话（标题、时间、工作区、轮数、tokens）
- 点击会话查看：原始问题、最终回答（Markdown 预览）、使用的工具
- **导入为笔记**：保存为 `DSH导入/会话/<标题>.md`（含 YAML frontmatter）
- 或复制最终回答

## 设置项

| 设置 | 说明 |
|---|---|
| Node.js 路径 | node.exe 位置，留空自动检测 |
| dsh CLI 路径 | `dsh.cmd` 或 `@deepseek-ai/dsh/lib/bin.js`，留空自动检测 |
| DSH 工作区路径 | 生成文件的根目录，留空自动检测 |
| DSH 数据目录 | `~/.dsh`，留空自动 |
| 导入文件夹 | 库内目标文件夹（默认 `DSH导入`） |
| 任务超时 | 单个任务超时（分钟，默认 15） |
| 任务模板 | 内置 撰写/续写/修正 模板，可修改；`{instruction}`/`{content}` 为占位符 |

## 常见问题

- **检测失败 / 未找到 dsh**：确认已全局安装 `@deepseek-ai/dsh`（`dsh --version` 可运行），
  或在设置中手动填写 node.exe 与 dsh 路径。
- **首次运行很慢**：headless profile 首次使用需要自动初始化（下载依赖），属正常现象，之后会快很多。
- **任务超时**：长文档任务耗时较长，可在设置中调大超时时间。
- **会话无法读取**：确认 DSH 数据目录正确（会话文件为 `session.jsonl.zstd`）。
- **长文档**：超过约 2.4 万字符的内容会自动写入工作区 `.obsidian-bridge/` 临时文件，
  由 DSH 读取后处理，任务结束后自动清理。

## 开发

```bash
npm install --ignore-scripts
npm run dev     # 监听模式（esbuild watch）
npm run build   # 类型检查 + 生产构建
node scripts/smoke.cjs   # 冒烟测试（需先构建：node scripts/build-smoke.mjs）
```

## License

MIT
