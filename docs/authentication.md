# 认证与请求流程

## 组件

本次来源安装中，security-admin.cjs 是可信本地管理员入口；security-store.cjs 保存调用方策略并核验权限；agent-api.cjs 处理受控请求；agent_bridge.py 是公开的 Python 客户端。前三项完整服务源码尚未纳入首批，以下服务端描述依据本次本地源码核对，不是远程运行验收。

## 请求路径

```mermaid
sequenceDiagram
  participant C as Python 客户端
  participant D as Windows DPAPI
  participant A as 本机 APIS
  participant P as 凭据和任务策略
  C->>D: 解密当前用户的凭据文件
  D-->>C: 内存中的 Bearer 令牌
  C->>A: POST /api/agent/command
  A->>P: 认证、有效期、撤销、操作和账号范围
  A->>P: 需要时校验任务 grant 与账号控制权
  A-->>C: 原 request_id 对应的结果
```

客户端连接 http://127.0.0.1:8791，使用 Authorization: Bearer 请求头并绕过系统代理。它不提供跨机 HTTP 控制入口。除 capabilities、status、request.get 外，调用者必须提供 request_id；原请求结果未知时应查询该 ID，不能为重试生成新 ID。

## 令牌与凭据

本地签发实现生成包含随机 UUID 和 32 字节随机数的令牌，策略文件保存 SHA256 摘要；调用方的凭据文件由当前 Windows 用户 DPAPI 保护。客户端需要在内存中解密以构造请求头，因此日志和异常不应输出请求头。

调用凭据限定 operations、accounts 和 expiresAt；签发有效期最多 30 天。服务端检查撤销和到期。任务 grant 进一步绑定 principal、task、账号、操作、有效期及需要时的 publication_id，不能以 task_id 字符串代替身份。

客户端没有刷新令牌协议；到期后需由可信管理员重新签发，并安全更新调用方凭据引用。撤销不撤回已经发出的平台请求。

DPAPI 当前用户保护不能防御已控制该 Windows 用户的进程。凭据、账号 Cookie 与平台登录态属于不同层：获得 APIS 调用权限不代表获得所有账号或发布授权。

## Cookie 与提交边界

默认 Cookie 导出使用加密格式；明文导出还需 cookies.export.plaintext 显式权限，通配操作权限不自动包含它。发布控制还需要真实任务授权与原 publication_id；上传受理、提交尝试、平台审核和公开状态分别记录。

完整服务源码中的历史专用恢复逻辑仍待去除私有业务标识并复核；首批不会通过删减鉴权逻辑来凑出可运行服务。
