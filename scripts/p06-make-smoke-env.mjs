import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

const path = process.argv[2];
if (!path || !path.endsWith(".env.p06-smoke")) {
  throw new Error("Provide a dedicated .env.p06-smoke path");
}
const hex = () => randomBytes(32).toString("hex");
const vars = {
  P06_DB_PASSWORD: hex(),
  P06_REDIS_PASSWORD: hex(),
  P06_ENCRYPTION_KEY: hex(),
  P06_SESSION_SECRET: hex(),
  P06_ADMIN_PASSWORD: hex(),
  P06_TELEGRAM_SECRET: hex(),
  P06_SUPPLIER_SECRET: hex(),
  P06_FAKE_BOT_TOKEN: `0000000000:${hex()}`
};
writeFileSync(
  path,
  Object.entries(vars).map(([k, v]) => `${k}=${v}`).join("\n") + "\n",
  { flag: "wx", mode: 0o600 }
);
console.log("Disposable smoke config created; values suppressed");
