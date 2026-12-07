export const runtime = "edge";

export async function POST() {
  return Response.json(
    { error: "Password sign-in is disabled. Continue with Google to sign in." },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );
}
