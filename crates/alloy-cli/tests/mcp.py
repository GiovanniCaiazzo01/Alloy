"""Exercise the public MCP transport against disposable workspaces."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def rpc(method, **params):
    request = dict(jsonrpc="2.0", id="local", method=method, params=params)
    server.stdin.write(json.dumps(request) + "\n")
    server.stdin.flush()
    reply = json.loads(server.stdout.readline())
    assert reply["jsonrpc"] == "2.0" and reply["id"] == "local", reply
    return reply


def call(name, **arguments):
    result = rpc("tools/call", name=name, arguments=arguments)["result"]
    page = result["structuredContent"]
    assert page == json.loads(result["content"][0]["text"])
    assert page["version"] == 1
    return page


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp) / "project"
    root.mkdir()
    outside = Path(tmp) / "private.css"
    outside.write_text(":root { --private: red }")
    (root / "link.css").symlink_to(outside)
    (root / "theme.css").write_text(":root { --blue: blue; --ink: var(--blue); } .label {color: var(--ink)}")
    (root / "buttons.tsx").write_text("""
export function Button() { return <button/> }
export function IconButton({icon}) { return <button style={{color:"var(--ink)"}}/> }
export function Toolbar() { return <IconButton icon="save"/> }
""")
    before = {p.name: p.read_bytes() for p in root.iterdir()}
    with subprocess.Popen([sys.argv[1], "mcp", root], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True, env={k: os.environ[k] for k in ("PATH", "HOME")}) as server:
        init = rpc("initialize", protocolVersion="2025-06-18", capabilities={},
                   clientInfo=dict(name="test", version="1"))["result"]
        assert init["protocolVersion"] == "2025-06-18" and "tools" in init["capabilities"]
        server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
        tools = rpc("tools/list")["result"]["tools"]
        assert [tool["name"] for tool in tools] == [
            "project_summary", "design_rules", "tokens", "find_components",
            "inspect_component", "references", "impact"]
        for tool in tools:
            assert tool["outputSchema"]["properties"]["items"]["maxItems"] == 50
            assert tool["annotations"]["readOnlyHint"]
            assert tool["inputSchema"]["additionalProperties"] is False
        assert rpc("tools/list")["result"]["tools"] == tools
        assert rpc("tools/call", name="write")["error"]["code"] == -32602
        for arguments in [dict(path="../private.css"), dict(root=str(outside)),
                          dict(limit=51), dict(limit=0), dict(offset=-1), dict(limit="2")]:
            assert rpc("tools/call", name="tokens", arguments=arguments)["error"]["code"] == -32602
        for query in ["../private.css", str(outside), "file:///private.css"]:
            assert rpc("tools/call", name="find_components", arguments=dict(query=query))["error"]["code"] == -32602
        summary = call("project_summary")["items"][0]
        assert summary["components"] == 3 and summary["tokens"] == 2, summary
        tokens = call("tokens", limit=1)
        assert tokens["nextOffset"] == 1 and tokens["total"] == 2
        assert tokens["items"][0]["id"] == "--blue"
        ink = call("tokens", offset=1)
        assert ink["items"][0]["id"] == "--ink" and ink["nextOffset"] is None
        assert ink["items"][0]["source"]["file"] == "theme.css"
        assert ink["items"][0]["value"] == "var(--blue)"
        rule = call("design_rules")["items"][-1]
        assert rule["context"] == ".label" and rule["property"] == "color"
        assert rule["value"] == "var(--ink)" and rule["source"]["file"] == "theme.css"
        assert call("find_components", query="button")["items"][0]["name"] == "Button"
        assert call("find_components", query="missing")["items"] == []
        query = dict(query="BUTTON", prop="icon", token="--ink", limit=1)
        first = call("find_components", **query)
        hit = first["items"][0]
        assert first["total"] == 2 and hit["name"] == "IconButton", first
        assert hit["source"]["file"] == "buttons.tsx" and hit["source"]["line"] == 3
        assert hit["score"] > call("find_components", offset=1, **query)["items"][0]["score"]
        assert call("find_components", prop="icon")["total"] == 1
        assert call("find_components", **query) == first
        details = call("inspect_component", id=hit["id"])["items"]
        assert any(row["kind"] == "token" and row["id"] == "--ink" and
                   row["evidence"] == "confirmed" for row in details), details
        assert any(row["kind"] == "prop" and row["name"] == "icon" for row in details)
        refs = call("references", id=hit["id"])["items"]
        assert [(edge["from"], edge["to"]) for edge in refs] == [
            ("--ink", hit["id"]), ("--blue", "--ink")], refs
        assert refs[0]["evidence"] == "confirmed" and refs[0]["source"]["file"] == "buttons.tsx"
        impact = call("impact", id="--blue")["items"]
        assert impact[-1]["to"].startswith("Toolbar@") and len(impact) == 3, impact
        for name in ["inspect_component", "references", "impact"]:
            assert rpc("tools/call", name=name, arguments={"id":"../private.css"})["error"]["code"] == -32602
        extra = root / "extra.css"
        extra.write_text(":root { --new: blue; }")
        assert call("tokens")["total"] == 3
        extra.write_text(":root { --new: pink; }")
        assert any(t["value"] == "pink" for t in call("tokens")["items"])
        extra.unlink()
        assert call("tokens")["total"] == 2
        for request in [
            dict(id=1, method="tools/call", params=dict(name="tokens")),
            dict(id="1", method="tools/call", params=dict(name="tokens")),
            dict(method="notifications/cancelled", params=dict(requestId=1)),
        ]:
            server.stdin.write(json.dumps(dict(jsonrpc="2.0", **request)) + "\n")
        server.stdin.flush()
        replies = {r["id"]: r for r in (json.loads(server.stdout.readline()) for _ in range(2))}
        assert replies[1]["error"]["code"] == -32800
        assert replies["1"]["result"]["structuredContent"]["total"] == 2
        server.stdin.close()
        assert server.wait(timeout=5) == 0

    assert before == {p.name: p.read_bytes() for p in root.iterdir()}

    # Large registry, multilingual file name, short and long names, cyclic aliases.
    (root / '選択 "一覧".tsx').write_text(
        "function X() {return <i/>}\n" +
        "".join(f"function CustomerAccountNotificationOption{i}() {{return <option/>}}\n"
                for i in range(1001)))
    (root / "cycle.css").write_text(":root { --a: var(--b); --b: var(--a); }")
    with subprocess.Popen([sys.argv[1], "mcp"], cwd=root, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True) as server:
        server.stdin.write("{" + " " * 65536 + "}\n")
        server.stdin.flush()
        assert json.loads(server.stdout.readline())["error"]["code"] == -32600
        rpc("initialize", protocolVersion="2025-06-18")
        assert call("references", id="--a")["total"] == 2
        page = call("find_components", query="notification")
        assert page["total"] == 1001 and len(page["items"]) == 20
        assert page["nextOffset"] == 20
        last = call("find_components", query="notification", offset=1000, limit=50)
        assert len(last["items"]) == 1 and last["nextOffset"] is None
        assert last["items"][0]["source"]["file"] == '選択 "一覧".tsx'
        assert call("find_components", offset=9999)["items"] == []
        server.stdin.close()
        assert server.wait(timeout=5) == 0
