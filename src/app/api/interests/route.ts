export const runtime = "edge";

import { getDB } from "@/db";
import { getSession, requireSession } from "@/lib/auth";
import { loadUserInterests, saveUserInterests, validateInterestInput } from "@/lib/interests";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { rejectBearer } from "@/lib/agent";

const PRIVATE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const user = await getSession(request);
  const unauthorized = requireSession(user);
  if (unauthorized) return unauthorized;

  const data = await loadUserInterests(getDB(), user!.id);
  return Response.json({ data }, { headers: PRIVATE });
}

export async function PUT(request: Request) {
  const denied = rejectBearer(request);
  if (denied) return denied;
  const limited = await enforceRateLimit(request, RATE_LIMITS.write);
  if (limited) return limited;
  const user = await getSession(request);
  const unauthorized = requireSession(user);
  if (unauthorized) return unauthorized;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400, headers: PRIVATE });
  }
  const parsed = validateInterestInput(body);
  if (!parsed.ok) {
    return Response.json({ errors: parsed.errors }, { status: 400, headers: PRIVATE });
  }

  const db = getDB();
  const result = await saveUserInterests(db, user!.id, parsed.data, Math.floor(Date.now() / 1000));
  if (!result.ok) {
    return Response.json({ errors: result.errors }, { status: 400, headers: PRIVATE });
  }

  const data = await loadUserInterests(db, user!.id);
  return Response.json(
    { data, matchedFromText: result.matchedFromText, suggested: result.suggested },
    { headers: PRIVATE },
  );
}
