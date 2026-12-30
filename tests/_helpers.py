"""Shared helpers for unwrapping FastMCP str or CallToolResult returns in offline tests."""
import json
from mcp.types import CallToolResult, TextContent


def unwrap_tool(result):
    """Return (parsed_json_or_raw, isError_flag) from a tool return value."""
    if isinstance(result, CallToolResult):
        texts = [c.text for c in result.content if isinstance(c, TextContent)]
        raw = texts[0] if texts else "null"
        try:
            return json.loads(raw), bool(result.isError)
        except ValueError:
            return raw, bool(result.isError)
    if isinstance(result, str):
        try:
            return json.loads(result), False
        except ValueError:
            return result, False
    return result, False


def unwrap_json(result):
    return unwrap_tool(result)[0]
