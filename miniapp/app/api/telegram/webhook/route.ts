import { getConfig, handleTelegramUpdate, responseError } from "@/lib/server/ifly";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const config = getConfig();
    const received = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
    if (received !== config.webhookSecret) {
      return Response.json({ ok: false }, { status: 401 });
    }

    try {
      await handleTelegramUpdate(await request.json());
    } catch (error) {
      // Telegram retries non-200 responses and processing is not idempotent
      // (sticky reposts, private sends), so log and acknowledge instead.
      console.error("Telegram update processing failed", error);
    }

    return Response.json({ ok: true });
  } catch (error) {
    return responseError(error, 500);
  }
}
