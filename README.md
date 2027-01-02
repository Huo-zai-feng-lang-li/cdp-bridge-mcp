<p align="center">
  <img src="./images/icon.png" alt="CDP Bridge MCP Icon" width="120" height="120" />
</p>

<h1 align="center">CDP Bridge MCP</h1>

<div align="center">

[![Python](https://img.shields.io/badge/Python-3.10%2B-blue)](https://www.python.org/)
[![MCP](https://img.shields.io/badge/MCP-Browser%20Bridge-green)](https://modelcontextprotocol.io/)
[![Version](https://img.shields.io/badge/version-0.1.42-blue)](https://github.com/Huo-zai-feng-lang-li/cdp-bridge-mcp)
[![GitHub](https://img.shields.io/badge/GitHub-Huo--zai--feng--lang--li%2Fcdp--bridge--mcp-black)](https://github.com/Huo-zai-feng-lang-li/cdp-bridge-mcp)

</div>

<p align="center">连接 MCP 客户端与真实浏览器会话的桥接服务。通过 Chromium 扩展复用已打开的页面、登录态和渲染结果，让 AI 读取页面、操作控件、执行 JavaScript、截图与导航。</p>

<p align="center">中文 | <a href="./doc/README_EN.md">English</a> · 当前版本：0.1.42</p>

## 为什么选择 CDP Bridge MCP

- **复用登录态**：直接接管当前 Chrome / Chromium 中已打开、已登录的标签页，复用现有 Cookie、页面状态和前端渲染结果；不需要导出 Cookie、重新扫码或迁移账号。
- **插件小巧，不捆绑浏览器**：v0.1.42 扩展发布包约 200 KB（实测约 202 KB），加载到现有浏览器即可使用；不需要 Selenium / Playwright，也不用额外下载无头浏览器或开启远程调试端口。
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

> `uvx cdp-bridge@latest` 运行 PyPI 上已发布的包。下文以仓库源码为准，部分改动尚未发布。要运行当前 `src/`，请使用下方“本地运行与测试”的命令。

## 可用工具

| 分类 | 工具 |
| --- | --- |
| 标签页 | `browser_get_tabs`、`browser_new_tab`、`browser_close_tab`、`browser_switch_tab`、`browser_focus_tab` |
| 页面读取 | `browser_scan`、`browser_execute_js`、`browser_wait` |
| 页面交互 | `browser_observe`、`browser_act` |
| 导航与批量 | `browser_navigate`、`browser_batch` |
| 截图与诊断 | `browser_screenshot`、`browser_save_image`、`browser_network_requests`、`browser_console_messages` |
| 扩展 | `browser_reload_extension` |

`browser_observe` 返回的引用用于 `browser_act`。建议每次显式传 `tab_id` / `switch_tab_id`，尤其是多人、多标签或多个 MCP 客户端同时操作时。`browser_switch_tab` 只切换 MCP 的默认标签，不改浏览器可见页面；`browser_focus_tab` 才会真正激活标签并聚焦窗口。

### 操作与人工接管

- 先观察，再用同一 `page_revision` 和控件 `ref` 执行动作。识别结果优先列出视口内控件，不包含扩展自己的宠物徽标与项圈挂牌按钮。`truncated: true` 表示仍有未列出的控件，可滚动后重新观察。
- `browser_observe` 可识别可见的 `role="option"` 选项。透明控件通常不列出；只有启用的原生单选下拉框 `<select>` 覆盖了关联 `<label>` 的独立可见文字，且在文字上能命中该下拉框时，才可能列出。
- 虚拟列表可能把同一输入框换给另一条记录。若写入前发现控件或其祖先的记录键（`data-row-key`、`data-row-id`、`data-record-id`、`data-item-id`、`data-id`、`data-key`）变化，旧 `ref` 的 `fill` 返回 `stale`，不写入。没有稳定键或不同记录复用同一键时，仍可能写错行；重要写入前后都要核对记录。
- `click`、`hover`、`press` 通过浏览器原生 CDP 输入执行，依赖调试器可用。`browser_act` 可直接操作后台标签，不会主动切换标签或聚焦窗口。文本输入用 `fill`。
- 同一页面内，`press` 发出后若未确认目标收到匹配的可信 `keydown`，会返回 `unverified`。先核对实际内容或选中项，再重新观察，不要自动补按。
- 后台鼠标移动可能需要约 5 秒，`wait_ms=0` 也不会跳过它。`click` 会先移动指针，再复查原位置；如果悬停弹出的菜单挡住目标，就停止点击。需要菜单时先 `hover`，确认菜单出现后再操作。
- 从未显示过的后台新标签可能只收到鼠标移动，没有收到点击。若返回 `unverified`，请先核对页面实际结果，勿自动补点。能预先安排时，先让页面显示一次，再转到后台。
- 跨标签并行时，分别传各自的 `tab_id`、`page_revision` 和 `ref`，并发发起独立的 `browser_act` 请求。同一标签的动作会排队，`browser_batch` 内的命令仍按顺序执行。并发生效以客户端真正并发发出请求为前提：MCP 客户端逐条串行派发工具调用时，跨标签并发会退化为串行，总耗时约为各操作之和（桥接链路本身已实测可真并行）。多个 Agent 需真并行时，各会话使用独立客户端连接。
- 点浏览器工具栏的扩展图标，在弹窗“操作宠物”里选择“小金牛（默认）”或“瑞羊”。选择保存在本地并立即应用到已打开标签页，无需刷新或重载扩展。
- 小金牛抱着福牌，寓意牛气冲天、福气满满。AI 工作时，它会轻轻呼吸、眨眼、摆尾，旁边的气泡显示操作状态。按住宠物可以拖动，方向键微调位置，右键点宠物或挂牌可上下换边。
- 点击小金牛，或用 Tab 选中后按 Enter，它才会变身为赤瞳露齿的四爪金龙，喷火、震动锁链、穿过蓝紫云海与分叉雷电，飞完变回小金牛。即使 AI 操作中途结束，提示也会照常淡出，金龙会继续游完这一轮。焦化效果会自行消退。变身不会暂停或恢复 AI。日常操作、悬停、报错和回执不触发全屏动画。暂停、隐藏页面、关闭提醒或开启“减少动态效果”会停止特效。减少动态时小金牛保持静止，气泡和挂牌仍可用。
- 原生操作的目标高亮会等到回执再淡出；失败、未确认或暂停时清除，回执丢失时约 20 秒后清除。
- 人要接手时，点宠物下方的“暂停 AI”挂牌，或在扩展面板暂停当前标签页。暂停后宠物会闭眼打盹并冒出小 Zzz，挂牌变成琥珀色的“恢复 AI”。暂停阻止后续操作（包括对该标签的写入、关闭、导航和强制聚焦），不撤销已发出的输入；只读的 `browser_observe` 仍可用。由人点“恢复 AI”后，重新观察再继续。
- 动作完成不等于业务完成。对保存、支付等操作，用 `browser_wait` 等待明确的页面结果。出现 `requires_observe: true` 或操作结果不明时，重新读取页面，不要自动重试提交。
- 启用页面提醒时，正在操作的标签会在标签条标题前显示 `[AI 操作中]`，人工暂停显示 `[AI 暂停]`。提醒淡出后恢复原网页标题，网页自己改标题不会被旧快照覆盖；工具返回的标题已去掉内部前缀。扩展图标同时显示最近操作的标签数，动作结束后保留约 1.5 秒再收起。关闭“操作边缘提醒”后不再加标题前缀，但已暂停页面仍保留恢复入口。
- 新操作开始时，边缘波浪和宠物动画立即响应，不等上一条成功提示消失。连续操作时气泡文字约每 0.7 秒最多更新一次，最后一次结束后约 0.55–0.7 秒显示结果。错误、未确认和人工暂停仍优先提示。
- 一次 `browser_wait` 的多次检查共用一条工作提醒，不随每次检查反复启停；只有等待任务时，标签标题保留静态的 `[AI 操作中]`。检查频率和超时不变；服务端和扩展都更新后生效。

## 注意事项

- `browser_observe` 的引用在同一页面默认保留 60 秒，并保留最近 8 版 `page_revision`；单次最多返回 150 个控件。遇到 `stale`、页面跳转或控件变化后，重新观察即可。
- 浏览器对话框改为非阻塞：`alert` 显示短暂提示，`confirm` 取消并返回 `false`，`prompt` 取消并返回 `null`。
- `browser_batch` 可能返回 `partial` 和 `failures`，需逐项检查结果。超时只说明未在时限内收到回执，命令可能已送达；不要盲目重放点击、填写、导航等操作。
- `browser_console_messages` 只返回最近的 `error` / `unhandledrejection` 缓存（最多 50 条），不是完整 DevTools Console 历史。
- 多个 MCP 客户端可共用主桥（`18765` / `18766`）。后启动的实例可能通过 remote 模式代理；每个 MCP 会话可有自己的默认标签，同一标签的页面内容仍然共享。
- 只连接可信的 MCP 客户端。`browser_reload_extension` 只重载浏览器扩展，不会更新 Python MCP 进程；`uvx cdp-bridge@latest` 也不会读取当前工作区。修改 `server.py`、`simphtml.py` 或 `TMWebDriver.py` 后需重启 Python MCP/主桥进程才会生效。
- `browser_new_tab` 省略 `url` 时默认打开主桥本地 HTTP 服务提供的空白页（`/blank`，可立即执行 JS）；`browser_new_tab` 与 `browser_navigate` 仅接受 `http(s)` URL，其他协议（`data:`、`javascript:`、`file:` 等）返回 `error` 且不创建/不跳转标签。
- `browser_navigate` 的 `success` 只表示目标地址匹配、文档至少达到 `interactive`（最多等待约 10 秒），不保证 HTTP 2xx；403 页面也可能就绪。扩展模式下，`data.url` 是就绪时探测到的实际地址。顶层 `http_status` 取自与该地址匹配的浏览器导航记录；同址重载、仅改变 URL 片段（`#`）或无法确认时为 `null`。
- 未到达目标地址或等待超时不会返回 `success`，也不会重发导航。Hash 跳转使用浏览器原生导航，不再额外合成重复的 `hashchange`/`popstate`。
- `browser_execute_js` 默认启用短时 DOM 变化监控，不承诺捕获之后的异步更新。纯读取或高频调用传 `no_monitor: true`。纯 JSON 数组/对象字符串按 JS 字面量求值，含 `cmd` 的 JSON 对象仍按扩展/CDP 指令路由。
- 脚本一旦开始执行，之后再抛出的异常（包括 `EvalError`、消息里带 CSP 字样的错误或运行期 `SyntaxError`）只作为错误返回，不会换通道重跑；只有能确认用户代码尚未开始（例如严格 CSP 拦住了函数创建）才改用 CDP 执行一次。有副作用的脚本报错后先核对实际结果，不要自动重试。
- `browser_act` 的 `wait_ms` 默认 80ms，显式的 `0` 跳过普通等待，但填写仍有短暂回读保护。`fill` 对原生非法值回滚且不派发 `input/change`；写入后若被框架还原，按未确认处理。原生单选 `<select>` 可填 option 的 value 或标签。`scroll` 优先滚动最近的可滚动容器。
- `browser_wait` 遇到 JS 语法错误（`SyntaxError`）立即返回 `status: "error"`，正常等待条件未满足才返回 `status: "timeout"`；选定标签后至少探测 1 次（`timeout=0` 仍为单次探测）。
- 检查 JSON `status`（`success` / `error` / `timeout` / `partial`）；非成功结果会设置 MCP `isError: true`。`browser_act` 的 `code` 可进一步说明原因：`stale` 重新观察，`blocked` 检查遮挡或焦点，`conflict` 等待人工编辑结束。`input_move_timeout` 表示点击前的移动未及时确认，指针仍可能稍后移动；遇到超时或 `unverified`，先核对页面，不要自动重试或用脚本补点。
- 隐私：`browser_scan`（HTML 与纯文本）和 `browser_observe` 均不输出 `password` 输入框的值。严格 CSP（禁止 `unsafe-eval`）页面下，确认脚本尚未执行后，脚本执行类工具会改用 CDP `Runtime.evaluate` 执行一次；不会在用户代码已经执行后重放。

## 本地运行与测试

离线回归（不启动浏览器和桥接服务）：

```bash
./.venv/Scripts/python.exe -B -c "import sys,unittest; sys.path.insert(0,'src'); suite=unittest.defaultTestLoader.discover('tests', pattern='test*.py'); result=unittest.TextTestRunner(verbosity=2).run(suite); raise SystemExit(not result.wasSuccessful())"
node --test --test-isolation=none tests/*.test.js
```

可选的真机端到端回归（先启动当前 `src` 的本地服务并加载最新扩展；脚本只连接已有本地桥，自建合成页用完即关）：

```bash
./.venv/Scripts/python.exe -B tests/e2e_browser.py --run
```

人工接管验收使用 `--pause-only`：由人在合成页点击浮标暂停、按页面提示恢复；脚本不会代替人点确认。

使用当前 `src` 启动本地 MCP 服务：

```bash
./.venv/Scripts/python.exe -B -c "import sys; sys.path.insert(0,'src'); from cdp_bridge import main; main()"
```

`tests/fixture.html` 可用于隔离环境的页面交互手动回归。

## 致谢

感谢上游作者 [Unagi-cq](https://github.com/Unagi-cq/cdp-bridge-mcp) 的开源贡献。

浏览器扩展和部分代码参考 [GenericAgent](https://github.com/lsdefine/GenericAgent)，感谢原作者。
