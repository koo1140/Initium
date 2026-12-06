# Initium Chat

Standalone chat app based on the chat experience from Simplicity. It includes its own account registration/login, conversation history, and optional cloud model integration.

Answers and chat titles default to **DeepSeek V4.1 Flash 1017** through the OpenCode Go plan, and each account can choose a different provider/model for answers and titles in Settings (OpenCode Go, or OpenRouter when the server has a key). An empty model field uses that provider's server default. Highlights and follow-up suggestions no longer cost separate model calls: the main answer prompt emits a lean inline syntax, and the server splits the metadata out before saving/streaming the reply.

Each chat keeps an activity log of the assistant's decisions: the answer (including the highlighted passages and follow-up prompts it chose), the generated title and retries. The header's activity pill lists them with timestamps; click a row to see the token counts and details.

The assistant also has a terminal tool (`run_command`) that can run shell commands in the project workspace, with a timeout and capped output. It is enabled outside production by default and stays off in production unless `INITIUM_SHELL_ENABLED=true` is set. This is real command execution as the server user, available to anyone who can chat with the server — only enable it on a host you control. Output is capped at 100,000 characters per stream by default; set `INITIUM_SHELL_MAX_OUTPUT_CHARS` to change that.

File tools (`list_files`, `read_file`, `write_file`, `edit_file`) let the assistant read and change project files directly, scoped to the workspace. They are enabled outside production by default and stay off in production unless `INITIUM_FILE_TOOLS_ENABLED=true` is set.

A reply keeps generating on the server if the browser tab is closed or another chat is opened. When the chat is reopened, the transcript reloads with the finished reply; if the turn is still running, the chat subscribes to the turn's live event stream, replays the work already done (rounds, tool steps and streamed prose), and then follows the rest of the turn as it happens. There is no generic "still working" placeholder to sit through.

## Identity

`INITIUM.md` in the project root is the assistant's identity file. It is read at the start of every turn and added to the system prompt behind the built-in rules (tools, reply markup), so the assistant wakes up knowing who it is, how it speaks and where it lives. Editing the file takes effect on the next message — no restart, no code change. A missing or empty file is fine: the built-in prompt then stands alone.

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

## Layout

- `public/` — the only directory served over HTTP (pages, styles, scripts, images).
- `server/` — Express app, routes, controllers and the SQLite-backed services.
- `data/` — local database files, never served.

## Checks

```bash
npm run lint
npm test
```
