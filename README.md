# easy-lsp (archived)

This repository is archived and no longer maintained. Its work continues in
the Easy compiler repository, which now holds a single VS Code extension
with both syntax highlighting and a language server:

- Install: [Easy on the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=alexander-demin.easy-lang)
  (`alexander-demin.easy-lang`)
- Source: [begoon/easy/vscode](https://github.com/begoon/easy/tree/main/vscode)

The new extension's grammar is generated from the compiler and its language
server runs the compiler itself, so they stay in step with the language.
If you installed this extension from a `.vsix`, uninstall it before
installing the new one: both register the `easy` language.
