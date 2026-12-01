"use client";

import { createContext, useContext } from "react";
import type { DemoStudent } from "@/data/demo";
import type { PortalMode } from "@/hooks/usePortalRoster";

/**
 * One student the office is looking at, in their student file. Inside it,
 * the parent's own pages for a child (Qur'an progress, the yearly plan)
 * show that student instead of the signed-in person's children, read-only,
 * and without their page headers: the file has its own.
 */
export interface StudentFocus {
  student: DemoStudent;
  mode: PortalMode;
}

const FocusContext = createContext<StudentFocus | null>(null);

export function StudentFocusProvider({ value, children }: { value: StudentFocus; children: React.ReactNode }) {
  return <FocusContext.Provider value={value}>{children}</FocusContext.Provider>;
}

/** The student in focus, or null outside a student file. */
export function useStudentFocus(): StudentFocus | null {
  return useContext(FocusContext);
}
