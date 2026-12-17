"""Real SDK handshake and real public schemas, with simulated APIS and platform transports."""
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from mcp.shared.memory import create_connected_server_and_client_session as connect

from adapter import Adapter
from combined import Installation, VERSION, _fingerprint, build
from jobs import RuntimeBackend
from test_runtime import ACCOUNT, NODE, Driver


class Native:
    def __init__(self):
        self.by_op = json.loads((HERE / "catalog.public.json").read_bytes())
        self.by_name = {row["name"]: op for op, row in self.by_op.items()}
        self.version = VERSION
        self.host = NODE
        self.digest = "sample"
        self.port = 12000
        self.calls = []

    def discovery(self):
        return dict(ok=True, advertised=62, worker=self.host, eligible=["status"],
                    candidate=self.version, port=self.port, catalog_sha256=self.digest)

    async def work(self, fn, *args):
        return fn(*args)

    def invoke(self, name, params):
        self.calls.append(name)
        if self.by_name[name] != "status":
            return dict(status="rejected", code="operation_unavailable", dispatched=False)
        return dict(status="completed", request_id=params["request_id"], result={"ready": True})


class Combined(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.package = self.base / "package.bin"
        self.package.write_bytes(b"example")
        self.driver = Driver(self.package)
        self.db = RuntimeBackend(self.base / "runtime-state", self.driver)
        self.adapter = Adapter({NODE: dict(version="demo", accounts=[ACCOUNT])}, self.base, self.db)
        self.bridge = Native()

    def server(self):
        return build(self.bridge, NODE, self.adapter)

    async def test_all_schemas_and_labels(self):
        async with connect(self.server()) as session:
            tools = (await session.list_tools()).tools
            by_name = {item.name:item for item in tools}
            self.assertEqual(len(tools), 67)
            self.assertEqual(len(by_name), 67)
            self.assertEqual(set(by_name) - self.bridge.by_name.keys(), {
                "apis_worker_guide", "apis_worker_probe", "apis_douyin_collect",
                "apis_douyin_collect_result", "apis_douyin_publish"})
            for op, spec in self.bridge.by_op.items():
                exposed = by_name[spec["name"]]
                self.assertEqual(spec["inputSchema"], exposed.inputSchema)
                self.assertEqual(exposed.annotations.readOnlyHint, spec["annotations"]["readOnlyHint"])
                self.assertEqual(exposed.description.startswith("[当前身份未授权]"), op != "status")
            guide = (await session.call_tool("apis_worker_guide", {})).structuredContent
            self.assertEqual([guide[k] for k in ("native", "workflows", "registered")], [62, 5, 67])
            self.assertFalse(self.bridge.calls)

    async def test_read_and_native_scope_denial(self):
        async with connect(self.server()) as session:
            status = await session.call_tool("apis_status", {"request_id": "read"})
            self.assertFalse(status.isError)
            self.assertTrue(status.structuredContent["result"]["ready"])
            denied = await session.call_tool("apis_security_status", {"request_id": "denied"})
            self.assertTrue(denied.isError)
            self.assertFalse(denied.structuredContent["dispatched"])
            self.assertEqual(self.bridge.calls, ["apis_status", "apis_security_status"])
            self.assertFalse(self.driver.events)

    async def test_full_browser_guard(self):
        async with connect(self.server()) as session:
            args = dict(request_id="open", account_id=ACCOUNT, binding_revision=1,
                        epoch=1, task_id="demo", args=dict(data_saver=True))
            reply = await session.call_tool("apis_account_open", args)
            self.assertTrue(reply.isError)
            self.assertEqual(reply.structuredContent["code"], "explicit_full_browser_required")
            self.assertFalse(self.bridge.calls)
            args["args"]["data_saver"] = False
            reply = await session.call_tool("apis_account_open", args)
            self.assertTrue(reply.isError)
            self.assertEqual(self.bridge.calls, ["apis_account_open"])

    async def test_workflow_routing_and_replay(self):
        self.db.register(self.package, "job")
        target = dict(worker=NODE, account=ACCOUNT)
        async with connect(self.server()) as session:
            check = await session.call_tool("apis_douyin_publish", target)
            self.assertEqual(check.structuredContent["state"], "approved")
            self.assertFalse(self.driver.events)
            first = await session.call_tool("apis_douyin_publish", dict(target, action="start"))
            self.assertEqual(first.structuredContent["state"], "scheduled")
            await session.call_tool("apis_douyin_publish", dict(target, action="start"))
            self.assertEqual(self.driver.events, ["start"])
            export = await session.call_tool("apis_douyin_collect", target)
            self.assertEqual(export.structuredContent["state"], "finished")
            key = export.structuredContent["request_id"]
            receipt = await session.call_tool("apis_douyin_collect_result", dict(target, request_id=key))
            self.assertEqual(receipt.structuredContent["file_sha256"], export.structuredContent["file_sha256"])
            self.assertEqual(self.driver.events, ["start", "download.capture", "download.wait"])
            self.assertFalse(self.bridge.calls)

    async def test_mismatch_is_blocked(self):
        async with connect(self.server()) as session:
            self.bridge.host = "other"
            reply = await session.call_tool("apis_worker_probe", {"worker": NODE})
            self.assertTrue(reply.isError)
        with self.assertRaises(ValueError):
            self.server()
        self.bridge.host = NODE
        self.bridge.by_name.pop("apis_status")
        with self.assertRaises(ValueError):
            self.server()

    def test_installation_is_read_only_and_pinned(self):
        root = self.base / "install"
        (root / "data").mkdir(parents=True)
        entry, catalog, identity = root / "serve.py", root / "catalog.json.gz", self.base / "identity"
        for path in (entry, catalog, identity):
            path.write_bytes(path.name.encode())
        pins = Installation(root, identity, self.bridge.port, *map(_fingerprint, (entry, catalog, identity)))
        self.bridge.root = root / "data"
        self.bridge.digest = pins.catalog_digest
        self.bridge.credential_digest = pins.identity_digest
        module = SimpleNamespace(__file__=entry, RUNTIME=root, HERE=root, Bridge=Mock(return_value=self.bridge))
        self.assertIs(pins.connect(module), self.bridge)
        identity.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "identity_changed"):
            pins.connect(module)
        module.Bridge.assert_called_once()
