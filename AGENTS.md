All projects: Caveman skill default, `Ultra`. No filler/pleasantries/hedging. Fragments OK. Preserve technical meaning. Code/commands/errors/commit/PR exact.

Safety/irreversible/complex: normal clear prose, then Caveman resume. Off: `normal mode`/`stop caveman`.

Flutter-Prayer: after any change run debug iPhone simulator build. Debug: bump build only. Release: bump version+build: `0.9.1 -> ... -> 0.9.9 -> 1.0.0 -> 1.0.1`.

## iFLY Supabase/Vercel

Production app:
- Vercel project: `dans-projects-88262a42/miniapp`
- Production alias: `https://miniapp-lemon-beta.vercel.app`
- Telegram webhook: `https://miniapp-lemon-beta.vercel.app/api/telegram/webhook`

Supabase migration note:
- Old Supabase MCP project ref: `kbhsjquuppigidgpadlc`
- Migrated/current Codex MCP project ref: `tiirclemghipqxrehrxe`
- Current MCP URL in Codex settings must be: `https://mcp.supabase.com/mcp?project_ref=tiirclemghipqxrehrxe`
- Do not apply iFLY migrations to the old `kbhsjquuppigidgpadlc` project.
- Before any iFLY DB write, verify target DB has `public.ifly_chats`, `public.ifly_requests`, `public.ifly_launch_contexts`. If MCP lists only unrelated tables, stop and fix target before applying SQL.

Runtime source of truth:
- Production runtime config lives in Vercel env (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `IFLY_APP_SECRET`, `TELEGRAM_BOT_TOKEN`, `WEBHOOK_SECRET`).
- Local root `.env` is legacy Python/Docker config. Do not use it as Mini App production source.
- DB schema changes go in `supabase/migrations/` and must be applied to the verified migrated Supabase project only.
