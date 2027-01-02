import { describe, expect, test } from "vitest";
import {
  NOTICE_AFTER_MS,
  newLinkRefusedMessage,
  sentLine,
} from "@/lib/signInNotice";

// Task U31q (design part 14): the sign-in page's sent line, the minute
// before its notice, and why a new link was refused.

const AT = new Date("2026-12-30T16:27:00").getTime();

describe("the sign-in notice", () => {
  test("appears 1 minute after the link was sent (14-Q1 a)", () => {
    expect(NOTICE_AFTER_MS).toBe(60_000);
  });

  test("the sent line says where and when", () => {
    expect(sentLine("reader@example.com", AT)).toMatch(
      /^Sign-in link sent to reader@example\.com at 4:27\sPM\.$/,
    );
  });
});

describe("newLinkRefusedMessage", () => {
  test("the per-address limit gives the seconds left and the time", () => {
    expect(
      newLinkRefusedMessage(
        {
          status: 429,
          code: "over_email_send_rate_limit",
          message:
            "For security purposes, you can only request this after 37 seconds.",
        },
        AT,
      ),
    ).toMatch(
      /^A new link can't be sent yet\. Try again in 37 seconds, at 4:27\sPM\.$/,
    );
    expect(
      newLinkRefusedMessage(
        { status: 429, message: "… only request this after 1 second." },
        AT,
      ),
    ).toMatch(/in 1 second, at/);
    expect(
      newLinkRefusedMessage(
        { status: 429, message: "… only request this after 0 seconds." },
        AT,
      ),
    ).toMatch(/in 1 second, at/);
  });

  test("the hourly limit says within the hour, and by when", () => {
    expect(
      newLinkRefusedMessage(
        {
          status: 429,
          code: "over_email_send_rate_limit",
          message: "Email rate limit exceeded",
        },
        AT,
      ),
    ).toMatch(
      /as many sign-in emails as it may for now\. Try again within the hour, by 5:27\sPM\./,
    );
  });

  test("too many requests from one device: in 5 minutes", () => {
    expect(
      newLinkRefusedMessage(
        { status: 429, code: "over_request_rate_limit", message: "x" },
        AT,
      ),
    ).toMatch(/Try again in 5 minutes, at 4:32\sPM\./);
  });

  test("any other failure keeps the form's own message", () => {
    expect(newLinkRefusedMessage({ status: 500, message: "boom" }, AT)).toBe(
      "We couldn't send a sign-in email just now. (error 500) Please try again.",
    );
  });
});
