"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { captureDiagnostics, type DiagnosticCapture } from "@/lib/diagnostics";
import {
  PROBLEM_KINDS,
  REPORT_PROBLEM_EVENT,
  alertTexts,
  type ProblemKind,
  type ShownError,
} from "@/lib/reportProblem";

// Task 39: the "Report a problem" trigger -- the permanent replacement for
// task 36's hand-written bookmarklets.
//
// Placement: rendered from the ROOT layout, not from Workspace, and
// positioned fixed. The entire point is capturing a broken UI, so it must
// not depend on the subtree it is inspecting: if Workspace's layout
// collapses (task 36's exact failure), this button is still there and
// still clickable. It is also then available on /login, which costs
// nothing.
//
// Deliberately NO global keyboard shortcut. A document-level keydown
// listener would run on every keystroke typed into the composer, and
// "a listener quietly interfering with composer input" is precisely the
// class of bug task 36 spent days on (its own code comments record a
// browser extension swallowing Enter). The Escape handler below is safe
// by contrast: it only exists while the modal is open, so it cannot be in
// the path of normal typing.
//
// No network call is made to produce or view a capture -- same property
// the bookmarklets had, so it keeps working when other things don't.
//
// Task U31i (design article "pact-web redesign", 9-D1): on the main
// screen the floating button is gone -- it hid the Transcript's text.
// There the form opens from the Top bar's Help menu (lib/reportProblem.ts,
// a window event, so the form still lives here, outside the Workspace it
// describes). The button stays on pact-web's other pages (the sign-in
// pages, admin, compare), which have no Top bar. The form now starts with
// a short choice of what went wrong, and fills in the last error pact-web
// showed, which the user can edit or remove; both go at the top of the
// same JSON. Still nothing is sent by itself: the user copies or
// downloads it.

const BUTTON_LABEL = "Report a problem";

export function DiagnosticCapture() {
  const [capture, setCapture] = useState<DiagnosticCapture | null>(null);
  const [copied, setCopied] = useState(false);
  const [kind, setKind] = useState<ProblemKind | null>(null);
  const [errorText, setErrorText] = useState("");
  const [errorShownAt, setErrorShownAt] = useState<string | null>(null);
  const onMainScreen = usePathname() === "/";

  // Task U31i: the last error pact-web showed, kept after it is gone from
  // the screen. A new alert text, or an alert whose words change, counts.
  const lastError = useRef<ShownError | null>(null);
  useEffect(() => {
    let seen = new Set<string>();
    const look = () => {
      const texts = alertTexts(document);
      for (const text of texts) {
        if (!seen.has(text)) {
          lastError.current = { text, shownAt: new Date().toISOString() };
        }
      }
      seen = new Set(texts);
    };
    look();
    const observer = new MutationObserver(look);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => observer.disconnect();
  }, []);

  function openForm() {
    setCopied(false);
    setKind(null);
    setErrorText(lastError.current?.text ?? "");
    setErrorShownAt(lastError.current?.shownAt ?? null);
    setCapture(captureDiagnostics());
  }

  useEffect(() => {
    window.addEventListener(REPORT_PROBLEM_EVENT, openForm);
    return () => window.removeEventListener(REPORT_PROBLEM_EVENT, openForm);
  }, []);

  const errorKept = errorText.trim();
  const json = capture
    ? JSON.stringify(
        {
          report: {
            whatWentWrong: kind,
            lastErrorShown: errorKept || null,
            lastErrorShownAt: errorKept ? errorShownAt : null,
          },
          ...capture,
        },
        null,
        2,
      )
    : "";

  useEffect(() => {
    if (!capture) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setCapture(null);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [capture]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API needs a secure context and can be permission-gated;
      // the textarea below is always selectable as a manual fallback, so
      // a failure here is not worth an error dialog.
      setCopied(false);
    }
  }

  function handleDownload() {
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `pact-diagnostic-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      {!onMainScreen && (
        <button
          type="button"
          // Read by layout.tsx's pointer tracker, which skips clicks inside
          // the diagnostic UI so opening a capture doesn't overwrite the
          // click the user is actually trying to report.
          data-pact-diag=""
          // Stops the button taking focus, so document.activeElement still
          // reflects whatever the USER had focused. Without this every
          // capture reports activeElement: BUTTON, which would make the
          // single most diagnostic field in task 36's decisive capture --
          // "activeElement is BODY", the signature of a broken-focus bug --
          // permanently unobservable by this tool.
          //
          // This is the one deliberate preventDefault in the feature, and
          // it is not in tension with the no-global-listener rule above: it
          // is scoped to this button's own mousedown, affects nothing but
          // whether this button focuses itself, and is the standard pattern
          // for a control that must not disturb the focus it is inspecting.
          // onClick still fires normally.
          onMouseDown={(e) => e.preventDefault()}
          onClick={openForm}
          title="Capture a client-side diagnostic snapshot of the current state"
          style={{
            position: "fixed",
            right: 12,
            bottom: 12,
            // Above the app's own chrome, but this is the only fixed
            // overlay in the app so there is nothing to compete with.
            zIndex: 2147483000,
            fontSize: "0.8em",
            padding: "4px 10px",
            opacity: 0.85,
          }}
        >
          {BUTTON_LABEL}
        </button>
      )}

      {capture && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Report a problem"
          data-pact-diag=""
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 2147483100,
            background: "var(--overlay-strong)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setCapture(null);
          }}
        >
          <div
            style={{
              background: "var(--background)",
              color: "var(--foreground)",
              border: "1px solid var(--border-control)",
              borderRadius: 6,
              width: "min(900px, 100%)",
              maxHeight: "100%",
              display: "flex",
              flexDirection: "column",
              padding: 12,
              gap: 8,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <strong>Report a problem</strong>
              <span style={{ display: "flex", gap: 8 }}>
                <button type="button" onClick={handleCopy}>
                  {copied ? "Copied ✓" : "Copy JSON"}
                </button>
                <button type="button" onClick={handleDownload}>
                  Download
                </button>
                <button type="button" onClick={() => setCapture(null)}>
                  Close
                </button>
              </span>
            </div>
            <fieldset className="report-kinds" data-report-kinds>
              <legend>What went wrong?</legend>
              {PROBLEM_KINDS.map((k) => (
                <label key={k}>
                  <input
                    type="radio"
                    name="report-kind"
                    value={k}
                    checked={kind === k}
                    onChange={() => setKind(k)}
                  />{" "}
                  {k}
                </label>
              ))}
            </fieldset>
            <label className="report-error-label" htmlFor="report-last-error">
              The last error pact-web showed
              {errorShownAt && errorKept
                ? ` (${new Date(errorShownAt).toLocaleTimeString()})`
                : ""}
              . Edit it or remove it before you send.
            </label>
            <div className="report-error-row">
              <textarea
                id="report-last-error"
                data-report-last-error
                value={errorText}
                placeholder="pact-web has shown no error since this page opened."
                onChange={(e) => setErrorText(e.target.value)}
                rows={3}
                style={{ flex: 1, minWidth: 0 }}
              />
              <button
                type="button"
                disabled={!errorText}
                onClick={() => setErrorText("")}
              >
                Remove
              </button>
            </div>
            <p className="report-note">
              Nothing is sent by itself: Copy JSON or Download, then send it. It
              holds what is below, and never your prompt&apos;s text.
            </p>
            {/* A readonly textarea rather than <pre>: it stays
                select-all-able and manually copyable even if the
                Clipboard API is unavailable. */}
            <textarea
              readOnly
              aria-label="Diagnostic capture JSON"
              value={json}
              style={{
                flex: 1,
                minHeight: 200,
                fontFamily: "monospace",
                fontSize: "0.75em",
                whiteSpace: "pre",
                // Border, radius and padding come from globals.css's
                // shared field rule -- duplicating them inline here is
                // how the two quietly drift apart.
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}
