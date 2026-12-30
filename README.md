# @modularmachinery/pi-supermemory

Self-owned, open-source [Supermemory](https://supermemory.ai) v5 memory extension for the [Pi](https://github.com/earendil-works/pi-coding-agent) coding agent (`v1.12+`).

Built for credit safety, prompt-cache preservation, and privacy.

## Install

```bash
pi install npm:@modularmachinery/pi-supermemory
```

## Configuration

Auth resolution order:
1. `SUPERMEMORY_API_KEY` environment variable
2. `~/.pi/agent/supermemory.json` (set `chmod 600 ~/.pi/agent/supermemory.json`)

Example `~/.pi/agent/supermemory.json`:

```json
{
  "apiKey": "sm_...",
  "baseUrl": "https://api.supermemory.ai",
  "userId": "arthur",
  "autoRecall": "hybrid",
  "autoSearchPerTurn": false,
  "autoCapture": false,
  "maxContextChars": 4000,
  "searchThreshold": 0.5,
  "addInstructions": "Optional custom guidance appended to the tool's add rules"
}
```

### Environment Variables

| Variable | Effect |
| --- | --- |
| `SUPERMEMORY_API_KEY` | Overrides `apiKey` from config file |
| `SUPERMEMORY_BASE_URL` | Overrides `baseUrl` |
| `SUPERMEMORY_AUTO_SEARCH_PER_TURN` | `"1"` / `"true"` enables per-turn semantic search |
| `SUPERMEMORY_AUTO_CAPTURE` | `"1"` / `"true"` enables automatic capture on `agent_end` |
| `SUPERMEMORY_REPO_TAG` | Overrides the derived project namespace |
| `SUPERMEMORY_ISOLATE_WORKTREES` | `"true"` keys git worktrees by worktree path instead of main repo / remote |

If no API key is configured, the extension disables itself cleanly with a single warning on `session_start` and makes zero network calls.

## Modes

### Default: Credit-Safe Hybrid (`autoRecall: "hybrid"`)
- **Session-start preload:** Fetches `user` and `project` profiles once per session and injects them as a hidden custom message (`display: false`) on the first `before_agent_start`. Never mutates `systemPrompt`, preserving prompt caching.
- **Post-compaction reinjection:** Re-injects the profile preload on the turn after `session_compact`.
- **On-demand tool & commands:** Use the `supermemory` tool, `/remember`, and `/forget` when needed.
- Set `"autoRecall": "off"` to disable preloading completely.

### Opt-In: Full Auto (disabled by default)
- `autoSearchPerTurn: true`: Searches the project namespace on every user prompt (≥ 10 chars after stripping `<private>` blocks) and attaches a `Relevant memories` section.
- `autoCapture: true`: Stores the last user/assistant exchange on `agent_end` (stripped of `<private>` blocks, capped at 8,000 chars).

## Agent Tool: `supermemory`

Single tool supporting four actions across `project` (default) and `user` scopes:
- `search` — semantic search (`query`, optional `limit` 1–20, default 5)
- `add` — store a durable fact, decision, or preference (`content`)
- `profile` — inspect static and dynamic profile entries
- `forget` — delete by `memory_id`, or pass `query` only for a safe `dryRun: true` preview (never deletes semantically without an explicit `memory_id`)

## Slash Commands

- `/remember [--user] <text>` — store a memory in project scope (or user scope with `--user`).
- `/forget [--user] <query>` — preview semantic matches, pick one or all via interactive selector, confirm, and delete by ID.
- `/supermemory-org [text|clear]` — view or edit Supermemory's organization-wide `organizationalContext` in Pi's multi-line editor (no args), set it directly (`<text>`), or clear it (`clear`). Requires an admin/owner API key; applies to new writes only.

## Namespaces

- **Project (`project`, default):** Derives `repo_<sanitized-name>__<sha256-16>` from the normalized `origin` Git remote (or local realpath when no remote exists; worktrees share their main checkout unless `SUPERMEMORY_ISOLATE_WORKTREES=true`), matching the official Supermemory Antigravity, Claude Code, Codex, Cursor, and OpenCode plugins so all agents share one project memory space. Override with `SUPERMEMORY_REPO_TAG`.
- **User (`user`):** `user_<sanitized-userId>` for cross-project personal preferences.

## Privacy & Cost Restraint

- All outbound writes strip `<private>...</private>` blocks (case-insensitive, multiline, including unclosed `<private>` tags to end of string).
- Zero telemetry and zero hidden network calls.
- API keys are never logged or included in formatted error messages.
- Uses default async ingestion (never passes `dreaming: "instant"`).

## License

MIT
