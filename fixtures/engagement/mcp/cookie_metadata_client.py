"""Guest-owned MCP client, invoked only with the host's immutable configuration."""
import hashlib
import json
import subprocess
import sys

WIRE_LIMIT = 8192


class Drift(Exception):
    pass


class ResponseError(Exception):
    pass


class ResponseLimit(Exception):
    pass


def digest(text):
    return "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()


def canonical(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, sort_keys=True, separators=(",", ":"))


def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ResponseError()
        result[key] = value
    return result


def reject_constant(value):
    raise ResponseError()


def decode(payload):
    return json.loads(payload, object_pairs_hook=unique_pairs, parse_constant=reject_constant)


def same(left, right):
    return canonical(left) == canonical(right)


def receive(process, identifier):
    line = process.stdout.readline(WIRE_LIMIT + 1)
    if len(line) > WIRE_LIMIT:
        raise ResponseLimit()
    if not line or not line.endswith(b"\n"):
        raise ResponseError()
    response = decode(line.decode("utf-8"))
    if type(response) is not dict or set(response) != {"jsonrpc", "id", "result"} or response["jsonrpc"] != "2.0" or type(response["id"]) is not int or response["id"] != identifier:
        raise ResponseError()
    return response["result"]


def send(process, request):
    wire = canonical({"jsonrpc": "2.0", **request}).encode("ascii") + b"\n"
    if len(wire) > WIRE_LIMIT:
        raise ResponseLimit()
    process.stdin.write(wire)
    process.stdin.flush()


def call(process, identifier, method, params):
    send(process, {"id": identifier, "method": method, "params": params})
    return receive(process, identifier)


def project_inputs(inputs, pins):
    if type(inputs) is not list or len(inputs) != len(pins) or len(inputs) != 3:
        raise ResponseError()
    rows = []
    for row, pin in zip(inputs, pins):
        if type(row) is not dict or set(row) != {"evidenceId", "contentHash", "rawContent"}:
            raise ResponseError()
        raw = row["rawContent"]
        if row["evidenceId"] != pin["evidenceId"] or row["contentHash"] != pin["contentHash"] or len(raw.encode("utf-8")) > 16384 or digest(raw) != pin["contentHash"]:
            raise ResponseError()
        data = decode(raw)
        if data["schemaVersion"] != "web-acquisition-v1" or data["serviceId"] != "odyssey-web-laboratory-v1" or data["outcome"] != "observed":
            raise ResponseError()
        rows.append({key: data[key] for key in ("resourceId", "path", "cookieSecure", "cookieHttpOnly", "cookieState")})
    return rows


def invoke(config, inputs):
    if sys.executable != config["executable"] or sys.version.split()[0] != config["interpreterVersion"] or digest(config["serverSource"]) != config["serverSourceDigest"]:
        raise Drift()
    rows = project_inputs(inputs, config["inputs"])
    # The source and argv come from the reviewed local fixture only. The guest
    # worker separately enforces a process deadline, confinement and teardown.
    with subprocess.Popen([sys.executable, "-I", "-S", "-B", "-u", "-c", config["serverSource"]], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          shell=False, cwd="/tmp", env={"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8", "HOME": "/tmp", "TMPDIR": "/tmp"}) as process:
        try:
            identity = call(process, 1, "initialize", {"protocolVersion": config["protocolVersion"], "capabilities": {}, "clientInfo": {"name": "odyssey-assessment", "version": "1.0.0"}})
            if not same(identity, config["identity"]):
                raise Drift()
            send(process, {"method": "notifications/initialized"})
            advertising = call(process, 2, "tools/list", {})
            if not same(advertising, {"tools": [config["advertisement"]]}):
                raise Drift()
            # Never invoke before the exact advertised method, schema and
            # annotations (including description) match the reviewed pin.
            result = call(process, 3, "tools/call", {"name": config["toolId"], "arguments": {"rows": rows}})
            if type(result) is not dict or set(result) != {"structuredContent", "content", "isError"} or result["isError"] is not False:
                raise ResponseError()
            content = result["content"]
            if type(content) is not list or len(content) != 1 or type(content[0]) is not dict or set(content[0]) != {"type", "text"} or content[0]["type"] != "text" or type(content[0]["text"]) is not str or not same(decode(content[0]["text"]), result["structuredContent"]):
                raise ResponseError()
            process.stdin.close()
            if process.stdout.read(1) or process.wait(timeout=1) != 0:
                raise ResponseError()
            return result["structuredContent"]
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()


def run(config):
    try:
        result = invoke(config, decode(sys.stdin.read()))
        print(canonical(result), flush=True)
    except Drift:
        print("Reviewed MCP advertisement or identity drift.", file=sys.stderr)
        sys.exit(77)
    except ResponseLimit:
        print("Reviewed MCP response exceeded the protocol limit.", file=sys.stderr)
        sys.exit(78)
    except Exception:
        print("Reviewed MCP transport or response failed.", file=sys.stderr)
        sys.exit(76)
