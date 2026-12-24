"use client";

import { DialogFrame } from "./DialogFrame";

// Task U31b, decisions 1.2-D1 and 1.2-D2 (design article "pact-web
// redesign"): the version line (1.2) left the main screen; the same text
// is shown here, opened from About at the right end of the Top bar (4).
// Kept simple on purpose: the Top bar is the next part to be redesigned.
export interface AboutBuild {
  /** The very text the version line showed: "Production · cbe3ece". */
  label: string;
  fullSha: string | null;
  commitUrl: string | null;
}

export function AboutDialog({
  build,
  onClose,
}: {
  build: AboutBuild;
  onClose: () => void;
}) {
  return (
    <DialogFrame label="About pact-web" onCancel={onClose}>
      <h2 style={{ margin: "0 0 8px", fontSize: "1.25em", fontWeight: 700 }}>
        pact-web
      </h2>
      <p>
        Version:{" "}
        {build.commitUrl ? (
          <a
            data-build-label
            href={build.commitUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={`Build ${build.fullSha} — open the commit on GitHub`}
          >
            {build.label}
          </a>
        ) : (
          <span data-build-label>{build.label}</span>
        )}
      </p>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button type="button" onClick={onClose} autoFocus>
          Close
        </button>
      </div>
    </DialogFrame>
  );
}
