import { recordTraffic } from "./record";

export function withTraffic<Args extends unknown[]>(
  handler: (request: Request, ...args: Args) => Promise<Response>,
) {
  return async (request: Request, ...args: Args): Promise<Response> => {
    const started = performance.now();
    let status: number | "handler_error" = "handler_error";
    try {
      const response = await handler(request, ...args);
      status = response.status;
      return response;
    } finally {
      // A thrown handler is not an observed HTTP 500; Next.js still owns that response.
      recordTraffic(request, { status, durationMs: performance.now() - started });
    }
  };
}
