"""Two clients on one loopback listener with overlapping JSON-RPC IDs."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection, HTTPResponse
import json
import os
from pathlib import Path
import secrets
import select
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


def names(reply):
    return [t["id"] for t in reply["result"]["structuredContent"]["items"]]


def read(auth):
    return names(post(auth, tokens)[0])


def send(sock, auth, *messages):
    # In order on one socket, so a cancellation follows registration.
    frames = []
    for message in messages:
        body = json.dumps(dict(jsonrpc="2.0", **message))
        headers = auth | {"Host": f"127.0.0.1:{port}", "Content-Type": "application/json",
                          "Accept": "application/json, text/event-stream", "Content-Length": len(body)}
        frames.append("POST /mcp HTTP/1.1\r\n" + "".join(
            f"{key}: {value}\r\n" for key, value in headers.items()) + "\r\n" + body)
    sock.sendall("".join(frames).encode())


def receive(sock):
    response = HTTPResponse(sock)
    response.begin()
    return json.loads(response.read())


def delete(auth, status=204):
    conn = HTTPConnection("127.0.0.1", port, timeout=5)
    conn.request("DELETE", "/mcp", headers=auth)
    assert conn.getresponse().status == status
    conn.close()


def stdio(root, messages):
    # An ordinary client: no credentials, port or session.
    clean = {k: v for k, v in os.environ.items() if not k.startswith("ALLOY_")}
    result = subprocess.run([sys.argv[1], "mcp", root], env=clean, capture_output=True, text=True, timeout=30,
                            input="".join(json.dumps(dict(jsonrpc="2.0", **m)) + "\n" for m in messages))
    assert result.returncode == 0, result.stderr
    return {r["id"]: r for r in map(json.loads, result.stdout.splitlines())}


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
    # An unavailable port is reported on its own. It never affects stdio.
    with socket.create_server(("127.0.0.1", 0)) as taken:
        blocked = subprocess.run(command[:-1] + [str(taken.getsockname()[1])], env=env,
                                 capture_output=True, text=True, timeout=5)
    assert blocked.returncode != 0
    assert blocked.stderr.startswith("Loopback is unavailable."), blocked.stderr
    assert len(blocked.stderr.splitlines()) == 1, blocked.stderr
    (Path(tmp) / "first/outside.css").symlink_to(Path(tmp) / "second/theme.css")
    # The CSS verification policy applies to stdio only.
    env["ALLOY_MCP_VERIFY"] = '{"mode":"read","file":"theme.css"}'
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
            post({"Mcp-Session-Id": a["Mcp-Session-Id"]}, tokens, 401)
            delete(a | {"Mcp-Session-Id": b["Mcp-Session-Id"]}, 404)
            calls = [("project_summary", {}), ("design_rules", {}), ("tokens", dict(limit=1)),
                     ("find_components", dict(query="missing")), ("impact", dict(id="--first")),
                     ("tokens", dict(root=config[1]["root"])), ("tokens", dict(path="../second/theme.css")),
                     ("impact", dict(id="--second"))]
            requests = [dict(id=0, method="tools/list")] + [
                dict(id=i, method="tools/call", params=dict(name=name, arguments=arguments))
                for i, (name, arguments) in enumerate(calls, 1)]
            replies = {r["id"]: r for r in (post(a, request)[0] for request in requests)}
            assert replies == stdio(config[0]["root"], requests)
            # Paths outside the grant and names from the other workspace are refused.
            assert [replies[i]["error"]["code"] for i in (6, 7, 8)] == [-32602] * 3
            assert "--second" not in json.dumps(replies)
            with ThreadPoolExecutor(2) as pool:
                assert list(pool.map(read, clients)) == [["--first"], ["--second"]]
            with (socket.create_connection(("127.0.0.1", port), timeout=10) as survivor,
                  socket.create_connection(("127.0.0.1", port), timeout=10) as sock):
                send(survivor, b, tokens)
                send(sock, a, tokens, cancel)
                assert receive(sock)["error"]["code"] == -32800
                assert not select.select([survivor], [], [], 0)[0], "the requests did not overlap"
                assert names(receive(survivor)) == ["--second"]
            (Path(tmp) / "first/theme.css").write_text(":root { --other: red; }")
            assert read(a) == ["--other"]
            assert read(b) == ["--second"]
            conn = HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/mcp", headers=a)
            assert conn.getresponse().status == 405
            conn.close()
            # Ending a session cancels its pending work and frees its place.
            with socket.create_connection(("127.0.0.1", port), timeout=10) as sock:
                send(sock, a, tokens)
                post(a, dict(method="notifications/initialized"), 202)  # The request is pending by now.
                delete(a)
                assert receive(sock)["error"]["code"] == -32800
            post(a, tokens, 404)
            assert read(b) == ["--second"]
            owner = dict(Authorization=a["Authorization"])
            extra = [post(owner, init)[1] for _ in range(63)]
            post(owner, init, 503)
            delete(owner | {"Mcp-Session-Id": extra[0]})
            assert post(owner, init)[1] not in extra
            # Moving another workspace into the granted path must not rebind the session.
            (Path(tmp) / "second").rename(Path(tmp) / "old")
            (Path(tmp) / "first").rename(Path(tmp) / "second")
            reply, _ = post(b, tokens)
            assert reply["error"]["code"] == -32603
        finally:
            server.terminate()
            server.wait(timeout=5)
