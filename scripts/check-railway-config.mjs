import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

for (const rootConfig of ["railway.json", "railway.toml"]) {
  assert.equal(existsSync(rootConfig), false, `Root ${rootConfig} overrides service-specific Railway settings`);
}

for (const [configPath, dockerfilePath] of [
  ["railway.bot.json", "Dockerfile.bot"],
  ["railway.worker.json", "Dockerfile.worker"]
]) {
  assert.equal(existsSync(dockerfilePath), true, `Missing ${dockerfilePath}`);
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  assert.equal(config.build?.builder, "DOCKERFILE", `${configPath} must use Dockerfile builder`);
  assert.equal(config.build?.dockerfilePath, dockerfilePath, `${configPath} selects the wrong Dockerfile`);
}
assert.equal(existsSync("Dockerfile.web"), true, "Missing Dockerfile.web");
console.log("RAILWAY_SERVICE_CONFIG_OK");
