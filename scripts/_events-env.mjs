// Shared bootstrap for events scripts. Uses DATABASE_URL from the environment; .env.local is loaded by the npm script
// via --env-file-if-exists, so a DATABASE_URL already set in the shell wins.
import { createPool } from "../src/lib/db.ts";
export const pool = () => createPool();
export const arg = (name, fallback = undefined) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1]?.startsWith("--") || process.argv[i + 1] === undefined ? true : process.argv[i + 1];
};
export const flag = (name) => process.argv.includes(`--${name}`);
