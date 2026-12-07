import { resolveStockLaraCredentials, StockLaraAdapter } from "../packages/core/dist/index.js";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const requiredOff = [
  "ENABLE_LIVE_PAYMENTS",
  "ENABLE_LIVE_SUPPLIER_PURCHASES",
  "ENABLE_TELEGRAM_LEDGER_READS",
  "SUPPLIER_LIVE_CONTRACT_CONFIRMED",
  "SUPPLIER_CATALOG_COMPLETE_CONFIRMED"
];

export async function runStockLaraProbe(
  env = process.env,
  fetcher = fetch,
  sleep = delay
) {
  let stage = "safety-gates";
  try {
    if (
      requiredOff.some((k) => env[k] !== "false") ||
      env.SUPPLIER_ADAPTER_MODE !== "mock" ||
      env.P05_READ_ONLY_APPROVED !== "true" ||
      env.P05_CREDENTIALS_ROTATED !== "true"
    ) {
      throw new Error("Blocked");
    }
    stage = "credential-resolution";
    const credentials = resolveStockLaraCredentials({
      connectionCode: env.SUPPLIER_CONNECTION_CODE,
      baseUrl: env.SUPPLIER_API_BASE_URL,
      apiKey: env.SUPPLIER_API_KEY
    });
    const prefix = credentials.baseUrl;
    let calls = 0;
    // Only fixed read endpoints and single encoded identifier allowed. No arbitrary network target.
    const readOnlyFetch = async (input, init) => {
      const url = String(input);
      const path = url.startsWith(prefix + "/") ? url.slice(prefix.length) : "";
      if (
        init?.method !== "GET" ||
        init.redirect !== "error" ||
        init.body !== undefined ||
        !(
          /^\/(products|balance|changes\?since=0)$/.test(path) ||
          /^\/product\/[A-Za-z0-9_.%:-]+$/.test(path)
        ) ||
        calls >= 4
      ) {
        throw new Error("Read-only probe refused request");
      }
      calls++;
      if (calls > 1) await sleep(3000); // one manual run, spaced requests; do not loop or parallelize
      const response = await fetcher(url, { ...init, cache: "no-store" });
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error("Unexpected read status");
      }
      return response;
    };
    // USD and balance path are operator-supplied hypotheses, not independently verified currency.
    const balanceJsonPath = env.SUPPLIER_BALANCE_JSON_PATH;
    if (!balanceJsonPath || env.SUPPLIER_CURRENCY !== "USD") {
      throw new Error("Unconfirmed probe inputs");
    }
    const adapter = new StockLaraAdapter({
      credentials,
      docsVerified: true,
      livePurchasesEnabled: false,
      contractConfirmed: false,
      currency: "USD",
      balanceJsonPath,
      timeoutMs: 10_000,
      rateLimitRps: 0.3,
      fetcher: readOnlyFetch
    });
    stage = "catalog";
    const products = await adapter.listProducts();
    if (!products.length) throw new Error("Empty catalog");
    console.log(
      JSON.stringify({
        check: stage,
        result: "SHAPE_VALID",
        count: products.length,
        completeness: "UNVERIFIED"
      })
    );
    stage = "product-detail";
    await adapter.getProductStock(products[0].supplierProductId);
    console.log(
      JSON.stringify({
        check: stage,
        result: "REQUEST_VALIDATED",
        availability: "NOT_REPORTED"
      })
    );
    stage = "balance";
    const bal = await adapter.getBalance();
    console.log(
      JSON.stringify({
        check: stage,
        result: "NUMERIC_PATH_VALID",
        nonnegative: bal.availableBalanceUsd >= 0,
        currency: "OWNER_INPUT_NOT_VERIFIED"
      })
    );
    stage = "changes";
    const changes = await adapter.listChanges(0);
    console.log(
      JSON.stringify({
        check: stage,
        result: "SHAPE_VALID",
        eventCount: changes.events.length,
        cursorNonnegative: changes.cursor >= 0
      })
    );
    console.log(
      JSON.stringify({
        result: "READ_SHAPES_CHECKED",
        requests: calls,
        liveContract: "NOT_CONFIRMED",
        livePurchases: false
      })
    );
    return true;
  } catch {
    console.error(
      JSON.stringify({
        check: stage,
        result: "BLOCKED_OR_FAILED",
        detail: "Suppressed; verify private supplier documentation and configuration"
      })
    );
    return false;
  }
}

const isEntry =
  Boolean(process.argv[1]) && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isEntry) {
  const ok = await runStockLaraProbe();
  if (!ok) {
    process.exitCode = 1;
  }
}
