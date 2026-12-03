# Bottom-right gold console and frame fix / 右下角暗金控制台与白边修正

2026-12-03 · Experimental exact-baseline APIS 0.5.7 component patch following shaped-window r1.

## English

The top navigation/status strip and the promotional/resource heading no longer consume separate rows. The original navigation controls, address, Cookie controls, route/status text, capacity and engine information are gathered in a **bottom-right, default-collapsed console** with a translucent dark background and gold text. The “控制台” handle expands it; its collapse button or Escape from inside the console hides it. These are the original controls and event handlers, not substitute account operations. Its measured height reserves webpage space so a native WebContentsView does not cover the console. The remaining workspace category tabs scroll within their own area when space is short.

The previous screenshot exposed a pale rounded system frame outside the custom cut-corner content. This patch disables the OS thick frame and automatic rounded corners, uses a matching dark background, and supplies bounded custom resize handles along the four straight edges. Resize dimensions are calculated from the actual OS cursor in the trusted shell main process, with minimum/maximum bounds and an explicit gesture lifecycle. No HTTP agent operation or account permission is added. Maximize/restore and the existing shaped-window design remain available. Electron documents that disabling `thickFrame` also disables OS edge resizing, which is why replacement handles are included: [official options](https://www.electronjs.org/docs/latest/api/structures/base-window-options).

Validation: six resize guard/lifecycle checks and nine real compiled frontend/backend smoke checks using isolated empty account data. They cover original controls remaining present, the removed redundant menu, opening/reload behavior, bottom-right indicator relocation, default collapse and expansion, webpage height reservation, trusted custom resize commands, and the existing workspace interface. Isolated expanded/collapsed frontend screenshots were reviewed. No platform login or publish action was used; manual dragging under all Windows scaling factors is not claimed as validated.

The signed package uses the official before-hash, signature and rollback path and requires an idle restart. It is not a general 0.5.7 installer. Keep account/session/proxy/task data, task ownership and unknown-submission evidence. Previous UI/performance patches and Peila opening are retained. No new frame-rate guarantee or Worker deployment is included.

## 中文

按用户最终指定放在**右下角**：顶部导航/状态条、宣传标题和资源指标不再分散占据页面。原地址栏、Cookie、线路、操作状态、容量和内核信息收拢到半透明暗底、烫金文字的可展开控制台，默认收起，只留小入口。展开后按实际高度为原生网页留出空间；左侧分类标签在空间不足时独立滚动，不再挤到窗口外。

上一版截图可见，异形内容外还有一圈浅色系统圆角边框。本补丁移除原生厚边框和自动圆角，并补充四条直边的拖动缩放把手。尺寸由受信主进程读取实际鼠标位置计算，限定最小/最大值和手势开始/结束，不增加账号权限或 HTTP 智能体操作。保留最大化、还原、异形外轮廓、现有工具入口及佩拉开场。

六项缩放边界/生命周期检查和九项真实编译前后端空账号隔离联调通过，包含控制台默认隐藏、展开/收起、指标迁移及网页空间预留；已审视隔离界面截图。没有登录或发布平台内容作测试，未声称所有 DPI 下手动缩放均已验收。签名补丁必须匹配精确文件基线，走正式更新与回滚，需要空闲重启；账号、Cookie、代理、授权、任务与未知提交保留，不是通用安装器，未部署到 Worker。
