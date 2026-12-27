import { expect, test, type Page } from "@playwright/test";

// Task U58. Presses "Send me a link" on /login for `email` and waits for
// "Check your email". If Supabase refuses the request, the test fails with
// Supabase's own reply (status and body) and the email the page actually
// sent, and attaches them to the report, so a failure explains itself
// instead of showing only the form's short "(error 400)".
//
// The first such failure (CI run 52080923005, webkit-ipad) was a 400
// "One of email or phone must be set": the page had sent an empty email
// although the box showed one. See the U58 test in
// magic-link-sign-in.spec.ts.
export async function requestSignInLink(page: Page, email: string) {
  await page.getByPlaceholder("your@email.com").fill(email);
  const reply = page.waitForResponse(
    (response) =>
      response.url().includes("/auth/v1/otp") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Send me a link" }).click();
  const response = await reply;
  if (!response.ok()) {
    const body = await response.text();
    let sentEmail: unknown = "(unreadable)";
    try {
      sentEmail = (response.request().postDataJSON() as { email?: unknown })
        .email;
    } catch {
      // Leave "(unreadable)".
    }
    const record =
      `Supabase refused the sign-in link request: HTTP ${response.status()} ` +
      `${body}\nEmail typed: ${JSON.stringify(email)}; email sent: ` +
      `${JSON.stringify(sentEmail)}`;
    await test.info().attach("sign-in-link-reply.txt", {
      body: record,
      contentType: "text/plain",
    });
    throw new Error(record);
  }
  await expect(page.getByText("Check your email")).toBeVisible();
}
