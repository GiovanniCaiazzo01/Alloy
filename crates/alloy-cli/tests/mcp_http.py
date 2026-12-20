"""Two clients on one loopback listener with overlapping JSON-RPC IDs."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection, HTTPResponse
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile

command = [sys.argv[1], "mcp", "--http", "0"]
env = dict(os.environ)
env.pop("ALLOY_MCP_ACCESS", None)
for config in [None, "[]", "invalid", '[{"root":".","token":""}]']:
    if config is not None:
        env["ALLOY_MCP_ACCESS"] = config
    assert subprocess.run(command, env=env, capture_output=True, timeout=5).returncode != 0

init = dict(id=1, method="initialize", params=dict(protocolVersion="2025-06-18"))
tokens = dict(id=2, method="tools/call", params=dict(name="tokens"))
cancel = dict(method="notifications/cancelled", params=dict(requestId=2))


def post(auth, message, status=200, **extra):
    conn = HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
        conn.request("POST", "/mcp", json.dumps(dict(jsonrpc="2.0", **message)),
                     headers | auth | extra)
        response = conn.getresponse()
        data = response.read()
        assert response.status == status, (response.status, data)
        if status == 200:
            return json.loads(data), response.getheader("Mcp-Session-Id")
        if status == 202:
            assert not data
    finally:
        conn.close()


def read(auth):
    result, _ = post(auth, tokens)
    return [t["id"] for t in result["result"]["structuredContent"]["items"]]


with tempfile.TemporaryDirectory() as tmp:
    config = []
    clients = []
    for name in ["first", "second"]:
        root = Path(tmp) / name
        root.mkdir()
        (root / "theme.css").write_text(f":root {{ --{name}: red; }}")
        token = secrets.token_hex(32)
        config.append(dict(root=str(root), token=token))
        clients.append(dict(Authorization="Bearer " + token))
    nested = [config[0], config[1] | dict(root=tmp)]
    env["ALLOY_MCP_ACCESS"] = json.dumps(nested)
    with subprocess.Popen(command, env=env, stderr=subprocess.PIPE, text=True) as rejected:
        try:
            assert not rejected.stderr.readline().startswith("http://")
            assert rejected.wait(timeout=5) != 0
        finally:
            rejected.terminate()
    env["ALLOY_MCP_ACCESS"] = json.dumps(config)
    with subprocess.Popen(command, env=env, stderr=subprocess.PIPE, text=True) as server:
        try:
            address = server.stderr.readline().strip()
            assert address.startswith("http://127.0.0.1:"), address
            port = int(address.split(":")[-1].split("/")[0])
            a, b = clients
            post({}, init, 401)
            post(dict(Authorization="Bearer wrong"), init, 401)
            post(a, init, 403, Origin="https://example.invalid")
            post(a, tokens, 400)
            post(a, init | dict(id=1.0), 400)
            post(a, init, 400, **{"MCP-Protocol-Version": "unsupported"})
            for auth in clients:
                reply, session = post(auth, init)
                assert session and reply["result"]["protocolVersion"] == "2025-06-18"
                auth["Mcp-Session-Id"] = session
                post(auth, dict(method="notifications/initialized"), 202)
            post(a | {"Mcp-Session-Id": b["Mcp-Session-Id"]}, tokens, 404)
            with ThreadPoolExecutor(2) as pool:
                assert list(pool.map(read, clients)) == [["--first"], ["--second"]]
                other = pool.submit(read, b)
                # Send in order on one socket so the cancellation follows registration.
                with socket.create_connection(("127.0.0.1", port), timeout=10) as sock:
                    frames = []
                    for message in [tokens, cancel]:
                        body = json.dumps(dict(jsonrpc="2.0", **message))
                        headers = a | {"Host": f"127.0.0.1:{port}", "Content-Type": "application/json",
                                       "Accept": "application/json, text/event-stream", "Content-Length": len(body)}
                        frames.append("POST /mcp HTTP/1.1\r\n" + "".join(
                            f"{key}: {value}\r\n" for key, value in headers.items()) + "\r\n" + body)
                    sock.sendall("".join(frames).encode())
                    response = HTTPResponse(sock)
                    response.begin()
                    assert json.loads(response.read())["error"]["code"] == -32800
                assert other.result() == ["--second"]
            (Path(tmp) / "first/theme.css").write_text(":root { --other: red; }")
            assert read(a) == ["--other"]
            assert read(b) == ["--second"]
            conn = HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/mcp", headers=a)
            assert conn.getresponse().status == 405
            conn.close()
            conn.request("DELETE", "/mcp", headers=a)
            assert conn.getresponse().status == 204
            conn.close()
            post(a, tokens, 404)
            assert read(b) == ["--second"]
            # Moving another workspace into the granted path must not rebind the session.
            (Path(tmp) / "second").rename(Path(tmp) / "old")
            (Path(tmp) / "first").rename(Path(tmp) / "second")
            reply, _ = post(b, tokens)
            assert reply["error"]["code"] == -32603
        finally:
            server.terminate()
            server.wait(timeout=5)
