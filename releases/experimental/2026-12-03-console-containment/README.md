# Console containment fix / 控制台不遮挡左侧工具栏

2026-12-03 · APIS 0.5.7 experimental UI-only patch, exact gold-console r1 baseline.

The previous console had a fixed maximum width that could extend across the left tool workspace in smaller windows. Its global height reservation also shortened both work areas. This patch measures the right browser pane, constrains expanded and collapsed console bounds to that pane, and reserves vertical space only inside the right browser area. Left tool dimensions and click targets remain unchanged. The dark background alpha is 0.76 in both expanded and collapsed states; gold text remains fully readable. No continuous blur or backend change is introduced.

Twelve compiled frontend/backend smoke checks passed using empty isolated account data, including explicit containment, unchanged left-tool dimensions, hit testing on a left action button, right webpage height reservation and translucent background checks at 1600×900, 1280×720 and 1100×640. Expanded frontend screenshot reviewed. No live platform account or publishing operation was used. Real native platform webpage rendering remains separate from this empty-account frontend validation.

The signed package passed official apply/repeat/rollback rehearsal and was installed locally through the UI refresh path. All four installed file hashes were verified; the main PID remained unchanged, and protected account/proxy/task file hashes matched during installation. The existing shaped window, frame fix, direct action toolbar, keyboard skip and Peila opening are retained. Match all before-hashes, use the official updater, preserve rollback backups and stage while busy. No Worker deployment or general installer is included.

## 中文

修正用户反馈的左侧遮挡：此前控制台的固定最大宽度在较窄窗口中会侵入左侧；展开时还会缩短整个工作区。这次按右侧网页区域实测边界限宽，展开/收起都不跨入左侧，只在右侧预留控制台高度。左侧工具栏尺寸和点击区域保持不变。两种状态均使用透明度为 0.76 的暗色背景，烫金文字保持清晰，不增加持续模糊滤镜。

十二项真实编译前后端空账号联调通过，包含三种窗口尺寸下的边界、左侧尺寸保持、左侧按钮命中、右侧网页空间及背景透明度检查，已审视展开截图。没有用真实平台登录或发布作测试，空账号界面检查不代替实站网页验收。

本机已走正式 UI 热重载安装，无需重启；四个落盘哈希、原主进程 PID 不变及账号/代理/任务文件哈希已核验。保留异形窗口、白边修正、原功能入口与佩拉开场。补丁要求匹配前一版暗金控制台的精确文件基线，保留签名和回滚检查；未向 Worker 部署，不是通用安装器。
