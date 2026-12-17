"""One-host stdio entry and a durable worker decision shared with the release service."""
import asyncio
from datetime import datetime, timezone
import json
import os

from adapter import HASH, ID, valid
from jobs import RuntimeBackend

GUIDE, PROBE = "apis_worker_guide", "apis_worker_probe"
START, RESULT = "apis_douyin_collect", "apis_douyin_collect_result"
PUBLISH = "apis_douyin_publish"
ACCOUNT = "^" + ID.pattern + "$"
REQUEST = "^[0-9a-f]{32}$"


class Refused(ValueError):
    pass


def _require(ok, code):
    if not ok:
        raise Refused(code)


def _encode(data):
    return json.dumps(data, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')


def _now():
    return datetime.now(timezone.utc)


def _trusted(path):
    _require(path.resolve(strict=True) == path and path.is_file() and (path.stat().st_nlink == 1), 'unexpected_path')
    return path


def _write_once(file, value):
    with file.open('xb') as stream:
        stream.write(_encode(value))
        stream.flush()
        os.fsync(stream.fileno())


def _json(file):
    _require(_trusted(file).stat().st_size < 1024 * 1024, 'unexpected_file_size')
    return json.loads(file.read_bytes())


def _valid_now(item):
    at = _now()
    start, until, launch = (datetime.fromisoformat(item[k]) for k in ('valid_from', 'valid_until', 'launch_by'))
    _require(start <= at < launch <= until, 'outside_release_window')


def _claim(folder, key, decision):
    """One durable decision wins, including a revocation racing a launch."""
    try:
        _write_once(folder / 'publisher-decision.json', dict(order=key, decision=decision, at=_now().isoformat()))
        return True
    except FileExistsError:
        return False


def _decision(folder, key):
    if not (folder / 'publisher-decision.json').exists():
        return None
    state = _json(folder / 'publisher-decision.json')
    _require(state['order'] == key and state['decision'] in ('revoked', 'start'), 'decision_mismatch')
    return state['decision']


def decide(state, order, op, doc=None):
    _require(valid(order, HASH) and op in ("revoked", "start"), "wrong_order")
    folder = state / "decisions" / order
    _require(folder.resolve() == folder, "unsafe_directory")
    folder.mkdir(parents=True, exist_ok=True)
    if op == "start":
        _valid_now(dict(doc, launch_by=doc["valid_until"]))
    if _claim(folder, order, op):
        return True
    return op == "revoked" and _decision(folder, order) == "revoked"


def _tools(host):
    from mcp import types
    fields = {'worker': dict(type='string', enum=[host]), 'account': dict(type='string', pattern=ACCOUNT), 'request_id': dict(type='string', pattern=REQUEST)}
    for name, description, count in [(GUIDE, '查看本机编号、已登记设备及本机采集用法。', 0), (PROBE, '验证本机抖音 APIS 实例、版本和签名。', 1), (START, '直接采集本机指定抖音账号的内容管理原生报表。无需工单、计划或 ZIP。保留请求号供查询。', 3), (RESULT, '按原请求号查询采集回执。不会启动新采集。', 3)]:
        props = dict(list(fields.items())[:count])
        required = list(props)[:2] if name == START else list(props)
        yield types.Tool(name=name, description=description, inputSchema=dict(type='object', properties=props, required=required, additionalProperties=False), annotations=types.ToolAnnotations(readOnlyHint=name != START, destructiveHint=False, openWorldHint=name == START, idempotentHint=name != START))
    yield types.Tool(name=PUBLISH, description='按本机和账号核对已授权排期。用户明确要求发布时用 start，可正式提交。中断查 result，不重投。', inputSchema=dict(type='object', properties=dict(worker=fields['worker'], account=fields['account'], action=dict(type='string', enum=['check', 'start', 'result'], default='check'), publication_id=dict(type='string')), required=['worker', 'account'], additionalProperties=False), annotations=types.ToolAnnotations(readOnlyHint=False, destructiveHint=True, openWorldHint=True, idempotentHint=False))


def invoke(adapter, host, name, args):
    if name == GUIDE and not args:
        return dict(worker=host, scope="local_only", api=2)
    if not isinstance(args, dict) or args.get("worker") != host:
        return dict(ok=False, error="local_worker_required")
    if name == PROBE and set(args) == {"worker"}:
        return adapter.probe(host)
    account = args.get("account")
    if name == PUBLISH and not set(args) - {"worker", "account", "action", "publication_id"}:
        return adapter.publish(host, account, args.get("action", "check"), args.get("publication_id"))
    if name in (START, RESULT) and not set(args) - {"worker", "account", "request_id"}:
        return adapter.collect(host, account, args.get("request_id"), "start" if name == START else "result")
    return dict(ok=False, error="invalid_call")


def build_worker(adapter, host):
    """Use a locally verified hardware identity supplied by the installation."""
    from mcp.server.lowlevel import Server
    from mcp import types
    _require(host in adapter.workers and adapter.probe(host)["ok"], "unverified_local_instance")
    server = Server("APIS Local Worker")

    @server.list_tools()
    async def tools():
        return list(_tools(host))

    @server.call_tool()
    async def call(name, args):
        reply = await asyncio.to_thread(invoke, adapter, host, name, args)
        return types.CallToolResult(structuredContent=reply, isError=reply.get("ok") is False,
            content=[types.TextContent(type="text", text=json.dumps(reply, allow_nan=False))])
    return server


async def serve_worker(config, state_directory, driver):
    from adapter import Adapter
    from mcp.server.stdio import stdio_server
    adapter = Adapter.from_file(config, RuntimeBackend(state_directory, driver))
    server = build_worker(adapter, driver.local_worker())
    async with stdio_server() as (reader, writer):
        await server.run(reader, writer, server.create_initialization_options())
