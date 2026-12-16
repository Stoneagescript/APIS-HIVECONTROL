"""HIVE compatibility envelope translated to the scoped Agent API; legacy token disabled."""
import json,sys
from agent_bridge import APISClient
if __name__=='__main__':
    try:
        old=json.loads(sys.stdin.read(16385))
        if old.get('schema_version')!=1 or old.get('system')!='HIVE':raise ValueError()
        operation={'status':'status','open':'account.open','close':'account.close','inspect':'account.inspect'}[old['operation']]
        c={k:old[k] for k in ['request_id','worker_id','account_id','binding_revision','task_id','epoch'] if k in old}
        c.update(api_version=1,operation=operation)
        print(json.dumps(APISClient().command(c),ensure_ascii=False))
    except Exception:print(json.dumps({'status':'unknown','code':'query_original_request_before_retry'}));sys.exit(1)
