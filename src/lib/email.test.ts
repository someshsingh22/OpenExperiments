import { afterEach, describe, expect, it, vi } from "vitest";
import { parseSender, sendEmail } from "./email";

const env = {
  APP_URL: "https://x.test",
  BREVO_API_KEY: "xkeysib-test",
  EMAIL_FROM: "X <a@x.test>",
};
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
const bodies = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls.map((call) =>
    JSON.parse(((call as unknown[])[1] as RequestInit).body as string),
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("sendEmail", () => {
  it("retries network errors, 429 and 5xx, resending the same Brevo payload", async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(
      new TypeError("network"),
      new Response("slow down", { status: 429, headers: { "retry-after": "1" } }),
      new Response("{}", { status: 200 }),
    );
    const sent = sendEmail(env, message);
    await vi.runAllTimersAsync();
    await sent;
    const sent3 = bodies(fetchMock);
    expect(sent3).toHaveLength(3);
    expect(sent3[2]).toEqual({
      sender: { name: "X", email: "a@x.test" },
      to: [{ email: "ada@lab.example" }],
      subject: "Code",
      textContent: "123456",
      htmlContent: "<p>123456</p>",
    });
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

describe("parseSender", () => {
  it("accepts a bare address or a named, optionally quoted, sender", () => {
    expect(parseSender("a@x.test")).toEqual({ email: "a@x.test" });
    expect(parseSender('"Open Experiments" <a@x.test>')).toEqual({
      name: "Open Experiments",
      email: "a@x.test",
    });
  });
});
