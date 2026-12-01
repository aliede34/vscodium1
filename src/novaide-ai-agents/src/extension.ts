import * as vscode from 'vscode';

interface AgentRole {
  id: number;
  name: string;
  systemPrompt: string;
}

const AGENT_ROLES: AgentRole[] = [
  {
    id: 1,
    name: 'Agent 1: Architect',
    systemPrompt: 'You are Agent 1 (Architect). Analyze the code/workspace structure, architecture, and design patterns for the user request. Be concise and actionable.'
  },
  {
    id: 2,
    name: 'Agent 2: Implementer',
    systemPrompt: 'You are Agent 2 (Implementer). Propose concrete code changes, functions, or refactors to solve the user request. Be concise and provide code.'
  },
  {
    id: 3,
    name: 'Agent 3: Reviewer',
    systemPrompt: 'You are Agent 3 (Reviewer). Check for bugs, edge cases, security issues, and performance bottlenecks related to the user request.'
  },
  {
    id: 4,
    name: 'Agent 4: Tester',
    systemPrompt: 'You are Agent 4 (Tester). Design unit/integration test cases and verification steps for the user request.'
  }
];

export function activate(context: vscode.ExtensionContext) {
  const provider = new NovaideAgentsViewProvider(context.extensionUri);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('novaide.agentsView', provider)
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('novaide.runParallelAgents', async () => {
      const prompt = await vscode.window.showInputBox({
        prompt: 'Enter task for all 4 Novaide AI Agents to run in parallel',
        placeHolder: 'e.g., Analyze this file and suggest improvements + tests'
      });
      if (prompt) {
        await provider.runAllAgents(prompt);
      }
    })
  );
}

export function deactivate() {}

class NovaideAgentsViewProvider implements vscode.WebviewViewProvider {
  private _view?: vscode.WebviewView;

  constructor(private readonly _extensionUri: vscode.Uri) {}

  public resolveWebviewView(webviewView: vscode.WebviewView) {
    this._view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = this._getHtml();

    webviewView.webview.onDidReceiveMessage(async (msg) => {
      if (msg.type === 'runAgents') {
        await this.runAllAgents(msg.prompt);
      }
    });
  }

  public async runAllAgents(userPrompt: string) {
    const config = vscode.workspace.getConfiguration('novaide.ai');
    const endpoint = config.get<string>('apiEndpoint') || 'https://api.openai.com/v1/chat/completions';
    const apiKey = config.get<string>('apiKey') || '';
    const model = config.get<string>('model') || 'gpt-4o-mini';

    // All 4 agents read the active editor context simultaneously
    const editor = vscode.window.activeTextEditor;
    const fileName = editor ? editor.document.fileName : 'No active file';
    const fileContent = editor ? editor.document.getText().slice(0, 8000) : '';

    const contextBlock = `Active File: ${fileName}\n\n\`\`\`\n${fileContent}\n\`\`\``;

    this._postMessage({ type: 'reset' });

    // Launch all 4 agents concurrently
    await Promise.all(
      AGENT_ROLES.map(async (agent) => {
        this._postMessage({ type: 'status', id: agent.id, status: 'Reading & Working...' });
        try {
          const response = await this._callLLM(endpoint, apiKey, model, agent.systemPrompt, `${userPrompt}\n\n${contextBlock}`);
          this._postMessage({ type: 'result', id: agent.id, status: 'Done', text: response });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          this._postMessage({ type: 'result', id: agent.id, status: 'Error', text: message });
        }
      })
    );
  }

  private async _callLLM(
    endpoint: string,
    apiKey: string,
    model: string,
    systemPrompt: string,
    userContent: string
  ): Promise<string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ],
        temperature: 0.3
      })
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`HTTP ${res.status}: ${errText}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? 'No response';
  }

  private _postMessage(message: unknown) {
    this._view?.webview.postMessage(message);
  }

  private _getHtml(): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>
    body { font-family: var(--vscode-font-family); padding: 10px; color: var(--vscode-foreground); }
    textarea { width: 100%; box-sizing: border-box; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); padding: 6px; border-radius: 4px; }
    button { margin-top: 8px; width: 100%; padding: 8px; background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; border-radius: 4px; cursor: pointer; font-weight: bold; }
    button:hover { background: var(--vscode-button-hoverBackground); }
    .grid { display: grid; grid-template-columns: 1fr; gap: 10px; margin-top: 12px; }
    .card { border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 8px; background: var(--vscode-editor-background); }
    .card-header { display: flex; justify-content: space-between; font-weight: bold; margin-bottom: 6px; font-size: 12px; }
    .status { opacity: 0.8; font-weight: normal; }
    .output { white-space: pre-wrap; font-size: 12px; max-height: 200px; overflow-y: auto; }
  </style>
</head>
<body>
  <textarea id="prompt" rows="3" placeholder="Görevi yazın (4 agent aynı anda okuyup çalışacak)..."></textarea>
  <button id="runBtn">4 Agent'ı Aynı Anda Çalıştır</button>
  <div class="grid">
    ${AGENT_ROLES.map(
      (a) => `
      <div class="card">
        <div class="card-header">
          <span>${a.name}</span>
          <span class="status" id="status-${a.id}">Idle</span>
        </div>
        <div class="output" id="output-${a.id}"></div>
      </div>`
    ).join('')}
  </div>
  <script>
    const vscode = acquireVsCodeApi();
    document.getElementById('runBtn').addEventListener('click', () => {
      const prompt = document.getElementById('prompt').value.trim();
      if (prompt) {
        vscode.postMessage({ type: 'runAgents', prompt });
      }
    });
    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type === 'reset') {
        [1, 2, 3, 4].forEach(id => {
          document.getElementById('status-' + id).textContent = 'Starting...';
          document.getElementById('output-' + id).textContent = '';
        });
      } else if (msg.type === 'status') {
        document.getElementById('status-' + msg.id).textContent = msg.status;
      } else if (msg.type === 'result') {
        document.getElementById('status-' + msg.id).textContent = msg.status;
        document.getElementById('output-' + msg.id).textContent = msg.text;
      }
    });
  </script>
</body>
</html>`;
  }
}
