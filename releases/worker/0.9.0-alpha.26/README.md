# APIS Worker 0.9.0-alpha.26 · 源码预览 / Source preview

[下载源码 ZIP / Download source](APIS-Worker-0.9.0-alpha.26-public-source.zip?raw=1) · [SHA-256](SHA256SUMS.txt) · [升级规则 / Update policy](agent.md) · [MCP 与 API 调用手册](../../../docs/mcp/agent-v1/README.md)

## 中文

这是供开发者核对和试用的 Alpha 源码快照。压缩包包含 Worker 源码、Agent API 与 MCP、测试、文档和升级规则。安装所需的 Electron、Python 运行时、站点绑定和调用凭据需另行准备。请勿将源码包作为安装器或签名补丁使用。

- Agent API 与 MCP 默认使用 `127.0.0.1:7891`。端口冲突时停止，不会自动连接其他实例。
- 即时投稿后，脚本核对原账号与管理页，刷新一次并匹配原作品。提交回执和平台审核状态分别核实。
- 自动导出可绑定保存路径并查询原下载回执。若同一页面在传输期间重复触发相同 Blob，程序会拦截重复事件。
- 宿主兼容编号为 `0.5.7`，候选版本为 `0.9.0-alpha.26`。拒绝从低于 `0.5.0` 或原始版本无法核实的安装升级。

下载后，在 ZIP 所在目录用 PowerShell 检查 SHA-256，并与同目录的校验清单核对。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\APIS-Worker-0.9.0-alpha.26-public-source.zip
```

解压后进入 `worker` 目录，运行 `python -I -B -X utf8 verify_source.py`。该命令仅检查源码和接口定义。要复现此版本，请使用压缩包内的源文件和说明。原 [.25 源码包](../0.9.0-alpha.25/APIS-Worker-0.9.0-alpha.25-public-source.zip) 和 [版本标签](https://github.com/Stoneagescript/APIS-HIVECONTROL/tree/v0.9.0-alpha.25) 保持不变。

## English

This Alpha source snapshot includes the Worker, Agent API and MCP, tests, documentation and the update policy. It requires separately provisioned runtimes, site bindings and caller credentials. The archive is for source review and testing. It cannot be applied as an installer or a signed patch.

The default Agent endpoint is `127.0.0.1:7891`. A conflict stops startup. This version checks the original work after a management-page refresh and handles duplicate Blob events during a captured download. Updates require a verified original host version of at least `0.5.0`.

Compare the downloaded archive with the SHA-256 list, extract it and run `python -I -B -X utf8 verify_source.py` from its `worker` directory for offline source verification.

