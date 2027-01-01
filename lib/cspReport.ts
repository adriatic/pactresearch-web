// Task U64 (U63-D4). What /api/csp-report keeps of a browser's
// Content-Security-Policy report, and how often it may write a log line.
//
// Kept: the directive that would have blocked, and the blocked host (or
// the kind of source: inline, eval, data, blob). Never kept: the page's
// address, the script's address or line, the code sample, the referrer,
// or anything about the person. A report arrives from a browser without a
// check on who sent it, so the route reads at most MAX_REPORT_BYTES and
// writes at most LOG_LIMIT lines per LOG_WINDOW_MS per server instance,
// and only one line per directive and host in that window.

export const MAX_REPORT_BYTES = 8 * 1024;
export const LOG_LIMIT = 20;
export const LOG_WINDOW_MS = 60_000;
const MAX_FIELD = 80;

export interface CspViolation {
  directive: string;
  blocked: string;
}

function clean(text: string): string {
  return text.replace(/[^\w.:\-'*]/g, "").slice(0, MAX_FIELD);
}

// The host of a blocked URL, or the keyword a browser reports instead of
// a URL ("inline", "eval", "data", "blob", "self", ...). Never the path,
// the query or a user name and password.
export function blockedSource(raw: unknown): string {
  if (typeof raw !== "string" || !raw) return "unknown";
  const value = raw.trim();
  if (
    /^(inline|eval|wasm-eval|trusted-types-policy|trusted-types-sink|self)$/i.test(
      value,
    )
  )
    return value.toLowerCase();
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value)?.[1]?.toLowerCase();
  if (scheme && !["http", "https", "ws", "wss"].includes(scheme)) return scheme;
  try {
    return clean(new URL(value).host) || "unknown";
  } catch {
    return "unknown";
  }
}

// Both report formats: the older "application/csp-report"
// ({ "csp-report": {...} }) and the Reporting API's
// "application/reports+json" ([{ type: "csp-violation", body: {...} }]).
export function parseCspReports(body: unknown): CspViolation[] {
  const out: CspViolation[] = [];
  const one = (report: Record<string, unknown> | undefined) => {
    if (!report || typeof report !== "object") return;
    const directive =
      report["effective-directive"] ??
      report.effectiveDirective ??
      report["violated-directive"] ??
      report.violatedDirective;
    if (typeof directive !== "string" || !directive) return;
    out.push({
      directive: clean(directive.split(/\s+/)[0]) || "unknown",
      blocked: blockedSource(report["blocked-uri"] ?? report.blockedURL),
    });
  };
  if (Array.isArray(body)) {
    for (const item of body.slice(0, 10)) {
      if (
        item &&
        typeof item === "object" &&
        (item as { type?: unknown }).type === "csp-violation"
      ) {
        one((item as { body?: Record<string, unknown> }).body);
      }
    }
  } else if (body && typeof body === "object") {
    one((body as { "csp-report"?: Record<string, unknown> })["csp-report"]);
  }
  return out;
}

// A per-instance limit on log lines: at most `limit` lines in a window,
// and each directive and host once per window.
export function createLogLimiter(
  limit = LOG_LIMIT,
  windowMs = LOG_WINDOW_MS,
  now: () => number = Date.now,
) {
  let windowStart = now();
  let count = 0;
  let seen = new Set<string>();
  return function allow(violation: CspViolation): boolean {
    const t = now();
    if (t - windowStart >= windowMs) {
      windowStart = t;
      count = 0;
      seen = new Set();
    }
    const key = `${violation.directive} ${violation.blocked}`;
    if (seen.has(key) || count >= limit) return false;
    seen.add(key);
    count += 1;
    return true;
  };
}
