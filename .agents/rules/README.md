# cdp-bridge 项目规则

任何会话在本仓库开工前必读。目标：把本机踩过的坑固化成检查项，防止版本失同步、git 锁死、推送失败重演。

## 1. 版本发布：三处版本号必须同步

本项目有**三处**版本号，升版本时缺一不可：

| 位置 | 文件 | 说明 |
| --- | --- | --- |
| Python MCP 服务器 | `pyproject.toml` | `version = "x.y.z"` |
| Chrome 扩展 | `src/cdp_bridge/tmwd_cdp_bridge/manifest.json` | `"version": "x.y.z"`，扩展页显示的就是它 |
| 文档 | `README.md` + `doc/README_EN.md` | 版本徽章、「当前版本」行、发布包大小描述（大小变了要实测更新） |

发布流程：
1. 改代码 → 三处版本号一起升 → `git add` 提交（提交信息按惯例带「版本 x.y.z」）。
2. 推送前用 grep 验证无旧版本串残留：搜索 `0\.1\.3[0-9]` 确认只剩当前版本。
3. 打附注标签 `git tag -a vx.y.z` 并随 main 推送；若标签后又有补漏提交，删标签重打再 `--force` 推。

## 2. 改动生效路径（改完代码≠生效）

- 改 `server.py` 等服务器代码 → **必须杀掉 `python -m cdp_bridge` 进程**，DSH 懒重连后新代码才生效；杀后 MCP 工具报 disconnected/unknown tool 属正常，重试 + `list_mcp_resources` 触发重绑。
- 改扩展代码或 manifest → 用 `browser_reload_extension` 重载（或手动重载），再用 `browser_get_tabs` 确认桥恢复。
- 验证 `browser_new_tab` 焦点行为：新标签内自检 `document.hasFocus()` 应为 false、`visibilityState` 为 hidden。

## 3. 本机 git 崩溃锁（高频坑）

本机 pwsh 沙箱里 git 偶发崩溃（stderr 带 crashpad 噪音），每次崩溃残留 `.git` 下的 `*.lock`（见过：`index.lock`、`HEAD.lock`、`refs/heads/main.lock`、`packed-refs.lock`、`AUTO_MERGE.lock`、`objects/maintenance.lock`）。

- 症状：`fatal: Unable to create '...xxx.lock': File exists`。
- 定位：`Get-ChildItem .git -Recurse -Filter *.lock -Force`（**glob/grep 工具看不见 .git 隐藏目录，别用它查锁**）。
- 删除：pwsh 的 `Remove-Item` 可能被沙箱静默回滚（报成功但文件还在），**用 apply_patch 的 Delete File 真删**。
- 删完重试 git 命令；若又崩，再清一次（崩溃可能连留多把锁）。

## 4. 推送命令（schannel 报错的标准解法）

直连推送若报 `schannel: AcquireCredentialsHandle failed: SEC_E_NO_CREDENTIALS`，用 OpenSSL 后端 + 代理：

```
git -c http.sslBackend=openssl -c http.proxy=http://127.0.0.1:51081 push origin main
```

## 5. CDP 浏览器操作约定

- `browser_new_tab` 自 0.1.36 起默认 `active=False` 后台开标签，不抢用户前台焦点；需要围观演示时显式传 `active: true`。
- `browser_focus_tab` 是唯一真切前台的动词；`switch_tab_id`/`tab_id` 只是 MCP 侧路由，不动可见 Chrome。
- 临时开的测试标签即用即关；临时文件即测即删。

## 6. 收尾

- 取证、改动、验证、遗留写入 `.agents/handoff.md`（新条目放文件顶部）。
- 涉及版本发布，收尾前自查第 1 节三处版本号 + git 状态干净 + 与 origin 同步。
