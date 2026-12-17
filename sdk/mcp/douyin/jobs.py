"""Durable backend for both manager and worker MCP installations."""
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sqlite3

from adapter import HASH, Scope, valid
from native_export import collect_once, checked, sha_file


def utc():
    return datetime.now(timezone.utc)


def require(ok, code):
    if not ok:
        raise ValueError(code)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def encode(obj):
    return json.dumps(obj, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def identities(doc):
    yield digest(encode(['request', doc['task_id'], doc['request_id']]))
    if doc['action'] == 'publish':
        for pub in doc['publication_ids']:
            yield digest(encode(['publication', 'douyin', doc['account'], pub]))


class RuntimeBackend:
    """A private driver supplies verified local or remote APIS operations, never raw commands."""

    def __init__(self, state_directory, driver):
        self.STORE = Path(state_directory).absolute()
        require(self.STORE.resolve() == self.STORE, "unexpected_storage")
        self.driver = driver

    utc = staticmethod(utc)
    digest = staticmethod(digest)

    @contextmanager
    def ledger(self, *, create=False, write=False):
        path = self.STORE / 'orders.sqlite3'
        require(path.resolve() == path, 'unexpected_storage')
        if create:
            self.STORE.mkdir(parents=True, exist_ok=True)
        else:
            require(path.is_file(), 'approved_order_not_found')
        if path.exists():
            require(path.stat().st_nlink == 1, 'unexpected_storage')
        mode = 'rwc' if create else 'rw' if write else 'ro'
        con = sqlite3.connect(path.as_uri() + '?mode=' + mode, uri=True, timeout=15)
        try:
            con.execute('PRAGMA trusted_schema=OFF')
            if create or write:
                con.execute('PRAGMA synchronous=FULL')
                con.execute('BEGIN IMMEDIATE')
            if create:
                con.execute("CREATE TABLE IF NOT EXISTS orders (\n                id TEXT PRIMARY KEY, document BLOB NOT NULL, revoked_at TEXT,\n                status TEXT NOT NULL DEFAULT 'ready', modified TEXT NOT NULL)")
                con.execute('CREATE TABLE IF NOT EXISTS claims (\n                identity TEXT PRIMARY KEY, order_id TEXT NOT NULL, recorded TEXT NOT NULL)')
            yield con
            con.commit()
        finally:
            con.close()

    def lookup(self, con, key, worker, kind, *, receipt=False, reserved=False):
        require(type(key) is str and HASH.fullmatch(key), 'invalid_order')
        row = con.execute('SELECT document,revoked_at,status FROM orders WHERE id=?', (key,)).fetchone()
        require(row is not None, 'approved_order_not_found')
        raw, revoked, status = row
        require(len(raw) <= 65536 and digest(raw) == key, 'order_changed')
        doc = json.loads(raw)
        start, end = self.validate(doc, worker, kind, current=not receipt)
        if not receipt:
            require(not revoked, 'order_revoked')
            require(start <= utc() < end, 'outside_release_window')
            require(status == ('dispatching' if reserved else 'ready'), 'original_receipt_required')
            if not reserved:
                for identity in identities(doc):
                    require(not con.execute('SELECT 1 FROM claims WHERE identity=?', (identity,)).fetchone(), 'original_receipt_required')
        return (doc, status)

    def take_once(self, worker, kind, key):
        with self.ledger(write=True) as con:
            doc, _ = self.lookup(con, key, worker, kind)
            stamp = utc().isoformat()
            con.executemany('INSERT INTO claims VALUES (?,?,?)', [(identity, key, stamp) for identity in identities(doc)])
            con.execute("UPDATE orders SET status='dispatching',modified=? WHERE id=?", (stamp, key))

    def record(self, key, outcome):
        with self.ledger(write=True) as con:
            con.execute("UPDATE orders SET status=?,modified=? WHERE id=? AND status='dispatching'", (outcome, utc().isoformat(), key))

    def register(self, package, request_id):
        """The trusted manager supplies an authenticated callback, never a client ticket."""
        require(self.driver is not None, 'missing_driver')
        direct = True
        approved_lookup = self.driver.approval
        approval = approved_lookup(request_id)
        require(approval and approval['request_id'] == request_id, 'approval_unavailable')
        doc = self.verify(package, approval, direct=direct)
        raw = encode(doc)
        require(len(raw) <= 65536, 'order_too_large')
        key = digest(raw)
        with self.ledger(create=True) as con:
            con.execute('INSERT OR IGNORE INTO orders(id,document,modified) VALUES(?,?,?)', (key, raw, self.utc().isoformat()))
            previous = con.execute('SELECT document,revoked_at FROM orders WHERE id=?', (key,)).fetchone()
            require(previous[0] == raw and (not previous[1]), 'revoked_or_changed')
        return dict(order=key, worker=doc['worker'], action=doc['action'])

    def revoke(self, key):
        """Stop new starts. Retain all issued requests, receipt lookups and publication claims."""
        require(HASH.fullmatch(key), 'invalid_order')
        with self.ledger(write=True) as con:
            require(con.execute('UPDATE orders SET revoked_at=COALESCE(revoked_at,?) WHERE id=?', (self.utc().isoformat(), key)).rowcount == 1, 'approved_order_not_found')
        from worker_client import decide
        return decide(self.STORE, key, 'revoked')

    def _select(self, worker, account, mode, pub):
        """Only the trusted manager's verified scopes are eligible. Prefer original claims for readback."""
        active, prior = ([], [])
        reason = 'publication_approval_missing'
        if not (self.STORE / 'orders.sqlite3').is_file():
            return (None, reason)
        with self.ledger() as con:
            for key, raw, revoked, status in con.execute('SELECT id,document,revoked_at,status FROM orders'):
                if len(raw) > 65536 or self.digest(raw) != key:
                    raise ValueError('changed_record')
                doc = json.loads(raw)
                if doc.get('account') != account or doc.get('worker') != worker or doc.get('action') != 'publish' or (pub is not None and pub not in doc['publication_ids']):
                    continue
                start, end = self.validate(doc, worker, 'publish', current=False)
                if status != 'ready':
                    prior.append((key, doc))
                    reason = 'original_receipt_required'
                    continue
                if revoked:
                    reason = 'approval_revoked'
                    continue
                if not start <= self.utc() < end:
                    if not prior:
                        reason = 'outside_release_window'
                    continue
                try:
                    self.lookup(con, key, worker, 'publish')
                except ValueError as err:
                    if str(err) != 'original_receipt_required':
                        raise
                    reason = 'original_receipt_required'
                    continue
                active.append((key, doc))
        selected = prior if mode == 'result' and prior else active
        if len(selected) > 1:
            return (None, 'ambiguous_publication_scope')
        return (selected[0], None) if selected else (None, reason)

    def probe(self, worker):
        return self.driver.probe(worker)

    def collect(self, worker, account, request_id, action):
        return collect_once(self.STORE, self.driver, worker, account, request_id, action)

    def validate(self, doc, worker, kind, *, current=True):
        require(kind in ("publish", "collect") and worker == doc["worker"] and kind == doc["action"]
                and all(valid(doc[k]) for k in ("task_id", "request_id", "worker", "account"))
                and doc["release"] == "approved" and valid(doc["archive_sha256"], HASH), "invalid_release")
        ids = doc["publication_ids"]
        require(type(ids) is list and len(ids) <= 256 and all(valid(i) for i in ids)
                and len(set(ids)) == len(ids), "invalid_publications")
        if kind == "publish":
            require(len(ids) in (1, 2) and doc["media_authorized"] is True
                    and doc["submission_slot_authorized"] is True, "release_not_ready")
        else:
            require(doc["read_only"] is True, "collection_must_be_read_only")
        start, end = (datetime.fromisoformat(doc[k]) for k in ("valid_from", "valid_until"))
        require(start.tzinfo and end.tzinfo and start < end, "invalid_window")
        if current:
            require(self.driver.authorized(json.loads(encode(doc))) is True, "approval_revoked")
        return start, end

    def verify(self, package, approval, *, direct):
        fields = ("worker", "account", "task_id", "request_id", "action", "publication_ids", "release",
                  "archive_sha256", "valid_from", "valid_until")
        fields += (("media_authorized", "submission_slot_authorized")
                   if approval["action"] == "publish" else ("read_only",))
        doc = json.loads(encode({k: approval[k] for k in fields}))
        _, end = self.validate(doc, doc["worker"], doc["action"])
        require(end > utc(), "outside_release_window")
        path = checked(Path(package).absolute())
        require(path.stat().st_size > 0 and sha_file(path) == doc["archive_sha256"], "changed_package")
        return doc

    @staticmethod
    def _scope(doc, key, approved):
        return Scope(doc["worker"], doc["account"], doc["action"], key, doc["request_id"],
                     tuple(doc["publication_ids"]), approved)

    def select_scope(self, worker, account, mode, publication_id):
        selected, _ = self._select(worker, account, "result" if mode == "receipt" else mode, publication_id)
        if not selected:
            return []
        key, doc = selected
        return [self._scope(doc, key, mode != "receipt")]

    def scopes(self, worker, kind, account, order, receipt):
        if not valid(order, HASH):
            return []
        with self.ledger() as con:
            doc, _ = self.lookup(con, order, worker, kind, receipt=receipt)
        return [self._scope(doc, order, not receipt)]

    def order(self, scope, mode):
        require(mode in ("check", "start", "receipt"), "invalid_mode")
        receipt = mode == "receipt"
        key, worker, kind = scope.order, scope.worker, scope.kind
        with self.ledger() as con:
            doc, status = self.lookup(con, key, worker, kind, receipt=receipt)
        require(self._scope(doc, key, not receipt) == scope, "changed_scope")
        base = dict(worker=worker, order=key, request_id=doc["request_id"])
        if receipt:
            reply = self.driver.receipt(json.loads(encode(doc)))
            if status != "ready" and reply["state"] == "not_started":
                reply = dict(reply, state="unknown")
        else:
            require(self.driver.preflight(json.loads(encode(doc))) is True, "target_not_verified")
            if mode == "check":
                return dict(base, state="approved")
            self.take_once(worker, kind, key)
            try:
                with self.ledger() as con:
                    doc, _ = self.lookup(con, key, worker, kind, reserved=True)
                from worker_client import decide
                require(decide(self.STORE, key, "start", doc), "original_receipt_required")
                reply = self.driver.start(json.loads(encode(doc)))
                require(reply["state"] in ("scheduled", "running", "finished", "needs_review")
                        and all(reply.get(k) == v for k, v in base.items()), "unverified_start")
                self.record(key, reply["state"])
            except Exception:
                self.record(key, "unknown")
                raise
        require(all(reply.get(k) == v for k, v in base.items()), "wrong_receipt")
        return dict(base, state=reply["state"])
