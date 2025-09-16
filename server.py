#!/usr/bin/env python3

import json
import re
import sys

STDIN = sys.stdin.buffer
STDOUT = sys.stdout.buffer

_documents = {}  # uri -> {"text": str, "version": int}


def compiler_index_document(uri: str, text: str):
    _documents[uri] = text


def compiler_hover(uri: str, line: int, character: int):
    text = _documents.get(uri)
    if text is None:
        return None
    off = _lc_to_offset(text, line, character)
    if off is None:
        return None
    # Find word under cursor
    start = off
    while start > 0 and re.match(r"[A-Za-z0-9_]", text[start - 1] or ""):
        start -= 1
    end = off
    n = len(text)
    while end < n and re.match(r"[A-Za-z0-9_]", text[end] or ""):
        end += 1
    if start == end:
        return None
    word = text[start:end]
    return f"**symbol** `{word}`\n\n_demo hover from server.py_"


def _lc_to_offset(text: str, line: int, ch: int):
    if line < 0:
        return None
    i = 0
    cur = 0
    start = 0
    n = len(text)
    while i < n and cur < line:
        if text[i] == "\n":
            cur += 1
            start = i + 1
        i += 1
    if cur != line:
        return None
    return min(start + ch, n)


# ---------------------------------------------------------------


# ---- LSP plumbing (very small JSON-RPC over Content-Length) ----


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def send(msg: dict):
    data = json.dumps(msg, separators=(",", ":"), ensure_ascii=False).encode()
    log(f">>> {data.decode('utf-8')}")
    STDOUT.write(f"Content-Length: {len(data)}\r\n\r\n".encode("ascii"))
    STDOUT.write(data)
    STDOUT.flush()


def respond(id_, result=None, error=None):
    if error is not None:
        send({"jsonrpc": "2.0", "id": id_, "error": error})
    else:
        send({"jsonrpc": "2.0", "id": id_, "result": result})


def notify(method, params=None):
    send({"jsonrpc": "2.0", "method": method, "params": params or {}})


def read_message():
    content_length = None
    while True:
        line = STDIN.readline()
        if not line:
            return None
        line = line.decode("ascii", errors="ignore").strip()
        if line == "":
            break
        if line.lower().startswith("content-length:"):
            content_length = int(line.split(":", 1)[1].strip())
    if content_length is None:
        return None
    body = STDIN.read(content_length)
    if not body:
        return None
    log(f"<<< {body.decode()}")
    return json.loads(body.decode())


# ----------------- Handlers -----------------
def on_initialize(id_, params):
    capabilities = {
        "capabilities": {
            "hoverProvider": True,
            "textDocumentSync": {
                "openClose": True,
                "change": 1,  # TextDocumentSyncKind = 1 (Full sync)
            },
        }
    }
    respond(id_, capabilities)


def on_initialized(_params):
    pass  # no-op


def on_shutdown(id_):
    respond(id_, None)


def on_exit():
    sys.exit(0)


def on_did_open(params):
    td = params["textDocument"]
    uri = td["uri"]
    text = td["text"]
    _documents[uri] = {"text": text, "version": td.get("version", 0)}
    compiler_index_document(uri, text)


def on_did_change(params):
    uri = params["textDocument"]["uri"]
    # We advertise Full sync, so take the full content from the first content
    # change.
    changes = params.get("contentChanges", [])
    if changes:
        text = changes[-1].get("text", "")
        _documents[uri] = {
            "text": text,
            "version": params["textDocument"].get("version", 0),
        }
        compiler_index_document(uri, text)


def on_did_close(params):
    uri = params["textDocument"]["uri"]
    _documents.pop(uri, None)


def on_hover(id_, params):
    td = params["textDocument"]
    pos = params["position"]
    uri = td["uri"]
    line = pos["line"]
    character = pos["character"]
    md = compiler_hover(uri, line, character)
    if md is None:
        respond(id_, None)
        return
    # LSP Hover: { contents: MarkupContent | MarkedString | MarkedString[];
    # range?: Range }
    result = {"contents": {"kind": "markdown", "value": md}}
    respond(id_, result)


# ----------------- Main loop -----------------
def main():
    while True:
        msg = read_message()
        if msg is None:
            break
        method = msg.get("method")
        id_ = msg.get("id")

        if method == "initialize":
            on_initialize(id_, msg.get("params", {}))
        elif method == "initialized":
            on_initialized(msg.get("params", {}))
        elif method == "shutdown":
            on_shutdown(id_)
        elif method == "exit":
            on_exit()
        elif method == "textDocument/didOpen":
            on_did_open(msg.get("params", {}))
        elif method == "textDocument/didChange":
            on_did_change(msg.get("params", {}))
        elif method == "textDocument/didClose":
            on_did_close(msg.get("params", {}))
        elif method == "textDocument/hover":
            on_hover(id_, msg.get("params", {}))
        else:
            if id_ is not None:
                respond(id_, None)


if __name__ == "__main__":
    main()
