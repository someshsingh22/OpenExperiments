import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { AuthModal } from "./auth-modal";

vi.mock("./auth-provider", () => ({
  useAuth: () => ({ showAuthModal: true, setShowAuthModal: vi.fn() }),
}));

describe("Google-only sign-in dialog", () => {
  it("offers Google without a password form or signup tabs", () => {
    const html = renderToStaticMarkup(createElement(AuthModal));
    expect(html).toContain("Continue with Google");
    expect(html).toContain('role="dialog"');
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("or use email");
  });
});
