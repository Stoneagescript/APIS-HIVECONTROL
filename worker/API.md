# APIS Worker · Agent v1 ↔ MCP

此表从随附的 [MCP 目录](resources/app/super-worker/agent-mcp/catalog.json.gz) 生成。Agent v1 [请求结构](resources/app/super-worker/agent-schema.json) 与 MCP 目录内的结构一致。使用者先通过标准输入输出调用 `apis_instance_guide`，检查实际实例和可用操作。授权、任务归属、版本和绑定在执行时重新检查。结果未知时调用 `apis_request_get` 核对原请求，保留原请求编号。

These mappings come from the packaged catalog. Start with `apis_instance_guide` over stdio. Visibility depends on the installed worker and its current authorization. The host rechecks permissions, ownership and binding before acting. Query the original request via `apis_request_get` for unknown outcomes.

| 本机回环接口 / Loopback endpoint | 用途 / Purpose |
| --- | --- |
| `GET /api/agent/mcp` | 实例与授权范围发现 / Instance and permission discovery |
| `POST /api/agent/command` | Agent v1 受控请求 / Authorized Agent v1 commands |
| `POST /v1/workpack/run` | 单独端口，预登记的工作包 / Separately configured port for registered workpacks |

## 62 项 Agent 操作 / 62 Agent operations

| 操作 / Operation | 工具 / Tool | 输入模式 / Input mode |
| --- | --- | --- |
| `account.close` | `apis_account_close` | `direct` |
| `account.create` | `apis_account_create` | `either` |
| `account.discard_empty` | `apis_account_discard_empty` | `direct` |
| `account.import` | `apis_account_import` | `sealed` |
| `account.inspect` | `apis_account_inspect` | `direct` |
| `account.open` | `apis_account_open` | `direct` |
| `account.pause` | `apis_account_pause` | `direct` |
| `account.recover_legacy_renderer` | `apis_account_recover_legacy_renderer` | `direct` |
| `account.recover_renderer` | `apis_account_recover_renderer` | `direct` |
| `account.release` | `apis_account_release` | `direct` |
| `account.resume` | `apis_account_resume` | `direct` |
| `account.review_legacy_renderer` | `apis_account_review_legacy_renderer` | `direct` |
| `account.review_renderer` | `apis_account_review_renderer` | `direct` |
| `account.update` | `apis_account_update` | `either` |
| `authorization.inspect` | `apis_authorization_inspect` | `direct` |
| `capabilities` | `apis_capabilities` | `direct` |
| `cookies.export` | `apis_cookies_export` | `sealed` |
| `cookies.import` | `apis_cookies_import` | `sealed` |
| `cookies.preview` | `apis_cookies_preview` | `sealed` |
| `download.capture` | `apis_download_capture` | `direct` |
| `download.wait` | `apis_download_wait` | `direct` |
| `login.status` | `apis_login_status` | `direct` |
| `network.start` | `apis_network_start` | `direct` |
| `network.status` | `apis_network_status` | `direct` |
| `network.stop` | `apis_network_stop` | `direct` |
| `node.check` | `apis_node_check` | `direct` |
| `node.create` | `apis_node_create` | `sealed` |
| `node.list` | `apis_node_list` | `direct` |
| `node.monitor` | `apis_node_monitor` | `direct` |
| `node.preview` | `apis_node_preview` | `sealed` |
| `node.update` | `apis_node_update` | `either` |
| `page.click` | `apis_page_click` | `direct` |
| `page.fill` | `apis_page_fill` | `direct` |
| `page.find` | `apis_page_find` | `direct` |
| `page.history` | `apis_page_history` | `direct` |
| `page.navigate` | `apis_page_navigate` | `direct` |
| `page.press` | `apis_page_press` | `direct` |
| `page.read` | `apis_page_read` | `direct` |
| `page.screenshot` | `apis_page_screenshot` | `direct` |
| `page.scroll` | `apis_page_scroll` | `direct` |
| `page.wait_for` | `apis_page_wait_for` | `direct` |
| `page.zoom` | `apis_page_zoom` | `direct` |
| `privacy.status` | `apis_privacy_status` | `direct` |
| `publish.status` | `apis_publish_status` | `direct` |
| `publish.submit_once` | `apis_publish_submit_once` | `direct` |
| `publish.upload` | `apis_publish_upload` | `direct` |
| `recording.capture` | `apis_recording_capture` | `direct` |
| `recording.start` | `apis_recording_start` | `direct` |
| `recording.status` | `apis_recording_status` | `direct` |
| `recording.stop` | `apis_recording_stop` | `direct` |
| `request.cancel` | `apis_request_cancel` | `direct` |
| `request.get` | `apis_request_get` | `direct` |
| `resources.set` | `apis_resources_set` | `direct` |
| `resources.status` | `apis_resources_status` | `direct` |
| `security.status` | `apis_security_status` | `direct` |
| `status` | `apis_status` | `direct` |
| `tab.close` | `apis_tab_close` | `direct` |
| `tab.list` | `apis_tab_list` | `direct` |
| `tab.move` | `apis_tab_move` | `direct` |
| `tab.mute` | `apis_tab_mute` | `direct` |
| `tab.open` | `apis_tab_open` | `direct` |
| `tab.select` | `apis_tab_select` | `direct` |

## 工作包 / Workpacks

| 工具 / Tool | 工作包 / Workpack |
| --- | --- |
| `apis_workpack_page_diagnose` | `page-diagnose` |
| `apis_workpack_work_collection` | `work-collection` |
| `apis_workpack_topic_fill` | `topic-fill` |

工作包入口使用独立的签名站点配置、授权范围和任务登记。工具名不授予执行权限。

The workpack endpoint uses separate signed site settings, authorization and task registration. A tool name confers no authority.
