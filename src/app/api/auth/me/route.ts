export const runtime = "edge";

import { getSession } from "@/lib/auth";
import { authRequired, isBearer } from "@/lib/agent";

export async function GET(request: Request) {
  const user = await getSession(request, { allowBearer: true, allowEvent: true });

  if (!user) {
    return isBearer(request) ? authRequired() : Response.json({ user: null });
  }

  return Response.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      avatarUrl: user.avatarUrl,
      profileCompleted: user.profileCompleted,
      kind: user.kind,
    },
  });
}
