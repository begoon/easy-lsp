import { BuiltinFunction, Compiler, Context, FUNCTION, InputText, PROCEDURE, Token, Variable } from "./easyc";

// ----------------------------- JSON-RPC types ------------------------------

type JSONValue = null | boolean | number | string | JSONValue[] | { [k: string]: JSONValue };

type JSONRPCRequest = {
    jsonrpc: "2.0";
    id?: number | string | null;
    method: string;
    params?: any;
};

type JSONRPCResponse = {
    jsonrpc: "2.0";
    id: number | string | null;
    result?: any;
    error?: { code: number; message: string; data?: JSONValue };
};

type JSONRPCNotification = {
    jsonrpc: "2.0";
    method: string;
    params?: any;
};

type JSONRPCMessage = JSONRPCRequest | JSONRPCResponse | JSONRPCNotification;

const TextDocumentSyncKind = { None: 0, Full: 1, Incremental: 2 } as const;

// ----------------------------- Server logic --------------------------------

class EasyServer {
    private _documents: Record<string, any> = {};

    private tracer(msg: string, isError = false) {
        (isError ? console.error : console.warn)(msg);
    }

    private send(msg: JSONRPCMessage) {
        const data = Buffer.from(JSON.stringify(msg), "utf8");
        const header = Buffer.from(`Content-Length: ${data.length}\r\n\r\n`, "ascii");
        process.stdout.write(header);
        process.stdout.write(data);
    }

    private respond(id: number | string | null | undefined, result?: any, error?: any) {
        if (id === undefined) return;
        const resp: JSONRPCResponse = { jsonrpc: "2.0", id: id ?? null };
        if (error) resp.error = error;
        else resp.result = result;
        this.send(resp);
    }

    private notify(method: string, params?: any) {
        const n: JSONRPCNotification = { jsonrpc: "2.0", method, params };
        this.send(n);
    }

    private compiler_index_document(uri: string, text: string) {
        const filename = uri.includes("://") ? uri.split("://", 2)[1] : uri;
        this.tracer(`espls/index: ${filename}`);

        try {
            const input = new InputText({ text, filename });
            const compiler = new Compiler(input);
            const program = compiler.compile();

            const tokens: Token[] = compiler.context.tokens;

            this._documents[uri] = text;
            this._documents[`${uri}#tokens`] = tokens;
            this.tracer(`espls/tokens: ${tokens.length}`);

            this._documents[`${uri}#program`] = program;
            this.tracer(`espls/program: ${(program as any)?.constructor?.name ?? typeof program}`);

            this._documents[`${uri}#context`] = compiler.context;
        } catch (e: any) {
            this.tracer(`espls/error: ${e?.message ?? String(e)}`, true);
        }
    }

    private compiler_hover(uri: string, line: number, character: number): string | null {
        this.tracer(`espls/hover: ${uri} @ (${line + 1},${character + 1})`);

        const context: Context | undefined = this._documents[`${uri}#context`];
        if (!context) {
            this.tracer("espls/hover: context not found");
            return null;
        }

        const tokens: Token[] = context.tokens;
        const token = tokens.find(
            (v) => v.line === line + 1 && v.character <= character && character < v.character + (v.value?.length ?? 0)
        );
        if (!token) return "...";

        let hint = `**token** \`${token.value}\` of type \`${(token as any).type}\`\n\n`;
        const hover_name = token.value;

        const variables: Record<string, Variable> = (context as any).variables;
        for (const [name, v] of Object.entries(variables)) {
            if (name.endsWith("|" + hover_name)) {
                hint += `**variable** \`${name}\` of type \`${(v as any).type.c()}\`\n\n`;
                break;
            }
        }

        const formatArguments = (args: Variable[] | undefined): string => {
            const parts = (args ?? []).map((v) => (v as any).c());
            return `(${parts.join(", ")})`;
        };

        const procedures: Record<string, PROCEDURE> = (context as any).procedures;
        for (const [name, procedure] of Object.entries(procedures)) {
            if ((procedure as any).name === hover_name) {
                const args = formatArguments((procedure as any).arguments);
                hint += `**procedure** \`${name}${args}\`\n`;
                break;
            }
        }

        const functions: Record<string, FUNCTION> = (context as any).functions;
        for (const [name, fn] of Object.entries(functions)) {
            if ((fn as any).name === hover_name) {
                const t = (fn as any).type.c();
                if (fn instanceof BuiltinFunction) {
                    hint += `**builtin function** \`${name} ${t}\`\n\n`;
                } else {
                    const args = formatArguments((fn as any).arguments);
                    hint += `**function** \`${name} ${t} ${args}\`\n\n`;
                }
            }
        }

        return hint;
    }

    private on_initialize(id: JSONRPCRequest["id"], _params: any) {
        const capabilities = {
            capabilities: {
                hoverProvider: true,
                textDocumentSync: {
                    openClose: true,
                    change: TextDocumentSyncKind.Full,
                },
            },
        };
        this.respond(id, capabilities);
    }

    private on_initialized(_params: any) {}
    private on_shutdown(id: JSONRPCRequest["id"]) {
        this.respond(id, null);
    }
    private on_exit() {
        process.exit(0);
    }

    private on_did_open(params: any) {
        const td = params["textDocument"];
        const uri: string = td["uri"];
        const text: string = td["text"];
        this._documents[uri] = { text, version: td?.version ?? 0 };
        this.compiler_index_document(uri, text);
    }

    private on_did_change(params: any) {
        const uri: string = params["textDocument"]["uri"];
        const changes = params?.contentChanges ?? [];
        if (Array.isArray(changes) && changes.length > 0) {
            const text: string = changes[changes.length - 1]?.text ?? "";
            this._documents[uri] = {
                text,
                version: params?.textDocument?.version ?? 0,
            };
            this.compiler_index_document(uri, text);
        }
    }

    private on_did_close(params: any) {
        const uri: string = params["textDocument"]["uri"];
        delete this._documents[uri];
        delete this._documents[`${uri}#tokens`];
        delete this._documents[`${uri}#program`];
        delete this._documents[`${uri}#context`];
    }

    private on_hover(id: JSONRPCRequest["id"], params: any) {
        const uri: string = params["textDocument"]["uri"];
        const line: number = params["position"]["line"];
        const character: number = params["position"]["character"];
        const response = this.compiler_hover(uri, line, character);
        if (response == null) return this.respond(id, null);
        this.respond(id, { contents: { kind: "markdown", value: response } });
    }

    public handleMessage(msg: JSONRPCMessage) {
        if (!("method" in msg)) return;
        const method = msg.method;
        const id = (msg as JSONRPCRequest).id;

        switch (method) {
            case "initialize":
                this.on_initialize(id, (msg as JSONRPCRequest).params ?? {});
                break;
            case "initialized":
                this.on_initialized((msg as JSONRPCRequest).params ?? {});
                break;
            case "shutdown":
                this.on_shutdown(id);
                break;
            case "exit":
                this.on_exit();
                break;
            case "textDocument/didOpen":
                this.on_did_open((msg as JSONRPCRequest).params ?? {});
                break;
            case "textDocument/didChange":
                this.on_did_change((msg as JSONRPCRequest).params ?? {});
                break;
            case "textDocument/didClose":
                this.on_did_close((msg as JSONRPCRequest).params ?? {});
                break;
            case "textDocument/hover":
                this.on_hover(id, (msg as JSONRPCRequest).params ?? {});
                break;
            default:
                if (id !== undefined) this.respond(id, null);
                break;
        }
    }
}

function runStdioServer() {
    const server = new EasyServer();

    let buf = Buffer.alloc(0);

    const tryParse = () => {
        while (true) {
            const sep = buf.indexOf("\r\n\r\n");
            if (sep === -1) return;
            const header = buf.slice(0, sep).toString("ascii");
            const m = /content-length:\s*(\d+)/i.exec(header);
            if (!m) {
                buf = buf.slice(sep + 4);
                continue;
            }
            const len = parseInt(m[1], 10);
            const startBody = sep + 4;
            const endBody = startBody + len;
            if (buf.length < endBody) return;
            const body = buf.slice(startBody, endBody).toString("utf8");
            buf = buf.slice(endBody);

            try {
                const msg = JSON.parse(body) as JSONRPCMessage;
                server.handleMessage(msg);
            } catch (e) {
                console.error("espls/parse error:", e);
            }
        }
    };

    process.stdin.on("data", (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        tryParse();
    });

    process.stdin.on("end", () => process.exit(0));
    process.stdin.resume();
}

if (require.main === module) {
    runStdioServer();
}
