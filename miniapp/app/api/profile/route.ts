import {
  authenticateMiniapp,
  currentUserRequest,
  packageSnapshot,
  responseError,
  saveIflyProfile,
  todayLocal,
  userOverview
} from "@/lib/server/ifly";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const auth = await authenticateMiniapp(request);
    const body = await request.json();
    await saveIflyProfile(auth, body);
    return Response.json({
      request: await currentUserRequest(auth),
      ...(await packageSnapshot(auth)),
      ...(await userOverview(auth)),
      today: todayLocal()
    });
  } catch (error) {
    return responseError(error);
  }
}
