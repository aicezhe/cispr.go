import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  // Lets a second dev server (e.g. for tests) run next to the main one: NEXT_DIST_DIR=.next-test npm run dev
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // Pin the project root so Next ignores a stray lockfile higher up the folder tree.
  turbopack: { root: path.resolve(__dirname) },
};

export default nextConfig;
