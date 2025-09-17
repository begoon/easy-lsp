import json
import re
import sys
from typing import Any

from lexer import InputText, Lexer, Token
from parser import (
    FUNCTION,
    PROCEDURE,
    BuiltinFunction,
    Parser,
    Variable,
    functions_list,
    procedures_list,
    variables_list,
)

STDIN = sys.stdin.buffer
STDOUT = sys.stdout.buffer

_documents = {}  # uri -> {"text": str, "version": int}


def compiler_index_document(uri: str, text: str):
    filename = uri.split("://", 1)[-1]
    tracer("espls/index: " + filename)
    input = InputText(text=text, filename=filename)
    try:
        lexer = Lexer(input)
        tokens = lexer.tokens()

        _documents[uri] = text
        _documents[uri + "#tokens"] = tokens
        tracer(f"espls/index: {len(tokens)} tokens")

        program = Parser(tokens).program()
        _documents[uri + "#ast"] = program
        tracer(f"espls/index: AST root {type(program).__name__}")

        _documents[uri + "#variables"] = variables_list
        _documents[uri + "#procedures"] = procedures_list
        _documents[uri + "#functions"] = functions_list

    except Exception as e:
        print(f"lexer/parser error: {e}", file=sys.stderr)
        return


def compiler_hover(uri: str, line: int, character: int):
    tracer(f"espls/hover: {uri=} {line=} {character=}")

    tokens: list[Token] = _documents.get(uri + "#tokens", [])

    token = next(
        (
            v
            for v in tokens
            if v.line == line + 1
            and v.character <= character < v.character + len(v.value)
        ),
        None,
    )
    if token is None:
        return "..."

    hint = f"**token** `{token.value}` of type `{token.type}`\n\n"

    hover_name = token.value

    variables: dict[str, Variable] = _documents.get(uri + "#variables", {})
    for name, v in variables.items():
        tracer(f"{hover_name=} {name=} {v=}")
        if name.endswith("|" + hover_name):
            hint += f"**variable** `{name}` of type `{v.type.c()}`\n\n"
            break

    def format_arguments(args: list[Variable]) -> str:
        return "(" + ", ".join([v.c() for v in args or []]) + ")"

    procedures: dict[str, PROCEDURE] = _documents.get(uri + "#procedures", {})
    for name, procedure in procedures.items():
        if procedure.name == hover_name:
            arguments = format_arguments(procedure.arguments)
            hint += f"**procedure** `{name}{arguments}`\n"
            break

    functions: dict[str, FUNCTION] = _documents.get(uri + "#functions", {})
    for name, function in functions.items():
        if function.name == hover_name:
            type = function.type.c()
            if isinstance(function, BuiltinFunction):
                hint += f"**builtin function** `{name} {type}`\n\n"
            else:
                arguments = format_arguments(function.arguments)
                hint += f"**function** `{name} {type} {arguments}`\n\n"

    return hint


# ---- LSP plumbing (very small JSON-RPC over Content-Length) ----


def tracer(msg):
    print(msg, file=sys.stderr, flush=True)


def send(msg: dict):
    data = json.dumps(msg, separators=(",", ":"), ensure_ascii=False).encode()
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


def read_message() -> dict[str, Any] | None:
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
    message = body.decode()
    return json.loads(message)


def on_initialize(id_, params):
    capabilities = {
        "capabilities": {
            "hoverProvider": True,
            "textDocumentSync": {
                "openClose": True,
                "change": 1,  # TextDocumentSyncKind = 1 (full sync)
            },
        }
    }
    respond(id_, capabilities)


def on_initialized(_params):
    pass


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
    text_document = params["textDocument"]
    position = params["position"]
    uri = text_document["uri"]
    line = position["line"]
    character = position["character"]
    response = compiler_hover(uri, line, character)
    if response is None:
        respond(id_, None)
        return
    result = {"contents": {"kind": "markdown", "value": response}}
    respond(id_, result)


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
