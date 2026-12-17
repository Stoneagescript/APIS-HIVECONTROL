# APIS Worker · MCP 与 API 调用手册

[离线交互手册](APIS-MCP-API.html) · [62 项操作对照表](../../../worker/API.md) · [MCP 配置示例](mcp.example.json) · [随包启动器示例](mcp.bundled.example.json)

想查某项功能的参数，可以打开上面的 HTML 文件，在 GitHub 文件页点击 **Download raw file**，再用浏览器打开下载的文件。支持中文、工具名和 API 操作名搜索。页面完全离线，切换示例不会打开账号或发送请求。

**先从查能力开始。** 智能体使用 MCP 工具，脚本可通过 Python 客户端调用同一个 Agent v1 操作。下面的两种写法任选一种。

## 1. 选对实例

| 安装版本 | Agent API 回环地址 | MCP 配置 |
| --- | --- | --- |
| [0.9.0-alpha.25 原发布版](https://github.com/Stoneagescript/APIS-HIVECONTROL/tree/v0.9.0-alpha.25/worker) | `127.0.0.1:8791` | 在 `serve.py` 参数中显式传 `--port 8791` |
| 已切换端口的 .25 部署或 [0.9.0-alpha.26 源码候选](../../../releases/worker/0.9.0-alpha.26/README.md) | `127.0.0.1:7891` | 本目录的配置和脚本示例使用 `7891` |

以目标主机的实际安装和已核实的监听进程为准。连接失败或身份不符时停止检查，不自动换端口。跨机器时通过已验证的通道在执行机运行适配器，让回环服务留在该机。

- **标准接入** 使用 [mcp.example.json](mcp.example.json)。把示例解释器、`agent-mcp/serve.py`、数据根和调用者凭据文件改为该机的实际路径。Python 环境需要安装 [MCP 依赖](../../../worker/resources/app/super-worker/agent-mcp/requirements.txt)。
- **随包启动器** 只在本机已安装 `MCP7891.py`、随包 Python 和依赖时使用 [mcp.bundled.example.json](mcp.bundled.example.json)。公开源码不附带该启动器。
- 两份配置只选一份。使用同机同用户获准使用的 DPAPI 凭据文件。仅提供文件路径，不将令牌、Cookie 或凭据内容写进配置、日志或工单。

示例没有配置 `--vault`，因此 6 项仅接受加密输入的操作不会出现在当前工具列表中。其余工具也只在凭据权限允许时可见。

## 2. 从 MCP 查询

完成 MCP 初始化并列举工具。第一次调用 `apis_instance_guide`，参数为 `{}`。确认 `ok` 为真，核对 `worker`、`pid`、`port`、`candidate` 及 `eligible`。若 `eligible` 包含 `capabilities`，就可以发送下面的 `tools/call` 参数。

```json
{
  "name": "apis_capabilities",
  "arguments": {
    "request_id": "example-capabilities-001",
    "args": {}
  }
}
```

`result.operations` 列出接口支持的操作。当前凭据可见的范围看 `eligible` 或 `result.mcp_eligible`，执行时还会检查任务授权、账号绑定和窗口归属。示例编号仅用于演示，每次独立请求都要使用新的编号。

## 3. 从 PowerShell 查询

以下脚本在已核实的目标执行机上运行。把根目录换成实际安装位置，提前将 `APIS_AGENT_CREDENTIAL_FILE` 设为调用者的本机凭据文件路径。

```powershell
$root = 'C:\APIS-Example\worker'
$port = 7891
$cred = $env:APIS_AGENT_CREDENTIAL_FILE
if (-not $cred) { throw '请先配置调用者的凭据文件路径' }

$rid = [guid]::NewGuid().ToString('N')
$body = @{ operation = 'capabilities'; request_id = $rid; args = @{} }
$body | ConvertTo-Json -Compress | python -I -B -X utf8 `
  "$root\resources\app\super-worker\agent_bridge.py" `
  --root "$root\data" --port $port --credential-file "$cred"
```

客户端自动补充 `api_version` 和 `worker_id`，并在本机处理凭据。直接使用 HTTP 时向 `POST /api/agent/command` 发送 JSON，请求头使用 `Content-Type: application/json` 和调用者获准使用的 Bearer 凭据。工作包使用另行登记的端点，见[接手指南](../agent-handoff.md)。

## 4. 常用操作和回执

| 目的 | MCP 工具 | API 操作 | 注意事项 |
| --- | --- | --- | --- |
| 查能力 | `apis_capabilities` | `capabilities` | 核对实际授权范围 |
| 查状态 | `apis_status` | `status` | 读取账号内部 ID 和绑定版本 |
| 打开账号 | `apis_account_open` | `account.open` | 需要真实任务信息。全量模式传 `data_saver: false` |
| 查看标签 | `apis_tab_list` | `tab.list` | 确认目标标签页引用 |
| 读取页面 | `apis_page_read` | `page.read` | 多标签时提供有效的 `page_ref` |
| 导出文件 | `apis_download_capture` | `download.capture` | 这一步已经触发导出 |
| 查下载进度 | `apis_download_wait` | `download.wait` | 沿用原 `capture_request_id`，不再点导出 |
| 查投稿记录 | `apis_publish_status` | `publish.status` | 本地投稿记录和平台审核结果需要分别核实 |
| 查原请求 | `apis_request_get` | `request.get` | 用同一主体查询原编号 |

涉及账号时按操作要求提供 `account_id`、`binding_revision`、`task_id` 和 `epoch`。不要猜测这些值。涉及加密输入时按工具结构提供本机封装的 `sealed_ref`。

**如果导出或投稿超时，先查原回执。** 下例假设此前已发起导出并记录了原请求号 `demo-export-001`。外层 `request_id` 是这次查询的新编号，`args.request_id` 填原请求号。

`capabilities` 和 `status` 不写入请求日志。查询返回 `not_found` 只能说明没有查到对应记录，不能据此重发或再次点击发布。

```json
{
  "name": "apis_request_get",
  "arguments": {
    "request_id": "example-query-002",
    "args": { "request_id": "demo-export-001" }
  }
}
```

