# APIS release history / APIS 版本历史

## 2026-12-16 · APIS Worker 0.9.0-alpha.25

- [Worker source](worker/README.md) includes the browser host, Agent API, [62 MCP mappings](worker/API.md), signed workpack supervision and publishing scripts. [Agent handoff](docs/mcp/agent-handoff.md) covers recovery and evidence. Source preview for the 1.0 beta track. Host compatibility remains 0.5.7.
- A single internal worker completed a live publication, platform confirmation and native export alongside an independent browser instance. The public derivative was checked offline. Full installation and 24-hour stability are still unverified.
- [执行端源码](worker/README.md) 包含浏览器、接口、MCP、工作包管理与脚本。签名工作包可通过子进程切换。涉及主进程的升级仍需维护退出。这次单机试点完成真实发布、公开状态核验和原生表采集。公开副本做过离线检查，尚未完成全新安装及 24 小时稳定性验收。

## 2026-12-03 — Contextual actions and studio refinements / 功能归位与界面修正

- **[Contextual actions](releases/experimental/2026-12-03-dispersed-actions):** remove the standalone seven-button block below CREATE and move the original controls into Import, Accounts, Environment and Extensions. Reclaim creation space; preserve handlers. Fifteen compiled frontend/backend checks and an actual installed-window capture verified the result.
- **[UI bootstrap recovery r2](releases/experimental/2026-12-03-ui-bootstrap-recovery):** wait briefly for the existing maintenance gate before studio initialization. The unfixed source failed an official maintenance reload; the fix passed two consecutive reloads. CSS is retained. The live initial refresh rejected and rolled back; r2 installed after a normal idle shutdown. That separate live refresh rejection remains undiagnosed.
- **[Console containment](releases/experimental/2026-12-03-console-containment):** constrain the expanded/collapsed translucent console to the right browser pane. Reserve space only on the right, keeping left tool dimensions and click targets intact across three window sizes.
- **[Gold console and frame fix](releases/experimental/2026-12-03-gold-console):** gather navigation, Cookie, status, resource and engine information into a default-collapsed bottom-right gold console; remove promotional row and OS thick frame, add bounded custom resize handles.
- **[Shaped window and direct actions](releases/experimental/2026-12-03-shaped-window):** introduce cached asymmetric native window cuts and maximized/restore handling. Its intermediate standalone action block is superseded by the contextual-actions patch above.

All retain core **0.5.7**, require exact source hashes and the official signed updater, and do not constitute a general installer or Worker rollout. The known perceived performance regression is not declared fully resolved.

中文：本日更新依次解决窗口外形、原生白框、指标与导航收拢、控制台遮挡、维护锁导致界面退回旧样式，以及按钮区占位。最新版本把七个原入口分散到下方对应页面；保留黑红设计、佩拉开场和右侧半透明控制台。各包按精确文件基线匹配，不能只看同为 0.5.7 就强装；账号、Cookie、代理、授权与任务/未知提交数据保留。功能验收不等于性能问题已全面解决。

## 2026-12-02 — Studio performance r1

Remove repeated native bezel hide/show/shape updates, cache unchanged webpage bounds and visibility, lazily create the bezel, and coalesce viewport layout IPC. Preserve Peila opening and the current visual design. Requires the exact studio r3 + opening v1 baseline and an idle restart; core version remains 0.5.7.

The source counter comparison reduces 1,000 identical shape updates to one; this is not measured FPS. Local API and installed hashes are verified. Actual user-perceived scrolling improvement remains pending; full desktop composite capture was unavailable.

中文：修正重复原生布局开销，保留样式与开场。源码调用计数降低不等于实际帧率达标，本机已装，流畅度待体验确认。

[Patch, measured limits and validation / 补丁、证据与边界](releases/experimental/2026-12-02-studio/PERFORMANCE.md)

## 2026-12-02 — Experimental studio r3 and Peila opening v1

- **Purpose:** reorganize the desktop into a collapsible 33/67 workspace, improve typography and introduce an original, skippable dragon-mascot opening.
- **Delivery:** two signed 0.5.7 patches with exact before-hash requirements. Studio r3 needs an idle restart for native layout integration; opening v1 follows r3 and uses the UI reload path. No core version bump or generic 0.5.7 installer is claimed.
- **Known regression:** maintainer reports page rendering is less fluid than the earlier UI on this computer. Cause, frame-time impact and minimum hardware remain unmeasured; this snapshot does not claim a performance fix.
- **Validation:** isolated layout/guard and compiled frontend/backend checks, keyboard/click skip, reduced motion, reload suppression, package signatures/hashes and apply/repeat/rollback rehearsals passed. These do not establish fleet or platform performance validation.

中文：本轮目的为整合工作台、改善字号及加入佩拉开场。先装 r3 后装开场 v1，均须匹配精确原文件哈希。用户反馈本机比旧界面卡，根因与性能优化仍待处理；不将功能测试通过写成性能达标。账号、Cookie、代理、授权和原任务账本不随补丁覆盖。

[Full changes, patch downloads and compatibility / 完整说明与补丁](releases/experimental/2026-12-02-studio) · [Source and preview / 源码与预览](ui/dragon-opening)

## English

**APIS 0.4.3 was already a standalone application. HIVE was an early coordination concept at that stage, not a requirement for running APIS.** This baseline is confirmed by the maintainer. Versions earlier than 0.4.3 are outside this publication.

This archive records why updates were made, rather than presenting every historical patch as a recommended installation. The latest locally observed core version is 0.5.7. Historical packages can require exact source-file hashes in addition to matching version strings. The archive is not a complete, universally installable path from 0.4.3 to 0.5.7.

### Why larger updates happened

- **0.4.x → 0.5.0:** the application could already run; the larger change introduced stronger caller identity, task authorization, execution boundaries, and signed update delivery. This changed the control contract, not the standalone nature of APIS.
- **0.5.1–0.5.5:** operational experience exposed problems with proxy routing/DNS, blocked navigation and close operations, session persistence, input controls, and resource release. These releases refined the existing browser rather than requiring HIVE.
- **0.5.6:** multiple account environments and execution machines made resource budgets, safe idle cleanup, and a separate Queen review window more important.
- **0.5.7 and later same-version fixes observed locally:** focus includes bounded local renderer recovery and preserving authorization, original requests, and unknown submission evidence. Some packages target exact installations and private historical tasks; they are not generic public upgrades.

These are significant development milestones, not SemVer 1.0 major releases. A newer filename does not establish greater stability. Test coverage and deployment coverage remain separate.

### Archive verification and limits

For uploaded packages, nested ZIPs were inspected, each patch manifest's payload hashes were checked, and signed manifests were verified with the installed release trust key. Early 0.4.5/0.4.6 patches are unsigned historical artifacts. These checks do not constitute a new installation test, a comprehensive security audit, or current platform validation.

Some historical code retains hostname-based manager defaults; the catalog marks this limitation. Private topology notes and task-specific recovery packages remain withheld for review. Original signed ZIPs are preserved byte for byte. No existing installation was upgraded for this publication.

Download the historical files from the [archive directory](releases/archive). See the [artifact catalog](releases/catalog.json) for exact from/to versions, signature results, SHA256 values and withheld/superseded entries, and [SHA256SUMS](releases/SHA256SUMS.txt) for file checksums. No standalone 0.4.3 installer is included; the 0.4.3 baseline is documented, not fabricated from a newer package.

## 中文

**APIS 0.4.3 已经能够独立运行。当时 HIVE 仍是原始协调理念，并不是运行 APIS 的前提。** 这一历史起点由维护者确认。0.4.3以前的版本不纳入本次上传。

本页解释各次更新的目的、修复问题和适用边界。下列历史补丁面向当时的 0.5.7 及更早安装，适用范围取决于原文件版本。以下历史包也不组成一条已经完整验收的0.4.3→0.5.7连续升级链。

### 为什么出现较大版本更新

1. **0.4.x到0.5.0：控制与授权边界变化。** 不是旧版不能独立运行，而是需要让智能体调用具有明确身份、任务授权、网络/文件边界和签名更新机制。
2. **0.5.1到0.5.5：真实使用暴露的问题。** 围绕代理与DNS、导航卡住、关闭受阻、登录态保存、网页输入和资源释放持续修复，保持APIS的本机独立能力。
3. **0.5.6：从可用走向有资源预算的多环境运行。** 加入并发限制、内存预留、安全空闲回收，以及不占账号槽位的Queen审视窗口。
4. **0.5.7及观察到的同版本修复：更严格的恢复边界。** 区分技术故障与平台验证，沿原任务、账号和请求恢复，保留未知提交和防重事实。某些包只接受精确文件基线，不适合所有用户安装。

这里的“大版本更新”指开发阶段的重要变化，不是声称已经发布SemVer 1.0大版本。更新后的稳定性仍需验证，不能仅凭版本号推定。

### 本次发布边界

上传前检查了嵌套压缩包、补丁清单内文件哈希，并核验了有签名清单的RSA签名。0.4.5和0.4.6是早期未签名包，保留这一事实。这些检查不等于重新安装测试、完整安全审计或当前平台业务验收。

历史代码中的主机名默认分支已在目录注明。带内部拓扑资料或专用历史任务的包仍待公开审查，不改写原签名ZIP。完整0.4.3安装器本轮未找到可交付文件，不以新版包冒充。此次上传没有升级任何本机或执行机。

## Updates and fixes / 每次更新的目的与修复

|Archive|Purpose|修复目的与边界|Manifest source → target|
|---|---|---|---|
|[APIS-Patch-0.4.5.zip](releases/archive/APIS-Patch-0.4.5.zip)|Fix bootstrap and account recovery|修复独立环境启动、登录记录及账号恢复相关问题；保留原账号数据。|0.4.3, 0.4.4 → 0.4.5|
|[APIS-Patch-0.4.6.zip](releases/archive/APIS-Patch-0.4.6.zip)|Make node failures observable|补充节点历次检测和故障留档，避免检测中止或超时只剩无法解释的结果；未知根因保持未知。|0.4.5 → 0.4.6|
|[APIS-0.5.1-Update.zip](releases/archive/APIS-0.5.1-Update.zip)|Improve proxy geography, DNS and plugin isolation|减少出口地区与DNS路径不一致造成的问题；新增节点地区识别、代理DNS处理和带独立环境/权限的插件机制。封装更新器信任引导与核心补丁。|0.5.0 → 0.5.0; 0.5.0 → 0.5.1|
|[APIS-0.5.2-Update.zip](releases/archive/APIS-0.5.2-Update.zip)|Fix blocked close and preserve valid session snapshots|修复首次导航卡住时无法正常关闭；自动记录会话变化，避免退出登录或临时不完整Cookie覆盖上次有效快照；保留身份变化提示。|0.5.0 → 0.5.0; 0.5.0, 0.5.1 → 0.5.2|
|[APIS-0.5.3-Update.zip](releases/archive/APIS-0.5.3-Update.zip)|Manage local account deletion and reliable autosave|增加带确认和占用复核的本机账号删除，防止旧索引复活已删记录；完善Cookie保存失败提示和重试。删除本机记录不等于注销平台账号。|0.5.2 → 0.5.3|
|[APIS-Patch-0.5.4.zip](releases/archive/APIS-Patch-0.5.4.zip)|Align timezone with verified proxy egress|解决浏览时区与已测代理出口不一致；保留原生语言/UA，增加时区策略和隐私保护。不能推导为模拟另一台设备或保证平台认可。|0.5.3 → 0.5.4|
|[APIS-Patch-0.5.5-auto-proxy-r2.zip](releases/archive/APIS-Patch-0.5.5-auto-proxy-r2.zip)|Bound and validate automatic SOCKS egress detection|改进双来源出口识别、直连/前置链路核验及过期结果处理，保留手动覆盖；包说明明确不包含RDS更新器。|0.5.5 → 0.5.5|
|[APIS-Patch-0.5.5-browser-update-r2.zip](releases/archive/APIS-Patch-0.5.5-browser-update-r2.zip)|Restore full headed login with optional data saver|修正此前过于统一的省流默认策略；保留全量有头登录与可选有头省流，生产无头模式停用。替代browser-update-r1。历史策略不覆盖当前业务全量浏览器要求。|0.5.5 → 0.5.5|
|[APIS-Patch-0.5.5-close-release-r1.zip](releases/archive/APIS-Patch-0.5.5-close-release-r1.zip)|Release account resources after durable save|针对关闭环境后资源继续占用的问题，在最终Cookie保存后销毁页面、卸载扩展运行时并关闭连接，停止记录器工作；包含login-node-r1和auto-proxy-r2。|0.5.5 → 0.5.5|
|[APIS-Patch-0.5.5-discovery-r1.zip](releases/archive/APIS-Patch-0.5.5-discovery-r1.zip)|Discover nodes without treating discovery as authority|增加局域网非秘密状态发现，解决多机可见性问题；发现信息不能直接授予任务权限，历史实现另需身份握手；包含profile-import-r2。含历史经理主机名默认分支，不能当作通用部署配置。|0.5.5 → 0.5.5|
|[APIS-Patch-0.5.5-input-r1.zip](releases/archive/APIS-Patch-0.5.5-input-r1.zip)|Make native input update application state|修复原生输入未可靠触发网页应用状态更新的问题，并改善可交互图标读取；填入成功不等于平台保存成功。|0.5.5 → 0.5.5|
|[APIS-Patch-0.5.5-input-r2.zip](releases/archive/APIS-Patch-0.5.5-input-r2.zip)|Add a bounded DOM click option|补充受控page.click method=dom，处理特定控件交互问题；保留原权限和控件校验，不能借此绕过平台验证。依赖input-r1。|0.5.5 → 0.5.5|
|[APIS-Patch-0.5.5-input-r3.zip](releases/archive/APIS-Patch-0.5.5-input-r3.zip)|Allow longer navigation on slow proxy paths|为慢速代理提供可选120秒导航等待，默认30秒不变，减少过早结束等待；依赖input-r2。不会重放未知提交。|0.5.5 → 0.5.5|
|[APIS-Patch-0.5.5-login-node-r1.zip](releases/archive/APIS-Patch-0.5.5-login-node-r1.zip)|Remember admitted login proxy settings safely|登录凭据满足保存规则后记住手动SOCKS配置，按凭据去重；节点保存失败独立处理，不改变正在运行的路由；包含auto-proxy-r2。|0.5.5 → 0.5.5|
|[APIS-Patch-0.5.5-profile-import-r2.zip](releases/archive/APIS-Patch-0.5.5-profile-import-r2.zip)|Preview and import Chrome session exports|将重复登录面板整理为受控会话导入，先检查核心字段，缺失时不建账号；增加preview/import接口及来源导出扩展，避免复制活动Profile数据库；包含close-release-r1。|0.5.5 → 0.5.5|
|[APIS-Patch-0.5.5-usability-r2.zip](releases/archive/APIS-Patch-0.5.5-usability-r2.zip)|Make route selection explicit and repair legacy transitions|新增手动SOCKS路径选择，修复旧直连账号切代理及登录失败后换路由恢复的问题，并更准确描述运行模式。|0.5.5 → 0.5.5|
|[APIS-Patch-0.5.5.zip](releases/archive/APIS-Patch-0.5.5.zip)|Preserve Douyin login storage beyond cookies|针对抖音重开后登录状态保存不足，稳定登录后同时保存Cookie和localStorage；本机Profile保留IndexedDB，不声明跨机迁移IndexedDB。|0.5.4 → 0.5.5|
|[APIS-Patch-0.5.6-queen-window-r4.zip](releases/archive/APIS-Patch-0.5.6-queen-window-r4.zip)|Keep Queen review outside account capacity|将Queen审视入口放进独立Electron窗口，不占账号环境槽位；替代外部浏览器入口r1。HIVE入口与APIS本机能力分开验收，保留历史主机名默认逻辑。|0.5.6 → 0.5.6|
|[APIS-Patch-0.5.6-resources-r3.zip](releases/archive/APIS-Patch-0.5.6-resources-r3.zip)|Bound resource use and safely reclaim idle environments|针对多环境内存压力和关闭后资源管理问题，限制环境/API并发并设置内存预留；仅回收满足条件的空闲后台环境，保护任务、未知请求及在途上传。r3替代r1/r2；未实现每20任务强制重开。|0.5.5 → 0.5.6|
|[APIS-Patch-0.5.0-r3.zip](releases/archive/APIS-Patch-0.5.0-r3.zip)|Introduce enforceable API authority and signed updates|解决自动化调用身份、任务授权和执行边界不足的问题；加入独立凭据、权限校验、签名更新与网络/文件访问边界。该包不是从0.4.3直接升级的包。|0.4.13, 0.4.14 → 0.5.0|

## Gaps and installation rules / 缺口与安装规则

- 0.4.5 accepts 0.4.3/0.4.4; 0.4.6 accepts 0.4.5. The uploaded 0.5.0 patch accepts only 0.4.13/0.4.14. Intermediate 0.4.x artifacts were not located in this review. Do not bridge this gap by overwriting files.
- The original 0.4.3→0.5.5 cumulative package was located but contains private deployment notes; it is not uploaded in this batch. Do not treat the incremental files as its substitute.
- The 0.5.6 resource r3 package replaces r1/r2, and Queen window r4 replaces the external-entry candidate. Superseded candidates are listed without download links.
- The located 0.5.7 recovery package requires an exact existing 0.5.7 installation; it is not an upgrade from 0.5.6 and contains private historical recovery scope. Its binary is withheld. A general 0.5.6→0.5.7 package has not been established here.
- Match both the version and every manifest before-hash, preserve account/session/task data, stage while busy, and use the official updater. Do not disable signature checks or delete request ledgers to force installation.
- The historical data-saver choices in these packages are version history. They do not override current operational requirements to use full browsers.

中文：版本号相同不代表文件基线相同；升级前必须匹配原文件哈希。0.4.6到0.4.13/0.4.14之间的材料缺口、累计包待审查以及通用0.5.7升级包未确立均已保留，不编造升级路径。已被替代的候选包不作为当前安装建议。忙碌时只暂存，保留账号、Cookie、代理与原任务回执。
