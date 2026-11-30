"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { sessionUser } from "@/lib/supabase/sessionUser";
import { demoOpsFetch, type DemoOpsRole } from "@/lib/demoOps";

export type OpsApi = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * The live routes for absence reports, the day's away list, exams, reports
 * and the audit log, for a signed-in school; or demoOps.ts answering the
 * same routes in the sample portal.
 */
export function useOpsApi(role: DemoOpsRole): { mode: "loading" | "demo" | "real"; api: OpsApi } {
  const [mode, setMode] = useState<"loading" | "demo" | "real">("loading");
  useEffect(() => {
    try {
      if (localStorage.getItem("demo_user") && !document.cookie.includes("auth-token")) {
        setMode("demo");
        return;
      }
    } catch {
      /* private mode: fall through to the session check */
    }
    sessionUser(createClient())
      .then((user) => setMode(user ? "real" : "demo"))
      .catch(() => setMode("demo"));
  }, []);
  const api = useCallback<OpsApi>((input, init) => (mode === "demo" ? demoOpsFetch(role)(input, init) : fetch(input, init)), [mode, role]);
  return { mode, api };
}

/** JSON in and out, with the server's own message on a refusal. */
export async function callOps<T>(api: OpsApi, url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await api(url, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Something went wrong"), { data, status: res.status });
  return data as T;
}
