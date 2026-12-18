"""Read original worker journals without creating or replaying platform requests."""
import json
import sqlite3
from pathlib import Path

INDEX = Path(__file__).with_name('prior-receipts.json')
CONFIRMED = ('under_review','public')


def records(base, host, account):
    seeds = json.loads(INDEX.read_bytes()) if INDEX.is_file() else []
    history = {r['publication_id']:r for r in seeds if r['worker']==host and r['account']==account}
    paths = list((base/'jobs').glob('*/'+account+'/slot*/journal.sqlite3'))
    paths.extend(base.parent.glob('douyin-20??????/'+account+'-*/'+account+'/slot*/journal.sqlite3'))
    for path in paths:
        if path.resolve()!=path or not path.is_file():
            raise ValueError('invalid_journal')
        db=sqlite3.connect(path.as_uri()+'?mode=ro',uri=True,timeout=3)
        try:
            db.execute('pragma trusted_schema=off')
            jobs=db.execute('select publication_id,payload from jobs where account=?',(account,)).fetchall()
        finally:
            db.close()
        for pid,payload in jobs:
            job=json.loads(payload)
            if job.get('actual_worker',host)!=host or job['account']!=account or job['publication_id']!=pid:
                raise ValueError('receipt_identity_mismatch')
            rid=job.get('submit_request_id')
            if not rid and not job.get('submit_intent_at') and not job.get('submitted_at'):
                continue
            prior=history.get(pid)
            if prior and prior['submit_request_id']!=rid:
                raise ValueError('conflicting_submission')
            v=job.get('platform_verification') or {}
            submitted=bool(rid and job.get('submitted_at') and job.get('state')=='submitted')
            status='submitted_pending_review' if submitted else 'unknown'
            read_id=None
            if submitted and v.get('publication_id')==pid and v.get('submit_request_id')==rid and v.get('read_request_id'):
                read_id=v['read_request_id']
                if v.get('status') in CONFIRMED:
                    status=v['status']
            if prior and (status not in CONFIRMED or prior['state']=='public'):
                continue
            history[pid]=dict(worker=host,account=account,publication_id=pid,submit_request_id=rid,
                submitted_at=job.get('submitted_at'),source_sha256=job.get('video_sha256'),
                state=status,platform_read_request_id=read_id,source='worker_journal')
    return list(history.values())


def lookup(base,host,account,pid,sha=None):
    if not pid and not sha:
        return None
    items=records(base,host,account)
    exact=[x for x in items if pid and x['publication_id']==pid]
    hits=exact or [x for x in items if sha and x['source_sha256']==sha]
    if len(hits)>1:
        raise ValueError('multiple_prior_submissions')
    if not hits:
        return None
    item=hits[0]
    return dict(item,read_only=True,replayed=False,retryable=False,
                platform_confirmed=item['state'] in CONFIRMED,
                submitted=True if item['state']!='unknown' else None)


def reply(item,action):
    out=dict(item,ok=action=='result')
    if action!='result':
        out.update(error='original_receipt_required',next_action='result')
    return out

