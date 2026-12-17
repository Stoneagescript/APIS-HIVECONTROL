"""Portable MCP dispatch core. Private transports and rights records stay with the operator."""
from contextlib import closing
from dataclasses import dataclass
import json
from pathlib import Path
import re
import secrets
import sqlite3
from typing import Protocol

ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}")
HASH = re.compile(r"[0-9a-f]{64}")
REQUEST = re.compile(r"[0-9a-f]{32}")
RESULT = "apis_douyin_collect_result"
COLLECTION_STATES = {"not_found", "unknown", "scheduled", "running", "finished", "needs_review", "blocked"}
ORDER_STATES = {"unknown", "not_started", "approved", "scheduled", "running", "finished", "needs_review", "blocked"}


def valid(value, pattern=ID):
    return type(value) is str and bool(pattern.fullmatch(value))


def _reply(w, account, state, **details):
    return dict(worker=w, account=account, state=state, ok=state not in ('blocked', 'unknown'), platform_confirmed=False, retryable=False, **details)


def _block(w, account, code, **details):
    return _reply(w, account, 'blocked', error=code, **details)


@dataclass(frozen=True)
class Scope:
    worker: str
    account: str
    kind: str
    order: str
    request_id: str
    publication_ids: tuple[str, ...] = ()
    approved: bool = False


class Backend(Protocol):
    """Trusted installation code only. Never accept implementations or authority via MCP."""

    def probe(self, worker: str) -> dict:
        """Verify endpoint identity and version. Return worker, version, signed and ok."""
        ...

    def collect(self, worker: str, account: str, request_id: str, action: str) -> dict:
        """Enforce caller and account scope. Return identifiers, state, ok and verified file metadata."""
        ...

    def scopes(self, worker: str, kind: str, account: str | None, order: str | None, receipt: bool):
        """Yield verified Scope objects. Receipt reads may include prior or expired work."""
        ...

    def order(self, scope: Scope, mode: str) -> dict:
        """Recheck permissions, content, schedule and durable upstream claims atomically at start."""
        ...


class Adapter:
    def __init__(self, workers, state_directory, backend: Backend | None = None):
        if not isinstance(workers, dict) or not workers:
            raise ValueError("missing_workers")
        self.workers = {}
        for name, value in workers.items():
            accounts = value["accounts"]
            if not (valid(name) and valid(value["version"]) and isinstance(accounts, list)
                    and all(valid(a) for a in accounts) and len(accounts) == len(set(accounts))):
                raise ValueError("invalid_worker")
            self.workers[name] = (value["version"], frozenset(accounts))
        self.state = Path(state_directory)
        self.backend = backend

    @classmethod
    def from_file(cls, path, backend=None):
        path = Path(path)
        def unique(pairs):
            values = dict(pairs)
            if len(values) != len(pairs):
                raise ValueError("duplicate_key")
            return values
        data = json.loads(path.read_bytes(), object_pairs_hook=unique)
        return cls(data["workers"], path.parent / "private-state", backend)

    def guide(self):
        return dict(api=2, workers={w: item[0] for w, item in self.workers.items()},
                    connected=self.backend is not None,
                    workflow=["apis_worker_probe", "apis_douyin_collect", RESULT, "apis_douyin_publish"],
                    legacy={"priority": "explicit_only"})

    def probe(self, worker):
        if valid(worker) and worker in self.workers and self.backend is not None:
            try:
                proof = self.backend.probe(worker)
                if (proof["worker"] == worker and proof["signed"] is True and proof["ok"] is True
                        and proof["version"] == self.workers[worker][0]):
                    return dict(worker=worker, version=proof["version"], signed=True, ok=True)
            except Exception:
                pass
        return dict(ok=False, signed=False, error="worker_unverified")

    def _allowed(self, worker, account):
        return (valid(worker) and valid(account) and worker in self.workers
                and account in self.workers[worker][1] and self.backend is not None)

    def _claim(self, identities):
        """Reserve all keys together before dispatch. No release on interruption."""
        self.state.mkdir(exist_ok=True, parents=True)
        with closing(sqlite3.connect(self.state / "claims.sqlite3", timeout=10)) as con:
            con.execute("PRAGMA synchronous=FULL")
            con.execute("CREATE TABLE IF NOT EXISTS claims (identity TEXT PRIMARY KEY)")
            try:
                with con:
                    con.executemany("INSERT INTO claims VALUES (?)", [(json.dumps(i),) for i in identities])
            except sqlite3.IntegrityError:
                return False
        return True

    def collect(self, worker, account, request_id=None, action="start"):
        if action == "start" and request_id is None:
            request_id = secrets.token_hex(16)
        if action not in ("start", "result") or not valid(request_id, REQUEST) or not self._allowed(worker, account):
            return _block(worker, account, "invalid_target_or_request")
        base = dict(worker=worker, account=account, request_id=request_id, retryable=False, next_tool=RESULT)
        if action == "start" and not self.probe(worker)["ok"]:
            return dict(base, ok=False, state="blocked", error="worker_unverified")
        try:
            if action == "start" and not self._claim([("collect", worker, request_id)]):
                action = "result"
            result = self.backend.collect(worker, account, request_id, action)
            if (any(result[k] != base[k] for k in ("worker", "account", "request_id"))
                    or result["state"] not in COLLECTION_STATES):
                raise ValueError("wrong_receipt")
            state = result["state"]
            out = dict(base, state=state, ok=result.get("ok") is True and state in {"scheduled", "running", "finished"})
            if type(result.get("window_preserved")) is bool:
                out["window_preserved"] = result["window_preserved"]
            if state == "finished" and out["ok"]:
                size, sha = result["file_bytes"], result["file_sha256"]
                if type(size) is not int or not 0 < size <= 256 * 1024**2 or not valid(sha, HASH):
                    raise ValueError("invalid_artifact")
                out.update(file_sha256=sha, file_bytes=size)
            return out
        except Exception:
            return dict(base, ok=False, state="unknown", error="query_original_request")

    def publish(self, worker, account, action="check", publication_id=None):
        if (not self._allowed(worker, account) or action not in ("check", "start", "result")
                or (publication_id is not None and not valid(publication_id))):
            return _block(worker, account, "invalid_target_or_request")
        return self._dispatch(worker, "publish", "receipt" if action == "result" else action,
                              account=account, publication_id=publication_id)

    def order(self, worker, kind, order, mode):
        if (not valid(worker) or worker not in self.workers or kind not in ("publish", "collect")
                or not valid(order, HASH) or mode not in ("check", "start", "receipt") or self.backend is None):
            return _block(worker, None, "invalid_order")
        return self._dispatch(worker, kind, mode, order=order)

    def _dispatch(self, worker, kind, mode, account=None, order=None, publication_id=None):
        details = {}
        try:
            if order is None and hasattr(self.backend, "select_scope"):
                scopes = self.backend.select_scope(worker, account, mode, publication_id)
            else:
                scopes = self.backend.scopes(worker, kind, account, order, mode == "receipt")
            matches = [s for s in scopes if (s.worker == worker and s.kind == kind
                       and (account is None or account == s.account) and (order is None or order == s.order)
                       and (publication_id is None or publication_id in s.publication_ids))]
            if len(matches) != 1:
                return _block(worker, account, "ambiguous_scope" if matches else "scope_not_found")
            scope = matches[0]
            account = scope.account
            ids = scope.publication_ids
            if not (self._allowed(worker, account) and valid(scope.order, HASH) and valid(scope.request_id)
                    and isinstance(ids, tuple) and len(ids) <= 256 and all(valid(i) for i in ids)
                    and len(set(ids)) == len(ids) and (kind != "publish" or ids)):
                return _block(worker, account, "invalid_scope")
            details = dict(request_id=scope.request_id, publication_ids=list(ids))
            if mode != "receipt":
                if publication_id is not None and len(ids) != 1:
                    return _block(worker, account, "single_publication_would_expand_scope", **details)
                if scope.approved is not True or not self.probe(worker)["ok"]:
                    return _block(worker, account, "scope_not_verified", **details)
            if mode == "start":
                keys = [("order", scope.order), ("request", worker, scope.request_id)]
                if kind == "publish":
                    keys.extend(("publication", i) for i in ids)
                if not self._claim(keys):
                    return _block(worker, account, "original_receipt_required", **details)
            reply = self.backend.order(scope, mode)
            if (reply["order"] != scope.order or reply["worker"] != worker
                    or reply["request_id"] != scope.request_id or reply["state"] not in ORDER_STATES):
                raise ValueError("wrong_receipt")
            out = _reply(worker, account, reply["state"], **details)
            out["ok"] = out["ok"] and reply["state"] not in {"needs_review", "not_started"}
            return out
        except Exception:
            return _reply(worker, account, "unknown", error="check_original_receipt", **details)
