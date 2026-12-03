# Studio bootstrap after UI maintenance / 热更新后新版界面恢复

2026-12-03 · APIS 0.5.7 · UI-only exact-baseline patch following console containment r1.

## English

**Problem:** The UI patch files were installed correctly, but a hot refresh could leave the application showing its old base interface. During the official update lease, the backend temporarily rejects studio initialization commands. `APISStudioReady` previously attempted `studio.status` once; the maintenance rejection sent it into its failure handler before the lease cleared. Earlier smoke tests reloaded the shell without the official maintenance gate, so they missed this regression. Installed file hashes alone did not prove that the intended UI was active.

**Fix:** Retry only the explicit “正在应用补丁” rejection for at most approximately five seconds. Once the existing maintenance gate clears, initialize the existing studio normally. All other errors still fail immediately. No backend gate, permissions or task checks are relaxed. No CSS files change: the black/red presentation, shaped window, direct toolbar, right-pane-only translucent gold console and Peila opening remain in place.

Validation uses the actual `service.updateControl` prepare/reload path, verifies the maintenance gate enters and leaves its protected state, awaits full studio initialization, and checks the styled board, original seven toolbar controls and contained gold console after **two consecutive official maintenance reloads**. This extends the twelve existing compiled frontend/backend checks with two actual maintenance-path regressions. Test data is empty and isolated; no platform login or publish action is used. The unfixed source reproduced the failure at the first official maintenance reload; the corrected source passed both rounds. On the live machine the initial UI-refresh installation was rejected with HTTP 400 and the updater restored the original files. That transaction was retained. The same fix was repackaged with a new r2 patch ID, installed after a normal idle shutdown, and reopened from the original installation. API availability, all three installed hashes, protected account/proxy/task hashes and an actual APIS window-surface capture verified the restored interface. The separate live refresh rejection was not independently diagnosed.

The signed UI patch uses exact before-hashes and the official apply/repeat/rollback path. Keep signature checks, backups, account/session/proxy data, ownership and unknown submission ledgers. It is not a general 0.5.7 installer and does not deploy to Workers. The source fragment is in [bootstrap.js](bootstrap.js).

## 中文

**原因：不是样式文件回滚，而是界面初始化被维护锁拦截。** 正式 UI 热更新持锁期间会暂时拒绝 `studio.status`。此前只请求一次，被拒绝后就停止加载新版工作台，最终露出旧版基础界面。之前的隔离测试没有经过正式维护锁，所以漏掉了这个回归；文件哈希一致并不能证明新版界面已经显示。

**修正：** 只针对明确的“正在应用补丁”提示，最多等待约五秒后继续初始化；其他错误立即失败。不修改维护锁、权限或任务保护，不改 CSS。保留黑红样式、异形窗口、原工具入口、右侧限定的半透明暗金控制台及佩拉开场。

补充真实 `service.updateControl` 的 prepare/reload 验收，两次连续持锁重载后均检查新版工作台、七个原工具入口和右侧控制台已恢复。共十四项真实编译前后端检查，使用隔离空账号数据，不做平台登录或发布。旧代码在正式持锁重载中复现失败，修正版连续两轮通过。本机首次 UI 热重载安装收到 HTTP 400 后，更新器自动还原文件，原事务已保留；同一修复以新 r2 补丁编号在正常空闲退出后安装，并沿原安装重开，接口、三个文件哈希、受保护数据及实际 APIS 窗口图像均已核验。额外的本机热重载拒绝原因未单独确诊。补丁继续走正式签名、精确基线、安装/重复检测/回滚路径；保留账号、Cookie、代理、任务及未知提交证据，不是通用安装器，未向 Worker 部署。
