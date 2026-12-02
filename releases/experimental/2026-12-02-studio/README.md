# APIS 0.5.7 — Studio and Peila opening / 工作台与佩拉开场

**Experimental UI snapshot · 2026-12-02. Performance regression reported; not a general installer or a stability recommendation.**

**Follow-up:** [Studio performance r1](PERFORMANCE.md) removes redundant native layout operations and defers bezel creation. It is installed locally; perceived smoothness remains pending confirmation.

**后续修正：** [工作台性能 r1](PERFORMANCE.md) 已消除重复原生布局操作并延迟创建门板，本机已安装，实际流畅度仍待确认。

## English

This update explores a more expressive desktop interface for agent-driven work. A collapsible tool workspace occupies approximately 33% of the available width, leaving the remaining area for the existing native Chromium webpage. It preserves the webpage's own zoom and restores its space when the tools collapse. Angular input plates, larger text and a black/crimson/ivory composition replace the earlier functional presentation. The webpage stays a native `WebContentsView`; it is not embedded in an iframe.

The native webpage bezel uses a separate transparent, shaped owned window. This is an actual window mask around a rectangular webpage; it does not change platform content. Existing owned or busy account views retain their original layout. A redundant standalone connection tool is removed from the workspace presentation; the existing account SOCKS5 configuration and automatic egress checks remain separate.

**Peila (佩拉)** is the original dragon-woman mascot used in the opening. The sequence reveals a silhouette and character artwork, then returns to the workspace after approximately 4.2 seconds. Click, Enter or Escape skips it. It plays once per application-window session; ordinary shell reloads do not replay it, and active/busy/owned account environments suppress automatic playback during a UI reload. The system's reduced-motion preference disables the movement and shortens the display. All artwork is local; no image download or platform action is needed. This is a CSS animation of an illustrated character, not a Live2D or skeletal animation system.

### Why two patches

| File | Purpose | Compatibility and application |
|---|---|---|
| [Studio Panel r3](APIS-Patch-0.5.7-Local-Studio-Panel-r3.zip) | Integrates 33/67 workspace geometry, native shaped bezel, larger typography and workspace IPC. | Exact reviewed 0.5.7 source hashes required. Initial main-process integration requires an idle restart. |
| [Dragon Opening v1](APIS-Patch-0.5.7-Dragon-Opening-v1.zip) | Adds Peila's opening and replay menu to that studio interface. | Requires the exact r3 output hashes. UI-only patch; an eligible running installation can reload its shell without replacing its main process. |

Both retain core version **0.5.7** and have distinct patch/component identifiers. Install r3 before opening v1 only when every official preflight check accepts the installation. Matching `0.5.7` alone is insufficient. These packages do not bridge the missing general 0.5.6 → 0.5.7 upgrade path. Uninstalled earlier r1/r2 studio candidates are not published as recommended updates.

Use the official updater, preserve its signature and before-hash checks, retain the backup, and leave accounts, cookies, proxies, task authorization and request ledgers in place. Stage while busy. Do not force an update by overwriting files or deleting task ownership. The main-process patch still contains the historical workstation-root and manager-hostname defaults; it is not a portable HIVE deployment configuration.

### Validation and known performance issue

- Studio: 23 isolated layout/native-view checks, 9 production ownership/busy/bounds guard checks and a real compiled frontend/backend smoke check against isolated empty account data.
- Opening: 10 interaction checks and 5 real compiled frontend/backend smoke checks; generated artwork and modal dismissal, keyboard skip, reduced motion, reload suppression and the existing workspace interface were checked.
- Both original signed packages passed payload hash/signature verification and official apply/repeat/rollback rehearsal. Local installation was verified by installed hashes and API availability. Account, proxy and task files matched their pre-install hashes during file application. No platform publish/login action was used for testing.
- **Maintainer feedback: page rendering feels less fluid than the previous interface on the tested computer.** The opening looks polished, but the cause of the slowdown is not established. No frame-time benchmark, hardware minimum, GPU diagnosis or fleet performance validation is claimed. This snapshot preserves that feedback rather than claiming it is fixed.

The original artwork, readable opening source and an isolated preview are in [ui/dragon-opening](../../../ui/dragon-opening). [Screenshot](../../../ui/dragon-opening/opening-1280x720.png) · [Animation preview](../../../ui/dragon-opening/APIS-dragon-opening.webm). The preview uses no real accounts or platform pages. The signed ZIPs contain the exact installed application-file payloads; the readable opening folder is an integration example, not the full desktop application or a buildable public distribution.

Future performance work should measure steady-state scrolling and interaction separately from the opening, then compare animation, shadows/filters and the native bezel individually. No such optimization is included in this snapshot. Please report Windows version, Electron/Chromium version, CPU/GPU/RAM, display scaling and whether the slowdown continues after the opening; remove account information and credentials from reports.

## 中文

**这是 2026-12-02 的实验界面快照，已有流畅度下降反馈，不作为稳定版推荐，也不是通用安装器。**

本轮目的：把原来的功能列表整理为可收起的约 33% 工作台，右侧继续使用原生 Chromium 网页；加入异形门板、红黑纸白视觉、立体输入框和更大的字号。收起工具栏时恢复网页空间，保留网页缩放。网页不是 iframe；门板由独立透明异形子窗口绘制。账号被其他任务持有或正在忙碌时沿用原视图边界。独立连接工具从工作台展示中移除，原账号 SOCKS5 设置和自动出口检测仍保留。

龙娘名为**佩拉（Peila）**。开场约 4.2 秒，剪影切入、角色亮相后回到工作台；点击、Enter、Esc 都能跳过。每次应用窗口会话播放一次，普通界面重载不重播；已有活动、忙碌或被认领的账号时，界面重载不触发开场。适配系统减少动态效果偏好。素材在本地加载，不访问平台账号。这是立绘配合 CSS 的演出，不是 Live2D 或骨骼动画。

补丁分两步：先安装工作台 r3，再安装龙娘开场 v1。前者改动主进程布局和接口，首次需要空闲重启；后者是界面补丁，可在维护条件满足时独立重载。两者仍属于核心 0.5.7，以不同补丁及组件编号区分，必须匹配各文件原始哈希。不能只看版本号强装，也不能补齐尚未确立的通用 0.5.6 → 0.5.7 升级链。使用正式更新器并保留签名、原文件哈希检查和回滚副本，账号、Cookie、代理、授权、任务和未知提交账本不随补丁替换。主进程补丁保留历史工作站根目录和经理主机名默认逻辑，不是可直接跨机套用的 HIVE 配置。

**用户实际反馈：这台电脑页面渲染比旧界面卡，动画精致，但流畅度下降。** 具体根因尚未测量，不能仅归因于硬件或动画。本轮没有帧时间基准、最低配置或执行机性能验收，也没有声称已修复卡顿。后续应分别测量开场与日常滚动，再逐项比较阴影、滤镜、动画和原生门板的影响。

功能验收包括工作台的布局/原生视图、所有权与忙碌边界，以及开场跳过、清理、减少动态效果和不重复播放；通过真实编译前后端的空账号隔离联调。两包均核验签名与载荷哈希，并通过正式更新器安装、重复检测、回滚演练。本机落盘哈希和接口已验证，文件安装时受保护账号、代理、任务数据保持一致。没有用平台登录或发布作测试，未部署到 Worker。

欢迎社区反馈卡顿出现于开场期间还是结束以后，并附系统、内核版本、CPU/GPU/内存、显示缩放。请先去除账号资料和凭据。许可证仍沿用仓库当前“待选定”状态，公开不等于已经授予开源许可。
