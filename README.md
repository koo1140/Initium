# Initium Chat

Standalone chat app based on the chat experience from Simplicity. It includes its own account registration/login, conversation history, and optional cloud model integration.

Answers and chat titles default to **DeepSeek V4.1 Flash 1017** through the OpenCode Go plan, and each account can choose a different provider/model for answers and titles in Settings (OpenCode Go, or OpenRouter when the server has a key). An empty model field uses that provider's server default. Highlights and follow-up suggestions no longer cost separate model calls: the main answer prompt emits a lean inline syntax, and the server splits the metadata out before saving/streaming the reply.

The header pill shows a simplified context-window meter (tokens in use and percentage of the window); clicking it opens a small input / tools / output breakdown of the latest request plus a cumulative session breakdown (input, tools, output, thinking) for the whole chat. Previous replies and tool payloads are counted under their own categories instead of being relabeled as fresh input, and retries/edits drop the replaced reply from the session total. During a reply, model reasoning appears in a collapsed "Thought" element and all tool calls for the turn collapse into one "Existed for x sec · y actions" group. The composer also has an effort selector (Chat, Mini agent, Agent) and image attachments that are sent to the model as multimodal input.

The assistant also has a terminal tool (`run_command`) that can run shell commands in the project workspace, with a timeout and capped output. It is enabled outside production by default and stays off in production unless `INITIUM_SHELL_ENABLED=true` is set. This is real command execution as the server user, available to anyone who can chat with the server — only enable it on a host you control. Output is capped at 100,000 characters per stream by default; set `INITIUM_SHELL_MAX_OUTPUT_CHARS` to change that.

`run_command` also takes `max_output_chars` per call, so a noisy command can return more (or less) than the server default without changing it.

File tools (`list_files`, `read_file`, `grep`, `write_file`, `edit_file`) let the assistant read and change project files directly, scoped to the workspace. They are enabled outside production by default and stay off in production unless `INITIUM_FILE_TOOLS_ENABLED=true` is set. Two of them are built for large files: `read_file` can centre a window on a line with `around` and `context`, and `edit_file` can rewrite `start_line`..`end_line` without the caller copying the old text back. `grep` searches file contents with a regular expression and returns line numbers, so the assistant can find the place to edit without reading whole files.

The web tool (`fetch_url`) lets the assistant fetch a page or API response when the answer depends on something outside the workspace. It is enabled outside production by default and off in production unless `INITIUM_WEB_TOOL_ENABLED=true` is set. It refuses loopback, private, link-local and cloud-metadata addresses (including on redirects), reads only text-like responses, and caps the body at 200,000 bytes by default (`max_bytes`, ceiling 5 MB).

A reply keeps generating on the server if the browser tab is closed or another chat is opened. When the chat is reopened, the transcript reloads with the finished reply; if the turn is still running, the chat subscribes to the turn's live event stream, replays the work already done (rounds, tool steps and streamed prose), and then follows the rest of the turn as it happens. There is no generic "still working" placeholder to sit through.

## Identity

The default identity ships as `archive/INITIUM.md`. The working identity is `INITIUM.md` in the project root: it is git-ignored, so personal notes never conflict on a pull, and it is read at the start of every turn and added to the system prompt behind the built-in rules (tools, reply markup). The assistant therefore wakes up knowing who it is, how it speaks and where it lives. Editing the file takes effect on the next message — no restart, no code change. An empty file leaves the built-in prompt standing alone.

If the working file is missing, the server restores it from the archive automatically, so a fresh checkout starts with the default personality. **Settings → General → Reset personality** does the same thing on demand: it copies the archived default over the current `INITIUM.md`. If the archive is missing too and file tools are enabled, the assistant is told to create an identity before doing anything else.

Point `INITIUM_IDENTITY_FILE` at another file and `INITIUM_IDENTITY_ARCHIVE` at another base (relative paths resolve against the project root) to use a different pair, and set `INITIUM_IDENTITY_ENABLED=false` to ignore the identity entirely.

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
- `archive/` — shipped defaults, including the identity base used on first run and by Reset personality.

## Checks

```bash
npm run lint
npm test
```
