import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "*.supabase.co" },
    ],
  },
  // Subac's Qur'an voice checker runs its model on several threads, which a
  // browser allows only on a cross-origin isolated page: one that loads
  // nothing from another site unless that site agrees (the Mushaf fonts, the
  // qari's audio and the model all do). Only this page, and the worker that
  // runs the model. Pages reached from it are loaded afresh (student layout).
  async headers() {
    const isolated = [
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
    ];
    return [
      { source: "/student/subac", headers: isolated },
      { source: "/quran-voice-worker.js", headers: isolated },
    ];
  },
  // Belt and braces behind the Cloudflare/Vercel 308: if a request for the
  // bare host reaches Next, send it to the canonical www host.
  async redirects() {
    const host = [{ type: "host" as const, value: "mydiiwaan.com" }];
    return [
      {
        source: "/",
        has: host,
        destination: "https://www.mydiiwaan.com",
        permanent: true,
      },
      {
        source: "/:path+",
        has: host,
        destination: "https://www.mydiiwaan.com/:path+",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
