import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        // Standalone HTML lab served as-is from public/
        source: "/labs/hlth-2026-field-notes",
        destination: "/labs/hlth-2026-field-notes/index.html",
      },
      {
        // Built by viz/export_site.py in the Property_price_register repo
        source: "/labs/what-would-it-buy",
        destination: "/labs/what-would-it-buy/index.html",
      },
    ];
  },
  async redirects() {
    return [
      {
        // Installable web-app demo (encrypted, password-gated) lives as static files in public/
        source: "/labs/cgm-insights",
        destination: "/labs/cgm-insights/index.html",
        permanent: false,
      },
      {
        source: "/greek-theogeny/underground-lines",
        destination: "/transit-theogony",
        permanent: false,
      },
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'picsum.photos',
      },
    ],
    // Optimize images for production
    formats: ['image/avif', 'image/webp'],
  },
};

export default nextConfig;
