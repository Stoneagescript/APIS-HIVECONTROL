"""Single stdio endpoint for APIS alpha.26 and the five local worker workflows."""
import asyncio
from dataclasses import dataclass, field
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

from mcp.server.stdio import stdio_server

from adapter import Adapter
from jobs import RuntimeBackend
import worker_client

COUNT = 62
VERSION = "0.9.0-alpha.26"


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def _fingerprint(path):
    require(path.is_absolute() and path.resolve(strict=True) == path and path.is_file()
            and path.stat().st_nlink == 1, "unexpected_file")
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


@dataclass(frozen=True, repr=False)
class Installation:
    """Only the trusted host supplies these references from authenticated installation records."""
    runtime: Path
    identity: Path
    port: int
    entry_digest: str = field(repr=False)
    catalog_digest: str = field(repr=False)
    identity_digest: str = field(repr=False)

    def connect(self, module):
        """Accept the original, already authenticated module. No caller-specified imports."""
        root, entry = self.runtime, Path(module.__file__)
        require(root.is_absolute() and root.resolve(strict=True) == root and root.is_dir()
                and module.RUNTIME == root and module.HERE == entry.parent and entry.is_relative_to(root)
                and entry.name == "serve.py", "wrong_installation")
        data = root / "data"
        require(data.resolve(strict=True) == data and data.is_dir()
                and type(self.port) is int and 1024 <= self.port <= 65535, "wrong_instance")
        require(_fingerprint(entry) == self.entry_digest
                and _fingerprint(entry.with_name("catalog.json.gz")) == self.catalog_digest,
                "installation_changed")
        require(_fingerprint(self.identity) == self.identity_digest, "identity_changed")
        bridge = module.Bridge(data, self.port, self.identity)
        require(bridge.version == VERSION and bridge.digest == self.catalog_digest
                and bridge.credential_digest == self.identity_digest and bridge.root == data
                and bridge.port == self.port, "wrong_bridge")
        return bridge


def _verified(bridge, host):
    scope = bridge.discovery()
    return (scope.get("ok") is True and scope.get("worker") == host
            and scope.get("port") == bridge.port and scope.get("candidate") == VERSION
            and scope.get("catalog_sha256") == bridge.digest and scope.get("advertised") == COUNT)


def build(bridge, host, adapter):
    """Bind directly to an already verified Bridge. Production callers should use serve_combined."""
    require(bridge.version == VERSION and _verified(bridge, host)
            and host in adapter.workers and adapter.probe(host)["ok"], "unverified_local_instance")

    def invoke(name, args):
        if not _verified(bridge, host):
            return dict(ok=False, state="blocked", error="instance_changed")
        response = worker_client.invoke(adapter, host, name, args)
        if name == worker_client.GUIDE:
            response.setdefault("ok", True)
        return response

    return _combine(bridge, host, SimpleNamespace(_tools=worker_client._tools, invoke=invoke))


def _combine(bridge, host, workflows):
    from mcp import types
    from mcp.server.lowlevel import Server
    require(len(bridge.by_name) == len(bridge.by_op) == COUNT, 'unexpected_catalog_size')
    additional = {t.name: t for t in workflows._tools(host)}
    require(set(additional) == {'apis_worker_guide', 'apis_worker_probe', 'apis_douyin_collect', 'apis_douyin_collect_result', 'apis_douyin_publish'} and (not additional.keys() & bridge.by_name.keys()), 'invalid_workflow_catalog')
    server = Server('APIS Native Worker', version=bridge.version, instructions='Use apis_capabilities and apis_security_status first. Registered operations are not permission grants. The installed bridge checks caller privileges, task grants, ownership and binding revision. Open Douyin with args.data_saver=false. Prefer apis_douyin_collect and apis_douyin_publish on this connector for authorized workflows. Query the original request after interruption.')

    @server.list_tools()
    async def tools():
        scope = await bridge.work(bridge.discovery)
        eligible = set(scope.get('eligible', [])) if scope.get('ok') and scope.get('worker') == host else set()
        items = list(additional.values())
        for op, item in bridge.by_op.items():
            require(bridge.by_name[item['name']] == op, 'name_mismatch')
            description = item['description']
            if op not in eligible:
                description = '[当前身份未授权] ' + description
            elif item.get('grants'):
                description = '[需要对应任务授权] ' + description
            items.append(types.Tool(name=item['name'], description=description, inputSchema=item['inputSchema'], annotations=item['annotations']))
        return items

    @server.call_tool()
    async def call(name, arguments):
        if name in additional:
            result = await asyncio.to_thread(workflows.invoke, name, arguments)
            if name == 'apis_worker_guide' and result.get('ok'):
                result.update(registered=COUNT + len(additional), native=COUNT, workflows=len(additional))
        elif name == 'apis_account_open' and (not isinstance(arguments, dict) or not isinstance(arguments.get('args'), dict) or arguments['args'].get('data_saver') is not False):
            result = dict(status='rejected', code='explicit_full_browser_required', dispatched=False)
        else:
            result = await bridge.work(bridge.invoke, name, arguments)
        return types.CallToolResult(content=[types.TextContent(type='text', text=json.dumps(result, ensure_ascii=False, allow_nan=False))], structuredContent=result, isError=result.get('ok') is False or result.get('state') in ('blocked', 'unknown') or result.get('status') in ('rejected', 'unknown', 'incomplete', 'failed', 'denied'))
    return server


async def serve_combined(config, state_directory, driver, installation, module):
    """Run exactly one server. Read private inputs from the installer, never from an MCP tool."""
    bridge = installation.connect(module)
    adapter = Adapter.from_file(config, RuntimeBackend(state_directory, driver))
    server = build(bridge, driver.local_worker(), adapter)
    async with stdio_server() as (reader, writer):
        await server.run(reader, writer, server.create_initialization_options())
