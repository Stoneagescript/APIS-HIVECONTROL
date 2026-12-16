# APIS Worker · 0.9.0-alpha.25

[中文](#中文) · [English](#english) · [API ↔ MCP](API.md) · [SHA-256](SHA256SUMS.txt)

## 中文

这是 Windows x64 执行端的公开源码快照。保留 Electron 窗口、账号会话、Agent API、两个 MCP 标准输入输出入口、签名工作包宿主和脚本。版本识别请看 [package.json](resources/app/package.json) 的 `apisBrowserCandidate`。其中 `version` 的 `0.5.7` 是宿主兼容标识。此包仍是 Alpha，不能直接用作安装包、签名补丁或自动升级。

### 离线检查

从本目录运行下面的命令。第一条使用 Python 3.12 标准库，检查清单文件、Python 语法、接口目录、SDK 脚本和索引。第二条只打印 Agent v1 JSON Schema。第三条只显示批次脚本帮助。三者均无需真实账号和服务。

```powershell
python -I -B -X utf8 verify_source.py
python -B -X utf8 resources/app/super-worker/agent_bridge.py --describe
python -I -B -X utf8 scripts/publish/douyin-sql-batch.py --help
```

清单可以检出文件变动，自身不承担签名或来源认证。请先从可信版本取得清单。保持目录结构、二进制和换行不变。

### 组件与部署边界

| 入口 | 使用范围 |
| --- | --- |
| [桌面入口](resources/app/bootstrap.cjs) · [浏览器](resources/app/super-worker/native-main.cjs) | 需要 Windows x64 的完整 Electron 宿主、Python 运行环境和独立数据目录。此处不提供运行库、安装器或自动更新服务。 |
| [API](resources/app/super-worker/agent-api.cjs) · [客户端](resources/app/super-worker/agent_bridge.py) | Agent v1 走本机回环。只有被授权的请求才能在对应实例和任务上执行。 |
| [Agent MCP](resources/app/super-worker/agent-mcp/serve.py) · [依赖](resources/app/super-worker/agent-mcp/requirements.txt) | 先调用 `apis_instance_guide`，核实工具可见范围。62 项操作的定义见 [映射表](API.md)。 |
| [工作包 MCP](resources/app/super-worker/workpack-host/serve.py) · [依赖](resources/app/super-worker/workpack-host/requirements.txt) | 仅处理预登记的页面诊断、作品采集与话题填写。单独的工作包端口须来自站点签名配置。 |
| [工作包主管](resources/app/super-worker/workpack-host/supervisor.cjs) · [签名材料制作](delivery/) | 业务工作包可独立切换，既有任务保持原版本。浏览器宿主和主进程变更仍需单独升级。 |
| [批次脚本](scripts/publish/douyin-sql-batch.py) · [原窗口续办](scripts/publish/window_continuation.py) | 这两个文件保持相邻。执行需要本机授权的 APIS、`APIS.exe`、`security-admin.cjs`、Python 客户端、对应 SQLite 排期、账号绑定、素材和有写权限的独立输出目录。用户自行提供数据，并显式指定 `--apis-root`。 |

批次命令可能创建本地授权、上传素材或提交内容。请只在取得相应授权的环境中执行，勿用真实发布测试安装。任何提交结果不明时，先用原请求标识只读查回执。不能重新生成提交请求来核验结果。工作包 SDK 内部另有同名批次文件，二者内容和用途不同，保留原目录。

宿主参考环境为 Electron 45.2.1、Python 3.12.10。可选 Playwright 路径依赖 Playwright 1.62.1 和匹配的浏览器。可选的代理质量模块 `alqq_proxy_quality`、站点插件、调度器和平台工作包的其他步骤不在本次源码范围。数据目录、浏览器资料、账号、密钥、凭据、设备绑定、注册表和签名站点材料均未随附。

### 示例与公开版调整

[客户端配置](examples/mcp.example.json) 只展示字段和路径布局。替换路径和端口后还需同机同用户签发的受保护凭据，Agent MCP 必须与目标安装的 `resources/app` 同源。工作包默认[登记列表](examples/registrations.example.json)为空。工作包启用还需要本机登记库、受保护的 IPC 材料、签名的站点配置、受信任的公钥和安装时固定的摘要。不要使用示例生成可用授权。分布式部署在目标机上运行适配器，经已验证通道传输 stdio，回环接口保持本地。

公开版移除了单账号恢复例外、部署口令显示、机器名特例和独立实例白名单。没有提供跨实例放行规则。前台控制的[设备绑定示例](examples/worker-bindings.example.json)为空。局域网广播默认关闭，须显式启用环境选项 `APIS_ENABLE_LAN_DISCOVERY=1` 及界面设置。使用集群控制台需设置 `APIS_WORKSTATION_ROOT` 及本机集群配置。界面沿用随附的 ICO 图标。SDK 脚本使用显式根目录，已重新计算公开版的 SDK 索引。任何部署均需独立完成信任配置、签名和验收。内部试用结果不代表此公开副本通过了同等的实机验证。

## English

This Windows x64 source snapshot contains the Electron worker UI, session handling, Agent API, two MCP stdio servers, the signed workpack host and selected scripts. Read `apisBrowserCandidate` in [package.json](resources/app/package.json) for the candidate version. The host retains `0.5.7` as its compatibility identifier. This alpha ships as source only. Installing, updating and rolling back the desktop application require separate deployment materials.

### Offline checks

From this directory run the three commands above. The Python 3.12 verifier checks listed hashes, Python syntax, API and MCP consistency and the SDK index. The other commands print the Agent schema and batch CLI help. These checks need no live service or account. Use a trusted copy of the checksum list. A checksum alone cannot authenticate the publisher. Keep paths, binary files and line endings intact.

### Integration

* The desktop bootstrap expects a Windows x64 Electron installation, a bundled Python environment and a separate data root. Reference versions are Electron 45.2.1 and Python 3.12.10. The optional Playwright path needs Playwright 1.62.1 and its matching browser. Installers, runtime binaries, site plugins, `alqq_proxy_quality`, the scheduler and other platform workflows are outside this snapshot.
* [Agent MCP](resources/app/super-worker/agent-mcp/serve.py) uses the [pinned dependencies](resources/app/super-worker/agent-mcp/requirements.txt) and the target installation's directory layout. Start with `apis_instance_guide`. [API.md](API.md) lists 62 possible operation mappings. The current instance and principal determine what is available.
* [Workpack MCP](resources/app/super-worker/workpack-host/serve.py) has [separate dependencies](resources/app/super-worker/workpack-host/requirements.txt) and accepts registered jobs only. It covers page diagnostics, work collection and topic entry. A site must supply its registry, signed configuration, trusted public keys, installation pins and protected IPC files. Workpack updates can switch child processes independently while existing requests retain their original version. Host updates are separate.
* [Example settings](examples/mcp.example.json) contain placeholders. Provide local paths, actual assigned ports and operator credentials protected for the appropriate Windows identity. The [example registration list](examples/registrations.example.json) is empty. Run remote adapters on the target machine over an authenticated stdio transport. Keep HTTP endpoints on loopback.
* Keep [the batch publisher](scripts/publish/douyin-sql-batch.py) and [its continuation helper](scripts/publish/window_continuation.py) together. They need a locally authorized APIS installation with `APIS.exe`, `security-admin.cjs` and the Python bridge, plus an appropriate SQLite schedule, account bindings, media and a private working directory. Pass `--apis-root` explicitly. The identically named SDK file is a separate dependency. Do not interchange them. Execution can issue local credentials, upload files or submit posts. Check unknown outcomes with the original request ID before taking any further action.

### Public-source differences

Private data, instance bindings, account-specific retry exceptions, host overrides, the deployment-password viewer and preapproved peer instances are excluded. The [worker binding example](examples/worker-bindings.example.json) is empty. LAN announcements require both `APIS_ENABLE_LAN_DISCOVERY=1` and local opt-in. The cluster console needs `APIS_WORKSTATION_ROOT` and local cluster settings. The UI uses the included ICO icon. SDK changes to require an explicit installation root have a new content index. Deployment requires independent signing and testing. Internal test results do not establish field validation for this public derivative.
