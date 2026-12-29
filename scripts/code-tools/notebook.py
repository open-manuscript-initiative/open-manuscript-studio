"""Execute a bounded Python notebook on a fresh actual Jupyter kernel.

The guest launches only its installed python3 kernelspec; the notebook may
not choose an interpreter, server or transport. Never display rich HTML,
execute markdown, trust stored outputs or accept input prompts.
"""
import json
import os
import queue
import sys
import time
import tempfile
from pathlib import Path

MAX_CELLS = 50
MAX_OUTPUT = 48000


def notebook_cells(path):
    if path.stat().st_size > 262144:
        raise ValueError("Notebook too large")
    doc = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(doc, dict) or doc.get("nbformat") != 4:
        raise ValueError("Notebook format 4 required")
    meta = doc.get("metadata") or {}
    if not isinstance(meta, dict):
        raise ValueError("Invalid metadata")
    kernel = meta.get("kernelspec") or {}
    info = meta.get("language_info") or {}
    if not isinstance(kernel, dict) or not isinstance(info, dict):
        raise ValueError("Invalid kernel metadata")
    if kernel.get("language", "python").lower() != "python" or info.get("name", "python").lower() != "python":
        raise ValueError("Only Python notebooks are supported")
    cells = doc.get("cells")
    if not isinstance(cells, list) or len(cells) > MAX_CELLS:
        raise ValueError("Invalid cell count")
    result = []
    for i, cell in enumerate(cells, 1):
        if not isinstance(cell, dict) or cell.get("cell_type") not in ("code", "markdown", "raw"):
            raise ValueError("Invalid cell")
        source = cell.get("source")
        if isinstance(source, list) and all(isinstance(s, str) for s in source):
            source = "".join(source)
        if not isinstance(source, str) or "\0" in source:
            raise ValueError("Invalid source")
        if cell["cell_type"] == "code":
            result.append((i, source))
    return result


def execute(path):
    from jupyter_client import KernelManager
    cells = notebook_cells(path)
    if not cells:
        raise ValueError("No code cells")
    # Keep kernel connections and profile files private to the disposable job.
    os.environ.setdefault("JUPYTER_RUNTIME_DIR", "/tmp")
    os.environ.setdefault("IPYTHONDIR", "/tmp")
    # Unix-domain IPC keeps even kernel messaging off TCP; no socket is
    # published or reachable outside this guest.
    runtime = tempfile.TemporaryDirectory(prefix="omi-kernel-", dir="/tmp")
    manager = KernelManager(kernel_name="python3", transport="ipc",
                            ip=str(Path(runtime.name) / "channel"),
                            connection_file=str(Path(runtime.name) / "connection.json"))
    client = None
    deadline = time.monotonic() + 26
    used = 0
    failed = False
    try:
        manager.start_kernel(cwd=str(path.parent))
        client = manager.client()
        client.start_channels()
        client.wait_for_ready(timeout=10)
        for index, code in cells:
            print(f"--- Cell {index} ---", flush=True)
            msg_id = client.execute(code, allow_stdin=False, stop_on_error=True)
            while True:
                left = deadline - time.monotonic()
                if left <= 0:
                    raise TimeoutError("Notebook deadline exceeded")
                try:
                    msg = client.get_iopub_msg(timeout=min(left, 1))
                except queue.Empty:
                    continue
                if msg.get("parent_header", {}).get("msg_id") != msg_id:
                    continue
                kind, data = msg.get("msg_type"), msg.get("content", {})
                if kind == "status" and data.get("execution_state") == "idle":
                    break
                out = ""
                if kind == "stream":
                    out = data.get("text", "")
                elif kind in ("execute_result", "display_data"):
                    out = data.get("data", {}).get("text/plain", "")
                elif kind == "error":
                    failed = True
                    out = str(data.get("ename", "Error")) + ": " + str(data.get("evalue", ""))
                if not isinstance(out, str):
                    continue
                used += len(out.encode("utf-8"))
                if used > MAX_OUTPUT:
                    raise ValueError("Notebook output limit")
                if out:
                    print(out, end="" if out.endswith("\n") else "\n", flush=True)
            if failed:
                return 1
        return 0
    finally:
        if client:
            client.stop_channels()
        if manager.has_kernel:
            manager.shutdown_kernel(now=True)
        runtime.cleanup()


if __name__ == "__main__":
    try:
        sys.exit(execute(Path(sys.argv[1])))
    except Exception as error:
        print("Notebook failed: " + type(error).__name__, flush=True)
        sys.exit(1)
