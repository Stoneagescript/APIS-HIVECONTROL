"""One native download with replay-safe local files and no client-provided paths."""
import asyncio
import datetime
import hashlib
import json
import os
from pathlib import Path
import uuid
import zipfile

from adapter import REQUEST, valid


def require(v, reason):
    if not v:
        raise ValueError(reason)


def read_json(path):
    return json.loads(path.read_text('utf-8-sig'))


def store_once(path, obj):
    with path.open('x', encoding='utf-8') as stream:
        json.dump(obj, stream, ensure_ascii=False)
        stream.flush()
        os.fsync(stream.fileno())


def stamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def sha_file(path):
    with path.open('rb') as fh:
        return hashlib.file_digest(fh, 'sha256').hexdigest()


def copy_verified(root, out, scope, rid, r):
    src = export_path(root, scope, rid)
    require(r.get('format') == 'xlsx' and Path(r['path']) == src == src.resolve() and src.is_file() and (src.stat().st_nlink == 1), 'wrong_artifact')
    require(src.stat().st_size == r['bytes'] and 0 < r['bytes'] <= 67108864, 'size_mismatch')
    data = src.read_bytes()
    require(len(data) == r['bytes'] and hashlib.sha256(data).hexdigest() == r['sha256'], 'hash_mismatch')
    import io
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        names = z.namelist()
        require('[Content_Types].xml' in names and 'xl/workbook.xml' in names and any((v.startswith('xl/worksheets/sheet') and v.endswith('.xml') for v in names)) and (sum((i.file_size for i in z.infolist())) <= 256 * 1024 ** 2) and (not z.testzip()), 'invalid_xlsx')
    dst = out / 'creator-export.xlsx'
    if not dst.exists():
        with dst.open('xb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
    require(dst == dst.resolve() and dst.stat().st_nlink == 1 and (sha_file(dst) == r['sha256']), 'copy_conflict')
    return dict(copied_file=str(dst), file_bytes=r['bytes'], file_sha256=r['sha256'])


async def once(root, out, scope, probe, call, selector=None, *, resume=False, polls=12, pause=0.35):
    """Resume is wait-only, including on a lost response, missing receipt or changed progress."""
    marker = out / 'download-capture.intent.json'
    require(out.is_dir() and out.resolve() == out and (root.resolve() == root), 'unsafe_export_root')

    def sample():
        v = probe()
        store_once(out / ('window-' + uuid.uuid4().hex + '.json'), v)
        return v
    if resume:
        intent = read_json(marker)
        require(intent['scope'] == scope, 'different_capture_scope')
        rid = intent['request_id']
        require(isinstance(rid, str) and uuid.UUID(hex=rid).hex == rid, 'invalid_original_request')
    else:
        require(selector and (not marker.exists()) and (not (out / 'creator-export.xlsx').exists()) and (not (out / 'export-pilot.json').exists()) and (not (out / 'native-export-evidence.json').exists()), 'existing_attempt_use_original')
        for log in out.rglob('*-intent.json'):
            require(read_json(log).get('command', {}).get('operation') not in ('page.click', 'download.capture'), 'previous_click_unknown')
        desktop = sample()
        require(desktop['state'] == 'clear', 'preserve_existing_modal_or_unknown')
        rid = uuid.uuid4().hex
        store_once(marker, dict(request_id=rid, scope=scope, at=stamp(), desktop=desktop))
        result = await call('download.capture', rid, {'selector': selector, 'format': 'xlsx'})
        require(result.get('capture_request_id') == rid, 'capture_request_unconfirmed')
    item = dict(click_request=rid, capture_request_id=rid, save_dialog_present=None, safe_to_close=False, at=stamp())
    for _ in range(polls):
        r = await call('download.wait', uuid.uuid4().hex, {'capture_request_id': rid, 'timeout_ms': 5000})
        item.update(download_state=r.get('state', 'unknown'), reason=r.get('reason'))
        if item['download_state'] == 'completed':
            item.update(copy_verified(root, out, scope, rid, r))
            break
        if item['download_state'] not in ('waiting', 'downloading', 'verifying', 'pending', 'in_progress'):
            break
        await asyncio.sleep(pause)
    checks = []
    for _ in range(3):
        await asyncio.sleep(pause)
        try:
            checks.append(sample()['state'])
        except Exception:
            checks.append('unconfirmed')
    item['dialogs'] = checks
    if 'dialog_present' in checks:
        item['save_dialog_present'] = True
    elif checks == ['clear'] * 3:
        item['save_dialog_present'] = False
    item['safe_to_close'] = bool(item.get('copied_file')) and item['save_dialog_present'] is False
    store_once(out / ('download-check-' + uuid.uuid4().hex + '.json'), item)
    return item


def checked(path):
    require(path.is_file() and path.resolve(strict=True) == path and (path.stat().st_nlink == 1), 'unexpected_file')
    return path


def _exclusive(path, data):
    with path.open('x', encoding='utf-8') as out:
        json.dump(data, out)
        out.flush()
        os.fsync(out.fileno())


def save(path, data):
    tmp = path.with_suffix('.tmp')
    with tmp.open('x', encoding='utf-8') as f:
        json.dump(data, f)
        f.flush()
        os.fsync(f.fileno())
    tmp.rename(path)


def export_path(root, scope, capture_id):
    # Driver writes the original workbook here using the verified capture ID.
    require(valid(capture_id, REQUEST), "bad_capture_id")
    return root / "native" / capture_id / "export.xlsx"


def collect_once(state, driver, worker, account, request_id, action):
    require(valid(worker) and valid(account) and valid(request_id, REQUEST)
            and action in ("start", "result"), "invalid_request")
    scope = dict(worker=worker, account=account, request_id=request_id)
    directory = state / "exports" / request_id
    require(directory.resolve() == directory, "unsafe_export_directory")
    intent = directory / "request.json"
    receipt = directory / "receipt.json"
    if action == "result" or directory.exists():
        if not intent.exists():
            return dict(scope, state="not_found", ok=False)
        require(read_json(checked(intent)) == scope, "wrong_request")
        if not receipt.exists():
            return dict(scope, state="unknown", ok=False)
        result = read_json(checked(receipt))
        require(all(result[k] == v for k, v in scope.items()), "wrong_receipt")
        if result.get("ok"):
            path = checked(directory / "creator-export.xlsx")
            require(path.stat().st_size == result["file_bytes"] and sha_file(path) == result["file_sha256"],
                    "workbook_changed")
        return result
    directory.mkdir(exist_ok=False, parents=True)
    _exclusive(intent, scope)
    try:
        # The installer verifies the account, ownership and full browser mode.
        # Its context must preserve the original window on any uncertainty.
        with driver.export_session(dict(scope), directory) as session:
            require(session.identity_verified is True and session.read_only is True
                    and session.worker == worker and session.account == account, "wrong_export_session")
            exported = asyncio.run(once(directory, directory, scope, session.probe,
                                        session.call, session.selector))
            require(exported["safe_to_close"], "unresolved_download")
        result = dict(scope, ok=True, state="finished", file_bytes=exported["file_bytes"],
                      file_sha256=exported["file_sha256"], window_preserved=False)
    except Exception:
        result = dict(scope, ok=False, state="needs_review")
    save(receipt, result)
    return result
