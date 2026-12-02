# Studio performance r1 / 工作台性能修正 r1

2026-12-02 · APIS core 0.5.7 · Requires exact Studio r3 + Peila opening v1 baseline.

## English

The maintainer reported less fluid page rendering after the experimental redesign. This patch removes identified redundant native-window operations without removing the artwork, opening, angled controls or 33/67 layout:

- Create the transparent native bezel only when an eligible webpage needs it.
- Cache shape and screen bounds. Rebuild the shape only when dimensions change; reposition on actual window movement.
- Keep the bezel visible across unchanged layout requests, instead of hiding and showing it each time. Preserve hide, minimize, restore, toggle and task-ownership behavior.
- Avoid assigning unchanged native webpage bounds/visibility; coalesce resize observer callbacks and suppress duplicate layout IPC. Invalid transient viewport geometry is ignored and failed deliveries remain retryable.

**Evidence:** 1,000 identical layout requests against actual source with instrumented native stand-ins previously issued 1,000 shape updates, 1,000 bounds updates, 1,000 shows and 1,000 hides. The revised source issues one shape update, one bounds update, one show and no hide. Shape rectangles match the original exactly. This is an operation-count test, not measured FPS, a live-page benchmark or proof that every reported lag is resolved.

Validation passed: 9 layout/cache/native lifecycle checks, 5 viewport scheduling checks, 9 ownership/busy/bounds guard checks, 23 isolated native-view/frontend checks and 5 real compiled frontend/backend smoke checks using empty isolated account data. Desktop composite screenshot capture failed with an invalid Windows handle in this session; the native-view checks were rerun with capture explicitly skipped. No composited visual verification is claimed for this patch. No platform login or publish actions were used.

Installed locally through the signed official update path. Exact installed file hashes and API availability were verified, and protected account/proxy/task files matched during file application. A single idle before/after sample changed APIS.exe process count from 5 to 4 and total private bytes from 474,763,264 to 370,569,216. This is not a controlled memory benchmark or a sustained-load performance claim.

The old listener/main process exited normally before installation. The process-release helper also found three pre-existing Python processes under the install root that were not attributable to the old APIS process tree; they were preserved. Its full-release flag was false. The installation wrapper initially checked only its exit code; this reporting/check gap was corrected to require the flag for future maintenance. No unknown process was terminated. This caveat does not change the signed payload contents.

[Signed performance patch](APIS-Patch-0.5.7-Studio-Performance-r1.zip) · [Readable mask implementation](native-mask-performance-r1.cjs) · [Checksums](SHA256SUMS.txt). The official updater must accept every original-file hash and an idle restart; keep its backup and signature checks. This remains an experimental 0.5.7 component patch, not a general installer. The maintainer's perceived scrolling smoothness still needs confirmation; the original performance report is not marked fully resolved.

## 中文

用户反馈新版页面不如旧版流畅。本补丁保留现有样式与佩拉开场，先消除能够复现的重复操作：门板按需创建；形状、位置、可见性按变化更新；原生网页不重复设置相同边界；合并窗口尺寸通知、抑制重复布局 IPC，并忽略隐藏/过渡期间的无效尺寸。

相同布局请求 1,000 次的源码计数对照中，门板形状重设由 1,000 次降为 1 次，避免反复隐藏/显示；原生形状矩形与原版一致。**这是调用计数，不是 FPS 或真实平台性能基准，也不能证明所有卡顿都已解决。**

布局缓存、生命周期、任务占用边界、尺寸通知、23 项隔离原生网页测试及真实编译前后端空账号联调已通过。当前会话桌面合成截图采集报无效句柄，后续原生视图检查明确跳过截图，不冒充画面验收。没有为测试登录或发布平台内容。

本机已安装并核验四个文件哈希与接口，文件安装期间账号、代理、任务数据哈希一致。单次空闲观测 APIS.exe 从 5 个变为 4 个，总私有内存约减少 99 MiB；不是稳定压力测试结论。退出时旧主进程和端口已释放，另有三条早先的独立 Python 进程未能归属，已保留，因此不宣称“所有安装目录进程完全释放”。维护脚本最初只检查辅助脚本退出码，已补充校验其完整释放标记，供后续维护使用。

仍须匹配工作台 r3 + 开场 v1 的精确文件基线，走正式签名更新和空闲重启，保留回滚副本。此轮属于定向优化，实际滚动流畅度待用户体验确认。
