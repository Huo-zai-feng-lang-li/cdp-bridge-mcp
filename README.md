<p align="center">
  <img src="./images/icon.png" alt="CDP Bridge MCP Icon" width="120" height="120" />
</p>

<h1 align="center">CDP Bridge MCP</h1>

<div align="center">

[![PyPI](https://img.shields.io/pypi/v/cdp-bridge?label=PyPI)](https://pypi.org/project/cdp-bridge/)
[![Python](https://img.shields.io/badge/Python-3.10%2B-blue)](https://www.python.org/)
[![MCP](https://img.shields.io/badge/MCP-Browser%20Bridge-green)](https://modelcontextprotocol.io/)
[![GitHub](https://img.shields.io/badge/GitHub-Unagi--cq%2Fcdp--bridge--mcp-black)](https://github.com/Unagi-cq/cdp-bridge-mcp)

</div>

<p align="center">
CDP Bridge MCP 是一个连接 MCP 客户端与真实浏览器会话的桥接服务。它通过配套的 Chromium 扩展接入浏览器页面，让大模型客户端可以读取标签页、扫描页面、执行 JavaScript、截图和导航。
</p>

<p align="center">
中文 | <a href="./doc/README_EN.md">English</a>
</p>

## 演示视频

| 查询小红书平台 Anthropic 最新动态 | 读取 CSDN 网站作者后台数据分析 |
| --- | --- |
| [观看视频](https://www.bilibili.com/video/BV1RDRQBrEY7/?p=2) | [观看视频](https://www.bilibili.com/video/BV1RDRQBrEY7/) |

# 项目介绍

CDP Bridge MCP 适合需要让大模型操作真实浏览器的场景。**和无状态 HTTP 抓取不同，它连接的是你已经登录、已经打开的浏览器页面，因此可以复用真实浏览器里的登录态、Cookie、页面状态和前端渲染结果。**

代码仓库：<https://github.com/Unagi-cq/cdp-bridge-mcp>

> 本项目以Python语言编写并发布。 

## 为什么用 CDP Bridge MCP ?

**为什么用 CDP Bridge MCP 而不是 playwright MCP 或者 chrome devtools MCP ？**

Playwright MCP 和 Chrome DevTools MCP 都很强，但它们更偏向“自动化测试 / 调试协议 / 新开浏览器实例”的工作流。CDP Bridge MCP 的目标不同：它更关注让 LLM 直接接管你正在使用的真实浏览器会话。

- **复用真实登录态**：CDP Bridge MCP 连接的是你已经打开、已经登录的浏览器标签页，可以直接使用现有 Cookie、登录状态、页面上下文和前端渲染结果。很多需要账号态的网站，不需要重新登录或额外搬运 Cookie。
- **更适合日常浏览器协作**：Playwright 更适合可重复、可脚本化的自动化流程，而 CDP Bridge MCP 更适合 LLM 在用户当前页面上做读取、分析、点击前判断、执行脚本、截图等交互式任务。
- **页面内容更适合 LLM 消费**：`browser_scan` 会对页面 HTML 做简化，过滤脚本、样式和不可见元素，尽量保留对模型有用的正文、控件和结构信息，减少 token 浪费。
- **启动链路轻量**：服务端发布到 PyPI 后可直接 `uvx cdp-bridge` 启动，浏览器端加载扩展即可连接，不需要编写 Playwright 脚本，也不需要为每个浏览器实例单独配置调试参数。

如果你的目标是“让模型控制一个专门启动的自动化浏览器”，Playwright MCP 很合适；如果你的目标是“调试 Chrome 或精细操作 DevTools 协议”，Chrome DevTools MCP 很合适；如果你的目标是“让模型读取和操作我当前正在使用的真实浏览器页面”，CDP Bridge MCP 更贴近这个场景。

## 可用工具

MCP Server 当前暴露以下工具：

| 工具名 | 说明 |
| --- | --- |
| `browser_observe` | 列出当前或指定标签页的可交互控件，并返回短时有效的引用 |
| `browser_act` | 使用 `browser_observe` 的引用执行点击、填充、悬停、按键或滚动 |
| `browser_new_tab` | 创建并打开新标签页 |
| `browser_close_tab` | 关闭当前 MCP 标签页或指定标签页 |
| `browser_get_tabs` | 获取已连接标签页列表及当前 MCP 活动标签页 |
| `browser_scan` | 扫描当前或 `switch_tab_id` 指定页面，可返回简化 HTML 或纯文本 |
| `browser_execute_js` | 在当前或 `switch_tab_id` 指定标签页执行 JavaScript |
| `browser_switch_tab` | 切换 MCP 默认标签页，不改变用户当前可见的 Chrome 标签页 |
| `browser_focus_tab` | 激活指定标签页并聚焦其 Chrome 窗口，使其对用户可见 |
| `browser_batch` | 批量执行扩展/CDP 命令；可返回整体成功或 `partial` 及逐项失败信息 |
| `browser_wait` | 在当前或 `switch_tab_id` 指定标签页轮询 JavaScript 条件直到真值或超时 |
| `browser_navigate` | 跳转当前或指定标签页到 URL |
| `browser_screenshot` | 获取当前或指定标签页的 PNG 截图 |
| `browser_save_image` | 将 `browser_screenshot` 的 JSON/base64 数据保存为图片文件 |
| `browser_network_requests` | 读取当前或指定页面的 Resource Timing 请求记录 |
| `browser_console_messages` | 读取扩展缓存的页面错误和未处理 Promise 拒绝（不是完整 DevTools Console 历史） |
| `browser_reload_extension` | 重载 Chrome 扩展脚本；不会更新 Python MCP 进程 |

除 `browser_get_tabs`、`browser_new_tab`、`browser_save_image` 和 `browser_reload_extension` 外，工具参数中的 `tab_id` 或 `switch_tab_id` 用于显式指定作用域；省略时使用该 MCP 客户端自己的活动标签页。`browser_switch_tab` 只改变 MCP 默认标签页，`browser_focus_tab` 还会激活标签页并聚焦窗口。`browser_scan`、`browser_execute_js`、`browser_wait` 的 `switch_tab_id` 只对本次调用生效，不改变默认标签页；`browser_batch` 的 `tab_id` 只继承给未显式带 `tabId` 的命令。

# 如何使用

## 安装步骤

1. 将项目中提供的浏览器插件 `src/cdp_bridge/tmwd_cdp_bridge` 文件夹加载到 Chrome 或其他 Chromium 浏览器
2. 在MCP客户端配置CDP Bridge MCP

然后就可以正常使用了。下面详细介绍上述安装步骤。

> **首次使用**：加载扩展后首次连接 WebSocket 会产生 `ERR_CONNECTION_REFUSED` 报错，这是正常的。扩展内置自动重连机制（每 ~5 秒探测一次），当检测到后端服务启动后会自动恢复连接，无需手动重启扩展。

## 使用流程

1. **加载浏览器扩展**（参考下方步骤）
2. **配置 MCP 客户端**（参考下方步骤）
3. **使用任意浏览器工具**（如 `browser_get_tabs`），MCP 服务启动后 WebSocket 服务会自动就绪
4. 浏览器扩展会在数秒内自动连接，之后即可正常使用所有工具

## 加载浏览器

在 Chrome 或其他 Chromium 浏览器中加载：

1. 打开 `chrome://extensions/`。
2. 开启“开发者模式”。
3. 点击“加载已解压的扩展程序”。
4. 选择 `src/cdp_bridge/tmwd_cdp_bridge` 文件夹。

默认情况下，扩展会连接本地服务地址 `127.0.0.1:18765`。

## 配置 MCP

第一步，电脑上安装 `uv`。

### 脚本测试

```bash
uvx cdp-bridge@latest
uv tool run cdp-bridge@latest # uvx不可用时
```
### 标准配置
在 MCP 客户端中可以这样配置：
```json
{
  "mcpServers": {
    "cdp-bridge": {
      "command": "uvx",
      "args": ["cdp-bridge@latest"]
    }
  }
}
```

### Claude Code

```bash
claude mcp add cdp-bridge uvx cdp-bridge@latest
```

### Codex

```bash
codex mcp add cdp-bridge uvx cdp-bridge@latest
```

### opencode
在`~/.config/opencode/opencode.json`里面配置：

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "cdp-bridge": {
      "type": "local",
      "command": [
        "uvx",
        "cdp-bridge@latest"
      ],
      "enabled": true
    }
  }
}

```

### OpenClaw

可以使用 OpenClaw CLI 写入 MCP 配置：

```bash
openclaw mcp set cdp-bridge '{"command":"uvx","args":["cdp-bridge@latest"]}'
```

等价配置结构如下：

```json
{
  "mcp": {
    "servers": {
      "cdp-bridge": {
        "command": "uvx",
        "args": ["cdp-bridge@latest"]
      }
    }
  }
}
```

### 注意事项

- 本项目需要 Python 3.10 或更高版本。
- 浏览器扩展内置自动重连机制：首次连接失败后会持续探测 WebSocket 服务（每 ~5 秒），当 MCP 服务启动后会自动恢复连接。如果看到 ERR_CONNECTION_REFUSED，等待数秒即可自动恢复。
- 页面自动化会运行在你的真实浏览器会话中，请只连接你信任的 MCP 客户端。
- `browser_observe` 返回的引用默认只在同一页面保留 60 秒，并保留最近 8 版 `page_revision` 引用；页面跳转、引用过期、控件变化或返回 `stale` 后，必须重新调用 `browser_observe`。单次 observe 最多返回 150 个控件，结果可能带 `truncated: true`。
- 浏览器对话框已改为非阻塞处理：`alert` 显示短暂提示，`confirm` 自动取消并返回 `false`，`prompt` 自动取消并返回 `null`。不要把它当作等待用户确认的同步对话框。
- `browser_console_messages` 只返回扩展捕获的页面 `error`/`unhandledrejection` 缓存（最多 50 条），不等同于完整的 DevTools Console 历史。
- `browser_batch` 可能返回 `status: "partial"`、`failures` 或整体 `error`；先逐项检查 `results` 和失败索引，不要因为超时或部分失败就盲目重放整批命令。超时只表示在截止时间内没有拿到结果，写入、导航等命令可能已经送达。
- 多客户端时，后启动的实例可能进入 remote 模式代理主代理。主代理连接被拒绝时会在端口可用的条件下尝试恢复本地监听，但丢失回复的命令不会自动重放；先确认页面状态，再决定是否重试。
- `uvx cdp-bridge@latest` 使用已发布的 Python 包，不会读取当前工作区的 `src` 修改；工作区回归请使用下方本地命令。`browser_reload_extension` 只重载已加载的 Chrome 扩展，Python MCP 源码更新仍需重新启动 MCP 进程。

### 故障排查

- **工具返回空标签页列表（`"tabs": []`）**：MCP 服务的 WebSocket 监听在首次工具调用时才创建，而浏览器扩展每 ~5 秒探测重连一次，调用恰好落在两者之间时列表会是空的。当前版本 `browser_get_tabs` 会短暂轮询等待扩展握手（最多 6 秒），仍为空时返回 `hint` 字段说明原因；等几秒重试通常即恢复正常。
- **多个 MCP 客户端同时启用 cdp-bridge**：主进程监听 18765 和 18766。后启动的实例若能连接 18766，会通过 `/link` 转发；只有 18765 被占用而 18766 不可用时，启动会报端口冲突。请检查 MCP 客户端的启动命令与服务日志。
- **扩展日志出现 `ERR_CONNECTION_REFUSED`**：正常现象，见上方注意事项；等待数秒扩展会自动重连。
- **`browser_act` 返回 `stale`**：observe 引用已过期、页面已跳转或控件已变化；重新调用 `browser_observe`，不要继续复用旧 `page_revision`/`ref`。
- **`browser_batch` 返回 `partial` 或超时**：这是逐项结果/传输截止时间的报告，不代表所有命令都失败。读取 `results`、`failures` 和错误消息后，只重试已确认未执行且可安全重试的项；不要盲目重放包含点击、填充、导航等写入操作的整批命令。
- **修改扩展脚本后没有生效**：调用 `browser_reload_extension` 或在扩展管理页重新加载扩展；它不会更新 Python MCP 进程。修改 `src/cdp_bridge` 后需停止并重新启动本地 MCP 进程；`uvx cdp-bridge@latest` 仍是已发布包。
- **主代理/remote 模式不可用**：看到 `TMWebDriver master unavailable; command was not retried` 时，先确认主代理和标签页连接状态。连接恢复可能晋升本地监听，但此前丢失回复的命令不会自动补发。

### 离线回归（仅当前工作区）

以下命令只发现并运行当前工作区 `tests/` 中的桩测试，并显式把 `src` 放入 Python 导入路径；不会启动真实浏览器或桥接服务：

```bash
./.venv/Scripts/python.exe -B -c "import sys,unittest; sys.path.insert(0,'src'); suite=unittest.defaultTestLoader.discover('tests', pattern='test*.py'); result=unittest.TextTestRunner(verbosity=2).run(suite); raise SystemExit(not result.wasSuccessful())"
node --test --test-isolation=none tests/*.test.js
```

工作区启动服务（使用当前 `src`，不读取已发布包）：

```bash
./.venv/Scripts/python.exe -B -c "import sys; sys.path.insert(0,'src'); from cdp_bridge import main; main()"
```

该命令会启动本地 MCP 服务；只做离线桩测试时不要执行它。`browser_wait` 的 `timeout=0` 是 0.2 秒内的一次探测，不会进入轮询。

需要手动回归页面交互时，可在隔离的本地 HTTP 页面打开 `tests/fixture.html`；这不是自动化测试前置条件，也不要求列出或操作用户进程。

## 致谢

本项目的浏览器插件和部分代码参考并来源于 [GenericAgent](https://github.com/lsdefine/GenericAgent)。感谢原项目作者的开源工作。

本项目已在 [L站](https://linux.do/) 推广，感谢社区。
