import { expirePendingRequests, responseError } from "@/lib/server/ifly";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const expected = process.env.CRON_SECRET;
    const received = request.headers.get("authorization") ?? "";
    if (!expected || received !== `Bearer ${expected}`) {
      return new Response("Unauthorized", { status: 401 });
    }

    const result = await expirePendingRequests();
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return responseError(error);
  }
}
