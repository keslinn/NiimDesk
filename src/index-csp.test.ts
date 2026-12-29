// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const entry = () => readFileSync("index.html", "utf8");

function contentSecurityPolicy(html: string): string {
  const match = /http-equiv=["']Content-Security-Policy["'][^>]*content=(["'])([\s\S]*?)\1/i.exec(html);
  expect(match, "index.html CSP meta tag").toBeTruthy();
  return match![2];
}

function directives(policy: string): Map<string, string> {
  return new Map(policy.split(";").map(part => part.trim()).filter(Boolean).map(part => {
    const [name, ...values] = part.split(/\s+/);
    return [name, values.join(" ")];
  }));
}

describe("index.html content security policy", () => {
  it("allows only same-origin and blob workers while keeping main scripts self-only", () => {
    const html = entry();
    expect(html.match(/http-equiv=["']Content-Security-Policy["']/gi)).toHaveLength(1);
    const policy = directives(contentSecurityPolicy(html));

    expect(policy.get("worker-src")).toBe("'self' blob:");
    expect(policy.get("script-src")).toBe("'self'");
    expect(policy.get("script-src")).not.toMatch(/blob:|unsafe-inline|unsafe-eval|\*/);
    expect(policy.get("default-src")).toBe("'self'");
  });

  it("keeps every existing CSP directive unchanged", () => {
    const policy = directives(contentSecurityPolicy(entry()));
    expect(Object.fromEntries(policy)).toEqual({
      "default-src": "'self'",
      "script-src": "'self'",
      "worker-src": "'self' blob:",
      "style-src": "'self' 'unsafe-inline'",
      "img-src": "'self' data: blob:",
      "font-src": "'self' data:",
      "connect-src": "'self'",
      "frame-src": "'self'",
      "object-src": "'none'",
      "base-uri": "'none'",
      "form-action": "'none'",
    });
  });
});
