import { spawn } from "child_process";
import * as fs from "fs";
import * as vscode from "vscode";
import { LanguageClient, LanguageClientOptions, ServerOptions, StreamInfo, Trace } from "vscode-languageclient/node";

let client: LanguageClient | undefined;

export async function activate(context: vscode.ExtensionContext) {
    const config = vscode.workspace.getConfiguration("easy");
    const python = context.extensionPath + "/.venv/bin/python";
    const server = context.extensionPath + "/server.py";

    if (!fs.existsSync(server)) {
        throw new Error(
            `Easy LSP: server script not found at ${server}. ` +
                `Check your "easy.serverPath" setting and that the VSIX ` +
                `includes the file.`
        );
    }

    let child = spawn(python, [server], { stdio: ["pipe", "pipe", "pipe"] });

    child.stderr.on("data", (chunk) => {
        console.error("[Easy LSP server stderr]", chunk.toString());
    });
    child.on("error", (err) => {
        vscode.window.showErrorMessage(
            `Failed to start Easy LSP server: ${err.message}\npython="${python}", server="${server}"`
        );
    });

    const serverOptions: ServerOptions = async () => {
        return { reader: child.stdout!, writer: child.stdin! } as StreamInfo;
    };

    const clientOptions: LanguageClientOptions = {
        documentSelector: [{ language: "easy", scheme: "file" }],
        synchronize: {
            fileEvents: vscode.workspace.createFileSystemWatcher("**/*.easy"),
        },
        outputChannelName: "Easy LSP",
        traceOutputChannel: vscode.window.createOutputChannel("Easy LSP Trace"),
    };

    client = new LanguageClient("easy", "Easy LSP", serverOptions, clientOptions);
    client.setTrace(Trace.Verbose);

    // Dispose the client and kill the child on shutdown
    context.subscriptions.push(client);
    context.subscriptions.push(
        new vscode.Disposable(() => {
            try {
                if (child && !child.killed) child.kill();
            } catch {}
        })
    );

    await client.start();
}

export async function deactivate(): Promise<void> {
    if (client) await client.stop();
}
