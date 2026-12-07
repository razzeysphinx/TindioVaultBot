import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  StockLaraAdapter,
  SupplierCatalogUnchangedError,
  resolveStockLaraCredentials
} from "@tindiovault/core";

const TEST_URL = "https://larastock.store/api/merchant-demo";
const TEST_KEY = "sk_test_supplier_key_1234567890";

function encodeConn(payload: unknown): string {
  return `conn_${Buffer.from(JSON.stringify(payload), "utf8").toString("base64")}`;
}

function jsonResponse(status: number, body: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers }
  });
}

function makeAdapter(
  fetcher: typeof fetch,
  overrides: Partial<ConstructorParameters<typeof StockLaraAdapter>[0]> = {}
) {
  return new StockLaraAdapter({
    credentials: { baseUrl: TEST_URL, apiKey: TEST_KEY },
    docsVerified: true,
    livePurchasesEnabled: true,
    contractConfirmed: true,
    currency: "USD",
    balanceJsonPath: "balance",
    timeoutMs: 2000,
    rateLimitRps: 100,
    fetcher,
    ...overrides
  });
}

describe("Stock Lara credential decoding", () => {
  it("resolves valid conn_ credentials and trims trailing slash", () => {
    const conn = encodeConn({ k: TEST_KEY, u: `${TEST_URL}/` });
    const creds = resolveStockLaraCredentials({ connectionCode: conn });
    expect(creds).toEqual({ baseUrl: TEST_URL, apiKey: TEST_KEY });

    // Matches identical standalone values
    expect(
      resolveStockLaraCredentials({
        connectionCode: conn,
        baseUrl: TEST_URL,
        apiKey: TEST_KEY
      })
    ).toEqual({ baseUrl: TEST_URL, apiKey: TEST_KEY });
  });

  it("rejects malformed, conflicting, non-HTTPS, non-larastock, or userinfo URLs without echoing secrets", () => {
    const conn = encodeConn({ k: TEST_KEY, u: TEST_URL });
    const badCases = [
      { connectionCode: "invalid_prefix_abc" },
      { connectionCode: "conn_!!!notbase64!!!" },
      { connectionCode: encodeConn({ k: "short", u: TEST_URL }) },
      { connectionCode: encodeConn({ k: TEST_KEY, u: "http://larastock.store/api/x" }) },
      { connectionCode: encodeConn({ k: TEST_KEY, u: "https://evil.example/api/x" }) },
      { connectionCode: encodeConn({ k: TEST_KEY, u: "https://larastock.store/" }) },
      { connectionCode: encodeConn({ k: TEST_KEY, u: "https://user:pass@larastock.store/api/x" }) },
      { connectionCode: encodeConn({ k: TEST_KEY, u: "https://larastock.store:8443/api/x" }) },
      { connectionCode: encodeConn({ k: TEST_KEY, u: "https://larastock.store/api/x?token=1" }) },
      { connectionCode: conn, apiKey: "sk_different_secret_987654321" },
      { connectionCode: conn, baseUrl: "https://larastock.store/api/other-merchant" }
    ];

    for (const input of badCases) {
      try {
        resolveStockLaraCredentials(input);
        expect.fail("Expected resolveStockLaraCredentials to throw");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        expect(msg).not.toContain(TEST_KEY);
        expect(msg).not.toContain("merchant-demo");
        expect(msg).not.toContain("conn_");
      }
    }
  });
});

describe("StockLaraAdapter read contracts (/products, /balance, /changes)", () => {
  it("parses products with unlimited stock, finite stock, manual vs instant mode, and deterministic SKU hint", async () => {
    const adapter = makeAdapter(async () =>
      jsonResponse(200, {
        success: true,
        products: [
          {
            id: "prod_alpha",
            name_en: "Alpha Pass",
            desc_en: "Instant code",
            your_price: 4.5,
            stock: "unlimited",
            is_manual: false
          },
          {
            id: "prod_beta",
            name_en: "Beta Activation",
            your_price: 12.25,
            stock: 7,
            is_manual: true
          },
          {
            _id: "cgpt_week_01",
            source: "chatgpt_business",
            name_en: "ChatGPT Business Weekly Seat",
            your_price: 15,
            stock: 3,
            is_manual: true
          }
        ]
      })
    );

    const items = await adapter.listProducts();
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      supplierProductId: "prod_alpha",
      stock: 0,
      stockUnlimited: true,
      deliveryMode: "INSTANT",
      supplierCostDecimal: 4.5,
      supplierCurrency: "USD"
    });
    expect(items[0]?.skuHint).toMatch(/^SL-[a-f0-9]{24}$/);
    expect(items[1]).toMatchObject({
      supplierProductId: "prod_beta",
      stock: 7,
      stockUnlimited: false,
      deliveryMode: "MANUAL"
    });
    expect(items[2]).toMatchObject({
      supplierProductId: "cgpt_week_01",
      deliveryMode: "UNKNOWN"
    });
  });

  it("uses store_price when your_price is null and handles HTTP 304 Not Modified safely", async () => {
    let call = 0;
    const seenIfNoneMatch: Array<string | null> = [];
    const cachedAdapter = makeAdapter(async (_input, init) => {
      seenIfNoneMatch.push(new Headers(init?.headers).get("If-None-Match"));
      call += 1;
      if (call === 1) {
        return new Response(
          JSON.stringify({
            success: true,
            products: [
              {
                id: "store_only_1",
                name_en: "Store Priced Item",
                store_price: 6.75,
                your_price: null,
                stock: 12,
                is_manual: false
              }
            ]
          }),
          { status: 200, headers: { "Content-Type": "application/json", etag: 'W/"abc"' } }
        );
      }
      return new Response(null, { status: 304 });
    });

    const first = await cachedAdapter.listProducts();
    expect(first[0]?.supplierCostDecimal).toBe(6.75);
    const second = await cachedAdapter.listProducts();
    expect(second).toEqual(first);
    expect(seenIfNoneMatch).toEqual([null, 'W/"abc"']);

    const cold304 = makeAdapter(async () => new Response(null, { status: 304 }));
    await expect(cold304.listProducts()).rejects.toThrow(SupplierCatalogUnchangedError);
  });

  it("does not poison a validated ETag cache with malformed responses or authentication", async () => {
    const product = { id: "safe-id", name_en: "Fixture", your_price: 4, stock: 2, is_manual: false };
    const headers: Array<string | null> = [];
    let calls = 0;
    const adapter = makeAdapter(async (_input, init) => {
      headers.push(new Headers(init?.headers).get("If-None-Match"));
      calls++;
      if (calls === 1) return jsonResponse(200, { success: true, products: [product] }, { etag: '"valid"' });
      if (calls === 2) return jsonResponse(200, { success: true, products: [] }, { etag: '"auth-only"' });
      if (calls === 3) return jsonResponse(200, { success: true, products: [{ ...product, stock: -1 }] }, { etag: '"bad"' });
      return new Response(null, { status: 304 });
    });
    const original = await adapter.listProducts();
    expect((await adapter.authenticate()).ok).toBe(true);
    await expect(adapter.listProducts()).rejects.toThrow();
    expect(await adapter.listProducts()).toEqual(original);
    expect(headers).toEqual([null, null, '"valid"', '"valid"']);
  });

  it("rejects partial, paginated, dot-segment, and conflicting identifier snapshots", async () => {
    const p = { id: "fixture-id", your_price: 1, stock: 2, is_manual: false };
    for (const [status, body] of [
      [206, { success: true, products: [p] }],
      [200, { success: true, products: [p], has_more: true }],
      [200, { success: true, products: [p], total: 99 }],
      [200, { success: true, products: [{ ...p, _id: "another-id" }] }],
      [200, { success: true, products: [{ ...p, id: "../escape" }] }],
      [200, { success: true, products: [{ ...p, id: "nested/slash" }] }]
    ] as const) {
      await expect(makeAdapter(async () => jsonResponse(status, body)).listProducts()).rejects.toThrow();
    }
  });

  it("cancels an oversized streaming body without content-length", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel() {
        cancelled = true;
      }
    });
    await expect(makeAdapter(async () => new Response(stream)).listProducts()).rejects.toThrow();
    expect(cancelled).toBe(true);
  });

  it("does not spend when single product identity or response success is wrong", async () => {
    for (const body of [
      { success: true, product: { id: "different", your_price: 1, stock: 5, is_manual: false } },
      { success: false, id: "expected", your_price: 1, stock: 5, is_manual: false }
    ]) {
      let posts = 0;
      const adapter = makeAdapter(async (_url, init) => {
        if (init?.method === "POST") posts++;
        return jsonResponse(200, body);
      });
      const result = await adapter.createOrder({
        internalOrderId: "fixture",
        idempotencyKey: "test-only",
        supplierProductId: "expected",
        quantity: 1,
        expectedMaxUnitCostUsd: 5,
        buyerInfo: "@fixture"
      });
      expect(result).toMatchObject({ outcome: "DEFINITIVE_FAILURE", errorCode: "PRE_PURCHASE_READ_FAILED" });
      expect(posts).toBe(0);
    }
  });

  it("rejects unconfirmed currency, malformed product schemas, duplicate IDs, oversized bodies, and HTTP errors", async () => {
    const unconfirmedCurrency = makeAdapter(async () => jsonResponse(200, { success: true, products: [] }), {
      currency: ""
    });
    await expect(unconfirmedCurrency.listProducts()).rejects.toThrow(/currency/i);

    const badSchema = makeAdapter(async () =>
      jsonResponse(200, {
        success: true,
        products: [{ id: "1", name_en: "Bad", your_price: -5, stock: 1, is_manual: false }]
      })
    );
    await expect(badSchema.listProducts()).rejects.toThrow();

    const dupIds = makeAdapter(async () =>
      jsonResponse(200, {
        success: true,
        products: [
          { id: "dup", name_en: "A", your_price: 1, stock: 1, is_manual: false },
          { id: "dup", name_en: "B", your_price: 2, stock: 2, is_manual: false }
        ]
      })
    );
    await expect(dupIds.listProducts()).rejects.toThrow(/Duplicate/);

    const unauth = makeAdapter(async () => jsonResponse(401, { error: "Unauthorized" }));
    await expect(unauth.listProducts()).rejects.toThrow(/HTTP 401/);

    const oversized = makeAdapter(async () =>
      new Response("{}", { status: 200, headers: { "content-length": String(3 * 1024 * 1024) } })
    );
    await expect(oversized.listProducts()).rejects.toThrow();
  });

  it("extracts balance via configured JSON path and rejects unconfirmed or unsafe paths", async () => {
    const noPath = makeAdapter(async () => jsonResponse(200, { balance: 42 }), {
      balanceJsonPath: ""
    });
    await expect(noPath.getBalance()).rejects.toThrow(/not confirmed/i);

    const protoPath = makeAdapter(async () => jsonResponse(200, { balance: 42 }), {
      balanceJsonPath: "__proto__.polluted"
    });
    await expect(protoPath.getBalance()).rejects.toThrow();

    const nested = makeAdapter(
      async () => jsonResponse(200, { success: true, data: { wallet: { usd: 88.45 } } }),
      { balanceJsonPath: "data.wallet.usd" }
    );
    const bal = await nested.getBalance();
    expect(bal.availableBalanceUsd).toBe(88.45);
    expect(bal.currency).toBe("USD");
  });

  it("validates /changes cursor monotonicity", async () => {
    const regressing = makeAdapter(async () =>
      jsonResponse(200, { events: [], cursor: 4 })
    );
    await expect(regressing.listChanges(10)).rejects.toThrow(/change response/i);

    const advancing = makeAdapter(async () =>
      jsonResponse(200, {
        events: [{ event_type: "order.completed", product_id: "prod_alpha" }],
        cursor: 15
      })
    );
    const res = await advancing.listChanges(10);
    expect(res.cursor).toBe(15);
    expect(res.events[0]).toEqual({ type: "order.completed", productId: "prod_alpha" });
  });
});

describe("StockLaraAdapter purchase, uncertainty, and reconciliation contracts", () => {
  function standardReadRoute(url: string, opts?: { stock?: number | "unlimited"; price?: number; balance?: number }) {
    if (url.endsWith("/product/prod_1")) {
      return jsonResponse(200, {
        success: true,
        product: {
          id: "prod_1",
          name_en: "Demo SKU",
          store_price: opts?.price ?? 10,
          your_price: null,
          stock: opts?.stock ?? 5,
          is_manual: false
        }
      });
    }
    if (url.endsWith("/products")) {
      return jsonResponse(200, {
        success: true,
        products: [
          {
            id: "prod_1",
            name_en: "Demo SKU",
            your_price: opts?.price ?? 10,
            stock: opts?.stock ?? 5,
            is_manual: false
          }
        ]
      });
    }
    if (url.endsWith("/balance")) {
      return jsonResponse(200, { balance: opts?.balance ?? 100 });
    }
    return null;
  }

  it("enforces fail-closed purchase gates, single-unit + @username checks, and pre-purchase cost/balance guards", async () => {
    let calls = 0;
    const disabled = makeAdapter(
      async () => {
        calls += 1;
        return jsonResponse(200, {});
      },
      { contractConfirmed: false }
    );
    const disabledRes = await disabled.createOrder({
      idempotencyKey: "k1",
      supplierProductId: "prod_1",
      quantity: 1,
      expectedMaxUnitCostUsd: 10,
      buyerInfo: "@buyer"
    });
    expect(disabledRes).toMatchObject({ outcome: "DEFINITIVE_FAILURE", errorCode: "LIVE_PURCHASE_DISABLED" });
    expect(calls).toBe(0);

    const adapter = makeAdapter(async (input) => {
      const url = String(input);
      return standardReadRoute(url, { price: 12, balance: 50 }) ?? jsonResponse(500, {});
    });

    const badQty = await adapter.createOrder({
      idempotencyKey: "k2",
      supplierProductId: "prod_1",
      quantity: 2,
      expectedMaxUnitCostUsd: 20,
      buyerInfo: "@buyer"
    });
    expect(badQty).toMatchObject({ outcome: "DEFINITIVE_FAILURE", errorCode: "UNSUPPORTED_QUANTITY_OR_BUYER" });

    const badBuyer = await adapter.createOrder({
      idempotencyKey: "k3",
      supplierProductId: "prod_1",
      quantity: 1,
      expectedMaxUnitCostUsd: 20,
      buyerInfo: "not_at_username"
    });
    expect(badBuyer).toMatchObject({ outcome: "DEFINITIVE_FAILURE", errorCode: "UNSUPPORTED_QUANTITY_OR_BUYER" });

    const priceHiked = await adapter.createOrder({
      idempotencyKey: "k4",
      supplierProductId: "prod_1",
      quantity: 1,
      expectedMaxUnitCostUsd: 10,
      buyerInfo: "@buyer"
    });
    expect(priceHiked).toMatchObject({ outcome: "DEFINITIVE_FAILURE", errorCode: "COST_CHANGED" });
  });

  it("handles instant completed purchases without order_id once without duplicate POST", async () => {
    let postCount = 0;
    const adapter = makeAdapter(async (input, init) => {
      const url = String(input);
      const read = standardReadRoute(url, { price: 10, balance: 100 });
      if (read) return read;

      if (url.endsWith("/purchase") && init?.method === "POST") {
        postCount += 1;
        return jsonResponse(200, {
          success: true,
          status: "completed",
          codes: ["LIVE-REDEMPTION-SECRET-001"],
          total_price: 10
        });
      }
      return jsonResponse(404, {});
    });

    const res = await adapter.createOrder({
      idempotencyKey: "k_inst",
      supplierProductId: "prod_1",
      quantity: 1,
      expectedMaxUnitCostUsd: 10,
      buyerInfo: "@buyer"
    });

    expect(postCount).toBe(1);
    expect(res).toMatchObject({
      outcome: "FULFILLED",
      supplierOrderId: null,
      deliveryPayload: { codes: ["LIVE-REDEMPTION-SECRET-001"] },
      unitCostDecimal: 10
    });
  });

  it("handles pending_manual and treats post-submission errors as uncertain", async () => {
    const manualAdapter = makeAdapter(async (input) => {
      const url = String(input);
      return (
        standardReadRoute(url) ??
        jsonResponse(200, {
          success: true,
          status: "pending_manual",
          order_id: "sl_manual_101",
          total_price: 10
        })
      );
    });
    expect(
      await manualAdapter.createOrder({
        idempotencyKey: "k_man",
        supplierProductId: "prod_1",
        quantity: 1,
        expectedMaxUnitCostUsd: 10,
        buyerInfo: "@buyer"
      })
    ).toMatchObject({ outcome: "PROCESSING", supplierOrderId: "sl_manual_101", unitCostDecimal: 10 });

    const oosAdapter = makeAdapter(async (input) => {
      const url = String(input);
      return standardReadRoute(url) ?? jsonResponse(400, { error: "Not enough stock" });
    });
    expect(
      await oosAdapter.createOrder({
        idempotencyKey: "k_oos",
        supplierProductId: "prod_1",
        quantity: 1,
        expectedMaxUnitCostUsd: 10,
        buyerInfo: "@buyer"
      })
    ).toMatchObject({ outcome: "UNCERTAIN", errorCode: "SUPPLIER_OUT_OF_STOCK" });

    for (const badPurchase of [
      () => Promise.resolve(jsonResponse(500, { error: "Internal Server Error" })),
      () => Promise.resolve(jsonResponse(429, { error: "Rate limited" })),
      () => Promise.reject(new Error(`timeout contacting ${TEST_URL} with ${TEST_KEY}`)),
      () => Promise.resolve(jsonResponse(200, { success: true, status: "completed", codes: [], total_price: 10 }))
    ]) {
      const postFails = makeAdapter(async (input) => {
        const url = String(input);
        const read = standardReadRoute(url);
        if (read) return read;
        return badPurchase();
      });
      const res = await postFails.createOrder({
        idempotencyKey: "k_unc",
        supplierProductId: "prod_1",
        quantity: 1,
        expectedMaxUnitCostUsd: 10,
        buyerInfo: "@buyer"
      });
      expect(res.outcome).toBe("UNCERTAIN");
      if (res.outcome === "UNCERTAIN") {
        expect(res.errorMessage).not.toContain(TEST_KEY);
        expect(res.errorMessage).not.toContain("merchant-demo");
      }
    }
  });

  it("handles /order/:id reconciliation, Idempotency-Key (correlation header only, no guarantee) / 202 pending_verification, ChatGPT guard, and HMAC webhooks", async () => {
    let seenIdemHeader: string | undefined;
    const webhookSecret = "whsec_test_secret_0123456789abcdef";

    const adapter = makeAdapter(
      async (input, init) => {
        const url = String(input);
        if (url.endsWith("/product/prod_1")) {
          return jsonResponse(200, {
            success: true,
            product: {
              id: "prod_1",
              name_en: "Demo SKU",
              store_price: 10,
              your_price: null,
              stock: 5,
              is_manual: false
            }
          });
        }
    if (url.endsWith("/products")) {
          return jsonResponse(200, {
            success: true,
            products: [
              { id: "prod_1", name_en: "Demo SKU", your_price: 10, stock: 5, is_manual: false }
            ]
          });
        }
        if (url.endsWith("/balance")) {
          return jsonResponse(200, { balance: 100 });
        }
        if (url.endsWith("/purchase")) {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          seenIdemHeader = headers["Idempotency-Key"];
          return jsonResponse(202, {
            success: true,
            status: "pending_verification",
            order_id: "sl_202_ref"
          });
        }
        if (url.endsWith("/order/sl_done")) {
          return jsonResponse(200, {
            success: true,
            order: {
              status: "completed",
              order_id: "sl_done",
              codes: ["RECONCILED-KEY-77"],
              total_price: 10
            }
          });
        }
        if (url.endsWith("/order/sl_wait")) {
          return jsonResponse(200, { status: "pending_verification", order_id: "sl_wait" });
        }
        if (url.endsWith("/order/sl_missing")) {
          return jsonResponse(404, { error: "Not found" });
        }
        return jsonResponse(200, { status: "weird_unknown_status" });
      },
      { webhookSecret }
    );

    expect(adapter.supportsIdempotentCreate()).toBe(false);
    expect(
      await adapter.createOrder({
        idempotencyKey: "idem-req-202",
        supplierProductId: "prod_1",
        quantity: 1,
        expectedMaxUnitCostUsd: 10,
        buyerInfo: "@buyer"
      })
    ).toMatchObject({ outcome: "PROCESSING", supplierOrderId: "sl_202_ref" });
    expect(seenIdemHeader).toBe("idem-req-202");

    expect(
      await adapter.createOrder({
        idempotencyKey: "idem-cgpt",
        supplierProductId: "cgpt_abc_123",
        quantity: 1,
        expectedMaxUnitCostUsd: 15,
        buyerInfo: "@buyer"
      })
    ).toMatchObject({ outcome: "DEFINITIVE_FAILURE", errorCode: "UNSUPPORTED_EMAIL_PRODUCT" });

    expect(await adapter.getOrderStatus({ idempotencyKey: "x" })).toMatchObject({
      found: false,
      status: "NOT_FOUND"
    });
    expect(await adapter.getOrderStatus({ supplierOrderId: "sl_done", idempotencyKey: "x" })).toMatchObject({
      found: true,
      status: "FULFILLED",
      deliveryPayload: { codes: ["RECONCILED-KEY-77"] }
    });
    expect(await adapter.getOrderStatus({ supplierOrderId: "sl_wait", idempotencyKey: "x" })).toMatchObject({
      found: true,
      status: "PROCESSING"
    });
    expect(await adapter.getOrderStatus({ supplierOrderId: "sl_missing", idempotencyKey: "x" })).toMatchObject({
      found: false,
      status: "NOT_FOUND"
    });
    await expect(
      adapter.getOrderStatus({ supplierOrderId: "sl_bad", idempotencyKey: "x" })
    ).rejects.toThrow(/Unmapped supplier order status/);

    // Webhook signature verification (HMAC-SHA256 timestamp + body)
    expect(adapter.verifyWebhookSignature("{}", "sig")).toBe(false);
    const body = JSON.stringify({ event_type: "stock.sold", product_id: "prod_1" });
    const nowTs = String(Math.floor(Date.now() / 1000));
    const sigHex = createHmac("sha256", webhookSecret)
      .update(`${nowTs}.${body}`)
      .digest("hex");
    expect(adapter.verifyWebhookSignature(body, `sha256=${sigHex}`, nowTs)).toBe(true);
    expect(adapter.verifyWebhookSignature(body, `sha256=${sigHex}`, "1000000000")).toBe(false);
    expect(adapter.verifyWebhookSignature(body, "sha256=deadbeef", nowTs)).toBe(false);
  });
});

describe("P05 final supplier change and purchase regressions", () => {
  it("requests a bounded page and reports saturation", async () => {
    let search = "";
    const adapter = makeAdapter(async (input) => {
      search = new URL(String(input)).search;
      return jsonResponse(200, { events: [
        { event_id: "evt_a", event_type: "stock.sold", timestamp: 11 },
        { event_id: "evt_b", event_type: "stock.added", timestamp: 11 }
      ], count: 2, cursor: 11, server_time: 12 });
    });
    const result = await adapter.listChanges(10, 2);
    expect(search).toBe("?since=10&limit=2");
    expect(result).toMatchObject({ cursor: 11, pageSaturated: true });
    expect(result.events).toHaveLength(2);
    await expect(adapter.listChanges(10, 501)).rejects.toThrow(/page limit/);
  });

  it("rejects partial and contradictory change pages", async () => {
    for (const [status, body] of [
      [206, { events: [], cursor: 11 }],
      [200, { success: false, events: [], cursor: 11 }],
      [200, { events: [], count: 1, cursor: 11 }],
      [200, { events: [], cursor: 12, server_time: 11 }],
      [200, { events: [{ event_type: "stock.sold", timestamp: 10 }], cursor: 11 }],
      [200, { events: [{ event_type: "stock.sold" }], cursor: 10 }]
    ] as const) {
      const adapter = makeAdapter(async () => jsonResponse(status, body));
      await expect(adapter.listChanges(10)).rejects.toThrow(/change/i);
    }
  });

  it("keeps the purchase key and treats documented POST errors as uncertain", async () => {
    for (const [error, code] of [
      ["Insufficient balance", "SUPPLIER_INSUFFICIENT_BALANCE"],
      ["Not enough stock", "SUPPLIER_OUT_OF_STOCK"],
      ["Product not found", "SUPPLIER_PRODUCT_NOT_FOUND"]
    ] as const) {
      let posts = 0;
      const adapter = makeAdapter(async (input, init) => {
        const url = String(input);
        if (url.endsWith("/product/p05_fixture")) return jsonResponse(200, { success: true, product: { id: "p05_fixture", your_price: 1, stock: 2, is_manual: false } });
        if (url.endsWith("/balance")) return jsonResponse(200, { balance: 100 });
        if (url.endsWith("/purchase")) {
          posts++;
          expect(init?.method).toBe("POST");
          expect(new Headers(init?.headers).get("Idempotency-Key")).toBe("p05-fixture-unique-key");
          return jsonResponse(400, { error });
        }
        throw new Error("Unexpected fixture path");
      });
      const result = await adapter.createOrder({ internalOrderId: "fixture-order", idempotencyKey: "p05-fixture-unique-key", supplierProductId: "p05_fixture", quantity: 1, expectedMaxUnitCostUsd: 1, buyerInfo: "@fixture" });
      expect(result).toMatchObject({ outcome: "UNCERTAIN", errorCode: code });
      expect(posts).toBe(1);
      expect(adapter.supportsIdempotentCreate()).toBe(false);
    }
  });

  it("accepts a documented completed response with reference after one POST", async () => {
    let posts = 0;
    const adapter = makeAdapter(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/product/p05_fixture")) return jsonResponse(200, { success: true, product: { id: "p05_fixture", your_price: 1, stock: 2, is_manual: false } });
      if (url.endsWith("/balance")) return jsonResponse(200, { balance: 100 });
      if (url.endsWith("/purchase")) {
        posts++;
        expect(new Headers(init?.headers).get("Idempotency-Key")).toBe("p05-completed-key");
        return jsonResponse(200, { success: true, status: "completed", order_id: "sl_p05_1", codes: ["FIXTURE-CODE"], total_price: 1 });
      }
      throw new Error("Unexpected fixture path");
    });
    expect(await adapter.createOrder({ internalOrderId: "fixture-order", idempotencyKey: "p05-completed-key", supplierProductId: "p05_fixture", quantity: 1, expectedMaxUnitCostUsd: 1, buyerInfo: "@fixture" })).toMatchObject({
      outcome: "FULFILLED", supplierOrderId: "sl_p05_1", deliveryPayload: { codes: ["FIXTURE-CODE"] }, unitCostDecimal: 1
    });
    expect(posts).toBe(1);
  });
});
