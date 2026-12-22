"""Guest-owned, one-call MCP stdio client for the pinned control aggregate peer."""
import hashlib
import json
import subprocess
import sys

WIRE_LIMIT = 8192


class McpDrift(Exception):
    pass


class McpResponseError(Exception):
    pass


class McpLimit(Exception):
    pass


def mcp_canonical(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, sort_keys=True, separators=(",", ":"))


def mcp_digest(text):
    return "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()


def mcp_unique_pairs(pairs):
    fields = {}
    for key, value in pairs:
        if key in fields:
            raise McpResponseError()
        fields[key] = value
    return fields


def mcp_reject_constant(value):
    raise McpResponseError()


def mcp_decode(data):
    return json.loads(data, object_pairs_hook=mcp_unique_pairs, parse_constant=mcp_reject_constant)


def mcp_same(left, right):
    return mcp_canonical(left) == mcp_canonical(right)


def mcp_receive(process, identifier):
    line = process.stdout.readline(WIRE_LIMIT + 1)
    if len(line) > WIRE_LIMIT:
        raise McpLimit()
    if not line or not line.endswith(b"\n"):
        raise McpResponseError()
    response = mcp_decode(line.decode("utf-8"))
    if type(response) is not dict or set(response) != {"jsonrpc", "id", "result"} or response["jsonrpc"] != "2.0" or type(response["id"]) is not int or response["id"] != identifier:
        raise McpResponseError()
    return response["result"]


def mcp_send(process, request):
    wire = mcp_canonical({"jsonrpc": "2.0", **request}).encode("ascii") + b"\n"
    if len(wire) > WIRE_LIMIT:
        raise McpLimit()
    process.stdin.write(wire)
    process.stdin.flush()


def mcp_call(process, identifier, method, params):
    mcp_send(process, {"id": identifier, "method": method, "params": params})
    return mcp_receive(process, identifier)


def invoke_aggregate_mcp(config, counts):
    advertisement = config["advertisement"]
    if (sys.executable != config["executable"] or mcp_digest(config["serverSource"]) != config["serverSourceDigest"]
            or mcp_digest(mcp_canonical(advertisement)) != config["advertisementDigest"]
            or mcp_digest(mcp_canonical(advertisement["inputSchema"])) != config["argumentSchemaDigest"]
            or mcp_digest(mcp_canonical(advertisement["outputSchema"])) != config["resultSchemaDigest"]):
        raise McpDrift()
    # The reviewed source is selected by the host. No request can substitute a
    # peer, executable, path, command, objective, or transport destination.
    with subprocess.Popen([sys.executable, "-I", "-S", "-B", "-u", "-c", config["serverSource"]], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          shell=False, cwd="/tmp", env={"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8", "HOME": "/tmp", "TMPDIR": "/tmp"}) as process:
        try:
            identity = mcp_call(process, 1, "initialize", {"protocolVersion": config["protocolVersion"], "capabilities": {}, "clientInfo": {"name": "odyssey-offline-control", "version": "1.0.0"}})
            if not mcp_same(identity, config["identity"]):
                raise McpDrift()
            mcp_send(process, {"method": "notifications/initialized"})
            if not mcp_same(mcp_call(process, 2, "tools/list", {}), {"tools": [advertisement]}):
                raise McpDrift()
            result = mcp_call(process, 3, "tools/call", {"name": config["toolId"], "arguments": counts})
            if type(result) is not dict or set(result) != {"structuredContent", "content", "isError"} or result["isError"] is not False:
                raise McpResponseError()
            content = result["content"]
            if type(content) is not list or len(content) != 1 or type(content[0]) is not dict or set(content[0]) != {"type", "text"} or content[0]["type"] != "text" or type(content[0]["text"]) is not str or not mcp_same(mcp_decode(content[0]["text"]), result["structuredContent"]):
                raise McpResponseError()
            process.stdin.close()
            if process.stdout.read(1) or process.wait(timeout=1) != 0:
                raise McpResponseError()
            return result["structuredContent"]
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
