import { afterEach, describe, expect, it, vi } from "vitest";
import { sendEmail } from "./email";

const env = { APP_URL: "https://x.test", RESEND_API_KEY: "re_test", EMAIL_FROM: "X <a@x.test>" };
const message = { to: "ada@lab.example", subject: "Code", text: "123456", html: "<p>123456</p>" };

function stubFetch(...responses: (Response | Error)[]) {
  const fetchMock = vi.fn(async () => {
    const next = responses.shift()!;
    if (next instanceof Error) throw next;
    return next;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const keys = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls.map(
    (call) => ((call as unknown[])[1] as RequestInit).headers as Record<string, string>,
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("sendEmail", () => {
  it("retries network errors, 429 and 5xx with one idempotency key", async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(
      new TypeError("network"),
      new Response("slow down", { status: 429, headers: { "retry-after": "1" } }),
      new Response("{}", { status: 200 }),
    );
    const sent = sendEmail(env, message);
    await vi.runAllTimersAsync();
    await sent;
    const headers = keys(fetchMock);
    expect(headers).toHaveLength(3);
    expect(new Set(headers.map((h) => h["Idempotency-Key"])).size).toBe(1);
  });

  it("does not retry other 4xx errors", async () => {
    const fetchMock = stubFetch(new Response("bad from", { status: 403 }));
    await expect(sendEmail(env, message)).rejects.toThrow("403");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives up after three failed attempts", async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(
      new Response("", { status: 500 }),
      new Response("", { status: 502 }),
      new Response("", { status: 503 }),
    );
    const sent = expect(sendEmail(env, message)).rejects.toThrow("503");
    await vi.runAllTimersAsync();
    await sent;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
