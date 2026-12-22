"""Owned, one-call MCP stdio service for minimized offline control counts."""
import json
import sys

SERVER_ID = "odyssey-offline-control-aggregate"
TOOL_ID = "offline-control-count-summary"
VERSION = "1.0.0"
PROTOCOL = "2025-06-18"
MAX_EVENTS = 131072
MAX_ARTIFACTS = 32
WIRE_LIMIT = 8192
FIELDS = ("expectedEventCount", "observedEventCount", "matchedDetectionCount", "missingArtifactCount")


def closed_object(properties):
    return {"type": "object", "properties": properties, "required": list(properties), "additionalProperties": False}


def count_schema(maximum):
    return {"type": "integer", "minimum": 0, "maximum": maximum}


INPUT_SCHEMA = closed_object({field: count_schema(MAX_ARTIFACTS if field == "missingArtifactCount" else MAX_EVENTS) for field in FIELDS})
OUTPUT_SCHEMA = closed_object({**{field: count_schema(MAX_EVENTS) for field in FIELDS[:3]}, "outcome": {"type": "string", "enum": ["covered", "gap", "inconclusive"]}})
ADVERTISEMENT = {
    "name": TOOL_ID,
    "description": "Summarize exactly four bounded numeric offline control aggregates.",
    "inputSchema": INPUT_SCHEMA,
    "outputSchema": OUTPUT_SCHEMA,
    "annotations": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
}


def require(value):
    if not value:
        raise ValueError("Invalid request")


def summarize(arguments):
    require(type(arguments) is dict and set(arguments) == set(FIELDS))
    expected, observed, detected, missing = (arguments[key] for key in FIELDS)
    require(all(type(value) is int and value >= 0 for value in (expected, observed, detected, missing)))
    require(detected <= observed <= expected <= MAX_EVENTS and missing <= MAX_ARTIFACTS)
    outcome = "inconclusive" if missing or not expected or observed < expected else "gap" if detected < observed else "covered"
    return {"expectedEventCount": expected, "observedEventCount": observed, "matchedDetectionCount": detected, "outcome": outcome}


def unique_pairs(pairs):
    fields = {}
    for key, value in pairs:
        require(key not in fields)
        fields[key] = value
    return fields


def reject_constant(value):
    raise ValueError("Non-finite JSON value")


def send(message):
    print(json.dumps(message, ensure_ascii=True, allow_nan=False, separators=(",", ":")), flush=True)


def main():
    state = "new"
    while True:
        line = sys.stdin.buffer.readline(WIRE_LIMIT + 1)
        if not line:
            break
        identifier = None
        try:
            require(len(line) <= WIRE_LIMIT and line.endswith(b"\n"))
            request = json.loads(line.decode("utf-8"), object_pairs_hook=unique_pairs, parse_constant=reject_constant)
            require(type(request) is dict and request.get("jsonrpc") == "2.0")
            method = request.get("method")
            if method == "notifications/initialized":
                require(state == "initialize" and set(request) == {"jsonrpc", "method"})
                state = "ready"
                continue
            identifier = request.get("id")
            require(type(identifier) is int and set(request) == {"jsonrpc", "id", "method", "params"})
            params = request["params"]
            if method == "initialize":
                require(state == "new" and identifier == 1 and params == {"protocolVersion": PROTOCOL, "capabilities": {}, "clientInfo": {"name": "odyssey-offline-control", "version": VERSION}})
                result = {"protocolVersion": PROTOCOL, "capabilities": {"tools": {"listChanged": False}}, "serverInfo": {"name": SERVER_ID, "version": VERSION}}
                state = "initialize"
            elif method == "tools/list":
                require(state == "ready" and identifier == 2 and params == {})
                result = {"tools": [ADVERTISEMENT]}
                state = "listed"
            elif method == "tools/call":
                require(state == "listed" and identifier == 3 and type(params) is dict and set(params) == {"name", "arguments"} and params["name"] == TOOL_ID)
                structured = summarize(params["arguments"])
                result = {"structuredContent": structured, "content": [{"type": "text", "text": json.dumps(structured, ensure_ascii=True, separators=(",", ":"))}], "isError": False}
                state = "called"
            else:
                raise ValueError("Unsupported method")
            send({"jsonrpc": "2.0", "id": identifier, "result": result})
        except (ValueError, KeyError, TypeError):
            send({"jsonrpc": "2.0", "id": identifier, "error": {"code": -32602, "message": "Rejected request"}})
            return 1
    return 0 if state == "called" else 1


if __name__ == "__main__":
    sys.exit(main())
