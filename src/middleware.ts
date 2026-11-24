import { NextResponse, type NextRequest } from "next/server";
import { recordTraffic } from "@/lib/analytics/record";

export function middleware(request: NextRequest) {
  recordTraffic(request);
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/explore",
    "/data",
    "/data/:id",
    "/hypothesis/:id",
    "/experiments",
    "/experiments/:id",
    "/api/hypotheses",
    "/api/hypotheses/:id",
    "/api/datasets",
    "/api/datasets/:id",
    "/api/experiments",
    "/api/experiments/:id",
    "/api/problem-statements",
  ],
};
