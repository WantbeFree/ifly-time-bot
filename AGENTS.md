All projects: Caveman skill default, `Ultra`. No filler/pleasantries/hedging. Fragments OK. Preserve technical meaning. Code/commands/errors/commit/PR exact.

Safety/irreversible/complex: normal clear prose, then Caveman resume. Off: `normal mode`/`stop caveman`.

Flutter-Prayer: after any change run debug iPhone simulator build. Debug: bump build only. Release: bump version+build: `0.9.1 -> ... -> 0.9.9 -> 1.0.0 -> 1.0.1`.

## iFLY Supabase/Vercel

Production app:
- Public production alias: `https://miniapp-lemon-beta.vercel.app`
- Production code lives in `miniapp/`.
- Runtime source of truth lives in Vercel env.

Private operator data:
- Exact Vercel project IDs, Telegram webhook URLs, Supabase project refs, MCP URLs, and secrets must stay out of the public repo.
- Keep local-only operator details in `AGENTS.local.md`; it is ignored by git.

Supabase guardrails:
- Do not apply iFLY migrations until the target DB is verified.
- Before any iFLY DB write, verify target DB has `public.ifly_chats`, `public.ifly_requests`, `public.ifly_launch_contexts`.
- If MCP lists only unrelated tables, stop and fix target before applying SQL.
- DB schema changes go in `supabase/migrations/`.

Runtime guardrails:
- Required runtime values live in Vercel env (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `IFLY_APP_SECRET`, `TELEGRAM_BOT_TOKEN`, `WEBHOOK_SECRET`, `CRON_SECRET`).
- Local root `.env` is legacy Python/Docker config. Do not use it as Mini App production source.
