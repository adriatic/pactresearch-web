import {
  createLogLimiter,
  MAX_REPORT_BYTES,
  parseCspReports,
} from "@/lib/cspReport";

// Task U64 (U63-D4). Where browsers send Content-Security-Policy reports
// (report-uri and report-to in lib/securityHeaders.ts). No sign-in: the
// browser sends reports on its own, also from the sign-in page.
//
// It logs only "[csp-report] <directive> <blocked host>", limited in size
// and in number (lib/cspReport.ts), so it cannot be used to fill the logs
// or to write someone's text into them. It always answers 204 to a report
// it accepts, whether or not a line was written.

const allow = createLogLimiter();

// The body, or null when it is larger than MAX_REPORT_BYTES. Stops
// reading at the limit, whatever Content-Length claims.
async function readLimited(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_REPORT_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_REPORT_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(
    chunks.length === 1 ? chunks[0] : Buffer.concat(chunks),
  );
}

export async function POST(request: Request): Promise<Response> {
  const text = await readLimited(request);
  if (text === null) return new Response(null, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  for (const violation of parseCspReports(body)) {
    if (allow(violation)) {
      console.warn(`[csp-report] ${violation.directive} ${violation.blocked}`);
    }
  }
  return new Response(null, { status: 204 });
}
