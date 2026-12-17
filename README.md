# APIS · HIVE Control

**[APIS Worker · 0.9.0-alpha.26 源码预览 / Source preview](releases/worker/0.9.0-alpha.26/README.md)** · [下载源码 ZIP / Download source](releases/worker/0.9.0-alpha.26/APIS-Worker-0.9.0-alpha.26-public-source.zip?raw=1) · [SHA-256](releases/worker/0.9.0-alpha.26/SHA256SUMS.txt)

[MCP 与 API 调用入门](docs/mcp/agent-v1/README.md) · [可搜索的离线手册](docs/mcp/agent-v1/APIS-MCP-API.html) · [MCP 配置示例](docs/mcp/agent-v1/mcp.example.json)

**[APIS Worker · 0.9.0-alpha.25](worker/README.md)** · [下载源码 / Source ZIP](releases/worker/0.9.0-alpha.25/APIS-Worker-0.9.0-alpha.25-public-source.zip) · [API ↔ MCP](worker/API.md) · [智能体接手指南](docs/mcp/agent-handoff.md)

[APIS MCP 使用手册](docs/mcp/README.md) · [实机演示](docs/mcp/demo.md) · [工作流程图](docs/mcp/workflow.md)

**Isolated environments for agent-driven browser work, from one computer to a coordinated fleet.**

Designed for multi-platform browser workflows across **Douyin (抖音), Xiaohongshu / RED (小红书), Facebook, Instagram, and more**. Supported operations and validation coverage vary by platform; the current public repository is an initial source publication.

[English](#english) · [中文](#中文)

## English

> This application is intended solely for learning and knowledge sharing. The developers assume no responsibility for any illegal activities conducted using this application.

### Why we are building APIS

APIS began with an idea: browser automation should run in a persistent, independently managed environment, with explicit dependencies, account state, network settings, and control over who may act. An agent should be able to resume work without rebuilding its context or losing the evidence of an earlier action.

Our direction is to make that environment manageable on a single Windows computer and extend the same principles across multiple execution machines through HIVE. Deterministic scripts handle repeatable work; agents can help investigate unfamiliar failures within the same authorization and task boundaries. This is a design direction, not a claim that autonomous recovery is fully implemented.

### Design principles

- **Environment isolation first.** Keep application dependencies separate from the host environment, and browser account sessions separate from one another.
- **Persistent context.** Preserve account sessions, task identity, and receipts so that closing a window or losing a connection does not erase what happened.
- **Explicit authority.** Scope API access by caller, operation, account, and task. An agent receiving a task name does not automatically receive permission to publish.
- **Evidence before retries.** A timeout can leave an action's outcome unknown. Reconcile the original request before repeating any side effect.
- **Local execution, coordinated operation.** Execute browser work where the account environment lives; use the manager and HIVE to coordinate nodes, tasks, and results.
- **Resource-aware operation.** Bound concurrency and admit work according to available resources. Fleet size is not a guarantee of simultaneous browser capacity.
- **Updates that can be evaluated.** Use versioned changes, focused tests, staged deployment, and rollback records. Community feedback should help expose regressions before wider rollout.

### What “virtual environment” means here

There are two distinct layers in the existing implementation:

| Layer | Purpose | Implementation and limits |
|---|---|---|
| Application runtime | Reduce dependency conflicts with the host and other installations | Each installation creates its own Python `environment/.venv`, uses its packaged runtime, clears inherited Python path settings, and checks the interpreter at startup. This is dependency isolation, not an OS security sandbox. |
| Browser account environment | Preserve an account's own browsing context | Independent persistent Chromium sessions separate cookies, local storage, and cache, with per-account network configuration. Sessions can share the Chromium main process; they are not separate virtual machines. |

The project does not claim a guest OS per account, complete machine isolation, or an undetectable browser identity. Isolation, network routing, platform identity, and authorization are separate concerns that require separate verification.

### From a single machine to HIVE

```mermaid
flowchart LR
  M[Manager / HIVE coordination] --> T[Authenticated transport]
  T --> W[Execution machine]
  W --> A[Local APIS API]
  A --> E[Persistent account environments]
  W -->|Task state and receipts| M
```

**APIS** is the local browser and controlled API layer. **Execution machines** keep their own runtime, account state, credentials, and task evidence. **HIVE / Queen** provides a place to aggregate node status, coordinate work, and inspect progress and receipts.

The current operational workflow uses SSH → local APIS. An HTTPS gateway with worker-initiated polling also exists in the local implementation, but this repository does not yet deliver it as a complete, verified public deployment. Historical node diagnostics do not establish end-to-end platform workflow validation. See the [deployment and HIVE notes](docs/distributed-deployment.md) for scope.

### Version history and update purpose

The [Windows Worker snapshot](worker/README.md) now includes the desktop and browser code, the Agent v1 API, 62 MCP operation mappings, the workpack host and publishing scripts. Use the candidate field to identify this build. The host retains the 0.5.7 compatibility number. [Release history](CHANGELOG.md) covers earlier builds and baseline-specific patches, including standalone 0.4.3.

### Experimental studio and Peila opening — 2026-12-02

The latest UI snapshot adds a collapsible 33% tool workspace, shaped native webpage bezel, larger text and the original dragon-woman mascot **Peila (佩拉)** in a skippable opening. **The maintainer reports less fluid page rendering on the tested computer; the cause is unmeasured and no performance fix is claimed.**

[Changes, installation order and known issues](releases/experimental/2026-12-02-studio) · [Readable opening source and preview](ui/dragon-opening)

![Peila opening in an isolated preview, without account data](ui/dragon-opening/opening-1280x720.png)

These are two exact-baseline, signed **0.5.7 experimental patches**, not a general installer, a new core version or a fully buildable public distribution. The initial native-layout integration requires an idle restart; the subsequent opening patch supports the existing UI reload path.

### Repository status

**The current Worker source preview is 0.9.0-alpha.25.** The internal pilot completed a live publication and a separate read-only native export on one Windows worker. The public snapshot excludes site bindings and private deployment data.

Available now:

- [Worker source and offline checks](worker/README.md), [Agent handoff](docs/mcp/agent-handoff.md) and the [API and MCP table](worker/API.md).
- Python client and Windows DPAPI credential helpers.
- Agent command JSON Schema.
- Reviewed historical patches, update packages, checksums, and per-update fix notes.
- Authentication, deployment, contribution, and security notes.

Still being prepared:

- Remaining site integrations and installation dependencies.
- HIVE services, public configuration templates, and deployment tooling.
- Dependency locks, reproducible builds, fresh-machine installation validation, and release artifacts.
- A project license and third-party notices.

The source ZIP has SHA-256 `11d4e560c6235b844d05ce897e99539e56b4a435d7864707a1b49903be73f096`. It contains the files under `worker/`. Run `python -I -B -X utf8 worker/verify_source.py` from the extracted directory. A fresh Windows installation still needs its runtime and local configuration. No installer, private credentials or automatic update service are distributed here.

### Documentation and community

Detailed linked documents are currently in Chinese; this homepage provides the English introduction.

- [Authentication and request flow](docs/authentication.md)
- [Workstation architecture dashboard](docs/workstation-dashboard/README.md)
- [Distributed deployment and HIVE](docs/distributed-deployment.md)
- [Python client usage](sdk/python/README.md)
- [Contributing](CONTRIBUTING.md)
- [Security reporting](SECURITY.md)

Use Issues for reproducible bugs, design questions, and documentation feedback. Remove credentials and account data from examples. Do not disclose exploitable security details in public issues; follow the security notes.

**License:** not yet selected. Public visibility alone does not grant an open-source license. License terms and third-party notices will be added before the project is described as a fully licensed open-source distribution.

---

## 中文

> 本应用仅用于学习交流；如有人使用本应用进行非法活动，开发者概不负责。

面向**抖音、小红书、Facebook、Instagram 等多平台**的浏览器工作流，提供独立账号环境与受控自动化接口。各平台可用操作和验收范围以实际实现为准；当前 Worker 提供脱敏源码预览。

### 为什么开发 APIS

APIS 最初的想法是：让浏览器自动化运行在一个能够长期保留、独立管理的环境中，依赖、账号状态、网络设置和操作权限都有明确归属。智能体接续任务时，应当能够恢复上下文，并查到此前操作留下的证据。

我们希望把这个理念从单台 Windows 电脑扩展到多台执行机，通过 HIVE 协调工作。重复操作交给确定性脚本，未覆盖的故障由智能体在原授权和任务边界内协助分析。这是开发方向，不表示自主恢复已经全部实现。

### 核心理念

- **先隔离环境。** 应用依赖与宿主环境分开，不同账号的浏览器会话彼此独立。
- **保留上下文。** 保存账号会话、任务身份与回执，关闭窗口或连接中断不会抹掉操作事实。
- **权限明确。** API 权限限定调用方、操作、账号和任务，拿到任务名称不代表自动获得发布权限。
- **先核对，再重试。** 超时可能意味着结果未知，产生外部影响的动作必须先核对原请求。
- **本地执行，统一协调。** 浏览器操作留在账号环境所在机器，经理端与 HIVE 协调节点、任务和结果。
- **按资源安排工作。** 并发有预算和准入条件，执行机数量不等于可同时运行的浏览器数量。
- **更新可评估。** 通过版本记录、针对性测试、分批部署与回退记录，让社区反馈帮助发现回归问题。

### 最初提出的“虚拟环境”

现有实现包含两个层次：

|层次|用途|实现与边界|
|---|---|---|
|应用运行环境|减少与系统及其他安装的依赖冲突|每份安装建立独立的 Python `environment/.venv`，使用随包运行环境，清理继承的 Python 路径设置，并在启动时检查解释器。这属于依赖隔离，不是操作系统安全沙箱。|
|浏览器账号环境|保留各账号独立的浏览上下文|使用独立持久化 Chromium 会话，分开保存 Cookie、localStorage 和缓存，并配置账号网络。会话可共享 Chromium 主进程，不是每个账号一台虚拟机。|

我们不宣称每个账号具有独立操作系统、完整机器隔离或无法识别的浏览器身份。环境隔离、网络出口、平台身份和操作授权需要分别核验。

### 分布式部署和 HIVE 的用途

APIS 负责本机浏览器与受控 API；执行机保留自己的运行环境、账号状态、凭据及任务证据；HIVE / Queen 用于汇总节点状态、协调任务、查看进度和回执。

当前业务采用 **SSH → 本机 APIS**。本地已有 HTTPS 网关与 Worker 主动拉取实现，但尚未作为完整、经过公共部署验收的产品在本仓库交付。历史节点诊断不能代替平台业务链路验收，详见[分布式部署与 HIVE](docs/distributed-deployment.md)。

### 版本演进与更新目的

[APIS Worker 0.9.0-alpha.25](worker/README.md) 是当前执行端源码预览，覆盖浏览器窗口、Agent API、MCP、工作包宿主和发布脚本。识别版本请读取 `apisBrowserCandidate`。宿主保留 `0.5.7` 兼容标识。[版本历史](CHANGELOG.md) 保留从可独立运行的 0.4.3 到历次定向补丁的记录。

### 实验工作台与佩拉开场 · 2026-12-02

新增可收起的约 33% 工具区、原生网页异形门板、放大字号及龙娘**佩拉**的可跳过开场。**本机已有页面流畅度下降反馈，根因未测量，本轮没有声称修复性能。** 这是两个匹配精确基线的 0.5.7 签名实验补丁，不是通用安装器或新的核心版本。

[更新目的、安装顺序与已知问题](releases/experimental/2026-12-02-studio) · [开场源码与预览](ui/dragon-opening)

### 当前公开进度

**当前为 0.9.0-alpha.25 源码预览。** 内部试点完成单机真实发布与独立原生表采集。公开副本剔除了站点绑定与私有部署材料。

[下载 Worker 源码](releases/worker/0.9.0-alpha.25/APIS-Worker-0.9.0-alpha.25-public-source.zip) · [离线校验](worker/README.md) · [62 项 API 与 MCP 映射](worker/API.md) · [智能体接手指南](docs/mcp/agent-handoff.md)

压缩包 SHA-256 为 `11d4e560c6235b844d05ce897e99539e56b4a435d7864707a1b49903be73f096`。解压后运行 `python -I -B -X utf8 worker/verify_source.py`。完整运行库、安装器、自动更新服务、账号、凭据及私有数据库未随附。HIVE 服务、全新机器安装及长时稳定性需独立验收。

[Workstation 架构看板](docs/workstation-dashboard/README.md)介绍随包 Python、抖音和 Facebook 的工作包。

欢迎通过 Issues 提交可复现问题、设计建议和文档反馈。示例请移除凭据和账号数据，安全漏洞按[安全反馈说明](SECURITY.md)处理。

**许可证尚未确定。** 仓库公开不等于已经授予开源许可；补齐许可证与第三方声明后，再按正式开源发行版对外介绍。
