"use client";

import { useEffect, useState } from "react";
import { callOps, useOpsApi } from "@/hooks/useOpsApi";
import { readCache, writeCache } from "@/lib/pageCache";
import type { DemoOpsRole } from "@/lib/demoOps";

export interface SchoolSwitches {
  attendance_emails: boolean;
  exams_enabled: boolean;
}

/**
 * The office's switches (attendance emails, exams), for the menus and the
 * pages that depend on them. Remembered between pages, so a menu doesn't
 * jump as each one opens.
 */
export function useSchoolSwitches(role: DemoOpsRole): SchoolSwitches & { ready: boolean } {
  const { mode, api } = useOpsApi(role);
  const key = `school-switches:${role}`;
  const [state, setState] = useState<SchoolSwitches & { ready: boolean }>(() => ({
    ...(readCache<SchoolSwitches>(key) ?? { attendance_emails: false, exams_enabled: false }),
    ready: false,
  }));
  useEffect(() => {
    if (mode === "loading") return;
    let cancelled = false;
    callOps<SchoolSwitches>(api, "/api/school-settings")
      .then((r) => {
        if (cancelled) return;
        const next = { attendance_emails: r.attendance_emails === true, exams_enabled: r.exams_enabled === true };
        setState({ ...next, ready: true });
        writeCache(key, next);
      })
      .catch(() => !cancelled && setState((s) => ({ ...s, ready: true })));
    return () => {
      cancelled = true;
    };
  }, [mode, api, key]);
  return state;
}
