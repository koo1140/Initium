# Initium Chat

Standalone chat app based on the chat experience from Simplicity. It includes its own account registration/login, conversation history, and optional cloud model integration.

Answers and chat titles default to **DeepSeek V4.1 Flash 1017** through the OpenCode Go plan, and each account can choose a different provider/model for answers and titles in Settings (OpenCode Go, or OpenRouter when the server has a key). An empty model field uses that provider's server default. Highlights and follow-up suggestions no longer cost separate model calls: the main answer prompt emits a lean inline syntax, and the server splits the metadata out before saving/streaming the reply.

Each chat keeps an activity log of the assistant's decisions: the answer (including the highlighted passages and follow-up prompts it chose), the generated title and retries. The header's activity pill lists them with timestamps; click a row to see the token counts and details.

The assistant also has a terminal tool (`run_command`) that can run shell commands in the project workspace, with a timeout and capped output. It is enabled outside production by default and stays off in production unless `INITIUM_SHELL_ENABLED=true` is set. This is real command execution as the server user, available to anyone who can chat with the server — only enable it on a host you control. Output is capped at 100,000 characters per stream by default; set `INITIUM_SHELL_MAX_OUTPUT_CHARS` to change that.

`run_command` also takes `max_output_chars` per call, so a noisy command can return more (or less) than the server default without changing it.

File tools (`list_files`, `read_file`, `grep`, `write_file`, `edit_file`) let the assistant read and change project files directly, scoped to the workspace. They are enabled outside production by default and stay off in production unless `INITIUM_FILE_TOOLS_ENABLED=true` is set. Two of them are built for large files: `read_file` can centre a window on a line with `around` and `context`, and `edit_file` can rewrite `start_line`..`end_line` without the caller copying the old text back. `grep` searches file contents with a regular expression and returns line numbers, so the assistant can find the place to edit without reading whole files.

The web tool (`fetch_url`) lets the assistant fetch a page or API response when the answer depends on something outside the workspace. It is enabled outside production by default and off in production unless `INITIUM_WEB_TOOL_ENABLED=true` is set. It refuses loopback, private, link-local and cloud-metadata addresses (including on redirects), reads only text-like responses, and caps the body at 200,000 bytes by default (`max_bytes`, ceiling 5 MB).

A reply keeps generating on the server if the browser tab is closed or another chat is opened. When the chat is reopened, the transcript reloads with the finished reply; if the turn is still running, the chat subscribes to the turn's live event stream, replays the work already done (rounds, tool steps and streamed prose), and then follows the rest of the turn as it happens. There is no generic "still working" placeholder to sit through.

## Identity

`INITIUM.md` in the project root is the assistant's identity file. It is read at the start of every turn and added to the system prompt behind the built-in rules (tools, reply markup), so the assistant wakes up knowing who it is, how it speaks and where it lives. Editing the file takes effect on the next message — no restart, no code change. An empty file leaves the built-in prompt standing alone. If the file is missing and the file tools are enabled, the assistant is told to create it before doing anything else.

Point `INITIUM_IDENTITY_FILE` at another file (relative paths resolve against the project root) to use a different identity, and set `INITIUM_IDENTITY_ENABLED=false` to ignore it entirely.

## Run

From this folder, run `npm start` and open `http://localhost:3000` (or the `PORT` in `.env`). The first launch creates `data/initium.db` and applies the account and conversation schema. Register an account to use the chat.

Cloud chat and titles require credentials for the selected provider (`OPENCODE_API_KEY` by default, or `OPENROUTER_API_KEY` when that provider is chosen). Without them the app still runs, but chat answers say the assistant is not configured and titles are not generated.

Copy `.env.example` to `.env` for the available settings. Set `INITIUM_DATABASE_URL` only if you want to point the app at another libSQL database. By default all account and chat data stays in the local SQLite file.

## Reply syntax

The answer model is asked to:

- wrap each key prose passage in `==double equals==` (up to three per reply), and
- end with a single line of up to three follow-up prompts, introduced by `>>` and separated by `|`.

The server strips the `>>` line, turns its items into follow-up chips, leaves every valid `==...==` highlight in place for the renderer, and stores the reply. Code fences and inline code are left untouched.

## Agent Habitat

The Habitat page (`/habitat.html`, linked from the chat sidebar) is a persistent shared space that works independently of chat conversations. The first signed-in operator who opens it founds the one habitat and gets exactly one default agent; after that, the habitat can only be shared by inviting an existing Initium username and having that user accept. Members can view the habitat, add input particles and read outputs; only the owner can invite or remove people, create/configure agents, change habitat limits, or start/stop agents.

Add inputs with the composer on the left of the Habitat page. Particles are never deleted — reading one only records per-agent read state, so old and unprocessed particles always remain. Only the habitat owner can target a particle at one agent; member particles are always habitat-wide. The centre Gray Box plots particles as age-coded dots (fresh, last hour, today, older; dashed when no agent has read them) and agents as distinct shapes at their positions, with lines to their latest interaction. Hover or focus a dot or shape for a quick preview. The owner can drag an agent shape to reposition it, or use the arrow keys while it is focused; the position saves immediately and is also editable numerically in the agent form. The lists beside the box are the accessible text alternative, and everything can be filtered. On small screens the panels collapse into tabs.

A first-run card offers the two actions that matter: add an input or start an agent, and stays dismissed once closed. Agent cards show a relative countdown to their next wake. The manage panel's wake history lists scheduled, running, completed and failed wakes, with the previous error kept visible on a scheduled retry and a retry button on failed wakes. Action results and errors appear as dismissible toasts in the corner as well as in the page's live region. The header connection indicator turns green only while the event stream is live.

Running agents wake on durable scheduler timers (persisted in the database, so work resumes after a restart and expired run leases are reclaimed), observe the habitat, and decide for themselves what to do — including doing nothing and sleeping for an interval they choose. New accessible input can wake a sleeping agent early. A wake is never a mandatory task assignment.

Agents have no shell, file or external tools. Their capabilities are limited to habitat particle read/write, output write, agent communication, agent creation, and (only when the owner grants it) private memory writes. Every tool the model calls is re-validated against the agent's capabilities on the server. Agent-created agents start stopped, count against the habitat agent limit, and can only receive capabilities the habitat owner allows *and* the creating agent itself holds.

Resource limits (owner-configurable on the Habitat page, seeded from the environment): at most 8 agents per habitat (`HABITAT_MAX_ACTIVE_AGENTS`), 10 wake cycles per agent per hour (`HABITAT_MAX_WAKES_PER_HOUR`), 3 attempts per wake (`HABITAT_MAX_WAKE_ATTEMPTS`, with backoff from `HABITAT_RETRY_BASE_MS` and a `HABITAT_WAKE_LEASE_MS` run lease that a restart can reclaim), and 4 tool actions per wake cycle (`HABITAT_MAX_ACTIONS_PER_CYCLE`, with a `HABITAT_MAX_OUTPUT_TOKENS` per-call budget; the scheduler claims due wakes every `HABITAT_SCHEDULER_TICK_MS`). Failures land in the activity history and on the agent; the owner can retry a failed agent from the Habitat page.

### Habitat model configuration

Habitat agents default to **muse-ember-1.1-free** through OpenCode's Responses API at `https://opencode.ai/inference/openai/v1/responses` — a different transport from chat, which uses the Go Chat Completions endpoint. Set `HABITAT_RESPONSES_API_KEY` (or reuse `OPENCODE_API_KEY`; the key is read only on the server and never sent to the browser), and optionally `HABITAT_RESPONSES_BASE_URL`, `HABITAT_RESPONSES_MODEL`, or `HABITAT_ALLOWED_MODELS` (extra Responses model ids, comma separated) in `.env`. Each agent's model can be changed by the owner among the supported choices — the Responses models above, plus the existing chat providers (OpenCode Go and OpenRouter) through the chat transport. Every model call is recorded in the habitat activity history with its model, token usage and duration.

### Habitat API

All routes are under `/api/habitat` and require a signed-in session plus habitat membership (unauthenticated requests get `401`; creating the habitat happens implicitly for its founder on the first `GET /state`):

- `GET /state` — habitat, members, agents, recent particles/outputs/events/wakes, cursor positions and the supported model choices. Non-members get `403 NOT_MEMBER`; pending invitees get a minimal payload containing only their invitation.
- `POST /particles`, `GET /particles?after=<seq>` / `?before=<seq>` — persistent inputs (`targetAgentId` makes a particle private to one agent; owner only). `GET /outputs`, `POST /outputs` (owner).
- `GET/POST /agents`, `GET/PATCH/DELETE /agents/:id` (create/configure/archive are owner-only; archiving keeps the agent's particles and outputs), `POST /agents/:id/start|stop|retry|wake` (owner-only run control), `GET /wakes`, `POST /wakes/:id/retry` (owner).
- `POST /invitations` (owner, `{username}`), `POST /invitations/accept|decline` (invitee), `DELETE /invitations/:id` (owner), `GET /members`, `DELETE /members/:userId` (owner), `POST /leave`.
- `PATCH /` (owner habitat name/limits/capability boundaries).
- `GET /events?after=<seq>` and the live stream `GET /events/stream?after=<seq>` (SSE): after a reconnect with the last seen cursor, events replay from the append-only log and then follow live, so nothing is lost.

## Layout

- `public/` — the only directory served over HTTP (pages, styles, scripts, images).
- `server/` — Express app, routes, controllers and the SQLite-backed services.
- `data/` — local database files, never served.

## Checks

```bash
npm run lint
npm test
```
