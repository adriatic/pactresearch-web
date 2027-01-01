"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { sendLinkErrorMessage } from "@/lib/signInProblems";
import {
  NOTICE_AFTER_MS,
  NEWEST_LINK_ONLY,
  NOTICE_TEXT,
  newLinkRefusedMessage,
  sentLine,
} from "@/lib/signInNotice";
import {
  CAPTCHA_FAILED_MESSAGE,
  isCaptchaRefusal,
  turnstileProblemMessage,
} from "@/lib/turnstile";
import { TurnstileError, useTurnstile } from "./useTurnstile";

// Every request for a sign-in email goes through here: the form's "Send me
// a link" and the notice's "Send a new link". Task U64 (U63-D2): with
// Turnstile on, each carries a fresh token as captchaToken.
function requestLink(email: string, captchaToken?: string) {
  return createClient().auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: `${window.location.origin}/auth/callback`,
      ...(captchaToken ? { captchaToken } : {}),
    },
  });
}

const screenStyle = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  minHeight: "100vh",
  fontFamily: "sans-serif",
} as const;

// Task 76: the client half of /login. page.tsx (a server component) reads
// ?error= from a failed /auth/callback and passes the matching message in
// as `problem`, so a bounced sign-in explains itself instead of silently
// showing the empty form again.
//
// Task U64 (U63-D2): with a Turnstile site key (turnstileSiteKey, from
// page.tsx), every request for a sign-in email carries a fresh Turnstile
// token as captchaToken, which Supabase Auth checks when CAPTCHA is on in
// the project. With no site key the page is exactly as before.
//
// Task U67 (U64-D5): "Send a new link" (task U31q) asks for a token too.
// The widget's box is outside both screens (the form, and the sent line
// with its notice), so the same widget stays on the page when the form
// gives way to the sent line, and can be asked again.
export function LoginForm({
  problem,
  turnstileSiteKey = null,
}: {
  problem: string | null;
  turnstileSiteKey?: string | null;
}) {
  const [email, setEmail] = useState("");
  // Task U31q (part 14): when the last link was sent (null: none yet, or
  // the person went back to the form). The sent line and the minute
  // before the notice both count from it.
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [noticeDue, setNoticeDue] = useState(false);
  const [resending, setResending] = useState(false);
  // A new link was sent from the notice, so only the newest works.
  const [resent, setResent] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  const emailBox = useRef<HTMLInputElement>(null);
  const focusEmailBox = useRef(false);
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

  // A fresh token for one request (none when Turnstile is off), or the
  // message to show when the check failed or could not load.
  async function freshCaptchaToken(): Promise<
    { token: string | undefined } | { problem: string }
  > {
    if (!turnstileEnabled) return { token: undefined };
    try {
      return { token: await getTurnstileToken() };
    } catch (checkError) {
      return {
        problem: turnstileProblemMessage(
          checkError instanceof TurnstileError ? checkError.problem : "failed",
        ),
      };
    }
  }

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
    setCheckFailed(false);

    const check = await freshCaptchaToken();
    if ("problem" in check) {
      setLoading(false);
      setCheckFailed(true);
      setSendError(check.problem);
      return;
    }

    const { error } = await requestLink(typed, check.token);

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
    showSent(Date.now());
  }

  function showSent(at: number) {
    setSentAt(at);
    setNoticeDue(false);
    setResendError(null);
  }

  // 14-D2: "Send a new link", to the same address; the minute starts
  // again. Sent only on this click, never by itself. With Turnstile on it
  // asks for a new token first; if the check fails, no email is asked for
  // and the notice says so (the button stays, to try again).
  async function sendNewLink() {
    setResending(true);
    setResendError(null);
    const check = await freshCaptchaToken();
    if ("problem" in check) {
      setResending(false);
      setResendError(check.problem);
      return;
    }
    const { error } = await requestLink(email, check.token);
    setResending(false);
    if (error) {
      setResendError(
        isCaptchaRefusal(error)
          ? CAPTCHA_FAILED_MESSAGE
          : newLinkRefusedMessage(error, Date.now()),
      );
      return;
    }
    setResent(true);
    showSent(Date.now());
  }

  // 14-Q2 (a): back to the email box, the old address in it to correct.
  function chooseDifferentAddress() {
    focusEmailBox.current = true;
    setResent(false);
    setSentAt(null);
    setNoticeDue(false);
    setResendError(null);
  }

  useEffect(() => {
    if (sentAt === null && focusEmailBox.current) {
      focusEmailBox.current = false;
      emailBox.current?.focus();
      emailBox.current?.select();
    }
  }, [sentAt]);

  // 14-Q1 (a): the notice, 1 minute after the link was sent.
  useEffect(() => {
    if (sentAt === null) return;
    const timer = setTimeout(
      () => setNoticeDue(true),
      Math.max(0, sentAt + NOTICE_AFTER_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [sentAt]);

  // Part 14, e: the link is usually opened in another tab, which signs in
  // there. The session is in cookies this tab shares, so this tab sees it
  // (on focus, or within 3 seconds) and goes to pact-web, and the notice
  // is not left in the way.
  useEffect(() => {
    if (sentAt === null) return;
    const supabase = createClient();
    let gone = false;
    const check = async () => {
      if (gone) return;
      const { data } = await supabase.auth.getSession();
      if (data.session && !gone) {
        gone = true;
        window.location.replace("/");
      }
    };
    const interval = setInterval(check, 3000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      gone = true;
      clearInterval(interval);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [sentAt]);

  // The request's own error wins over the callback's: it is the newer news.
  const message = sendError ?? problem;

  const sentScreen = sentAt !== null && (
    <>
      <h1>Check your email</h1>
      <p data-sign-in-sent style={{ maxWidth: "340px", textAlign: "center" }}>
        {sentLine(email, sentAt)}
      </p>
      {resent && (
        <p
          data-sign-in-newest
          style={{ maxWidth: "340px", textAlign: "center", marginTop: 0 }}
        >
          {NEWEST_LINK_ONLY}
        </p>
      )}
      {noticeDue && (
        <div
          role="status"
          data-sign-in-notice
          style={{
            width: "340px",
            boxSizing: "border-box",
            marginTop: "8px",
            padding: "12px",
            border: "1px solid var(--border)",
            borderRadius: "6px",
            fontSize: "15px",
            lineHeight: 1.4,
            display: "flex",
            flexDirection: "column",
            gap: "10px",
          }}
        >
          <p style={{ margin: 0 }}>{NOTICE_TEXT}</p>
          <button
            type="button"
            onClick={sendNewLink}
            disabled={resending}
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
            {resending ? "Sending..." : "Send a new link"}
          </button>
          <button
            type="button"
            onClick={chooseDifferentAddress}
            disabled={resending}
            style={{
              padding: "10px",
              fontSize: "16px",
              borderRadius: "6px",
              background: "transparent",
              color: "inherit",
              border: "1px solid var(--border)",
              cursor: "pointer",
            }}
          >
            Use a different email address
          </button>
          {resendError && (
            <p
              role="alert"
              style={{
                margin: 0,
                padding: "10px",
                border: "1px solid var(--notice-danger-border)",
                borderRadius: "6px",
                background: "var(--notice-danger-bg)",
                color: "var(--notice-danger-text)",
              }}
            >
              {resendError}
            </p>
          )}
        </div>
      )}
    </>
  );

  const formScreen = sentAt === null && (
    <>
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
          name="email"
          ref={emailBox}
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
    </>
  );

  return (
    <main style={screenStyle}>
      {sentScreen}
      {formScreen}
      {turnstileEnabled && (
        // Empty unless Cloudflare asks the person to click (appearance
        // "interaction-only"); then the widget appears here, under the
        // form or under the notice. It stays mounted on both screens.
        <div
          ref={turnstileRef}
          data-turnstile-widget
          style={{ marginTop: "12px" }}
        />
      )}
    </main>
  );
}
