# Shaped application window and direct toolbar / 异形应用窗口与直接工具栏

2026-12-03 · Experimental component patch for exact reviewed APIS 0.5.7 + studio performance r1 baseline.

The application window itself now has asymmetric cut corners: a larger lower-left cut, a smaller lower-right cut, and light top corner cuts. Native `setShape` controls both drawing and mouse interaction; this is not a CSS-only transparent rectangle. The central work area, window controls, drag region and the straight resize edges are retained. Maximized/fullscreen modes use the full rectangular region and restore the cut shape when returning to a normal window. Shape updates are cached by size and window mode; idle state does not continuously rebuild the region. See [Electron's native window shape contract](https://www.electronjs.org/docs/latest/api/base-window#winsetshaperects-windows-linux-experimental).

The redundant “功能菜单” disclosure is removed. Its original controls move directly into an application toolbar in the left workspace, including quick login/import, account directory, environment, Facebook mode, Queen, native application options and Peila opening replay. Existing handlers and account state remain intact. The 33/67 workspace, webpage bezel and prior performance caching are retained.

Four geometry/cache/maximize/resize checks and six real compiled frontend/backend smoke checks passed against isolated empty account data. The production native shape installation ran in that smoke test; actual desktop corner click-through and manual resize behavior have not been independently exercised in a live platform workflow. No platform login or publishing was used. Installed locally at idle, with five installed file hashes and API availability verified; protected account/proxy/task hashes matched during file application. Independent CloudFleet/HIVE Python services were positively classified and preserved during the normal original-APIS shutdown. No Worker rollout.

Use the signed official updater and require all before-hashes to match. This main-process change requires an idle restart and retains core version 0.5.7. Keep rollback backups and task/session data. It is not a standalone installer or a universal 0.5.7 upgrade. No new FPS or performance guarantee is claimed.

## 中文

本轮将整个软件窗口改成不对称折角牌：左下切角更明显，右下较轻，顶部轻切角；网页、拖动区、直线缩放边和关闭按钮保持可用区域。最大化/全屏恢复完整矩形，还原普通窗口后恢复折角。采用系统原生区域裁切，同时限定绘制和鼠标区域；轮廓只随尺寸或窗口模式变化更新。

移除“功能菜单”折叠按钮，把原来的入口直接放入左侧应用工具栏，包含佩拉开场重播。保留原控件和事件处理、约 33% 工作台以及上一轮性能缓存。

几何、缓存、最大化/还原、缩放边界和真实编译前后端隔离联调已通过。本机通过正式签名补丁空闲重启安装，五个文件哈希及接口已核验，文件安装期间账号、代理、任务数据保持一致。原 APIS 正常退出，独立 CloudFleet/HIVE 服务已分类并保留。实际桌面边角穿透点击与手动缩放仍待用户体验确认，不冒充平台实站验收，不承诺帧率提升。

补丁须匹配工作台性能 r1 之后的精确文件基线，需要空闲重启，核心版本仍为 0.5.7。不是通用安装包，保留签名校验与回滚副本。未向执行机部署。
