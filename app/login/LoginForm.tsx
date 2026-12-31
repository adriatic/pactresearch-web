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

function requestLink(email: string) {
  return createClient().auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: `${window.location.origin}/auth/callback`,
    },
  });
}

// Task 76: the client half of /login. page.tsx (a server component) reads
// ?error= from a failed /auth/callback and passes the matching message in
// as `problem`, so a bounced sign-in explains itself instead of silently
// showing the empty form again.
export function LoginForm({ problem }: { problem: string | null }) {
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

    const { error } = await requestLink(typed);

    setLoading(false);
    // Task 76: this used to say "Check your email" whatever happened, so a
    // rate-limited or failed request looked exactly like a sent one.
    if (error) {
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
  // again. Sent only on this click, never by itself.
  async function sendNewLink() {
    setResending(true);
    setResendError(null);
    const { error } = await requestLink(email);
    setResending(false);
    if (error) {
      setResendError(newLinkRefusedMessage(error, Date.now()));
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

  if (sentAt !== null) {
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
    </main>
  );
}
