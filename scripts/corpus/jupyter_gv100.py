"""Windows/Linux JupyterHub client for the 3x GV100 server (cis-neuron.mnsu.edu).

Reads JUPYTERHUB_TOKEN strictly from the process environment (never stored on disk).
Uses certifi CA bundle (not Windows truststore) for TLS verification.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

import certifi
import websockets.sync.client as ws_client

BASE = "https://cis-neuron.mnsu.edu/user/15835731"
SSL_CTX = ssl.create_default_context(cafile=certifi.where())


def _headers() -> dict[str, str]:
    tok = os.environ.get("JUPYTERHUB_TOKEN", "").strip()
    if not tok:
        raise RuntimeError("JUPYTERHUB_TOKEN environment variable is not set")
    return {"Authorization": f"token {tok}"}


def _api(method: str, path: str, body: dict | None = None, timeout: float = 60.0) -> dict | None:
    hdrs = {**_headers(), "Content-Type": "application/json"}
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(BASE + path, method=method, headers=hdrs, data=data)
    with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as r:
        raw = r.read()
        return json.loads(raw.decode("utf-8")) if raw else None


def cmd_run(command: str, timeout: int) -> int:
    k = _api("POST", "/api/kernels", {"name": "conda-base-py"})
    assert k is not None
    kid = k["id"]
    exit_code = 0
    try:
        code = (
            "import subprocess, sys\n"
            f"p = subprocess.run({command!r}, shell=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout={timeout})\n"
            "sys.stdout.write(p.stdout or '')\n"
            "sys.stdout.flush()\n"
            "if p.returncode != 0:\n"
            "    raise SystemExit(p.returncode)\n"
        )
        ws_url = BASE.replace("https://", "wss://") + f"/api/kernels/{kid}/channels"
        with ws_client.connect(ws_url, additional_headers=_headers(), ssl=SSL_CTX, open_timeout=30) as ws:
            mid = uuid.uuid4().hex
            ws.send(json.dumps({
                "header": {"msg_id": mid, "msg_type": "execute_request", "username": "", "session": uuid.uuid4().hex, "version": "5.3"},
                "parent_header": {},
                "metadata": {},
                "channel": "shell",
                "content": {"code": code, "silent": False, "store_history": False, "user_expressions": {}, "allow_stdin": False},
            }))
            while True:
                m = json.loads(ws.recv(timeout=timeout + 30))
                if m.get("parent_header", {}).get("msg_id") != mid:
                    continue
                t = m["msg_type"]
                if t == "stream":
                    sys.stdout.write(m["content"]["text"])
                    sys.stdout.flush()
                elif t == "error":
                    ename = m["content"].get("ename", "")
                    evalue = m["content"].get("evalue", "")
                    if ename == "SystemExit":
                        try:
                            exit_code = int(evalue)
                        except ValueError:
                            exit_code = 1
                    else:
                        print(f"KERNEL ERROR {ename}: {evalue}", file=sys.stderr)
                        exit_code = 1
                elif t == "status" and m["content"].get("execution_state") == "idle":
                    break
    finally:
        try:
            _api("DELETE", f"/api/kernels/{kid}")
        except Exception:
            pass
    return exit_code


def _ensure_remote_dir(remote_dir: str) -> None:
    parts = [p for p in remote_dir.strip("/").split("/") if p]
    cur = ""
    for p in parts:
        cur = f"{cur}/{p}" if cur else p
        quoted = urllib.parse.quote(cur)
        try:
            _api("GET", f"/api/contents/{quoted}?content=0")
        except urllib.error.HTTPError as e:
            if e.code == 404:
                _api("PUT", f"/api/contents/{quoted}", {"type": "directory"})
            else:
                raise


def cmd_upload(local_path: Path, remote_rel: str) -> int:
    remote_rel = remote_rel.lstrip("/")
    if "/" in remote_rel:
        _ensure_remote_dir(remote_rel.rsplit("/", 1)[0])
    raw = local_path.read_bytes()
    payload = {
        "type": "file",
        "format": "base64",
        "content": base64.b64encode(raw).decode("ascii"),
    }
    quoted = urllib.parse.quote(remote_rel)
    _api("PUT", f"/api/contents/{quoted}", payload, timeout=180.0)
    print(f"Uploaded {local_path.name} ({len(raw):,} B) -> ~/work/{remote_rel}")
    return 0


def cmd_download(remote_rel: str, local_path: Path) -> int:
    remote_rel = remote_rel.lstrip("/")
    quoted = urllib.parse.quote(remote_rel)
    meta = _api("GET", f"/api/contents/{quoted}?content=1", timeout=180.0)
    assert meta is not None
    local_path.parent.mkdir(parents=True, exist_ok=True)
    if meta.get("format") == "base64":
        data = base64.b64decode(meta["content"])
        local_path.write_bytes(data)
        size = len(data)
    else:
        txt = meta.get("content", "")
        local_path.write_text(txt, encoding="utf-8")
        size = len(txt.encode("utf-8"))
    print(f"Downloaded ~/work/{remote_rel} ({size:,} B) -> {local_path}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_run = sub.add_parser("run")
    p_run.add_argument("shell_cmd")
    p_run.add_argument("--timeout", type=int, default=180)

    p_up = sub.add_parser("upload")
    p_up.add_argument("local_path", type=Path)
    p_up.add_argument("remote_rel")

    p_dn = sub.add_parser("download")
    p_dn.add_argument("remote_rel")
    p_dn.add_argument("local_path", type=Path)

    args = ap.parse_args()
    if args.cmd == "run":
        shell_cmd = sys.stdin.read().lstrip("\ufeff").replace("\r\n", "\n") if args.shell_cmd == "-" else args.shell_cmd
        return cmd_run(shell_cmd, args.timeout)
    if args.cmd == "upload":
        return cmd_upload(args.local_path, args.remote_rel)
    if args.cmd == "download":
        return cmd_download(args.remote_rel, args.local_path)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
