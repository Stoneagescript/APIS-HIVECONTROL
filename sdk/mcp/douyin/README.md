# APIS Worker MCP 适配层

这份源码把 Agent 的调用参数和执行机的私有实现分开。支持 MCP stdio 的客户端可共用八个入口。设备和账号范围从安装目录读入，工具参数随登记清单生成。采集只需指定设备和账号。发布默认先查授权范围。

## 快速验证

需要 Python 3.12。请在独立虚拟环境中运行以下命令。

```sh
python -m pip install -r requirements.txt
python -I -B test_adapter.py -v
python -I -B server.py
```

最后一条命令启动 stdio 服务，等待 MCP 客户端接入。客户端可将解释器设为虚拟环境里的 Python，参数依次为 `-I`、`-B`、`server.py` 的绝对路径。没有安装 MCP SDK 时，标准库测试仍可运行，工具发现测试会跳过。

## 调用方式

| 入口 | 参数与行为 |
| --- | --- |
| `apis_worker_guide` | 列出登记设备、目标版本和后端接入情况 |
| `apis_worker_probe` | 指定 `worker`，核验实际后端提供的设备身份与版本 |
| `apis_douyin_collect` | 指定 `worker` 和 `account`，可传 32 位小写十六进制 `request_id`。无需预先准备采集计划、ZIP、工单或作品清单 |
| `apis_douyin_collect_result` | 按设备、账号、原请求号查询原生表回执。成功时返回文件大小和 SHA256 |
| `apis_douyin_publish` | 指定设备、账号，`action` 默认为 `check`。明确授权后才用 `start`，中断后用 `result`。可选 `publication_id` 不会扩大为整批发布 |
| `apis_order_check` | 凭设备、`action` 和已有 `order` 核对原工单 |
| `apis_order_start` | 仅显式指定已有工单时使用，和默认发布入口共享防重记录 |
| `apis_order_receipt` | 读取原工单的执行回执 |

工单的 `action` 取 `collect` 或 `publish`，`order` 为 64 位小写十六进制摘要。新采集建议在调用前生成并持久化 `request_id`，以便连首次响应都丢失时查询。重复使用同一请求号只查原进度。执行回执不代表平台审核或公开结果。

## 安装方接入

复制 `workers.example.json` 为 `workers.private.json`，按已授权调用方填写可见设备、版本与账号。配置只限制范围，不会签发权限。每个调用方使用各自获准的配置和后端。配置变更后重新连接 MCP。

默认启动只提供工具发现与参数验证，不包含真实执行后端。使用 `adapter.Backend` 协议实现本地私有连接器，再在安装方自己的入口组装服务。

```python
from pathlib import Path
from adapter import Adapter
from server import build

def serve(backend):
    config = Path(__file__).resolve().with_name("workers.private.json")
    build(Adapter.from_file(config, backend)).run(transport="stdio")
```

- `probe` 必须核验真实设备、签名和版本。`collect` 要核对调用身份、账号归属和占用，负责原生只读导出、文件校验与保存。适配层仅转交已校验的文件元数据。
- `scopes` 从受信来源读取匹配的 `Scope`。当前授权、撤销、排期、作品范围与素材许可由后端核定。多条匹配会停止启动。`order` 必须在执行时再次核对权限与上游防重状态。授权不能从客户端参数取得。
- `order` 的响应含 `worker`、`order`、`request_id`、`state`。`collect` 的响应含 `worker`、`account`、`request_id`、`ok`、`state`，完成时附 `file_bytes` 和 `file_sha256`。支持的状态见 `adapter.py`。原始页面、凭据和本机路径不会随响应透传。
- 同一安装目录下的客户端共享 `private-state` 中的 SQLite 防重记录。跨目录、跨主机的互斥与结果核对由后端负责。遇到 `unknown` 请仅查询原请求，保留记录。

本目录不含工作站客户端、浏览器运行时、平台操作脚本、授权服务和生产传输实现。测试使用模拟后端，不访问平台。

## 连接真实执行机

`jobs.RuntimeBackend` 提供可运行的调度和回执实现。它复用订单摘要、发布范围选择、原子占用、撤销、结果留存与查重逻辑。`native_export.py` 提供单次触发、等待下载、检查文件与工作簿结构、保存原生报表的实现。安装方可把同一服务接入经理端或执行机本地客户端。只在本机运行时，私有配置中只登记本机，驱动同时强制本机身份。

```python
from pathlib import Path
from adapter import Adapter
from jobs import RuntimeBackend
from server import build

def run_service(driver, shared_state):
    config = Path(__file__).resolve().with_name("workers.private.json")
    backend = RuntimeBackend(shared_state, driver)
    build(Adapter.from_file(config, backend)).run(transport="stdio")
```

安装方将下列驱动方法绑定到可信的本机 API 或远程执行服务。`test_runtime.py` 展示全部方法与返回字段，使用测试数据完整走通两个流程。运行 `python -I -B test_runtime.py -v` 可验证持久化、撤销、下载、失联及防重。

1. `probe(worker)` 通过受信传输核验设备，返回 `worker`、`version`、`signed` 和 `ok`。配置里的设备编号不能作为设备真实性证据。
2. `approval(request_id)` 从可信上游取已授权的发布范围。授权服务调用 `backend.register(package, request_id)` 写入摘要和范围，需要撤销时用 `backend.revoke(order)`。这两个方法只向安装方开放。临时采集不调用它们。
3. `authorized(doc)` 核对实时授权、素材与排期。`preflight(doc)` 复核设备、账号、任务占用和暂存包哈希。`start(doc)` 在目标侧重新核对授权和防重，派发一次并返回状态。`receipt(doc)` 按原请求查询。两者返回的 `order` 必须等于 `digest(encode(doc))`。所有客户端和机器应由同一权威服务维护防重状态，本地 SQLite 只覆盖共用同一数据目录的进程。
4. `export_session(scope, directory)` 是同步上下文管理器，负责核对调用范围、真实账号、设备、任务归属、全量浏览器和只读导出权限。会话提供 `identity_verified`、`read_only`、`worker`、`account`、唯一导出控件 `selector`、窗口状态函数 `probe()` 和异步 `call(operation, request_id, args)`。驱动将原表送到 `native_export.export_path(directory, scope, capture_id)`，在下载完成时返回路径、大小和摘要。驱动仅在明确成功后清理窗口和临时权限，异常时保留现场。
5. `shared_state/exports/<request_id>/creator-export.xlsx` 保存校验后的工作簿。重查时会复核文件哈希。使用仅允许预期服务访问的私有目录，不要把运行数据放入仓库。

附带的执行后端不提供站点登录、浏览器控件选择、远程传输或上游授权来源。离线测试成功仅证明适配与调度流程，真实平台结果需通过接入方独立验收。

## 执行机本地接入

`worker_client.serve_worker(config, state_directory, driver)` 提供异步 stdio 服务入口。安装方通过 `driver.local_worker()` 取得经验证的本机标识，使用本机配置和受信的调度后端。每个获准的客户端可发现五个本机工具，涵盖指引、状态、采集、采集回执和发布。非本机目标会被拒绝。

发布调用与经理侧共用授权范围。先查 `check`，确认用户明确授权后调用 `start`，中断时查 `result`。同一数据目录内的启动和撤销竞争一次原子决定。`revoke` 返回假时已有启动决定，需查原回执。不同设备必须由同一上游授权服务控制全局防重，避免分别发放重叠权限。
