"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  TURNSTILE_ANSWER_TIMEOUT_MS,
  TURNSTILE_LOAD_TIMEOUT_MS,
  TURNSTILE_SCRIPT_URL,
  type TurnstileProblem,
} from "@/lib/turnstile";

// Task U64 (U63-D2). The Turnstile widget for the sign-in page. With no
// site key it does nothing at all: no script tag, no request.
//
// The widget is rendered with execution "execute" and appearance
// "interaction-only": it asks Cloudflare for a token only when the form
// is sent, and it shows itself only if Cloudflare wants the person to
// click, which most people never see. A token is single-use and lasts
// 300 seconds, so each send resets the widget and asks for a new one.

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: Record<string, unknown>,
  ) => string | undefined;
  execute: (widgetId: string) => void;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export class TurnstileError extends Error {
  constructor(readonly problem: TurnstileProblem) {
    super(problem);
    this.name = "TurnstileError";
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null;

function loadScript(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.dataset.turnstileScript = "";
    const timer = window.setTimeout(() => fail(), TURNSTILE_LOAD_TIMEOUT_MS);
    function fail() {
      window.clearTimeout(timer);
      script.remove();
      scriptPromise = null;
      reject(new TurnstileError("load_failed"));
    }
    script.onload = () => {
      window.clearTimeout(timer);
      if (window.turnstile) resolve(window.turnstile);
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export function useTurnstile(siteKey: string | null) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetRef = useRef<string | null>(null);
  // The send waiting for a token, settled by the widget's callbacks.
  const pendingRef = useRef<{
    resolve: (token: string) => void;
    reject: (error: TurnstileError) => void;
  } | null>(null);

  const settle = useCallback(
    (outcome: { token: string } | { problem: TurnstileProblem }) => {
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (!pending) return;
      if ("token" in outcome) pending.resolve(outcome.token);
      else pending.reject(new TurnstileError(outcome.problem));
    },
    [],
  );

  const renderWidget = useCallback(
    (api: TurnstileApi) => {
      if (!siteKey || !containerRef.current || widgetRef.current) return;
      widgetRef.current =
        api.render(containerRef.current, {
          sitekey: siteKey,
          execution: "execute",
          appearance: "interaction-only",
          callback: (token: string) => settle({ token }),
          "error-callback": () => {
            settle({ problem: "failed" });
            // Handled here: Turnstile need not log it too.
            return true;
          },
          "timeout-callback": () => settle({ problem: "failed" }),
          // A token not used within 300 seconds needs nothing now: the
          // next send resets the widget and asks for a new one.
          "expired-callback": () => {},
        }) ?? null;
    },
    [siteKey, settle],
  );

  // Load the script and draw the (hidden) widget as soon as the page
  // shows, so the first send does not wait for the download.
  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    loadScript()
      .then((api) => {
        if (!cancelled) renderWidget(api);
      })
      .catch(() => {
        // Reported when the person sends the form (getToken loads again).
      });
    return () => {
      cancelled = true;
      if (widgetRef.current && window.turnstile) {
        window.turnstile.remove(widgetRef.current);
      }
      widgetRef.current = null;
    };
  }, [siteKey, renderWidget]);

  // A fresh token for one send. Rejects with a TurnstileError when the
  // check fails, times out or the script cannot load.
  const getToken = useCallback(async (): Promise<string> => {
    if (!siteKey) throw new Error("Turnstile is not configured");
    const api = await loadScript();
    // The script may have loaded only now (the first load failed or was
    // slow); renderWidget does nothing if the widget is already drawn.
    renderWidget(api);
    const widgetId = widgetRef.current;
    if (!widgetId) throw new TurnstileError("load_failed");
    // An earlier send still waiting is given up, so only one waits.
    settle({ problem: "failed" });
    return new Promise<string>((resolve, reject) => {
      const timer = window.setTimeout(
        () => settle({ problem: "failed" }),
        TURNSTILE_ANSWER_TIMEOUT_MS,
      );
      pendingRef.current = {
        resolve: (token) => {
          window.clearTimeout(timer);
          resolve(token);
        },
        reject: (error) => {
          window.clearTimeout(timer);
          reject(error);
        },
      };
      api.reset(widgetId);
      api.execute(widgetId);
    });
  }, [siteKey, settle, renderWidget]);

  return { containerRef, getToken, enabled: siteKey !== null };
}
