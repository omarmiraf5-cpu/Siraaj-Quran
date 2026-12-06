"use client";

import { useCallback, useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import { createClient } from "@/lib/supabase/client";
import { sessionUser } from "@/lib/supabase/sessionUser";
import { demoAttendanceFetch, type DemoRole } from "@/lib/demoAttendance";
import { formatClock, type StaffDay } from "@/lib/attendanceRules";
import { PlanAlertBanner } from "@/components/yearly-plan-ui";
import { useLanguage } from "@/components/LanguageProvider";
import { phrase } from "@/lib/i18n/phrases";
import { translateNotice } from "@/lib/noticeText";
import { useToast } from "@/components/Toast";
import { readCache, writeCache } from "@/lib/pageCache";

/* ── Which portal is this ──────────────────────────────────────────── */

export type Api = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Whether this is a signed-in school or the sample portal, and the fetch
 * that goes with it: the live routes, or demoAttendance.ts answering the
 * same routes in the browser.
 */
export function useAttendanceApi(role: DemoRole): { mode: "loading" | "demo" | "real"; api: Api } {
  const [mode, setMode] = useState<"loading" | "demo" | "real">("loading");
  useEffect(() => {
    try {
      if (localStorage.getItem("demo_user") && !document.cookie.includes("auth-token")) {
        setMode("demo");
        return;
      }
    } catch { /* private mode — fall through to the session check */ }
    sessionUser(createClient())
      .then((user) => setMode(user ? "real" : "demo"))
      .catch(() => setMode("demo"));
  }, []);
  const api = useCallback<Api>(
    (input, init) => (mode === "demo" ? demoAttendanceFetch(role)(input, init) : fetch(input, init)),
    [mode, role]
  );
  return { mode, api };
}

/* ── Where the phone is ────────────────────────────────────────────── */

export interface Fix {
  latitude: number;
  longitude: number;
  accuracy: number;
}

/** The phone's current position, asked for fresh and as precisely as it
 *  can manage — a cached or network-only fix is what gets someone refused
 *  while standing in the staff room. In the MyDiiwaan app this goes through
 *  the phone's own location service, so the permission prompt names the app
 *  rather than the web address inside it. */
export async function currentPosition(): Promise<Fix> {
  if (Capacitor.isNativePlatform()) return nativePosition();
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      reject(new Error(phrase("This device can't share its location, so it can't be used to clock in. Try your phone.")));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) =>
        reject(
          new Error(
            e.code === 1
              ? "Location access is blocked for this site. Allow it in your browser settings (tap the icon next to the web address), then try again."
              : e.code === 3
                ? "Finding your location took too long. Try again — near a window helps."
                : phrase("Your location couldn't be found. Check that location services are turned on, then try again.")
          )
        ),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
  });
}

async function nativePosition(): Promise<Fix> {
  const denied = new Error(
    "Location is turned off for MyDiiwaan. Allow it in your phone's Settings (Settings → MyDiiwaan → Location), then try again."
  );
  try {
    let perm = await Geolocation.checkPermissions();
    if (perm.location !== "granted") perm = await Geolocation.requestPermissions({ permissions: ["location"] });
    if (perm.location === "denied") throw denied;
    const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    return { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy };
  } catch (e) {
    if (e === denied) throw e;
    const message = e instanceof Error ? e.message.toLowerCase() : "";
    if (message.includes("denied") || message.includes("permission")) throw denied;
    if (message.includes("disabled") || message.includes("services")) {
      throw new Error(phrase("Location services are off on this phone. Turn them on in Settings, then try again."));
    }
    if (message.includes("timeout") || message.includes("timed out")) {
      throw new Error("Finding your location took too long. Try again — near a window helps.");
    }
    throw new Error(phrase("Your location couldn't be found. Check that location services are turned on, then try again."));
  }
}

/* ── A day's status ────────────────────────────────────────────────── */

const STATUS_STYLE: Record<StaffDay["status"], string> = {
  present: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300",
  late: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  absent: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300",
  reported: "bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300",
  excused: "bg-slate-100 text-slate-700 dark:bg-slate-800/40 dark:text-slate-300",
  pending: "bg-slate-100 text-slate-600 dark:bg-slate-800/40 dark:text-slate-300",
  off: "bg-transparent text-ink-muted",
};

export function statusLabel(day: StaffDay, isToday = false): string {
  switch (day.status) {
    case "present": return phrase("On time");
    case "late": return day.minutesLate > 0 ? phrase("Late · {n} min", { n: day.minutesLate }) : phrase("Late");
    case "absent": return isToday ? phrase("Not signed in") : phrase("Absent");
    case "reported": return phrase("Reported absence");
    case "excused": return phrase("Excused");
    case "pending": return phrase("Not in yet");
    case "off": return phrase("No school");
  }
}

export function StatusPill({ day, isToday = false }: { day: StaffDay; isToday?: boolean }) {
  return (
    <span className={`text-[10.5px] font-semibold px-2 py-1 rounded-full whitespace-nowrap ${STATUS_STYLE[day.status]}`}>
      {statusLabel(day, isToday)}
    </span>
  );
}

/** "In 8:52 am · out 3:05 pm" */
export function timesLine(day: StaffDay): string {
  const parts = [];
  if (day.signedIn) parts.push(`In ${formatClock(day.signedIn)}`);
  if (day.signedOut) parts.push(`out ${formatClock(day.signedOut)}`);
  return parts.join(" · ");
}

/* ── Signing in and out ────────────────────────────────────────────── */

interface MyDay {
  today: string;
  settings: { configured: boolean; start_time: string; grace_minutes: number; radius_m: number; demo?: boolean };
  day: StaffDay;
  signed_in: boolean;
  signed_out: boolean;
}

/**
 * The teacher's sign-in button for today, with the result in plain words.
 * The location is read from the phone only when they tap, and sent to the
 * server, which makes the actual on-the-premises decision.
 */
const SIGN_IN_KEY = "staff-sign-in";

export function SignInCard({ api, onChange }: { api: Api; onChange?: () => void }) {
  const { tr } = useLanguage();
  // Today's answer from the last visit, shown at once while it's asked
  // again — rather than a line of "Checking…" every time the page opens.
  const [data, setData] = useState<MyDay | null>(() => {
    const seen = readCache<MyDay>(SIGN_IN_KEY);
    return seen && seen.today === new Date().toLocaleDateString("en-CA") ? seen : null;
  });
  const [busy, setBusy] = useState<"" | "locating" | "saving">("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await api("/api/staff-attendance");
    const body = await res.json();
    if (res.ok) {
      setData(body);
      writeCache(SIGN_IN_KEY, body);
    } else setError(tr(body.error ?? "Could not load today's clock-in"));
  }, [api]);

  useEffect(() => {
    load().catch(() => setError(tr("Could not load today's clock-in")));
  }, [load]);

  const act = async (action: "sign_in" | "sign_out") => {
    setError(null);
    setDone(null);
    try {
      let fix: Fix = { latitude: 0, longitude: 0, accuracy: 0 };
      if (!data?.settings.demo) {
        setBusy("locating");
        fix = await currentPosition();
      }
      setBusy("saving");
      const res = await api("/api/staff-attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...fix }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? phrase("That didn't go through — please try again"));
      setDone(body.message ?? (action === "sign_in" ? phrase("Clocked in — have a good day.") : phrase("Clocked out — see you next time.")));
      await load();
      onChange?.();
    } catch (e) {
      setError(e instanceof Error ? tr(e.message) : tr("That didn't go through — please try again"));
    } finally {
      setBusy("");
    }
  };

  if (!data) {
    // The first time it's asked: the card's own shape, quietly, so nothing
    // jumps when the answer comes.
    return (
      <section className="card-quiet p-5" aria-busy={!error}>
        {error ? (
          <div role="alert">
            <p className="eyebrow">{tr("Today · clock in")}</p>
            <p className="page-title text-lg mt-1">
              {/please sign in/i.test(error) ? tr("Your session has ended") : tr("Couldn't load your clock-in")}
            </p>
            <p className="text-[12.5px] text-ink-muted mt-1 leading-relaxed">
              {/please sign in/i.test(error) ? tr("Sign in again to carry on.") : error}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {/please sign in/i.test(error) ? (
                <a href="/login" className="text-[13px] font-semibold px-4 py-2 rounded-xl bg-brand-navy text-white">{tr("Sign in")}</a>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    load().catch(() => setError(tr("Could not load today's clock-in")));
                  }}
                  className="text-[13px] font-semibold px-4 py-2 rounded-xl border border-surface-border bg-surface-card text-ink"
                >
                  {tr("Try again")}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5" aria-label={tr("Checking today's clock-in…")}>
            <div className="skeleton h-3 w-36 rounded-full" />
            <div className="skeleton h-5 w-56 max-w-full rounded-full" />
            <div className="skeleton h-3 w-80 max-w-full rounded-full" />
          </div>
        )}
      </section>
    );
  }

  const { day, settings } = data;
  const due = formatClock(settings.start_time);
  const headline = data.signed_out
    ? phrase("Clocked out at {time}", { time: formatClock(day.signedOut!) })
    : data.signed_in
      ? phrase("Clocked in at {time}", { time: formatClock(day.signedIn!) })
      : day.status === "reported"
        ? phrase("You reported an absence for today")
        : day.status === "off"
          ? phrase("No school today")
          : phrase("You haven't clocked in yet");
  const sub = data.signed_in
    ? day.status === "late"
      ? phrase("{count} minute after the {due} start.|{count} minutes after the {due} start.", { count: day.minutesLate, due })
      : phrase("On time for the {due} start.", { due })
    : phrase("Staff are due at {due}. You can only clock in at the school.", { due });

  const canSignIn = settings.configured && !data.signed_in;
  const canSignOut = settings.configured && data.signed_in && !data.signed_out;

  return (
    <section className="card-quiet p-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <p className="eyebrow">{tr("Today · clock in")}</p>
          <p className="page-title text-lg mt-1">{headline}</p>
          <p className="text-[12.5px] text-ink-muted mt-1 leading-relaxed">{sub}</p>
          {data.signed_in && (
            <div className="mt-2">
              <StatusPill day={day} isToday />
            </div>
          )}
        </div>
        <div className="flex gap-2 flex-shrink-0">
          {canSignIn && (
            <button
              type="button"
              onClick={() => act("sign_in")}
              disabled={busy !== ""}
              className="gradient-emerald text-white text-[13px] font-semibold py-2.5 px-5 rounded-xl disabled:opacity-50 active:scale-[.98] transition-all"
            >
              {busy === "locating" ? tr("Checking your location…") : busy === "saving" ? tr("Clocking in…") : tr("Clock in")}
            </button>
          )}
          {canSignOut && (
            <button
              type="button"
              onClick={() => act("sign_out")}
              disabled={busy !== ""}
              className="bg-brand-navy text-white text-[13px] font-semibold py-2.5 px-5 rounded-xl disabled:opacity-50 active:scale-[.98] transition-all"
            >
              {busy === "locating" ? tr("Checking your location…") : busy === "saving" ? tr("Clocking out…") : tr("Clock out")}
            </button>
          )}
        </div>
      </div>

      {(canSignIn || canSignOut) && (
        <p className="text-[12px] text-ink-muted mt-3 leading-relaxed">
          {tr("This checks your location once, only to confirm you are at the school. The map pin is not kept. Students and parents are never asked.")}
        </p>
      )}
      {!settings.configured && (
        <div className="mt-3 rounded-2xl border border-amber-300/80 bg-amber-50/80 dark:border-amber-800/50 dark:bg-amber-950/25 px-4 py-3">
          <p className="text-[13px] font-semibold text-amber-950 dark:text-amber-100">{tr("Clock in isn't available yet")}</p>
          <p className="text-[12.5px] text-amber-900 dark:text-amber-200 mt-1 leading-relaxed">
            {tr("The school location hasn't been set, so the portal can't confirm you're at the school. Ask your school office — an admin — to set it under Staff attendance. Once they save the location, you can clock in from your phone while you're there.")}
          </p>
        </div>
      )}
      {settings.demo && (
        <p className="text-[11.5px] text-ink-muted mt-3">
          {tr("Sample portal: the location check and times are simulated. On your school's portal, clocking in and out only works at the school.")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-[12.5px] text-red-700 dark:text-red-300 mt-3 leading-relaxed">
          {error}
        </p>
      )}
      {done && !error && <p className="text-[12.5px] text-green-800 dark:text-green-300 mt-3">{done}</p>}
    </section>
  );
}

/* ── Notices ───────────────────────────────────────────────────────── */

const NOTICES_SHOWN = 2;

interface Notice {
  id: string;
  kind: "absence_streak" | "staff_absence_report" | "account_deleted" | "deletion_request" | "milestone" | "fee_reminder";
  title: string;
  body: string;
  created_at: string;
  read_at: string | null;
}

/**
 * The notices the portal raised for this person — a child missing five
 * school days in a row, a teacher reporting an absence — until they
 * dismiss them. Renders nothing when there is nothing unread, so it can
 * sit at the top of a dashboard without leaving a gap.
 */
export function NoticesPanel({ api }: { api: Api }) {
  const { tr } = useLanguage();
  const toast = useToast();
  const [items, setItems] = useState<Notice[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    api("/api/notifications")
      .then((r) => r.json())
      .then((b) => setItems(Array.isArray(b?.notifications) ? b.notifications : []))
      .catch(() => {});
  }, [api]);

  const dismiss = async (id: string) => {
    setBusy(id);
    try {
      const res = await api("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) throw new Error();
      setItems((list) => list.map((n) => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n)));
    } catch {
      // Left on screen: a notice that vanished without being dismissed
      // would come back on the next visit with no explanation.
      toast.error(tr("Couldn't dismiss that notice. Check your connection and try again."));
    } finally {
      setBusy(null);
    }
  };

  // A child missing school comes before anything for information, newest
  // first within each. Several at once — a family of four after a bout of
  // flu — would push the dashboard off the screen, so two show and the
  // rest wait behind a link.
  const unread = items
    .filter((n) => !n.read_at)
    .sort((a, b) => Number(b.kind === "absence_streak") - Number(a.kind === "absence_streak") || b.created_at.localeCompare(a.created_at));
  if (unread.length === 0) return null;
  const shown = showAll ? unread : unread.slice(0, NOTICES_SHOWN);
  const hidden = unread.length - shown.length;
  return (
    <div className="space-y-2.5">
      {shown.map((n) => (
        <PlanAlertBanner
          key={n.id}
          level={n.kind === "absence_streak" ? "critical" : "info"}
          title={translateNotice(n).title}
          detail={translateNotice(n).body}
          onAcknowledge={() => dismiss(n.id)}
          busy={busy === n.id}
        />
      ))}
      {unread.length > NOTICES_SHOWN && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          aria-expanded={showAll}
          className="text-[12px] font-semibold text-ink-muted hover:text-ink underline underline-offset-2"
        >
          {showAll ? tr("Show fewer notices") : tr("{count} more notice|{count} more notices", { count: hidden })}
        </button>
      )}
    </div>
  );
}
