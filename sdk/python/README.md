# Python 客户端

当前接口定义与 [Worker](../../worker/README.md) 同步。可从 [62 项 API 与 MCP 映射](../../worker/API.md) 核对参数和权限。[智能体接手指南](../../docs/mcp/agent-handoff.md) 说明原请求核验和状态交接。

保留原安装的相对布局，使用 Python 标准库，无需安装第三方 Python 包。DPAPI 凭据调用需要 Windows 和签发时的当前用户。本目录仅为客户端，不能启动 APIS 服务。

在 super-worker 目录执行：

```powershell
python agent_bridge.py --describe
```

连接已经运行且授权的本机 APIS 时，显式提供数据目录和凭据文件：

```powershell
'{"operation":"status"}' | python agent_bridge.py --root C:\APIS\data --credential-file C:\APIS\private\caller.dpapi
```

示例不签发权限、不打开账号、不发布内容。不要把真实凭据提交到 GitHub。可移植服务端与完整管理员工具后续单独整理。
