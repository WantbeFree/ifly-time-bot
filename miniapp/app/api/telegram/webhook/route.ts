import { getConfig, handleTelegramUpdate, responseError } from "@/lib/server/ifly";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const config = getConfig();
    if (config.webhookSecret) {
      const received = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
      if (received !== config.webhookSecret) {
        return Response.json({ ok: false }, { status: 401 });
      }
    }

    await handleTelegramUpdate(await request.json());
    return Response.json({ ok: true });
  } catch (error) {
    return responseError(error, 500);
  }
}
