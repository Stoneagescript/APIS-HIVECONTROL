"""Read current Windows explicit proxy only; no settings writes or secret logging."""
import importlib.util,json,sys
from pathlib import Path
try:
    spec=importlib.util.spec_from_file_location('route',Path(__file__).with_name('route-planner.py'));route=importlib.util.module_from_spec(spec);spec.loader.exec_module(route)
    from alqq_system_proxy import WindowsProxy
    state=WindowsProxy().read()
    # Defer exact representation handling to the existing route planner.
    try:value=route.system_front();print(json.dumps({'proxy':value}))
    except ValueError as error:
        if str(error)=='enable_system_proxy_for_foreign_node':print(json.dumps({'proxy':None}))
        else:raise
except Exception:print(json.dumps({'error_code':'system_proxy_configuration_unavailable'}));sys.exit(1)
