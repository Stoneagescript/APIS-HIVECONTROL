"""Business checks using worker-local facts. Never consume client-provided status."""
from dataclasses import dataclass


@dataclass(frozen=True)
class DevicePolicy:
    worker: str
    accounts: dict

    def resolve(self, worker, code, snapshot):
        if worker != self.worker:
            raise ValueError("wrong_device")
        binding = self.accounts.get(code)
        if not binding or binding.get("worker") != worker or not binding.get("account_id"):
            raise ValueError("account_not_bound")
        matches = [r for r in snapshot["accounts"] if r["id"] == binding["account_id"]]
        if len(matches) != 1 or matches[0].get("platform") != "douyin":
            raise ValueError("local_account_mismatch")
        row = matches[0]
        if not binding.get("platform_uid"):
            raise ValueError("verify_account_identity")
        if row.get("proxyLabel") != binding.get("proxy_label"):
            raise ValueError("binding_changed")
        return row

    def decide(self, worker, code, snapshot, *, action, task_id, journal, page_ref=None):
        row = self.resolve(worker, code, snapshot)
        if action not in ("check", "start", "result", "recover"):
            raise ValueError("unknown_action")
        if journal is not None:
            if not task_id or (journal.get("worker"), journal.get("account"), journal.get("task_id")) != (worker, code, task_id):
                raise ValueError("original_task_required")
        if action == "result":
            return "read_original" if journal is not None else "not_found"
        if journal is not None and (journal.get("submit_request_id") or
                journal.get("state") in {"unknown", "submitted", "public", "under_review", "completed"}):
            return "read_original"
        if row.get("automationPaused") or row.get("loginPending"):
            return "preserve_window"
        if row.get("busy") or row.get("opening"):
            return "in_progress"
        owner = row.get("hive_owner")
        if action == "recover":
            if not journal or not task_id:
                raise ValueError("original_task_required")
            if not row.get("active") or not owner or owner.get("task_id") != task_id:
                return "preserve_window"
            if not page_ref or journal.get("page_ref") != page_ref or not owner.get("epoch") or owner["epoch"] != journal.get("epoch"):
                return "preserve_window"
            return "resume_original"
        if journal is not None or row.get("active") or owner:
            return "preserve_window"
        if action == "start" and not task_id:
            raise ValueError("task_id_required")
        return "ready"
