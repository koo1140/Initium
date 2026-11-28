# Initium Chat

Standalone chat app based on the chat experience from Simplicity. It includes its own account registration/login, conversation history, optional cloud model integration, and in-browser local model support.

## Run

From this folder, run `npm start` and open `http://localhost:3000`. The first launch creates `data/initium.db` and applies the account and conversation schema. Register an account to use the chat. Cloud chat requires `OPENROUTER_API_KEY`; local model inference does not.

Set `INITIUM_DATABASE_URL` only if you want to point the app at another libSQL database. By default all account and chat data stays in the local SQLite file.
