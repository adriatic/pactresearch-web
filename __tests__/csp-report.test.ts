import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  blockedSource,
  createLogLimiter,
  LOG_LIMIT,
  MAX_REPORT_BYTES,
  parseCspReports,
} from "@/lib/cspReport";

// Task U64 (U63-D4): what /api/csp-report keeps and how much it logs.

const legacyReport = (blocked: string, directive = "script-src-elem") => ({
  "csp-report": {
    "document-uri": "https://pact.example/notebook?secret=1",
    referrer: "https://pact.example/",
    "violated-directive": directive,
    "effective-directive": directive,
    "original-policy": "default-src 'self'",
    "blocked-uri": blocked,
    "source-file": "https://pact.example/_next/app.js",
    "line-number": 12,
    "script-sample": "alert('a person@example.com typed this')",
  },
});

describe("parseCspReports", () => {
  test("keeps only the directive and the blocked host (older format)", () => {
    expect(
      parseCspReports(
        legacyReport("https://user:pw@evil.example:8443/x.js?q=private"),
      ),
    ).toEqual([{ directive: "script-src-elem", blocked: "evil.example:8443" }]);
  });

  test("keeps only the directive and the blocked host (Reporting API format)", () => {
    const reports = [
      {
        type: "csp-violation",
        url: "https://pact.example/private-page",
        body: {
          documentURL: "https://pact.example/private-page",
          effectiveDirective: "connect-src",
          blockedURL: "wss://realtime.example/socket?token=abc",
          sample: "private text",
        },
      },
      { type: "deprecation", body: { effectiveDirective: "x" } },
    ];
    expect(parseCspReports(reports)).toEqual([
      { directive: "connect-src", blocked: "realtime.example" },
    ]);
  });

  test("keywords and non-network schemes are kept as a word, never as a URL", () => {
    expect(blockedSource("inline")).toBe("inline");
    expect(blockedSource("eval")).toBe("eval");
    expect(blockedSource("data:text/html;base64,PHNjcmlwdD4=")).toBe("data");
    expect(blockedSource("blob:https://pact.example/1234")).toBe("blob");
    expect(blockedSource("not a url")).toBe("unknown");
    expect(blockedSource(undefined)).toBe("unknown");
  });

  test("anything else is ignored", () => {
    expect(parseCspReports(null)).toEqual([]);
    expect(parseCspReports({ hello: "world" })).toEqual([]);
    expect(parseCspReports([{ type: "csp-violation" }])).toEqual([]);
  });
});

describe("createLogLimiter", () => {
  test("at most the limit per window, each directive and host once, then a new window", () => {
    let t = 0;
    const allow = createLogLimiter(3, 60_000, () => t);
    const v = (host: string) => ({ directive: "script-src", blocked: host });
    expect(allow(v("a"))).toBe(true);
    expect(allow(v("a"))).toBe(false);
    expect(allow(v("b"))).toBe(true);
    expect(allow(v("c"))).toBe(true);
    expect(allow(v("d"))).toBe(false);
    t = 60_000;
    expect(allow(v("a"))).toBe(true);
  });
});

describe("POST /api/csp-report", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.resetModules();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  const post = async (body: string, headers: Record<string, string> = {}) => {
    const { POST } = await import("@/app/api/csp-report/route");
    return POST(
      new Request("http://localhost/api/csp-report", {
        method: "POST",
        headers: { "content-type": "application/csp-report", ...headers },
        body,
      }),
    );
  };

  test("a report is answered 204 and logged as one line with directive and host only", async () => {
    const res = await post(
      JSON.stringify(legacyReport("https://evil.example/x.js")),
    );
    expect(res.status).toBe(204);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toEqual([
      "[csp-report] script-src-elem evil.example",
    ]);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toMatch(
      /example\.com|pact\.example|secret|typed this|app\.js/,
    );
  });

  test("a body over the size limit is refused without reading it all", async () => {
    const big = JSON.stringify(
      legacyReport("https://e.example/" + "x".repeat(MAX_REPORT_BYTES)),
    );
    expect((await post(big)).status).toBe(413);
    expect(
      (await post("{}", { "content-length": String(MAX_REPORT_BYTES + 1) }))
        .status,
    ).toBe(413);
    expect(warn).not.toHaveBeenCalled();
  });

  test("not JSON is refused", async () => {
    expect((await post("not json")).status).toBe(400);
    expect(warn).not.toHaveBeenCalled();
  });

  test("a flood of reports writes at most the limit of lines", async () => {
    const { POST } = await import("@/app/api/csp-report/route");
    for (let i = 0; i < 200; i++) {
      const res = await POST(
        new Request("http://localhost/api/csp-report", {
          method: "POST",
          body: JSON.stringify(legacyReport(`https://h${i}.example/x.js`)),
        }),
      );
      expect(res.status).toBe(204);
    }
    expect(warn).toHaveBeenCalledTimes(LOG_LIMIT);
  });
});
