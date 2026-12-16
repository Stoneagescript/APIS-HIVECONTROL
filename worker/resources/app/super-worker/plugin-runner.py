"""Local trusted plugin runner; a venv is dependency isolation, not an OS sandbox."""
import json,sys,runpy,sqlite3
from pathlib import Path
request=json.load(sys.stdin)
root=Path(request['pluginRoot']).resolve();entry=Path(request['entry']).resolve();runtime=Path(request['runtime']).resolve()
if not entry.is_relative_to(root) or not runtime.is_relative_to(root):raise ValueError('plugin_path_rejected')
if request['kind']=='python':
    # Plugin imports resolve only inside the reviewed package and its own venv.
    sys.path.insert(0,str(root));sys.path.insert(0,str(entry.parent))
    import io
    sys.stdin=io.StringIO(json.dumps(request,ensure_ascii=False));runpy.run_path(str(entry),run_name='__main__')
elif request['kind']=='sqlite':
    sql=entry.read_text(encoding='utf-8-sig')
    if len(sql)>32768:raise ValueError('sql_too_large')
    database=runtime/'data.sqlite3'
    if database.is_symlink() or not database.resolve().is_relative_to(runtime):raise ValueError('plugin_database_path_rejected')
    with sqlite3.connect(database,timeout=5) as db:
        db.enable_load_extension(False)
        def authorize(action,arg1,arg2,_database,_trigger):
            if action in [sqlite3.SQLITE_ATTACH,sqlite3.SQLITE_DETACH,sqlite3.SQLITE_PRAGMA] or action==sqlite3.SQLITE_FUNCTION and str(arg2).lower()=='load_extension':return sqlite3.SQLITE_DENY
            return sqlite3.SQLITE_OK
        db.set_authorizer(authorize);cursor=db.execute(sql,request['inputs'])
        if cursor.description:
            rows=cursor.fetchmany(101);result={'columns':[x[0] for x in cursor.description],'rows':rows[:100],'truncated':len(rows)>100}
        else:result={'changedRows':cursor.rowcount}
        print(json.dumps({'status':'completed','data':result},ensure_ascii=False))
else:raise ValueError('plugin_kind_invalid')
