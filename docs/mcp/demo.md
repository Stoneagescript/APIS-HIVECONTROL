# 实机演示与复验

[使用手册](README.md) · [工作流程图](workflow.md)

以下为 2026-12-10 Windows 环境的脱敏验收记录。设备、账号、素材与请求标识不公开。这里展示实测结果和复验方法，无需重放历史投稿。

## 演示一：新客户端识别执行机

把下面这段指令交给已配置服务的 Codex 或 WorkBuddy。将目标代号换成授权清单中的值。

> 只做只读验收。连接指定执行机的 MCP 服务，调用实例指引、状态、能力和权限工具。核对目标机代号、端口、实际工具清单、抖音发布和采集工作流。身份不符就停止。不要开窗、上传、发送、提交或修改授权。只返回检查结果及缺项，不输出凭据、账号信息和代理。

| 检查 | 现场结果 |
|---|---|
| 执行机本地配置启动及 MCP 握手 | 15/15 通过，每台枚举 15 个工具 |
| 经理机经 SSH 启动目标机 stdio 并校验身份、路由和授权 | 15/15 通过 |
| 发布入口 --stage describe、采集和导出入口 --help | 15/15 正常退出 |
| 双实例环境的共享入口 | 全局及项目配置分别验证，均识别 15 个工具 |

跨机测试使用 MCP 协议客户端读取已登记的 WorkBuddy 配置。该测试未使用 WorkBuddy 图形客户端实际发作品。脚本帮助检查只验证入口能启动。

## 演示二：分阶段发布与中断恢复

本次历史业务组有 9 个账号、18 个作品键。原 16 条完成后，按排期核对发现还有同一账号的 2 条，独立检查没有原提交记录后补齐。最终 18 条均有正式提交回执，失败 0、未知 0。平台审核与公开状态另计。

- 首槽提交后遇到限流时保留回执。恢复后跳过首槽，通过正式同窗续办校验，再处理第二槽。
- 话题填写后读取失败时，先核对原写入回执和编辑器内容。确认没有待对账写请求、正文仅含原文及计划话题后，才使用支持该版本的修复入口。修复完成后另行检查提交条件。
- 复验时使用自己的授权测试批次，按手册先做 plan。未获发布授权时停在预演。对照原请求号、作品键和实际回执，避免把附件已选中当成提交成功。

## 报表复验

在本机用已有实测观测文件验证了 apis_douyin_rankings。原文件顶层直接包含 rows，直接传入返回 invalid_report。当前读取器要求最外层有 payload。用以下方法生成新文件，保留原件。命令在配置的报告根目录执行。

~~~python
import json
from pathlib import Path

source = Path("observations.json")
data = json.loads(source.read_text(encoding="utf-8-sig"))
payload = data.get("payload", data)
assert payload["platform"] == "douyin"
assert payload["record_type"] == "video-metrics"
assert payload["schema_version"] == "nexa-std-v1.3"
assert isinstance(payload["rows"], list)
with Path("rank-input.json").open("x", encoding="utf-8") as out:
    json.dump({"payload": payload}, out, ensure_ascii=False)
~~~

调用 apis_douyin_rankings：

~~~json
{"report":"rank-input.json","phase":"T+1","top":3}
~~~

以下为真实返回的部分字段。其他数据集的数量和播放量会不同。

~~~json
{
  "status":"completed",
  "observed_works":42,
  "total_views":3921,
  "excluded_observations":{"outside_window":3}
}
~~~

本例输入 45 条观测。该版本排行工具采用发布后 18–36 小时的窗口，另有 3 条不在窗口内。如果运营按北京时间次日全天统计 T+1，应从原始发布时间和观测时间重新按日期汇总，不能直接把 42 当成次日全部作品数。
