export const runtime = "edge";

export async function POST() {
  return Response.json(
    { error: "Password signup is disabled. Continue with Google to create an account." },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );
}
