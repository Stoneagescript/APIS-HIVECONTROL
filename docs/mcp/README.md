# APIS MCP 使用手册

[MCP 与 API 调用入门](agent-v1/README.md) · [可搜索的离线手册](agent-v1/APIS-MCP-API.html) · [MCP 配置示例](agent-v1/mcp.example.json)

当前版本请先读 [智能体接手指南](agent-handoff.md)、[Worker 源码与离线检查](../../worker/README.md) 和 [Agent API 与 MCP 映射](../../worker/API.md)。发布阶段工具属于站点业务适配器。下文保留早期部署的使用方法，请按实际工具列表核对。

[工作流程图](workflow.md) · [实机演示与复验](demo.md) · [授权说明](../authentication.md) · [分布式部署](../distributed-deployment.md)

适用于使用 Codex 或 WorkBuddy 操作 Windows 执行机的人员。下文记录 2026-12-10 验收的部署。公开仓库中的 Python SDK、APIS 更新包与现场 MCP 适配器分别交付。本页提供使用文档，不附带内部安装包、凭据或可执行任务。

## 1. 先弄清在哪台机器执行

客户端通过标准输入输出（stdio）启动 MCP 适配器。适配器通过本机回环接口连接 APIS。APIS 持有浏览器、账号及任务归属，工作包处理业务步骤和回执。远程模式在执行机启动适配器，经理机通过已验证身份的 SSH 通道传输 stdio。无需把 APIS 端口暴露到公网。

| 使用方式 | 应加载的配置 | 首次检查 |
|---|---|---|
| 在执行机本地操作 | 当前 Windows 用户的本地服务 | 实例指引返回本机身份 |
| 从经理机调度 | 目标机专用 MCP 条目 | worker_id 必须等于目标机器 |
| 同机多个 APIS | 每个安装根独立配置 | 同时核对程序路径、数据根与端口归属 |

现场标准实例使用 8791，双实例示例中的旧实例使用 18000。端口仅用于定位。身份不符时停止，不自动换端口或重启其他实例。

## 2. 首次安装与注册

1. 向部署维护方取得匹配版本的 APIS、MCP 适配器、平台工作包和初始化工具。核对发行清单与 SHA-256。确认目标机有交互桌面、匹配的 Python 环境和视频处理依赖。
2. 将适配器放在各 Agent 共用的目录。保留原 APIS 数据根、凭据及媒体授权目录。正常启动目标 APIS，健康实例直接复用。
3. 在将运行客户端的 Windows 用户下打开 APIS-Agent-Init.cmd。选择客户端，先查看计划，再安装，最后执行验证。检查配置备份、签发结果、工具清单及工作包检查。
4. 重新加载客户端的 MCP 配置。保留原有其他服务。远程使用时，经理机还需加载指向目标机的条目。执行机完成注册后，经理机不会自动发现它。
5. 首次建号先查看 apis_douyin_create 的实际参数和可用节点。仅在授权后创建，记录请求号。全量开窗后由本人完成登录和平台验证，核实本人 UID 再交接。

已有现场初始化包时，可在其目录依次运行以下 PowerShell 命令。第二行签发凭据并写配置，只在核准安装后执行。Codex 用户将 WorkBuddy 换成 Codex。

~~~powershell
.\APIS-Agent-Init.ps1 -Client WorkBuddy -Action plan -Level 4
.\APIS-Agent-Init.ps1 -Client WorkBuddy -Action install -Level 4
.\APIS-Agent-Init.ps1 -Client WorkBuddy -Action verify -Level 4
~~~

L4 是本次执行机的部署等级，实际权限以 apis_agent_permissions 和服务端任务授权为准。本批初始化策略上限为三个日历月。账号、作品和任务的授权可能更早到期。不要在机器之间复制 DPAPI 文件。回滚前先确认当前身份没有在途请求和有效任务，使用同一初始化工具的 rollback，复验客户端；旧凭据已撤销时需重新签发。

## 3. 每次开工

在客户端选择正确的 MCP 服务，先完成 initialize 和 tools/list。以下各行是工具名称与参数，供客户端逐个调用。

~~~text
apis_instance_guide       {}
apis_agent_permissions    {}
apis_status               {}
apis_capabilities         {}
apis_workstation_workflow {"platform":"douyin","action":"publish"}
apis_workflow_check       {"workflow":"douyin_editor","account_id":"<APIS账号UUID>"}
~~~

逐项检查机器、版本、授权、账号可见性、owner、任务、epoch、队列和暂停状态。账号 UUID、平台 UID 和业务账号代号是不同字段。工具清单以实际返回为准。已有成功回执的作品跳过，未知结果先查原请求。首次只读演示可在此停止。

## 4. 发布一条作品

准备执行机本地批次目录、授权会话、素材、标题、正文、话题及唯一 publication_id。确认数据盘、暂存空间、素材 SHA-256 和任务授权。抖音开窗使用 full，核对本人 UID、固定线路和实际资源模式。

**素材检查**　把已授权的 MP4 放在适配器指定的 media 目录，调用 apis_douyin_prepare_video，参数为 {"filename":"demo.mp4"}。本部署以 20,000,000 字节为界。超过时生成兼容候选，复核分辨率、字幕、动作、时长、音轨、字节和哈希，保留原片及批准记录。生成候选不会自动投稿。

**先预演**　调用 apis_douyin_stage，以下示例使用占位符，须替换为已有任务的数据。

~~~json
{
  "batch_directory": "C:/Example/Batch/slot1",
  "account": "DY001",
  "publication_id": "example-publication",
  "stage": "upload",
  "mode": "plan",
  "browser_mode": "full"
}
~~~

**实际执行**　获得明确发布授权后，按原任务将 mode 设为 run，逐阶段调用 upload → title → caption → topics → submit。上传处理中只查原请求。每一步核对回执、原正文和有序话题。普通井号文本不能证明平台已注册标签。提交前确认原作品没有提交意图或未知请求、账号无误、附件和正文完整。仅一次 submit。接口成功与平台公开状态分别记录。

## 5. 采集与报表

1. 调用 apis_workstation_workflow，参数为 {"platform":"douyin","action":"verify"}，再用 douyin_collection 和账号 UUID 调用 apis_workflow_check。该检查覆盖 account.inspect、page.read，不能代替实际开窗授权或指标采样。
2. 逐项核对作品键、原提交请求、标题、平台发布时间和采样时点。批量采集由工作包 Scripts/reconcile/collect-metrics.py 执行，导出使用 export-metrics.py。先看对应版本的 --help 和 metrics-README.md。仅有 MCP 而未登记采集脚本执行路由时，交给获授权的工作包执行者。
3. 采集结果中保留原始观测和缺项。未读到的数据留空。调用 apis_douyin_rankings 时传入报告根目录下的相对路径。它读取已保存的观测，不会打开平台采集。详见[真实报表例子](demo.md#报表复验)。

## 6. 异常与收尾

| 现象 | 操作 |
|---|---|
| 超时或结果未知 | 原主体调用 apis_request_receipt，传入 original_request_id。再对照任务日志、提交状态和检查点。not_found 单独不足以重试 |
| 429 或读取失败 | 保留原窗口和草稿，退避后先读回。避免重复上传、点击或提交 |
| 401、归属冲突或验证提示 | 停止写入，走正式续权或交接，平台验证交本人 |
| 提交成功但管理页暂未出现 | 保留原回执，单列平台未核实，不重复提交 |
| 已结案 | 保存回执，关闭本任务账号窗口，核对 Cookie 落盘、连接释放、inactive 与无 owner。仅撤本轮临时授权，主程序常驻 |

## 工具索引

| 用途 | 本次部署的工具 |
|---|---|
| 实例与授权 | apis_instance_guide、apis_agent_permissions、apis_capabilities、apis_status |
| 工作流与对账 | apis_workstation_workflow、apis_workflow_check、apis_request_receipt |
| 账号及单步操作 | apis_douyin_create、apis_account_step |
| 发布和统计 | apis_douyin_prepare_video、apis_douyin_stage、apis_douyin_rankings |
| 其他平台及独立授权操作 | apis_facebook_validate、apis_platform_batch、apis_direct_message |
