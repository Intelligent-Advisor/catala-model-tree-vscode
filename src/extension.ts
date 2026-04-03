import * as vscode from 'vscode';
import * as fs from 'fs';

interface EnumDef {
  name: string;
  values: string[];
}

interface StructField {
  name: string;
  type: string;
  kind: 'data';
  valueList: boolean;
}

interface StructDef {
  name: string;
  fields: StructField[];
}

interface ScopeField {
  name: string;
  type: string;
  kind: 'input' | 'output' | 'internal';
  valueList: boolean;
}

interface ScopeDef {
  name: string;
  inputs: ScopeField[];
  outputs: ScopeField[];
  internals: ScopeField[];
}

interface ParsedModel {
  enums: EnumDef[];
  structures: StructDef[];
  scopes: ScopeDef[];
}

let activePanel: vscode.WebviewPanel | undefined;

export function activate(context: vscode.ExtensionContext) {
  const openCommand = vscode.commands.registerCommand('catalaModelTree.open', async () => {
    activePanel = createPanel(context);
    await rebuild(activePanel);
  });

  const rebuildCommand = vscode.commands.registerCommand('catalaModelTree.rebuild', async () => {
    if (activePanel) {
      await rebuild(activePanel);
    } else {
      vscode.window.showInformationMessage('Catala Model Tree is not open.');
    }
  });

  context.subscriptions.push(openCommand, rebuildCommand);
}

export function deactivate() {}

function createPanel(context: vscode.ExtensionContext): vscode.WebviewPanel {
  const panel = vscode.window.createWebviewPanel(
    'catalaModelTree',
    'Catala Model Tree',
    vscode.ViewColumn.One,
    {
      enableScripts: true,
      retainContextWhenHidden: true
    }
  );

  panel.onDidDispose(() => {
    if (activePanel === panel) {
      activePanel = undefined;
    }
  });

  panel.webview.onDidReceiveMessage(async (message) => {
    if (message.command === 'rebuild') {
      await rebuild(panel);
    }
  });

  return panel;
}

async function rebuild(panel: vscode.WebviewPanel): Promise<void> {
  const rootPath = vscode.workspace.workspaceFolders?.[0]?.uri;
  if (!rootPath) {
    panel.webview.html = '<html><body><p>No workspace folder open.</p></body></html>';
    return;
  }

  const config = vscode.workspace.getConfiguration('catalaModelTree');
  const includeEnums = config.get<boolean>('includeEnums', true);
  const includeStructures = config.get<boolean>('includeStructures', true);
  const includeScopes = config.get<boolean>('includeScopes', true);
  const rootScopes = config.get<string[]>('rootScopes', []);
  const patterns = config.get<string[]>('modelFiles', ['src/**/*.catala_en']);

  const files = await findFiles(patterns);
  const data = parseCatalaFiles(files);

  if (rootScopes.length > 0) {
    data.scopes = data.scopes.filter((s) => rootScopes.includes(s.name));
  }

  panel.webview.html = renderHtml(panel.webview, {
    enums: includeEnums ? data.enums : [],
    structures: includeStructures ? data.structures : [],
    scopes: includeScopes ? data.scopes : []
  });
}

async function findFiles(patterns: string[]): Promise<vscode.Uri[]> {
  const out: vscode.Uri[] = [];
  for (const pattern of patterns) {
    const matches = await vscode.workspace.findFiles(pattern, '**/node_modules/**');
    out.push(...matches);
  }
  return out;
}

function parseCatalaFiles(files: vscode.Uri[]): ParsedModel {
  const enums = new Map<string, EnumDef>();
  const structures = new Map<string, StructDef>();
  const scopes = new Map<string, ScopeDef>();

  for (const file of files) {
    if (!fs.existsSync(file.fsPath)) continue;
    const text = fs.readFileSync(file.fsPath, 'utf8');
    parseCatalaText(text, enums, structures, scopes);
  }

  const enumNames = new Set(enums.keys());
  for (const struct of structures.values()) {
    for (const field of struct.fields) {
      field.valueList = isValueListType(field.type, enumNames);
    }
  }
  for (const scope of scopes.values()) {
    for (const field of [...scope.inputs, ...scope.outputs, ...scope.internals]) {
      field.valueList = isValueListType(field.type, enumNames);
    }
  }

  return {
    enums: mapToSortedArray(enums),
    structures: mapToSortedArray(structures),
    scopes: mapToSortedArray(scopes)
  };
}

function mapToSortedArray<T extends { name: string }>(map: Map<string, T>): T[] {
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function parseCatalaText(
  text: string,
  enums: Map<string, EnumDef>,
  structures: Map<string, StructDef>,
  scopes: Map<string, ScopeDef>
): void {
  const lines = text.split(/\r?\n/);
  let current: { kind: 'enum' | 'struct' | 'scope'; name: string } | null = null;

  const enumRe = /^\s*declaration\s+enumeration\s+([A-Za-z0-9_]+)\s*:/;
  const structRe = /^\s*declaration\s+structure\s+([A-Za-z0-9_]+)\s*:/;
  const scopeRe = /^\s*declaration\s+scope\s+([A-Za-z0-9_]+)\s*:/;

  for (const line of lines) {
    let m: RegExpExecArray | null;
    if ((m = enumRe.exec(line))) {
      current = { kind: 'enum', name: m[1] };
      if (!enums.has(current.name)) {
        enums.set(current.name, { name: current.name, values: [] });
      }
      continue;
    }
    if ((m = structRe.exec(line))) {
      current = { kind: 'struct', name: m[1] };
      if (!structures.has(current.name)) {
        structures.set(current.name, { name: current.name, fields: [] });
      }
      continue;
    }
    if ((m = scopeRe.exec(line))) {
      current = { kind: 'scope', name: m[1] };
      if (!scopes.has(current.name)) {
        scopes.set(current.name, { name: current.name, inputs: [], outputs: [], internals: [] });
      }
      continue;
    }

    if (!current) continue;

    if (current.kind === 'enum') {
      const enumItem = /^\s*--\s+(.+?)\s*$/.exec(line);
      if (enumItem) {
        enums.get(current.name)!.values.push(enumItem[1]);
      }
      continue;
    }

    if (current.kind === 'struct') {
      const field = /^\s*data\s+([A-Za-z0-9_]+)\s+content\s+(.+?)\s*$/.exec(line);
      if (field) {
        structures.get(current.name)!.fields.push({
          name: field[1],
          type: field[2].trim(),
          kind: 'data',
          valueList: false
        });
      }
      continue;
    }

    if (current.kind === 'scope') {
      const field = /^\s*(input|output|internal)\s+([A-Za-z0-9_]+)\s+content\s+(.+?)\s*$/.exec(line);
      if (field) {
        const entry: ScopeField = {
          name: field[2],
          type: field[3].trim(),
          kind: field[1] as ScopeField['kind'],
          valueList: false
        };
        const scope = scopes.get(current.name)!;
        if (entry.kind === 'input') scope.inputs.push(entry);
        else if (entry.kind === 'output') scope.outputs.push(entry);
        else scope.internals.push(entry);
      }
      continue;
    }
  }
}

function isValueListType(type: string, enumNames: Set<string>): boolean {
  const trimmed = type.replace(/^Mybenefits_model\./, '').trim();
  if (enumNames.has(trimmed)) return true;
  const listMatch = /^list\s+of\s+(.+)$/.exec(trimmed);
  if (listMatch && enumNames.has(listMatch[1].trim())) return true;
  return false;
}

function renderHtml(webview: vscode.Webview, data: ParsedModel): string {
  const nonce = String(Date.now());
  const styleUri = webview.asWebviewUri(vscode.Uri.file(`${__dirname}/../media/styles.css`));

  const enumsHtml = data.enums
    .map((e) => {
      const values = e.values.map((v) => `<li>${escapeHtml(v)}</li>`).join('');
      return `<details open><summary>${escapeHtml(e.name)} <span class="meta">enum</span></summary><ul>${values}</ul></details>`;
    })
    .join('');

  const structsHtml = data.structures
    .map((s) => {
      const fields = s.fields.map((f) => fieldLine(f)).join('');
      return `<details open><summary>${escapeHtml(s.name)} <span class="meta">structure</span></summary><ul>${fields}</ul></details>`;
    })
    .join('');

  const scopesHtml = data.scopes
    .map((s) => {
      const inputs = s.inputs.map((f) => fieldLine(f)).join('');
      const outputs = s.outputs.map((f) => fieldLine(f)).join('');
      const internals = s.internals.map((f) => fieldLine(f)).join('');
      return `
      <details open>
        <summary>${escapeHtml(s.name)} <span class="meta">scope</span></summary>
        <div class="group">
          <div class="group-title">Inputs</div>
          <ul>${inputs || '<li class="muted">(none)</li>'}</ul>
        </div>
        <div class="group">
          <div class="group-title">Outputs</div>
          <ul>${outputs || '<li class="muted">(none)</li>'}</ul>
        </div>
        <div class="group">
          <div class="group-title">Internals</div>
          <ul>${internals || '<li class="muted">(none)</li>'}</ul>
        </div>
      </details>
    `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link href="${styleUri}" rel="stylesheet" />
  <title>Catala Model Tree</title>
</head>
<body>
  <header>
    <div class="title">Catala Model Tree</div>
    <button id="rebuild">Rebuild</button>
  </header>
  <section>
    <h2>Enumerations</h2>
    ${enumsHtml || '<div class="muted">No enumerations found.</div>'}
  </section>
  <section>
    <h2>Structures</h2>
    ${structsHtml || '<div class="muted">No structures found.</div>'}
  </section>
  <section>
    <h2>Scopes</h2>
    ${scopesHtml || '<div class="muted">No scopes found.</div>'}
  </section>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.getElementById('rebuild').addEventListener('click', () => {
      vscode.postMessage({ command: 'rebuild' });
    });
  </script>
</body>
</html>`;
}

function fieldLine(field: ScopeField | StructField): string {
  const meta = [field.kind, field.valueList ? 'value list' : null].filter(Boolean).join(', ');
  return `<li><span class="field">${escapeHtml(field.name)}</span> : <span class="type">${escapeHtml(field.type)}</span> <span class="meta">${escapeHtml(meta)}</span></li>`;
}

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
