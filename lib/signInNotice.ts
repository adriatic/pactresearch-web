// Task U31q (design part 14, 14-D1, 14-D2, 14-Q1 to 14-Q3): the sign-in
// page says when and where it sent the link, and, if no sign-in has
// happened a minute later, offers help: look in the spam or junk folder,
// send a new link, or use a different address. pact-web does not ask the
// email service what happened to the email (14-Q3 a); it only knows when
// it asked Supabase to send it.

import { sendLinkErrorMessage } from "@/lib/signInProblems";

// 14-Q1 (a): the notice appears 1 minute after the link was sent.
export const NOTICE_AFTER_MS = 60_000;

export const NOTICE_TEXT =
  "If the email has not arrived yet, look in your spam or junk folder. " +
  "It can also be held up on its way. You can send a new link, or use a " +
  "different email address.";

// After "Send a new link": checked on the local stack (task U31q), a new
// link makes the earlier one fail ("This sign-in link has expired or was
// already used"), and the newest one signs in.
export const NEWEST_LINK_ONLY =
  "Use the link in the newest email: an earlier link no longer works.";

export function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function sentLine(email: string, at: number): string {
  return `Sign-in link sent to ${email} at ${clockTime(at)}.`;
}

// Why "Send a new link" was refused, with when to try again. Supabase's
// limits (docs/dashboard-settings.md): one link per address per 60
// seconds, whose refusal names the seconds left ("For security purposes,
// you can only request this after 37 seconds."); 30 sign-in emails an
// hour for the whole project; and a cap on requests from one device.
export function newLinkRefusedMessage(
  error: { code?: string; status?: number; message?: string },
  now: number,
): string {
  const seconds = /after (\d+) seconds?/.exec(error.message ?? "");
  if (seconds) {
    // Supabase can say "after 0 seconds" in its last second.
    const wait = Math.max(1, Number(seconds[1]));
    return (
      `A new link can't be sent yet. Try again in ${wait} ` +
      `${wait === 1 ? "second" : "seconds"}, at ${clockTime(now + wait * 1000)}.`
    );
  }
  if (error.code === "over_request_rate_limit") {
    return (
      "Too many sign-in requests came from this device. Try again in 5 " +
      `minutes, at ${clockTime(now + 5 * 60_000)}.`
    );
  }
  if (error.status === 429 || error.code === "over_email_send_rate_limit") {
    return (
      "pact-web has sent as many sign-in emails as it may for now. Try " +
      `again within the hour, by ${clockTime(now + 60 * 60_000)}. The link ` +
      "in the last email sent still works when it arrives."
    );
  }
  return sendLinkErrorMessage(error);
}
