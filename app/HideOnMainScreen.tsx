"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

// Task U31b, decision 1.2-D1 (design article "pact-web redesign"): the
// version line (1.2) leaves pact-web's main screen, where About in the
// Top bar shows the same text. It stays on every other page, the sign-in
// page above all: that is how a deployment is identified without signing
// in (see BuildBadge.tsx).
export function HideOnMainScreen({ children }: { children: ReactNode }) {
  return usePathname() === "/" ? null : children;
}
