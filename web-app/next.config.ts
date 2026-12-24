import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,

  // The legal pages live on kreativekoala.llc (the app and the Play listing link there).
  // Send visitors who guess the audexa.app path to the same page instead of a 404.
  async redirects() {
    return [
      { source: "/privacy", destination: "https://kreativekoala.llc/privacy", permanent: false },
      { source: "/terms", destination: "https://kreativekoala.llc/terms", permanent: false },
    ];
  },

  async headers() {
    // Sign-in and signed-in app pages answer 200 but are not search results (Search Console audit 2026-12-23).
    const noindex = [{ key: "X-Robots-Tag", value: "noindex" }];
    return [
      ...["/auth", "/episodes", "/episodes/:path*", "/topics/:path*", "/settings"].map((source) => ({ source, headers: noindex })),
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=15552000" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },

  // Environment variables available at runtime
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL ||
      "https://ai-radio-backend.fly.dev/api",
  },
};

export default nextConfig;
