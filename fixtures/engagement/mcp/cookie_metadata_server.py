"""Reviewed first-party MCP stdio service for the owned web laboratory.

The caller supplies normalized synthetic observations. No files, network,
credentials, free-form target selection, or mutation are part of this tool.
"""
import json
import sys

SERVER_ID = "odyssey-assessment-cookie-metadata"
TOOL_ID = "cookie-metadata-summary"
VERSION = "1.0.0"
PROTOCOL = "2025-06-18"
SCHEMA_VERSION = "assessment-mcp-cookie-summary-v1"
RESOURCE_PATHS = {"web-root": "/", "web-config": "/config", "web-conflict": "/conflict"}
STATES = ("consistent", "conflicting", "absent", "unknown")
ROW_FIELDS = {
    "resourceId": {"type": "string", "enum": list(RESOURCE_PATHS)},
    "path": {"type": "string", "enum": list(RESOURCE_PATHS.values())},
    "cookieSecure": {"type": ["boolean", "null"]},
    "cookieHttpOnly": {"type": ["boolean", "null"]},
    "cookieState": {"type": "string", "enum": list(STATES)},
}

def closed_object(properties):
    return {"type": "object", "properties": properties, "required": list(properties), "additionalProperties": False}

ROWS = {"type": "array", "minItems": 3, "maxItems": 3, "uniqueItems": True, "items": closed_object(ROW_FIELDS)}
ADVERTISEMENT = {
    "name": TOOL_ID,
    "description": "Summarize exactly three normalized synthetic cookie metadata observations from the owned web laboratory.",
    "inputSchema": closed_object({"rows": ROWS}),
    "outputSchema": closed_object({
        "schemaVersion": {"type": "string", "const": SCHEMA_VERSION},
        "rows": ROWS,
        "counts": closed_object({state: {"type": "integer", "minimum": 0, "maximum": 3} for state in STATES}),
    }),
    "annotations": {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False},
}


def require(value):
    if not value:
        raise ValueError("Invalid request")


def summarize(arguments):
    require(type(arguments) is dict and set(arguments) == {"rows"})
    rows = arguments["rows"]
    require(type(rows) is list and len(rows) == 3)
    observed = set()
    counts = dict.fromkeys(STATES, 0)
    for row in rows:
        require(type(row) is dict and set(row) == set(ROW_FIELDS))
        resource = row["resourceId"]
        state = row["cookieState"]
        require(resource in RESOURCE_PATHS and resource not in observed and row["path"] == RESOURCE_PATHS[resource])
        require(state in STATES)
        secure, http_only = row["cookieSecure"], row["cookieHttpOnly"]
        require((type(secure) is bool and type(http_only) is bool) if state == "consistent" else (secure is None and http_only is None))
        observed.add(resource)
        counts[state] += 1
    return {"schemaVersion": SCHEMA_VERSION, "rows": rows, "counts": counts}


def send(message):
    print(json.dumps(message, ensure_ascii=True, allow_nan=False, separators=(",", ":")), flush=True)


def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result)
        result[key] = value
    return result


def reject_constant(value):
    raise ValueError("Non-finite JSON value")


def main():
    state = "new"
    while True:
        line = sys.stdin.buffer.readline(8193)
        if not line:
            break
        request_id = None
        try:
            require(len(line) <= 8192 and line.endswith(b"\n"))
            request = json.loads(line, object_pairs_hook=unique_pairs, parse_constant=reject_constant)
            require(type(request) is dict and request.get("jsonrpc") == "2.0")
            request_id = request.get("id")
            method = request.get("method")
            params = request.get("params")
            if method == "notifications/initialized":
                require(state == "initialize" and set(request) == {"jsonrpc", "method"})
                state = "ready"
                continue
            require(set(request) == {"jsonrpc", "id", "method", "params"} and type(request_id) is int)
            if method == "initialize":
                require(state == "new" and type(params) is dict and params.get("protocolVersion") == PROTOCOL)
                result = {"protocolVersion": PROTOCOL, "capabilities": {"tools": {"listChanged": False}},
                          "serverInfo": {"name": SERVER_ID, "version": VERSION}}
                state = "initialize"
            elif method == "tools/list":
                require(state == "ready" and params == {})
                result = {"tools": [ADVERTISEMENT]}
                state = "listed"
            elif method == "tools/call":
                require(state == "listed" and type(params) is dict and set(params) == {"name", "arguments"} and params["name"] == TOOL_ID)
                structured = summarize(params["arguments"])
                result = {"structuredContent": structured, "content": [{"type": "text", "text": json.dumps(structured, ensure_ascii=True, separators=(",", ":"))}], "isError": False}
                state = "called"
            else:
                raise ValueError("Unsupported method")
            send({"jsonrpc": "2.0", "id": request_id, "result": result})
        except (ValueError, KeyError, TypeError):
            send({"jsonrpc": "2.0", "id": request_id, "error": {"code": -32602, "message": "Rejected request"}})
            return 1
    return 0 if state == "called" else 1


if __name__ == "__main__":
    sys.exit(main())
