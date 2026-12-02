import { inspect } from "node:util";

const fail = () => {
  console.error("Invalid supplier credentials or read-only probe failed");
  process.exit(1);
};

let data;
try {
  const code = process.env.SUPPLIER_CONNECTION_CODE || "";
  if (!/^conn_[A-Za-z0-9+/]+={0,2}$/.test(code)) fail();
  data = JSON.parse(Buffer.from(code.slice(5), "base64").toString("utf8"));
  const u = new URL(data.u);
  if (
    u.protocol !== "https:" ||
    u.hostname !== "larastock.store" ||
    u.port ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname === "/" ||
    typeof data.k !== "string"
  ) {
    fail();
  }
} catch {
  fail();
}

function shape(x, depth = 0) {
  if (depth > 3) return "nested";
  if (x === null) return "null";
  if (Array.isArray(x)) return x.length ? [shape(x[0], depth + 1)] : [];
  if (typeof x === "object") {
    return Object.fromEntries(
      Object.entries(x)
        .slice(0, 40)
        .filter(
          ([k]) =>
            /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k) &&
            !/secret|token|key|code|buyer|password/i.test(k)
        )
        .map(([k, v]) => [k, shape(v, depth + 1)])
    );
  }
  return typeof x;
}

for (const path of ["/products", "/balance", "/changes?since=0"]) {
  try {
    const response = await fetch(data.u.replace(/\/$/, "") + path, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${data.k}`, Accept: "application/json" }
    });
    const json = await response.json();
    console.log(path, response.status, inspect(shape(json), { depth: 5 }));
  } catch {
    console.error(path, "request failed (details suppressed)");
    process.exitCode = 1;
  }
}
