"""Offline backend tests only. No platform access or external processes."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from adapter import Adapter, Scope

NODE, ACCOUNT, ORDER = "demo-node", "demo-account", "a" * 64


class MockBackend:
    def __init__(self):
        self.scope = Scope(NODE, ACCOUNT, "publish", ORDER, "sample", ("post-a", "post-b"), True)
        self.calls = []
        self.proof = dict(worker=NODE, signed=True, version="demo", ok=True)
        self.lose = False

    def probe(self, worker):
        return self.proof

    def collect(self, worker, account, request_id, action):
        self.calls.append(action)
        if self.lose:
            raise TimeoutError()
        return dict(worker=worker, account=account, request_id=request_id,
                    state="scheduled" if action == "start" else "finished", ok=True,
                    file_bytes=1024, file_sha256="d"*64, extra="hidden")

    def scopes(self, worker, kind, account, order, receipt):
        return [self.scope]

    def order(self, scope, mode):
        self.calls.append(mode)
        if self.lose:
            raise TimeoutError()
        return dict(worker=scope.worker, request_id=scope.request_id, order=scope.order,
                    state={"check":"approved", "start":"scheduled", "receipt":"finished"}[mode])


class Tests(unittest.TestCase):
    def setUp(self):
        self.state = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.backend = MockBackend()
        self.workers = {NODE: {"accounts": [ACCOUNT], "version": "demo"}}
        self.a = Adapter(self.workers, self.state, self.backend)

    def test_inert_without_a_backend(self):
        a = Adapter.from_file(HERE / "workers.example.json")
        self.assertFalse(a.guide()["connected"])
        self.assertFalse(a.collect(NODE, ACCOUNT)["ok"])
        self.assertFalse(a.publish(NODE, ACCOUNT, "start")["ok"])

    def test_collection_and_replay(self):
        start = self.a.collect(NODE, ACCOUNT)
        self.assertEqual(start["state"], "scheduled")
        self.assertEqual(len(start["request_id"]), 32)
        result = self.a.collect(NODE, ACCOUNT, start["request_id"])
        self.assertEqual(result["state"], "finished")
        self.assertNotIn("extra", result)
        self.assertEqual(self.backend.calls, ["start", "result"])

    def test_lost_collection_never_starts_twice(self):
        self.backend.lose = True
        unknown = self.a.collect(NODE, ACCOUNT)
        self.assertEqual(unknown["state"], "unknown")
        self.backend.lose = False
        self.a.collect(NODE, ACCOUNT, unknown["request_id"])
        self.assertEqual(self.backend.calls, ["start", "result"])

    def test_unverified_and_wrong_target(self):
        self.backend.proof["signed"] = False
        self.assertFalse(self.a.collect(NODE, ACCOUNT)["ok"])
        self.assertFalse(self.a.publish(NODE, ACCOUNT, "start")["ok"])
        self.assertFalse(self.a.order("elsewhere", "publish", ORDER, "start")["ok"])
        self.assertFalse(self.a.collect(NODE, ACCOUNT, "../work")["ok"])
        self.assertEqual(self.backend.calls, [])

    def test_narrow_scope_and_revocation(self):
        self.assertFalse(self.a.publish(NODE, ACCOUNT, "start", "post-a")["ok"])
        self.assertFalse(self.a.publish(NODE, ACCOUNT, "start", "unknown")["ok"])
        self.backend.scope = replace(self.backend.scope, approved=False)
        self.assertFalse(self.a.publish(NODE, ACCOUNT, "start")["ok"])
        self.assertFalse(self.a.order(NODE, "publish", ORDER, "start")["ok"])
        self.assertTrue(self.a.publish(NODE, ACCOUNT, "result")["ok"])
        self.assertEqual(self.backend.calls, ["receipt"])

    def test_lost_publication_keeps_claim(self):
        self.backend.lose = True
        self.assertEqual(self.a.publish(NODE, ACCOUNT, "start")["state"], "unknown")
        self.backend.lose = False
        self.assertFalse(self.a.order(NODE, "publish", ORDER, "start")["ok"])
        self.assertTrue(self.a.order(NODE, "publish", ORDER, "receipt")["ok"])
        self.assertEqual(self.backend.calls, ["start", "receipt"])

    def test_concurrent_legacy_and_default_publication(self):
        def launch(i):
            a = Adapter(self.workers, self.state, self.backend)
            if i % 2:
                return a.order(NODE, "publish", ORDER, "start")
            return a.publish(NODE, ACCOUNT, "start")
        with ThreadPoolExecutor(6) as pool:
            replies = list(pool.map(launch, range(12)))
        self.assertEqual(sum(r["ok"] for r in replies), 1)
        self.assertEqual(self.backend.calls, ["start"])
        self.assertFalse(any(r["platform_confirmed"] for r in replies))

    @unittest.skipUnless(importlib.util.find_spec("mcp"), "Install the MCP SDK to exercise tools/list")
    def test_mcp_schema_and_default(self):
        from server import build

        async def exercise():
            server = build(self.a)
            tools = {t.name:t for t in await server.list_tools()}
            self.assertEqual(len(tools), 8)
            schema = tools["apis_douyin_collect"].inputSchema
            self.assertEqual(set(schema["required"]), {"worker", "account"})
            self.assertEqual(set(schema["properties"]), {"worker", "account", "request_id"})
            self.assertEqual(tools["apis_douyin_publish"].inputSchema["properties"]["action"]["default"], "check")
            self.assertTrue(tools["apis_order_receipt"].annotations.readOnlyHint)
            await server.call_tool("apis_douyin_publish", {"worker": NODE, "account": ACCOUNT})
            self.assertEqual(self.backend.calls, ["check"])
        asyncio.run(exercise())


if __name__ == "__main__":
    unittest.main()
