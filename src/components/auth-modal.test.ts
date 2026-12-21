import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { AuthModal } from "./auth-modal";

vi.mock("./auth-provider", () => ({
  useAuth: () => ({ showAuthModal: true, setShowAuthModal: vi.fn(), refresh: vi.fn() }),
}));

describe("sign-in dialog", () => {
  it("offers Google and an email + password form", () => {
    const html = renderToStaticMarkup(createElement(AuthModal));
    expect(html).toContain("Continue with Google");
    expect(html).toContain('role="dialog"');
    expect(html).toContain("or use email");
    expect(html).toContain('autoComplete="current-password"');
    expect(html).toContain("Forgot password?");
    expect(html).toContain("Create account");
  });
});
