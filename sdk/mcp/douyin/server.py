"""Agent-neutral stdio service. Install one Adapter for each authorized caller scope."""
import asyncio
from pathlib import Path
import sys
from typing import Literal
from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from adapter import Adapter


def build(adapter):
    Worker = Literal.__getitem__(tuple(adapter.workers))
    Kind = Literal["publish", "collect"]
    readonly = ToolAnnotations(readOnlyHint=True, destructiveHint=False)
    server = FastMCP("APIS Worker", instructions=(
        "Use apis_worker_guide first. Collect by worker and account. Check publication scope before start. "
        "Read original receipts after interruption. Use order tools only for an explicit existing order."))

    @server.tool(annotations=readonly)
    def apis_worker_guide() -> dict:
        """List registered workers and available routes."""
        return adapter.guide()

    @server.tool(annotations=readonly)
    async def apis_worker_probe(worker: Worker) -> dict:
        """Check the identity and version of one worker."""
        return await asyncio.to_thread(adapter.probe, worker)

    @server.tool(annotations=ToolAnnotations(destructiveHint=False, idempotentHint=False, openWorldHint=True))
    async def apis_douyin_collect(worker: Worker, account: str, request_id: str | None=None) -> dict:
        """Start a native metrics export without a plan or order. Keep the request ID."""
        return await asyncio.to_thread(adapter.collect, worker, account, request_id, 'start')

    @server.tool(annotations=readonly)
    async def apis_douyin_collect_result(worker: Worker, account: str, request_id: str) -> dict:
        """Read an original export receipt without launching anything."""
        return await asyncio.to_thread(adapter.collect, worker, account, request_id, 'result')

    @server.tool(annotations=ToolAnnotations(destructiveHint=True, idempotentHint=False, openWorldHint=True))
    async def apis_douyin_publish(worker: Worker, account: str, action: Literal['check', 'start', 'result']='check', publication_id: str | None=None) -> dict:
        """Check an authorized schedule. Use start only on explicit instruction and result after interruption."""
        return await asyncio.to_thread(adapter.publish, worker, account, action, publication_id)

    @server.tool(annotations=readonly)
    def apis_order_check(worker: Worker, action: Kind, order: str) -> dict:
        """Check a previously authorized order."""
        return adapter.order(worker, action, order, 'check')

    @server.tool(annotations=ToolAnnotations(destructiveHint=True, idempotentHint=False, openWorldHint=True))
    def apis_order_start(worker: Worker, action: Kind, order: str) -> dict:
        """Start an explicit, pre-authorized order once."""
        return adapter.order(worker, action, order, 'start')

    @server.tool(annotations=readonly)
    def apis_order_receipt(worker: Worker, action: Kind, order: str) -> dict:
        """Read an original order receipt."""
        return adapter.order(worker, action, order, 'receipt')

    return server


if __name__ == "__main__":
    config = HERE / "workers.private.json"
    if not config.is_file():
        config = HERE / "workers.example.json"
    build(Adapter.from_file(config)).run(transport="stdio")
