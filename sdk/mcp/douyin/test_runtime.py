"""Integration tests with a real private ledger, fixed dispatch hooks and simulated platform I/O."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
import zipfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from adapter import Adapter
from jobs import RuntimeBackend, digest, encode
from native_export import export_path, sha_file


NODE, ACCOUNT = "demo-node", "demo-account"


class Driver:
    def __init__(self, archive):
        now = datetime.now(timezone.utc)
        self.doc = dict(worker=NODE, account=ACCOUNT, action="publish", task_id="task", request_id="job",
                        publication_ids=["work"], release="approved", archive_sha256=sha_file(archive),
                        valid_from=(now - timedelta(hours=1)).isoformat(),
                        valid_until=(now + timedelta(hours=1)).isoformat(),
                        media_authorized=True, submission_slot_authorized=True)
        self.events = []
        self.lost = False

    def probe(self, worker):
        return dict(worker=worker, version="demo", signed=True, ok=True)

    def approval(self, request_id):
        return dict(self.doc) if request_id == self.doc["request_id"] else None

    def authorized(self, doc):
        return doc == self.doc

    def preflight(self, doc):
        return self.authorized(doc)

    def start(self, doc):
        self.events.append("start")
        if self.lost:
            raise TimeoutError()
        return dict(worker=NODE, request_id=doc["request_id"], order=digest(encode(doc)), state="scheduled")

    def receipt(self, doc):
        self.events.append("receipt")
        return dict(worker=NODE, request_id=doc["request_id"], order=digest(encode(doc)), state="finished")

    @contextmanager
    def export_session(self, scope, directory):
        async def call(op, rid, args):
            self.events.append(op)
            if op == "download.capture":
                return dict(capture_request_id=rid)
            if op != "download.wait":
                raise ValueError("unexpected_operation")
            path = export_path(directory, scope, args["capture_request_id"])
            path.parent.mkdir(parents=True)
            with zipfile.ZipFile(path, "w") as archive:
                for name in ("[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"):
                    archive.writestr(name, "<sample/>")
            return dict(path=str(path), state="completed", format="xlsx",
                        sha256=sha_file(path), bytes=path.stat().st_size)
        yield SimpleNamespace(worker=NODE, account=ACCOUNT, identity_verified=True, read_only=True,
                              probe=lambda: dict(state="clear"), call=call, selector="export")


class Tests(unittest.TestCase):
    def setUp(self):
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.package = self.base / "example.bin"
        self.package.write_bytes(b"example")
        self.driver = Driver(self.package)
        self.db = RuntimeBackend(self.base / "ledger", self.driver)
        self.a = Adapter({NODE: dict(version="demo", accounts=[ACCOUNT])}, self.base, self.db)

    def test_collect_without_release_and_recheck_file(self):
        r = self.a.collect(NODE, ACCOUNT)
        self.assertEqual(r["state"], "finished", r)
        key = r["request_id"]
        self.assertEqual(self.a.collect(NODE, ACCOUNT, key), r)
        self.assertEqual(self.driver.events, ["download.capture", "download.wait"])
        path = self.db.STORE / "exports" / key / "creator-export.xlsx"
        self.assertEqual(sha_file(path), r["file_sha256"])
        path.write_bytes(b"changed")
        self.assertFalse(self.a.collect(NODE, ACCOUNT, key, "result")["ok"])

    def test_authorized_dispatch_receipt_and_no_replay(self):
        order = self.db.register(self.package, "job")["order"]
        self.assertEqual(self.a.publish(NODE, ACCOUNT)["state"], "approved")
        self.assertEqual(self.a.publish(NODE, ACCOUNT, "start", "work")["state"], "scheduled")
        self.assertFalse(self.a.order(NODE, "publish", order, "start")["ok"])
        self.db.revoke(order)
        self.assertTrue(self.a.publish(NODE, ACCOUNT, "result", "work")["ok"])
        self.assertEqual(self.driver.events, ["start", "receipt"])

    def test_revoked_or_changed_package(self):
        order = self.db.register(self.package, "job")["order"]
        self.db.revoke(order)
        self.assertFalse(self.a.publish(NODE, ACCOUNT, "start")["ok"])
        self.package.write_bytes(b"edited")
        with self.assertRaises(ValueError):
            self.db.register(self.package, "job")
        self.assertFalse(self.driver.events)

    def test_lost_receipt_keeps_global_claim(self):
        self.db.register(self.package, "job")
        self.driver.lost = True
        self.assertEqual(self.a.publish(NODE, ACCOUNT, "start")["state"], "unknown")
        self.driver.lost = False
        self.assertFalse(self.a.publish(NODE, ACCOUNT, "start")["ok"])
        self.assertEqual(self.a.publish(NODE, ACCOUNT, "result")["state"], "finished")
        self.assertEqual(self.driver.events, ["start", "receipt"])

    def test_local_worker_only_and_shared_release(self):
        from worker_client import invoke, PUBLISH
        order = self.db.register(self.package, "job")["order"]
        args = dict(worker=NODE, account=ACCOUNT)
        self.assertFalse(invoke(self.a, NODE, PUBLISH, dict(args, worker="foreign"))["ok"])
        self.assertEqual(invoke(self.a, NODE, PUBLISH, args)["state"], "approved")
        self.assertEqual(invoke(self.a, NODE, PUBLISH, dict(args, action="start"))["state"], "scheduled")
        self.assertFalse(self.db.revoke(order))
        self.assertFalse(self.a.publish(NODE, ACCOUNT, "start")["ok"])
        self.assertEqual(self.driver.events, ["start"])

    def test_no_rights(self):
        self.driver.doc.update(media_authorized=False)
        with self.assertRaises(ValueError):
            self.db.register(self.package, "job")


if __name__ == "__main__":
    unittest.main()
