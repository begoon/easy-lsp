import * as path from "path";
import * as vscode from "vscode";
import { LanguageClient, LanguageClientOptions, ServerOptions, TransportKind } from "vscode-languageclient/node";

let client: LanguageClient;

export async function activate(context: vscode.ExtensionContext) {
    const serverModule = context.asAbsolutePath(path.join("out", "server.js"));

    const serverOptions: ServerOptions = {
        run: { command: process.execPath, args: [serverModule], transport: TransportKind.stdio },
        debug: {
            command: process.execPath,
            args: [serverModule /* "--inspect=6009" */],
            transport: TransportKind.stdio,
        },
    };

    const clientOptions: LanguageClientOptions = {
        documentSelector: [{ scheme: "file", language: "easy" }],
    };

    client = new LanguageClient("easyLsp", "Easy LSP", serverOptions, clientOptions);
    context.subscriptions.push(client);
    await client.start();
}

export async function deactivate(): Promise<void> {
    if (client) {
        await client.stop();
    }
}
