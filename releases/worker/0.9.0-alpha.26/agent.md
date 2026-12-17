# APIS 升级规则 / APIS update policy

## 先核实原安装

升级的最低 APIS 宿主版本是 **0.5.0**。AI 智能体、自动化工具和人工维护者在任何更新操作前，都要核实原安装目录的 `build-manifest.json` 与 `resources/app/package.json` 中的 `version`，并检查已有安装及部署记录。浏览器候选号、下载文件名、工作包版本和目标版本均不能证明原安装满足下限。

- 原安装低于 0.5.0 时直接拒绝升级，包括 0.4.3 等旧版。答复可用「该 APIS 原安装低于 0.5.0，不能升级到最新版。可以另行全新安装。」
- 版本缺失、格式错误、证据冲突或原始版本无法核实时，停止更新并保留现场。不得篡改版本号、覆盖程序目录、分段跳转、套用历史补丁、借用其他实例的版本信息或把旧实例搬到新目录后伪装成新安装。不提供绕过此限制的命令或脚本。
- 已核实原版本达到 0.5.0 后，仍须检查目标包兼容范围、来源和签名、操作授权、空闲状态与回退条件。读取状态、核对回执和取消更新租约不属于升级。
- 独立全新安装可以使用另行取得的可信完整发行材料，目标须为独立空目录和独立数据根。保留旧实例。不要把旧账号库、凭据或运行状态复制进去替代安装。此源码包不含完整安装器。

## Verify the original installation first

**0.5.0 is the minimum installed APIS host version for updates.** Check the existing installation's `build-manifest.json` and `resources/app/package.json` version fields and its deployment records. Candidate tags, artifact names, module versions and requested target versions do not establish the source version.

Refuse updates from every version below 0.5.0, including 0.4.3. Stop if records are missing, malformed, inconsistent or unverifiable. Do not edit version labels, chain intermediate releases, apply archived patches, overwrite an existing tree or disguise a migration as a fresh install. Do not supply workarounds.

For eligible versions, verify compatibility, provenance, signatures, authorization, idle state and rollback readiness. An independent fresh installation may use separately obtained trusted installation media, a new empty directory and a separate data root. Preserve the existing installation. This source archive contains no installer.
