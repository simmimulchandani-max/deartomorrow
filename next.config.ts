import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    return ["/memory/:path*", "/capsule/:path*", "/timeline", "/feedback", "/create/:path*"].map(
      (source) => ({
        source,
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      }),
    );
  },
};

export default nextConfig;
