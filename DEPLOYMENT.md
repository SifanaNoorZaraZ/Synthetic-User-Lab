# Synthetic User Lab — Deployable Python FastAPI / Render Companion

The live AI Studio preview executes the complete full-stack TypeScript/Express/SQLite/Playwright/Gemini backend inside `server.ts` on port 3000.

For teams deploying the backend independently on **Render** (Python FastAPI + PostgreSQL + Playwright Chromium) while deploying the React/Vite frontend on **Vercel**, configure:

- **Frontend (`Vercel`)**: Set `VITE_API_BASE_URL` to your deployed backend URL.
- **Backend (`Render`)**: Set `GEMINI_API_KEY`, `GEMINI_MODEL`, `DATABASE_URL` (SQLite locally or PostgreSQL in production), `BROWSER_TOKEN_SECRET`, and `ALLOWED_ORIGINS`.

## Local Development (AI Studio Full-Stack Runtime)
```bash
npm run dev
npm run test:backend
npm run build
```

## Notes
- In the live container, Chromium is pre-installed and Playwright executes real browser sessions directly through `server/browserAgent.ts`.
- SQLite uses Node 22's built-in `node:sqlite` (`DatabaseSync`) with zero native build overhead.
