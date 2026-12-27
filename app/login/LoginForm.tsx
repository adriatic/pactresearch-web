"use client";

import { useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { sendLinkErrorMessage } from "@/lib/signInProblems";

// Task 76: the client half of /login. page.tsx (a server component) reads
// ?error= from a failed /auth/callback and passes the matching message in
// as `problem`, so a bounced sign-in explains itself instead of silently
// showing the empty form again.
export function LoginForm({ problem }: { problem: string | null }) {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  // Set when the request itself fails (e.g. rate limited). Cleared on the
  // next attempt. Replaces `problem` once the user has tried again.
  const [sendError, setSendError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Task U58: send what the box shows, not the state. An address typed
    // before React took over the page (a slow connection, or a test that
    // types at once) is in the box but never reached onChange, so the
    // state was still "" and Supabase answered 400 "One of email or phone
    // must be set", shown as "(error 400)".
    const box = (e.currentTarget as HTMLFormElement).elements.namedItem(
      "email",
    );
    const typed = box instanceof HTMLInputElement ? box.value : email;
    if (typed !== email) setEmail(typed);
    setLoading(true);

    setSendError(null);

    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email: typed,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });

    setLoading(false);
    // Task 76: this used to say "Check your email" whatever happened, so a
    // rate-limited or failed request looked exactly like a sent one.
    if (error) {
      setSendError(sendLinkErrorMessage(error));
      return;
    }
    setSubmitted(true);
  }

  // The request's own error wins over the callback's: it is the newer news.
  const message = sendError ?? problem;

  if (submitted) {
    return (
      <main
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          minHeight: "100vh",
          fontFamily: "sans-serif",
        }}
      >
        <h1>Check your email</h1>
        <p>
          We sent a login link to <strong>{email}</strong>
        </p>
      </main>
    );
  }

  return (
    <main
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "100vh",
        fontFamily: "sans-serif",
      }}
    >
      <h1>Sign in to PACT</h1>
      {message && (
        <p
          role="alert"
          style={{
            width: "300px",
            boxSizing: "border-box",
            margin: "0 0 12px",
            padding: "10px",
            border: "1px solid var(--notice-danger-border)",
            borderRadius: "6px",
            background: "var(--notice-danger-bg)",
            color: "var(--notice-danger-text)",
            fontSize: "15px",
            lineHeight: 1.4,
          }}
        >
          {message}
        </p>
      )}
      <form
        onSubmit={handleSubmit}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "12px",
          width: "300px",
        }}
      >
        <input
          type="email"
          name="email"
          placeholder="your@email.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          style={{
            padding: "10px",
            fontSize: "16px",
            borderRadius: "6px",
            border: "1px solid var(--border)",
          }}
        />
        <button
          type="submit"
          disabled={loading}
          style={{
            padding: "10px",
            fontSize: "16px",
            borderRadius: "6px",
            background: "var(--primary-bg)",
            color: "var(--primary-text)",
            border: "none",
            cursor: "pointer",
          }}
        >
          {loading ? "Sending..." : "Send me a link"}
        </button>
      </form>
    </main>
  );
}
