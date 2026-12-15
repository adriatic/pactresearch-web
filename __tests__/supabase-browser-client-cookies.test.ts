import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Task U32a (U23-D7 (a)): the browser client's cookie options.
// Secure cookies are dropped on http://localhost by WebKit on Linux, so
// utils/supabase/client.ts sets `secure` from the page's protocol. These
// tests check what createClient passes to @supabase/ssr's
// createBrowserClient on an https page, an http page, and where `location`
// is not defined.

const createBrowserClient = vi.fn<(...args: unknown[]) => object>(() => ({}));

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: (...args: unknown[]) => createBrowserClient(...args),
}));

import { createClient } from "@/utils/supabase/client";

function cookieOptionsPassed() {
  expect(createBrowserClient).toHaveBeenCalledTimes(1);
  const options = createBrowserClient.mock.calls[0][2] as {
    cookieOptions: { secure: boolean; sameSite: string };
  };
  return options.cookieOptions;
}

describe("browser Supabase client cookie options", () => {
  beforeEach(() => {
    createBrowserClient.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sets secure: true on an https page, with sameSite lax", () => {
    vi.stubGlobal("location", { protocol: "https:" });
    createClient();
    expect(cookieOptionsPassed()).toEqual({ sameSite: "lax", secure: true });
  });

  it("sets secure: false on an http page, with sameSite lax", () => {
    vi.stubGlobal("location", { protocol: "http:" });
    createClient();
    expect(cookieOptionsPassed()).toEqual({ sameSite: "lax", secure: false });
  });

  it("sets secure: true where location is not defined", () => {
    vi.stubGlobal("location", undefined);
    createClient();
    expect(cookieOptionsPassed()).toEqual({ sameSite: "lax", secure: true });
  });
});
