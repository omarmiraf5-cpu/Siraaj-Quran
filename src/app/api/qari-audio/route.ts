import { NextRequest } from "next/server";

/**
 * Relays one ayah's recitation from the two Quran audio servers subac uses,
 * for a page that plays it through Web Audio when the server doesn't allow
 * that across sites. Only those servers, and only their ayah files.
 */
const ALLOWED: Array<{ host: string; path: RegExp }> = [
  { host: "everyayah.com", path: /^\/data\/[A-Za-z0-9_]{1,80}\/\d{6}\.mp3$/ },
  {
    host: "cdn.islamic.network",
    path: /^\/quran\/audio\/\d{2,3}\/[a-z]{2}\.[a-z0-9]{1,40}\/\d{1,4}\.mp3$/,
  },
];

export async function GET(req: NextRequest) {
  let url: URL;
  try {
    url = new URL(req.nextUrl.searchParams.get("u") ?? "");
  } catch {
    return new Response("Bad address", { status: 400 });
  }
  const ok =
    url.protocol === "https:" &&
    !url.search &&
    !url.username &&
    !url.port &&
    ALLOWED.some((a) => a.host === url.hostname && a.path.test(url.pathname));
  if (!ok) return new Response("Not an ayah file", { status: 400 });

  const upstream = await fetch(url).catch(() => null);
  if (!upstream?.ok || !upstream.body)
    return new Response("Not found", {
      status: upstream?.status === 404 ? 404 : 502,
    });
  return new Response(upstream.body, {
    headers: {
      "Content-Type": "audio/mpeg",
      // An ayah's recording never changes: keep it.
      "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable",
    },
  });
}
