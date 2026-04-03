# Catala Model Tree (VS Code Extension)

A lightweight VS Code extension that parses Catala `catala-metadata` declarations and displays a tree of:
- Enumerations (value lists)
- Structures (data fields)
- Scopes (inputs/outputs/internals)

## Quick Start
1. Open the repo in VS Code.
2. Open a second VS Code window: File → Open Folder → `tools/catala-model-tree-vscode`.
3. Run `npm install` (or `pnpm install`).
4. Press `F5` to launch the Extension Development Host.
5. Run the command: `Catala Model Tree: Open`.

Use the **Rebuild** button to re-parse files after model changes.

## Settings
- `catalaModelTree.modelFiles`: glob patterns (workspace relative) for Catala files to parse.
  - Default: `src/**/*.catala_en`
- `catalaModelTree.includeScopes`: include scope declarations (default `true`).
- `catalaModelTree.includeStructures`: include structure declarations (default `true`).
- `catalaModelTree.includeEnums`: include enumeration declarations (default `true`).
- `catalaModelTree.rootScopes`: optional list of scope names to include. Empty = all.
- `catalaModelTree.theme`: `auto`, `dark`, or `light`.

## Packaging
```bash
npm run compile
npm run package
```
This generates a `.vsix` you can install via VS Code → Extensions → Install from VSIX.

## Notes
- This parser is intentionally simple and relies on regexes. It is meant to be fast and easy to extend.
- It only reads `catala-metadata` declarations (`declaration enumeration/structure/scope`).
