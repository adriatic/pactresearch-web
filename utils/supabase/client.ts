import { createBrowserClient } from "@supabase/ssr";

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookieOptions: {
        sameSite: "lax",
        // Secure cookies are dropped on http://localhost by some browsers
        // (WebKit on Linux). Production and Preview are https, so they
        // keep Secure exactly as before.
        secure:
          typeof location === "undefined" || location.protocol === "https:",
      },
    },
  );
}
