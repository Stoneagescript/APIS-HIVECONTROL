# APIS Worker 的 67 个工具共用一个 MCP 入口

`combined.py` 把已安装的 APIS 0.9.0-alpha.26 原生 Bridge 和 5 个执行机工作流注册到同一个 stdio 服务。支持 MCP stdio 的客户端只需连接这个服务一次。登记数量为 62 + 5，具体可执行范围取决于本次身份、设备、账号与任务。

## 接入

需要 Python 3.12、`requirements.txt` 中的 MCP SDK、经过安装方验证的原版运行时及其依赖。安装方用自己的受保护启动器调用以下入口。

```python
import asyncio
from combined import serve_combined

def run(config, state_directory, driver, installation, module):
    asyncio.run(serve_combined(config, state_directory, driver, installation, module))
```

- `config` 是安装方私有的设备范围配置，格式见 `workers.example.json`。`state_directory` 保存授权记录、原子占用和采集回执。`driver` 提供已核验的 `local_worker()` 和实际工作流操作，详见 [调度与授权说明](README.md)。
- `module` 由受信启动器预先验证并加载，使用原版 `serve.py` 的 `Bridge`。`installation` 是 `combined.Installation` 对象，包含已认证安装目录、该调用者独立的受保护身份文件、本机端口及安装记录中的三个校验值。校验值依次对应模块、原生目录文件和身份文件。须使用可信安装记录，禁止从待验文件临时重算后直接信任。
- 入口只读核对文件、设备与实际连接。身份变化、模块不符或工具重名会停止接入。安装、签发和轮换由安装方管理。此服务不会为新客户端创建身份。
- 客户端只登记本组合启动器。`server.py` 是经理端 8 个工具的独立入口，`worker_client.py` 也可单独提供 5 个本机工具。使用组合入口时无需重复注册这两个服务。

## 调用与核验

先读 `apis_worker_guide` 查看工具数量，再用 `apis_worker_probe` 确认本机。原生工具说明会标明未获授权和仍需任务授权的操作。可用 `apis_capabilities` 与 `apis_security_status` 核对当前权限。原生调用继续由原版 Bridge 校验。`apis_account_open` 要求显式传入 `args.data_saver=false`。

| 入口 | 用法 |
| --- | --- |
| `apis_douyin_collect` | 提供 `worker` 和 `account` 直接发起只读采集，无需采集计划或工单 |
| `apis_douyin_collect_result` | 带原 `request_id` 查询采集回执 |
| `apis_douyin_publish` | `action` 默认 `check`，明确获准后用 `start`，中断后用 `result` |

## 测试

```sh
python -I -B -m unittest discover -s . -v
```

`catalog.public.json` 是离线测试夹具，仅保留原生工具的公开名称、说明、输入约束和注解。生产服务始终读取安装方已验证的原生目录。组合测试使用 MCP SDK 内存会话、模拟 Bridge、临时订单数据库和合成工作簿，覆盖 67 个工具的发现、权限标签、只读调用、拒绝、工作流分派和防重。测试不会访问外部平台。
