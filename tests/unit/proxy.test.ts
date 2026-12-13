// US18: the Greenlight webhook has no session (the R13 signature is its authentication),
// so the auth proxy must not redirect it; pages stay protected. /api routes are outside
// the proxy matcher and each one checks its own authentication.
import { NextRequest } from "next/server";
import { getRedirectUrl, unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import proxy, { config } from "@/proxy";

const WEBHOOK = "/api/v1/webhooks/greenlight";

describe("US18 — the auth proxy and the webhook route", () => {
  it("US18-1: the webhook path is outside the proxy matcher (no session needed)", () => {
    expect(unstable_doesMiddlewareMatch({ config, url: WEBHOOK })).toBe(false);
  });

  it("US18-1: even if the proxy ran, a webhook without a session cookie is not redirected", () => {
    const response = proxy(new NextRequest(`https://trilho.example.com${WEBHOOK}`, { method: "POST" }));
    expect(getRedirectUrl(response)).toBeNull();
  });

  it("SPEC §3: protected pages still go through the proxy and redirect without a session", () => {
    for (const path of ["/pipeline", "/applications/new", "/admin/overview", "/settings/privacy"]) {
      expect(unstable_doesMiddlewareMatch({ config, url: path }), path).toBe(true);
      const response = proxy(new NextRequest(`https://trilho.example.com${path}`));
      expect(getRedirectUrl(response), path).toBe("https://trilho.example.com/login");
    }
  });
});
