# Contextual actions / 分散到对应页面的功能入口

2026-12-03 · Experimental UI-only APIS 0.5.7 patch following bootstrap recovery r2.

Remove the seven-button block below the CREATE artwork and reclaim its dedicated grid row. Move the **original nodes and handlers** into the relevant lower tool sections:

|Section|Original actions|
|---|---|
|Import / 导入|Import login credentials|
|Accounts / 账号|Account directory|
|Environment / 环境|Environment management, Facebook mode|
|Extensions / 扩展|Queen console, application options, Peila opening replay|

The creation pane no longer reserves space for those unrelated actions. All seven IDs remain unique and available in their relevant sections. Existing black/red styling, shaped window, frame fix, initialization recovery and right-pane-only translucent gold console remain intact.

Fifteen compiled frontend/backend checks passed using isolated empty account data: original action presence and correct grouping, reclaimed row, three-size console containment and left hit testing, and two consecutive official maintenance reloads retaining the complete styled UI. The creation screenshot was reviewed. Platform login/publishing and other action side effects were not invoked for testing.

Use the signed exact-baseline UI patch with the official updater; preserve signature/before-hash checks, rollback backups, account sessions, proxies and original task/unknown-submission ledgers. This is not a general installer or Worker rollout.

## 中文

拆除 CREATE 标题图下面整块七按钮区，不再单独占一行。原控件连同处理函数移入下方对应页面：导入凭据归“导入”，账号库归“账号”，环境管理/Facebook 模式归“环境”，Queen/应用选项/佩拉开场重播归“扩展”。创作页直接接在标题图下面，腾出的高度用于正文和素材。入口不复制、不丢失，保留现有黑红样式、异形窗口、白边修正、初始化恢复和右侧暗金控制台。

十五项真实编译前后端空账号检查通过，包括七个原入口唯一且归类正确、空行回收、三种尺寸下右侧控制台不遮挡左侧，以及两轮正式维护锁热重载后新版界面仍完整。已审视创作页截图。没有为测试调用平台登录/发布或其他有副作用的入口。补丁继续要求精确文件基线，走正式签名和回滚路径，保留账号、Cookie、代理、任务与未知提交记录；不是通用安装器，未部署到 Worker。
