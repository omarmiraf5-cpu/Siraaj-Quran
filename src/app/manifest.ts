import type { MetadataRoute } from "next";

/**
 * What lets MyDiiwaan be put on a phone's or tablet's home screen and open
 * like an app, in its own window, with nothing to download from an app
 * store. Served at /manifest.webmanifest and linked from every page.
 *
 * The splash colour is the icons' own dark background, so the icon doesn't
 * sit in a box of another colour while the portal opens.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "MyDiiwaan — Quran School Portal",
    short_name: "MyDiiwaan",
    description: "Attendance, Juz tests, exams and progress for your Quran school.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#1b1d21",
    theme_color: "#102A56",
    categories: ["education"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      // Drawn smaller inside a safe area, so a phone can cut it to a circle or a rounded square.
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
