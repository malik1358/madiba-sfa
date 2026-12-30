/** @type {import('next').NextConfig} */
const nextConfig = {
  async redirects() {
    // Keep in sync with LATEST_ANDROID_APK_DOWNLOAD_URL in app/lib/androidAppVersionPolicy.js.
    return [
      {
        source: "/apk",
        destination: "https://github.com/malik1358/madiba-sfa/releases/latest/download/MADIBA-SFA.apk",
        permanent: false,
      },
    ];
  },
  async headers() {
    // Training video URLs carry a version, so phones can keep them instead of downloading again.
    return [
      {
        source: "/training/:file*",
        headers: [{ key: "Cache-Control", value: "public, max-age=2592000" }],
      },
    ];
  },
  env: {
    NEXT_PUBLIC_BUILD_TIME: process.env.NEXT_PUBLIC_BUILD_TIME || new Date().toISOString(),
  },
  serverExternalPackages: ["tesseract.js", "pdfjs-dist", "@napi-rs/canvas", "sharp"],
  outputFileTracingIncludes: {
    "/api/tally-statement": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "20mb",
    },
  },
};

export default nextConfig;
