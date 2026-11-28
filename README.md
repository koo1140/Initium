# Initium Chat

Standalone chat app based on the chat experience from Simplicity. It includes its own account registration/login, conversation history, and optional cloud model integration.

Each chat keeps an activity log of the assistant's decisions: the answer, generated title, highlight pass, follow-up suggestions and retries. The header's activity pill lists them with timestamps; click a row to see the token counts, the title/passage/suggestions it chose, and any failure or retry details.

## Run

From this folder, run `npm start` and open `http://localhost:3000`. The first launch creates `data/initium.db` and applies the account and conversation schema. Register an account to use the chat. Cloud chat requires `OPENROUTER_API_KEY`; without it the app still runs and chat answers with a clear "not configured" message.

Copy `.env.example` to `.env` for the available settings. Set `INITIUM_DATABASE_URL` only if you want to point the app at another libSQL database. By default all account and chat data stays in the local SQLite file.

## Layout

- `public/` — the only directory served over HTTP (pages, styles, scripts, images).
- `server/` — Express app, routes, controllers and the SQLite-backed services.
- `data/` — local database files, never served.

## Checks

```bash
npm run lint
npm test
```
