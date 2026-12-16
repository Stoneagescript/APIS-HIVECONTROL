"""MCP tools for pre-registered APIS Standard workpacks. Use the installed Python MCP SDK."""
import asyncio
import hashlib
import http.client
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations


TOOLS = {
    "apis_workpack_page_diagnose": ("page-diagnose", {"task_id", "run_id", "read_request_id"}),
    "apis_workpack_work_collection": ("work-collection", {"task_id", "run_id"}),
    "apis_workpack_topic_fill": ("topic-fill", {"task_id", "run_id"}),
}
KEY = re.compile(r"[a-zA-Z0-9_.:-]{1,128}")
RID = re.compile(r"[0-9a-f]{32}")


def config(path):
    """Read a per-client subset. Actual authorization is checked for every step in APIS."""
    if (not path.is_absolute() or path.is_symlink() or path.resolve(strict=True)!=path
            or path.stat().st_size > 256*1024):
        raise ValueError("invalid_registration_file")
    rows = json.loads(path.read_text("utf-8-sig"))
    if not isinstance(rows, list) or len(rows)>128:
        raise ValueError("invalid_registrations")
    index = {}
    seen = set()
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"name","taskId","runId","requestIds","ipc","ipcSha"}:
            raise ValueError("invalid_run")
        key = row["name"], row["taskId"], row["runId"]
        ids = row["requestIds"]
        if (key[0] not in {x[0] for x in TOOLS.values()} or key in index
                or not all(isinstance(v,str) and KEY.fullmatch(v) for v in key[1:])
                or not isinstance(ids,dict) or not 1<=len(ids)<=16
                or not all(re.fullmatch(r"[a-z][a-z0-9_]{0,63}",k) and isinstance(v,str) and RID.fullmatch(v)
                           for k,v in ids.items())
                or len(set(ids.values()))!=len(ids) or seen.intersection(ids.values())
                or not isinstance(row["ipc"],str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,120}\.dpapi",row["ipc"])
                or not isinstance(row["ipcSha"],str) or not re.fullmatch(r"[0-9a-f]{64}",row["ipcSha"])):
            raise ValueError("invalid_registration")
        if key[0]=="page-diagnose" and "read" not in ids:
            raise ValueError("missing_read")
        index[key] = row
        seen.update(ids.values())
    return index


def connection_token(base, row):
    f = base / row["ipc"]
    if f.resolve(strict=True).parent!=base or f.is_symlink() or f.stat().st_size>65536:
        raise ValueError("invalid_ipc_binding")
    sealed = f.read_bytes()
    if hashlib.sha256(sealed).hexdigest()!=row["ipcSha"]:
        raise ValueError("connection_changed")
    helper = Path(__file__).resolve().parents[1]/"protect.py"
    result = subprocess.run([sys.executable,"-I","-B",str(helper),"open"],input=sealed,capture_output=True,
                            creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0),timeout=10)
    if result.returncode or not re.fullmatch(rb"[A-Za-z0-9_-]{32,128}",result.stdout):
        raise ValueError("invalid_connection_token")
    return result.stdout.decode("ascii")


def host_call(url,base,row):
    run_id=row["runId"]
    body={k:row[k] for k in ("name","taskId","runId","requestIds")}
    body["input"]={}
    conn=http.client.HTTPConnection("127.0.0.1",url.port,timeout=5)
    try:
        token=connection_token(base,row)
        conn.connect()
        conn.sock.settimeout(600 if row["name"]=="topic-fill" else 60)
        conn.request("POST",url.path,json.dumps(body).encode(),{
            "Content-Type":"application/json","Authorization":"Bearer "+token})
        response=conn.getresponse()
        raw=response.read(1048577)
        if len(raw)>1048576:
            raise ValueError("oversize")
        data=json.loads(raw)
        if not isinstance(data,dict) or type(data.get("ok")) is not bool:
            raise ValueError("envelope")
        if not data["ok"]:
            reason=data.get("error","")
            if not isinstance(reason,str) or not re.fullmatch(r"[a-z0-9_]{1,80}",reason):
                reason="workpack_refused"
            return {"ok":False,"error":reason,"runId":run_id}
        pack=data["result"]
        if response.status!=200 or pack["name"]!=row["name"] or pack["taskId"]!=run_id:
            raise ValueError("mismatched_run")
        steps=pack["steps"]
        if (not isinstance(steps,list) or len(steps)!=len(row["requestIds"])
                or {s["id"]:s["requestId"] for s in steps}!=row["requestIds"]):
            raise ValueError("step_binding")
        for step in steps:
            if step["status"]!="completed":
                raise ValueError("incomplete_step")
            if step.get("reused") is True and "reply" not in step:
                continue
            reply=step["reply"]
            if reply["status"]!="completed" or reply["request_id"]!=step["requestId"]:
                raise ValueError("receipt_binding")
        return data
    except (ValueError,TypeError,KeyError,OSError,subprocess.SubprocessError,http.client.HTTPException):
        return {"ok":False,"error":"host_result_unavailable","runId":run_id}
    finally:
        conn.close()


def create_server(endpoint,registrations):
    url=urlsplit(endpoint)
    if (url.scheme!="http" or url.hostname!="127.0.0.1" or not url.port or url.port<1024
            or url.username is not None or url.password is not None or url.path!="/v1/workpack/run"
            or url.query or url.fragment or endpoint!=f"http://127.0.0.1:{url.port}/v1/workpack/run"):
        raise ValueError("fixed_local_endpoint_required")
    path=Path(registrations)
    if not path.is_absolute() or path.is_symlink() or path.resolve(strict=True)!=path:
        raise ValueError("absolute_registration_path_required")

    def entries():
        try:
            return config(path)
        except (OSError,ValueError,TypeError):
            return {}

    class WorkpackMCP(FastMCP):
        async def list_tools(self):
            visible={key[0] for key in entries()}
            tools=await super().list_tools()
            for tool in tools:
                tool.inputSchema["additionalProperties"]=False
            return [t for t in tools if TOOLS[t.name][0] in visible]

        async def call_tool(self,name,arguments):
            if (name not in TOOLS or not isinstance(arguments,dict)
                    or set(arguments)!=TOOLS[name][1]
                    or not all(isinstance(v,str) and KEY.fullmatch(v) for v in arguments.values())):
                raise ValueError("invalid_workpack_call")
            return await super().call_tool(name,arguments)

    async def invoke(name,task_id,run_id,rid=None):
        row=entries().get((name,task_id,run_id))
        if row is None or (rid is not None and row["requestIds"].get("read")!=rid):
            return {"ok":False,"error":"task_not_registered"}
        return await asyncio.to_thread(host_call,url,path.parent,row)

    app=WorkpackMCP("APIS Standard workpacks")
    read=ToolAnnotations(readOnlyHint=True,openWorldHint=False)

    @app.tool(annotations=read)
    async def apis_workpack_page_diagnose(task_id:str,run_id:str,read_request_id:str)->dict:
        """Read the signed diagnostic run for the registered task and original request."""
        return await invoke("page-diagnose",task_id,run_id,read_request_id)

    @app.tool(annotations=read)
    async def apis_workpack_work_collection(task_id:str,run_id:str)->dict:
        """Return the registered collection receipt with its observed rows and missing values."""
        return await invoke("work-collection",task_id,run_id)

    @app.tool(annotations=ToolAnnotations(readOnlyHint=False,destructiveHint=False,openWorldHint=False))
    async def apis_workpack_topic_fill(task_id:str,run_id:str)->dict:
        """Use the authorized draft's existing topic list. This operation cannot publish."""
        return await invoke("topic-fill",task_id,run_id)

    return app


if __name__=="__main__":
    create_server(os.environ["APIS_WORKPACK_ENDPOINT"],os.environ["APIS_WORKPACK_REGISTRATIONS"]).run(transport="stdio")
