# paseo-annotation

Codex-style inline conversation annotations for [Paseo](https://paseo.sh).

Select any snippet in an agent session, attach an optional comment, accumulate multiple numbered annotations with persistent highlights, review or edit them from the composer pill popover, and submit all annotations together with your next message.

## Features

- **Inline text selection toolbar (Desktop & Web)**: Highlight text in an agent conversation to reveal a floating `Add to chat` | `Quick add` pill.
- **Inline comment bar**: Clicking `Add to chat` (or pressing `Alt+A` / `Cmd+Shift+A` / `Ctrl+Shift+A`) opens a floating `"Add an optional comment..."` bar above the highlighted text. Press `Enter` to save (`Shift+Enter` for newline, IME-safe for CJK input) or `Esc` to cancel.
- **React-safe highlights & numbered badges**: Annotated passages stay highlighted in blue with clickable numbered badges (`1`, `2`, ...) rendered in a non-mutating overlay layer so Paseo's React transcript, streaming, and chat find stay untouched. Click any badge to edit or delete its comment.
- **Composer attachment & popover**:
  - Annotations attach automatically as a single composer attachment chip (`N annotations [x]`) and submit cleanly with your next message.
  - Clicking the `N annotations` composer pill opens a Codex-style popover listing each numbered quote and user comment with inline **Edit**, **Delete**, **Clear**, and **Insert as text** actions.
  - Submitting your prompt or dismissing `[x]` automatically clears annotations and highlights.
- **Cross-platform mobile support**: On iOS and Android, the `Annotate` composer pill opens a native sheet with quick-pick chips from recent assistant paragraphs so you can annotate without desktop text selection.
- **Slash command & Command Center**:
  - `/annotate [comment]` — annotates the current selection (or opens the Annotations agent panel if nothing is selected).
  - Command Center actions: **Annotate selected text**, **Insert annotations into prompt**, and **Clear all annotations**.

## Prompt Format

When you submit your message, Paseo sends the attached annotation block alongside your prompt:

```markdown
<annotations>
1. Selected text:
> 个任务现在各有且仅有 1
User comment:
回家就回家

2. Selected text:
> 载已经核验了 125 个任务，每个都拿到了对
User comment:
test
</annotations>
```

## Installation

Requires **Paseo >= 0.19.0** with plugins enabled (`Settings → Plugins → Enable plugins`).

Install directly from GitHub:

```bash
paseo plugin install github:zzbyy/paseo-annotation
```

Or install from a local clone for development:

```bash
git clone https://github.com/zzbyy/paseo-annotation.git
cd paseo-annotation
paseo plugin install "$(pwd)"
```

After making edits locally:

```bash
npm run typecheck
paseo plugin reload paseo-annotation
```

### Auto-Restore Across Managed Config Resets

On boxes where `paseo` regenerates `~/.paseo/config.json` on startup or update, run the idempotent helper script (e.g. from a `systemd --user` timer):

```bash
node scripts/ensure-installed.mjs
node scripts/ensure-installed.mjs --dry-run --json
```

When `pluginsEnabled` is already `true` and `paseo-annotation` is already `running`, it exits immediately as a no-op; otherwise it re-enables plugins, reloads Paseo, and reinstalls or reloads the plugin automatically.

## Development

```bash
npm install --include=dev
npm run typecheck
bun test
```

## Architecture

- `shared/annotations.ts` — Zod schemas, RPC contracts, attachment source definition, and prompt formatting.
- `server/store.ts` & `index.server.ts` — Daemon-side in-memory store for attachment search plus `agent.turn.before` / `agent.archive.after` cleanup hooks.
- `client/store.ts` & `client/composer-sync.tsx` — Per-agent reactive store, focused agent resolution, and composer attachment lifecycle sync.
- `client/web.ts` — Web/Electron-only (`Platform.OS === "web"`) selection toolbar, floating comment bar, scroll-clipped highlight overlays, and numbered badges.
- `client/popover.tsx` & `client/panel.tsx` — Cross-platform React Native UI for reviewing, editing, deleting, and manually adding annotations.
- `index.client.tsx` — Registers attachment source, composer pill, headless composer sync item, agent panel, `/annotate` slash command, and Command Center actions.
