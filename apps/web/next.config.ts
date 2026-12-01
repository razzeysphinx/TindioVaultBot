import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const useStandalone =
  process.env.NEXT_OUTPUT_STANDALONE === "true" || process.platform !== "win32";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const nextConfig: NextConfig = {
  ...(useStandalone ? { output: "standalone", outputFileTracingRoot: rootDir } : {}),
  transpilePackages: ["@tindiovault/core", "@tindiovault/db"],
  serverExternalPackages: [
    "@tindiovault/bot",
    "@tindiovault/worker",
    "bullmq",
    "ioredis",
    "grammy",
    "@prisma/client"
  ],
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.resolve.alias = {
        ...(config.resolve.alias ?? {}),
        "@valkey/valkey-glide": false
      };
    }
    return config;
  },
  poweredByHeader: false
};

export default nextConfig;
