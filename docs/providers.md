# Providers

How Supaplane integrates each agent runtime. The provider seam lives under `packages/server/src/server/agent/providers/`. Each provider implements the `AgentClient` interface declared in `agent-sdk-types.ts`.

## MVP providers

1. **OpenCode** (`@opencode-ai/sdk`)
2. **Cursor** (`@agentclientprotocol/sdk` — ACP)
3. **Claude Code** (`@anthropic-ai/claude-agent-sdk`)

## Post-MVP

- **Codex** (custom JSON-RPC over stdio via `codex app-server`)
- **GitHub Copilot** (ACP via `copilot --acp`)
- **Pi / OMP** (custom line-JSON RPC via `pi --mode rpc` / `omp`)
- **Generic ACP** — any user-defined `extends: "acp"` provider via `~/.supaplane/config.json`

## Provider abstractions

### `AgentClient` interface

Every provider implements:

```ts
interface AgentClient {
  createSession(args): Promise<{ session: AgentSession; handle: PersistenceHandle }>;
  resumeSession(handle, overrides?): Promise<...>;
  listModels(): Promise<ProviderModel[]>;
  listModes(): Promise<ProviderMode[]>;
  listImportableSessions(): Promise<ImportableSession[]>;
  getDiagnostic?(): Promise<{ diagnostic: string }>;
}
```

### `PersistenceHandle`

```ts
interface PersistenceHandle {
  provider: string; // "opencode" | "claude" | ...
  sessionId: string; // the upstream provider's session id
  metadata?: Record<string, unknown>; // cwd, model, modeId, thinkingOption, systemPrompt
}
```

Stored per-session at `~/.supaplane/agents/<sanitized-cwd>/<session-id>.json`. Lets clients resume across daemon restarts without re-supplying config.

### Two integration styles

| Style                         | Mechanism                                                                                                                                           | Used by                                                           |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **Direct (custom transport)** | Spawn the provider binary and speak a provider-specific protocol over stdio                                                                         | OpenCode (HTTP SDK), Claude (SDK), Codex (JSON-RPC), Pi/OMP (RPC) |
| **ACP**                       | Spawn the provider's ACP binary and speak [Agent Client Protocol](https://agentclientprotocol.com) NDJSON over stdio via `@agentclientprotocol/sdk` | Copilot, Cursor, generic `extends: "acp"`                         |

### Adding a new provider via config (Paseo pattern)

```jsonc
// ~/.supaplane/config.json
{
  "agents": {
    "providers": {
      "cursor": {
        "extends": "cursor",
        "command": ["cursor-agent", "acp"],
      },
      "gemini-cli": {
        "extends": "acp",
        "command": ["gemini", "--acp"],
      },
    },
  },
}
```

`extends: "acp"` is the extensibility escape hatch — any ACP-speaking agent CLI works without code changes.

## ACP approval

Cursor and generic ACP providers select `allow_once`, then `allow_always`, then the first offered option, and still emit `permission_request`. Set `providerParams.approval` to `interactive` on a `cursor` or `acp` override to hold that request until the client sends `permission.resolve`. The session status is `waiting` until the decision. `session.list` and `session_state` include the still-open request from the daemon's PermissionGate so a reconnecting client can restore it; a second client that already decided (or a `session.abort` that cancels the turn) clears that snapshot, answers the agent as cancelled, moves the session to `idle` and rejects a duplicate `permission.resolve`. The mobile workspace list marks that session as needing attention, and the mobile session shows the request reason plus the offered choices. Allow once, always allow, and deny each send `permission.resolve` for that request id. `allow` selects `allow_once`, `always_allow` selects `allow_always`, and `deny` selects `reject_once`. A decision with no matching option cancels the request. Omitting the parameter keeps automatic approval.

## Auth stance

**Supaplane never manages API keys.** Each provider CLI reads its own creds (`~/.claude`, `~/.codex/auth.json`, etc.). The daemon inherits the user's shell env via `createProviderEnvSpec`.

## Tool-call normalisation

Provider-native tool calls are mapped to `ToolCallDetail` via per-provider mappers. ACP providers use the base class's `toolSnapshotTransformer` hook; direct providers implement their own mappers (e.g. `claude/tool-call-mapper.ts`, `opencode/tool-call-mapper.ts`, `pi/tool-call-mapper.ts`).

## Reference

- Protocol types: `packages/protocol/src/provider-manifest.ts`
- Research notes (one-obsidian): `Notes/2026-06-26 - Spanner - Paseo Agent Runtime Integrations (provider map).md`

## Inline MCP Apps in Claude sessions

To enable an app, add an entry to the top-level `mcpApps` list in the daemon user’s
`~/.supaplane/config.json` and restart the daemon. For example, for a trusted local
stdio server with a read-only `today` tool and a `complete` action:

```json
{
  "mcpApps": [
    {
      "id": "tasks",
      "command": "/absolute/path/to/tasks-server",
      "args": [],
      "entry": "today",
      "actions": ["complete"]
    }
  ]
}
```

This grants the daemon permission to run the configured executable as the local
user and to invoke the entry tool with model-supplied arguments. Only configure
servers and entry tools you trust. The server's read-only annotation is a hint.
Use a separate executable per trust boundary. Workspace files cannot register
apps through the tool. No apps are configured by default.

Claude can call `mcp_app_open({server: "tasks", arguments: {}})`. The entry must
advertise a UI resource (`_meta.ui.resourceUri` or `_meta["ui/resourceUri"]`),
allow model visibility and declare `readOnlyHint: true`. The daemon reads the
matching `ui://` resource as `text/html;profile=mcp-app`. Use self-contained HTML
(up to 524288 characters) and small tool results (32768 serialised characters).
The combined snapshot is limited to 614400 bytes. The daemon holds up to 16
active or opening app connections until server exit or session disposal.

When Claude requests permission to open the app, review the server and arguments
in the composer area. **Allow once** approves only that invocation. **Deny**,
cancellation and session disposal grant no permission. The app's later tool
calls require their own decisions.

Choose **Open app** in the web transcript. This implements a subset of the
[2026-01-26 MCP Apps protocol](https://modelcontextprotocol.io/extensions/apps/overview)
with initialisation, tool input and result notifications, ping and tool calls.
The scripts-only frame has an opaque origin, a restrictive CSP and no direct
daemon credentials. The bridge does not offer file access, external links,
model messages or resource reads. CSP limits subrequests and is not a general
network firewall. Ordinary HTML replies have no bridge.

The web host asks for confirmation outside the frame for each action. Trusted
daemon clients can issue RPCs directly. The daemon independently restricts calls
to the live session, original app and configured app-visible tool names. Leave
`actions` empty for a read-only view.

The latest visual reply stores the initial HTML, arguments and tool result,
including result metadata, in the local session snapshot. Connected clients
can receive these values. Keep secrets out of app content. A web reconnect
checks the original connection. A resumed session can show the snapshot with
actions disabled. Reopening does not replay calls or preserve DOM state.
For a local simulation, try **Workbench / Agent transcript apps / Embedded Tasks**
in Storybook.
