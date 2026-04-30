import {
  authenticateMiniapp,
  cancelPendingForUser,
  createOrReplaceRequest,
  miniappState,
  packageSnapshot,
  responseError,
  todayLocal,
  userOverview
} from "@/lib/server/ifly";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const auth = await authenticateMiniapp(request);
    return Response.json(await miniappState(auth));
  } catch (error) {
    return responseError(error);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authenticateMiniapp(request);
    const body = await request.json();
    return Response.json({
      request: await createOrReplaceRequest(auth, body),
      bot_private_ready: true,
      ...(await packageSnapshot(auth)),
      ...(await userOverview(auth)),
      today: todayLocal()
    });
  } catch (error) {
    return responseError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await authenticateMiniapp(request);
    const cancelled = await cancelPendingForUser(auth);
    return Response.json({ cancelled, ...(await miniappState(auth)) });
  } catch (error) {
    return responseError(error);
  }
}
