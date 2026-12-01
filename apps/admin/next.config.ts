import type { NextConfig } from "next";
import { resolve } from "node:path";
import { config } from "dotenv";
config({ path: "../../.env", quiet: true });
const nextConfig: NextConfig = {
  reactStrictMode: true,
  distDir: process.env.ECMS_NEXT_DIST_DIR ?? ".next",
  serverExternalPackages: ["fastify"],
  outputFileTracingExcludes: {
    "/*": [
      "../../.env",
      "../../.env.*",
      "../../packages/database/.env",
      "../../packages/database/.env.*",
    ],
  },
  outputFileTracingRoot: resolve(process.cwd(), "../.."),
  transpilePackages: [
    "@evolving/sdk",
    "@evolving/api",
    "@evolving/core",
    "@evolving/database",
  ],
  async rewrites() {
    return [
      { source: "/mcp", destination: "/api/cms/mcp" },
      {
        source: "/.well-known/:path*",
        destination: "/api/cms/.well-known/:path*",
      },
      ...["authorize", "token", "register", "revoke"].map((path) => ({
        source: `/oauth/${path}`,
        destination: `/api/cms/oauth/${path}`,
      })),
    ];
  },
  webpack(config) {
    // Backend ESM imports use .js specifiers with TypeScript sources.
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
  experimental: { optimizePackageImports: ["@chakra-ui/react"] },
};
export default nextConfig;
