# 设备 MCP 扩展源码
Windows 工作站的 stdio 入口为 portable_mcp.py。需要已有的本地工作流环境、Python MCP SDK、agent_bridge、worker_client（工具定义、探测、工作流调用）、worker_publish（归档根）以及站点提供的 SDK、绑定和校验索引。此扩展无法独立部署。站点模块导入本地发布逻辑时使用 local_publish。不要套用其他设备的身份。
由受信任的安装环境设置 APIS_RUNTIME（主程序绝对目录）、APIS_DATA_HOME（业务数据根）。素材接口使用 APIS_LIBRARY_HOST、APIS_LIBRARY_PORT、APIS_LIBRARY_ROOT（正斜线，无末尾分隔符）、APIS_LIBRARY_ID。压缩使用 APIS_FFMPEG 和 APIS_FFMPEG_SHA256。子进程需继承这些设置。
连接后调用 tools/list 和 apis_worker_guide({})。从本机 accounts 取账号，对 apis_douyin_publish 传入 worker、account、action=check。ready_for_input 仅说明预检通过。跨版本先查 apis_renderer_status，原窗恢复与全量复开分别判断。
