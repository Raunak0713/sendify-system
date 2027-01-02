import type { NextConfig } from "next";
import withBundleAnalyzer from "@next/bundle-analyzer";

const analyze = withBundleAnalyzer({ enabled: process.env.ANALYZE === "true" });

const nextConfig: NextConfig = {
  output: process.env.SENDIFY_RELEASE_STANDALONE === "1" ? "standalone" : undefined,
  devIndicators: false,
  experimental: {
    reactCompiler: true,
  },

  images: {
    // Clerk user profile images are served from img.clerk.com
    remotePatterns: [
      { protocol: "https", hostname: "img.clerk.com" },
    ],
  },

  async redirects() {
    return [
      { source: "/dashbord", destination: "/dashboard", permanent: true },
      { source: "/dashbaord", destination: "/dashboard", permanent: true },
      { source: "/projets", destination: "/dashboard/projects", permanent: true },
      { source: "/project/:id", destination: "/dashboard/projects/:id", permanent: true },
      { source: "/bil", destination: "/dashboard/billing", permanent: true },
      { source: "/biling", destination: "/dashboard/billing", permanent: true },
      // Recipients were a tab on the project page before they had their own page.
      {
        source: "/dashboard/projects/:projectId",
        has: [{ type: "query", key: "tab", value: "members" }],
        destination: "/dashboard/projects/:projectId/recipients",
        permanent: false,
      },
      { source: "/sing-in", destination: "/sign-in", permanent: true },
      { source: "/sing-up", destination: "/sign-up", permanent: true },
    ];
  },

  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-XSS-Protection", value: "1; mode=block" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "geolocation=(), microphone=(), camera=()",
          },
        ],
      },
    ];
  },
};

export default analyze(nextConfig);
