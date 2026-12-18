"""Resolve only the main APIS listener belonging to the locally registered install."""
import json, os, socket, subprocess
from pathlib import Path

def choose(rows, root, plan):
    matched = [r for r in rows if r["address"] == "127.0.0.1" and r["session"] > 0
               and Path(r["exe"]) == root/"APIS.exe" and r["port"] in (8791,7891)]
    if len(matched) != 1:
        raise ValueError("ambiguous_or_missing_main_instance")
    row = matched[0]
    for key, source in (("port","port"),("apis_port","port"),("expected_pid","pid"),("expected_session","session")):
        if key in plan and plan[key] != row[source]:
            raise ValueError("original_instance_changed")
    return row

def listener(root, plan):
    root=Path(root)
    host=socket.gethostname().upper()
    if host!=plan["worker"] or host!=os.environ.get("COMPUTERNAME",host).upper() or root.resolve(strict=True)!=root:
        raise ValueError("wrong_machine")
    if root!=Path(os.environ["APIS_RUNTIME"]):
        raise ValueError("wrong_installation")
    script=r"""
$ErrorActionPreference='Stop'
$rows=@(Get-NetTCPConnection -State Listen|Where-Object {$_.LocalPort -in 8791,7891}|ForEach-Object {
 $p=Get-Process -Id $_.OwningProcess
 [pscustomobject]@{exe=$p.Path;pid=$p.Id;session=$p.SessionId;address=$_.LocalAddress;port=$_.LocalPort}
})
ConvertTo-Json -InputObject $rows -Compress
"""
    ps=Path(os.environ["SystemRoot"])/"System32/WindowsPowerShell/v1.0/powershell.exe"
    raw=subprocess.run([str(ps),"-NoProfile","-NonInteractive","-Command",script],check=True,capture_output=True,timeout=25)
    return choose(json.loads(raw.stdout),root,plan)

def douyin_worker_port(runtime,plan):
    return listener(runtime,plan)["port"]

