import type { NextConfig } from "next";

/**
 * Report-only for now: the browser logs anything the policy would block, and nothing is blocked. Inline
 * scripts stay allowed because Next.js inlines its page data. Once a few weeks pass without reports in
 * the console, rename the header to Content-Security-Policy to enforce it.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://images.unsplash.com",
  "font-src 'self' data:",
  "connect-src 'self' https://cloudflareinsights.com",
  "media-src 'self'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  // The PayU checkout is a form posted to PayU.
  "form-action 'self' https://secure.payu.in https://test.payu.in",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Self-contained server for the AWS container image (Dockerfile). OpenNext (Cloudflare) also builds from it.
  output: "standalone",
  experimental: {
    // Persistent compiler caches can retain build-time secrets; never ship/cache them in CI.
    turbopackFileSystemCacheForBuild: false,
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "images.unsplash.com", pathname: "/photo-*" },
      // Uploads, resized for the .fit app: /_next/image?url=https%3A%2F%2Fnoida.fit%2Fmedia%2F<id>&w=<width>&q=75
      // (lib/media.ts optimizedMediaUrl). Absolute, because Amplify's optimizer only reads bundled files locally:
      // /media is a route, so it fetches it like any remote image.
      { protocol: "https", hostname: "noida.fit", pathname: "/media/**", search: "" },
    ],
    // Only the site's own images, without query strings (relative /media works where Next itself optimizes, as in dev).
    localPatterns: [{ pathname: "/images/**", search: "" }, { pathname: "/media/**", search: "" }],
    // Next's defaults, plus 192 (a 96 pt avatar at 2x) so the app's thumbnail widths are all allowed.
    imageSizes: [32, 48, 64, 96, 128, 192, 256, 384],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
    qualities: [75],
    // Resized copies are cached a day, like /media itself (a removed upload must stop showing).
    minimumCacheTTL: 86_400,
  },
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
      ...(process.env.NODE_ENV === "production" ? [
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        { key: "Content-Security-Policy-Report-Only", value: CONTENT_SECURITY_POLICY },
      ] : []),
    ] }];
  },
};
export default nextConfig;
