// Task U31i (design article "pact-web redesign", 9-D1). Report a problem
// opens from the Top bar's Help menu (or More, when Help has moved there)
// instead of a button floating over the Transcript. The form itself stays
// in the root layout (app/DiagnosticCapture.tsx), outside the main screen
// it describes, so a broken Workspace cannot take the form down with it;
// Help reaches it with this window event.

export const REPORT_PROBLEM_EVENT = "pact:report-problem";

export function openReportProblem(): void {
  window.dispatchEvent(new Event(REPORT_PROBLEM_EVENT));
}

// The choice the form starts with (9-D1).
export const PROBLEM_KINDS = [
  "My API key no longer works",
  "A Run failed",
  "Something looks wrong",
  "Other",
] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];

// The last error pact-web showed: the text of the newest role="alert"
// element that appeared on the page with words in it. Every role="alert"
// in pact-web is an error message (a refused key, a failed Run, a failed
// import or copy). Next's own route announcer is also role="alert" but is
// skipped by its tag, and so is anything inside the report form itself.
export interface ShownError {
  text: string;
  shownAt: string; // ISO time
}

const ALERT_TEXT_MAX = 1000;

export function alertTexts(root: ParentNode): string[] {
  const texts: string[] = [];
  root.querySelectorAll<HTMLElement>('[role="alert"]').forEach((el) => {
    if (el.closest("next-route-announcer, [data-pact-diag]")) return;
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text) texts.push(text.slice(0, ALERT_TEXT_MAX));
  });
  return texts;
}
