<p align="center">
  <img src="./images/icon.png" alt="CDP Bridge MCP Icon" width="120" height="120" />
</p>

<h1 align="center">CDP Bridge MCP</h1>

<div align="center">

[![Python](https://img.shields.io/badge/Python-3.10%2B-blue)](https://www.python.org/)
[![MCP](https://img.shields.io/badge/MCP-Browser%20Bridge-green)](https://modelcontextprotocol.io/)
[![Version](https://img.shields.io/badge/version-0.1.29-blue)](https://github.com/Huo-zai-feng-lang-li/cdp-bridge-mcp)
[![GitHub](https://img.shields.io/badge/GitHub-Huo--zai--feng--lang--li%2Fcdp--bridge--mcp-black)](https://github.com/Huo-zai-feng-lang-li/cdp-bridge-mcp)

</div>

<p align="center">连接 MCP 客户端与真实浏览器会话的桥接服务。通过 Chromium 扩展复用已打开的页面、登录态和渲染结果，让 AI 读取页面、操作控件、执行 JavaScript、截图与导航。</p>

<p align="center">中文 | <a href="./doc/README_EN.md">English</a> · 当前版本：0.1.29</p>

## 为什么选择 CDP Bridge MCP

- **复用登录态**：直接接管当前 Chrome / Chromium 中已打开、已登录的标签页，复用现有 Cookie、页面状态和前端渲染结果；不需要导出 Cookie、重新扫码或迁移账号。
- **插件小巧，不捆绑浏览器**：v0.1.29 扩展发布包约 150 KB，加载到现有浏览器即可使用；不需要 Selenium / Playwright，也不用额外下载无头浏览器或开启远程调试端口。
- **为模型省 Token**：`browser_scan` 输出精简后的 HTML 或纯文本；`browser_observe` 返回结构化控件（角色、名称、状态、边界与短引用）。常规读取、点击和填写依赖 DOM 语义，不依赖识图。
- **一个桥接多个客户端并发使用**：多个 MCP 客户端可共用本地主桥，请求按 ID 隔离、可按标签页指定目标。本机实测（Chrome、两个测试页、24 路并发 × 3 轮）：72/72 结果正确，单轮中位延迟 78–119 ms；3,200 节点页面控件识别热态约 11–17 ms。
- **本地闭环，默认安全**：桥接只在本机回环地址通信；非阻塞对话框默认取消，不会自动替用户确认。只连接你信任的 MCP 客户端即可。

> 性能数字来自单机、单浏览器、固定测试页的实测，实际速度取决于页面复杂度、浏览器环境和网络。

## 快速开始

环境要求：Python 3.10+、Chrome 或其他 Chromium 浏览器、MCP 客户端。

1. 打开 `chrome://extensions/`，开启“开发者模式”，点击“加载已解压的扩展程序”，选择 `src/cdp_bridge/tmwd_cdp_bridge` 文件夹。
2. 安装 `uv`，然后在 MCP 客户端中配置服务器：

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

Claude Code / Codex 可直接执行：

```bash
claude mcp add cdp-bridge uvx cdp-bridge@latest
codex mcp add cdp-bridge uvx cdp-bridge@latest
```

其他客户端把本地 MCP 命令设为 `uvx cdp-bridge@latest` 即可。

3. 启动客户端并调用任一工具。扩展约每 5 秒自动重连一次；服务启动前出现 `ERR_CONNECTION_REFUSED` 属正常现象（默认端口 `18765`）。

> `uvx cdp-bridge@latest` 运行 PyPI 上已发布的包。要运行本仓库 `src/` 中的最新代码，请使用下方“本地运行与测试”的命令。

## 可用工具

| 分类 | 工具 |
| --- | --- |
| 标签页 | `browser_get_tabs`、`browser_new_tab`、`browser_close_tab`、`browser_switch_tab`、`browser_focus_tab` |
| 页面读取 | `browser_scan`、`browser_execute_js`、`browser_wait` |
| 页面交互 | `browser_observe`、`browser_act` |
| 导航与批量 | `browser_navigate`、`browser_batch` |
| 截图与诊断 | `browser_screenshot`、`browser_save_image`、`browser_network_requests`、`browser_console_messages` |
| 扩展 | `browser_reload_extension` |

`browser_observe` 返回的引用用于 `browser_act`；`browser_act` 支持点击、填写、悬停、按键和滚动。调用时可用 `tab_id` / `switch_tab_id` 指定目标标签页。

## 注意事项

- `browser_observe` 的引用在同一页面默认保留 60 秒，并保留最近 8 版 `page_revision`；单次最多返回 150 个控件。遇到 `stale`、页面跳转或控件变化后，重新观察即可。
- 浏览器对话框改为非阻塞：`alert` 显示短暂提示，`confirm` 取消并返回 `false`，`prompt` 取消并返回 `null`。
- `browser_batch` 可能返回 `partial` 和 `failures`，需逐项检查结果。超时只说明未在时限内收到回执，命令可能已送达；不要盲目重放点击、填写、导航等操作。
- `browser_console_messages` 只返回最近的 `error` / `unhandledrejection` 缓存（最多 50 条），不是完整 DevTools Console 历史。
- 多个 MCP 客户端可共用主桥（`18765` / `18766`）；后启动的实例可能通过 remote 模式代理。并发操作时建议显式传入目标标签页；连接丢失后的命令不会自动重放。
- 只连接可信的 MCP 客户端。`browser_reload_extension` 只重载浏览器扩展，不会更新 Python MCP 进程；`uvx cdp-bridge@latest` 也不会读取当前工作区。

## 本地运行与测试

离线回归（不启动浏览器和桥接服务）：

```bash
./.venv/Scripts/python.exe -B -c "import sys,unittest; sys.path.insert(0,'src'); suite=unittest.defaultTestLoader.discover('tests', pattern='test*.py'); result=unittest.TextTestRunner(verbosity=2).run(suite); raise SystemExit(not result.wasSuccessful())"
node --test --test-isolation=none tests/*.test.js
```

使用当前 `src` 启动本地 MCP 服务：

```bash
./.venv/Scripts/python.exe -B -c "import sys; sys.path.insert(0,'src'); from cdp_bridge import main; main()"
```

`tests/fixture.html` 可用于隔离环境的页面交互手动回归。

## 致谢

感谢上游作者 [Unagi-cq](https://github.com/Unagi-cq/cdp-bridge-mcp) 的开源贡献。

浏览器扩展和部分代码参考 [GenericAgent](https://github.com/lsdefine/GenericAgent)，感谢原作者。
