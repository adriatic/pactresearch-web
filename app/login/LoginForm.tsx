"use client";

import { useRef, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { sendLinkErrorMessage } from "@/lib/signInProblems";
import {
  CAPTCHA_FAILED_MESSAGE,
  isCaptchaRefusal,
  turnstileProblemMessage,
} from "@/lib/turnstile";
import { TurnstileError, useTurnstile } from "./useTurnstile";

// Task 76: the client half of /login. page.tsx (a server component) reads
// ?error= from a failed /auth/callback and passes the matching message in
// as `problem`, so a bounced sign-in explains itself instead of silently
// showing the empty form again.
//
// Task U64 (U63-D2): with a Turnstile site key (turnstileSiteKey, from
// page.tsx), every request for a sign-in email carries a fresh Turnstile
// token as captchaToken, which Supabase Auth checks when CAPTCHA is on in
// the project. With no site key the form is exactly as before.
export function LoginForm({
  problem,
  turnstileSiteKey = null,
}: {
  problem: string | null;
  turnstileSiteKey?: string | null;
}) {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  // Set when the request itself fails (e.g. rate limited). Cleared on the
  // next attempt. Replaces `problem` once the user has tried again.
  const [sendError, setSendError] = useState<string | null>(null);
  // Set when the person check (Turnstile) failed: the alert then offers
  // "Try again".
  const [checkFailed, setCheckFailed] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);
  const {
    containerRef: turnstileRef,
    getToken: getTurnstileToken,
    enabled: turnstileEnabled,
  } = useTurnstile(turnstileSiteKey);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);

    setSendError(null);
    setCheckFailed(false);

    let captchaToken: string | undefined;
    if (turnstileEnabled) {
      try {
        captchaToken = await getTurnstileToken();
      } catch (checkError) {
        setLoading(false);
        setCheckFailed(true);
        setSendError(
          turnstileProblemMessage(
            checkError instanceof TurnstileError
              ? checkError.problem
              : "failed",
          ),
        );
        return;
      }
    }

    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback`,
        ...(captchaToken ? { captchaToken } : {}),
      },
    });

    setLoading(false);
    // Task 76: this used to say "Check your email" whatever happened, so a
    // rate-limited or failed request looked exactly like a sent one.
    if (error) {
      if (isCaptchaRefusal(error)) {
        setCheckFailed(true);
        setSendError(CAPTCHA_FAILED_MESSAGE);
        return;
      }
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
          {checkFailed && (
            <>
              {" "}
              <button
                type="button"
                data-sign-in-check-retry
                onClick={() => formRef.current?.requestSubmit()}
                disabled={loading}
                style={{
                  marginTop: "8px",
                  padding: "4px 10px",
                  fontSize: "15px",
                  borderRadius: "6px",
                  border: "1px solid var(--notice-danger-border)",
                  background: "transparent",
                  color: "inherit",
                  cursor: "pointer",
                }}
              >
                Try again
              </button>
            </>
          )}
        </p>
      )}
      <form
        ref={formRef}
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
        {turnstileEnabled && (
          // Empty unless Cloudflare asks the person to click (appearance
          // "interaction-only"); then the widget appears here.
          <div ref={turnstileRef} data-turnstile-widget />
        )}
      </form>
    </main>
  );
}
