import http from "node:http";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { acceptFixtureTermsHttp } from "../helpers/accept-terms";

async function login(page: Page, email: string, password: string) {
  await page.goto("/admin/login");
  await page.getByLabel("Operator Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: /Sign In to Console/i }).click();
  await expect(page).toHaveURL(/\/admin$/);
}
const ownerEmail = "admin@tindiovault.local";
const ownerPassword = "ChangeMe!DevOnly123"; // disposable test fixture only

function keys(value: Record<string, unknown>, expected: string[]) {
  expect(Object.keys(value).sort()).toEqual([...expected].sort());
}

function sendChunkedJson(path: string, chunks: string[]): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: 3100,
        path,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Transfer-Encoding": "chunked"
        }
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (d) => { raw += d; });
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode ?? 0, body: JSON.parse(raw) as Record<string, unknown> });
          } catch {
            resolve({ status: res.statusCode ?? 0, body: { raw } });
          }
        });
      }
    );
    req.on("error", reject);
    for (const chunk of chunks) {
      req.write(chunk);
    }
    req.end();
  });
}

test("operational APIs expose only intended fields for nonempty records and never cache responses", async ({ page }) => {
  await login(page, ownerEmail, ownerPassword);
  const uuid = randomUUID();
  // Keep a numeric Telegram id within the safe integer range.
  const tg = String(800000000000 + Number.parseInt(uuid.slice(0, 8), 16));
  const dev = await page.request.post("/api/miniapp/dev-session", { data: { telegramId: tg, username: "prod_hardening_fixture" } });
  expect(dev.ok()).toBe(true);
  const { initData } = await dev.json() as { initData: string };
  const headers = { "X-Telegram-Init-Data": initData };
  expect((await acceptFixtureTermsHttp(page.request, headers)).ok()).toBe(true);
  const catalog = await page.request.get("/api/miniapp/products?inStock=true", { headers });
  expect(catalog.ok()).toBe(true);
  const { items } = await catalog.json() as { items: Array<{id: string; sellingPriceXtr: number; stockUnlimited: boolean}> };
  expect(items.length).toBeGreaterThan(0);
  const item = items.find(p => p.stockUnlimited) ?? items[0]!;
  const checkout = await page.request.post("/api/miniapp/checkout", { headers, data: {
    items: [{ productId: item.id, quantity: 1 }], expectedTotalXtr: item.sellingPriceXtr,
    idempotencyKey: `p01-${uuid}`
  } });
  expect(checkout.ok()).toBe(true);
  const { order } = await checkout.json() as { order: { id: string; orderNumber: string } };
  expect((await page.request.post("/api/miniapp/checkout/dev-simulate", { headers, data: { orderId: order.id } })).ok()).toBe(true);
  const ticket = await page.request.post("/api/miniapp/support", { headers, data: {
    orderId: order.id, category: "DELIVERY", subject: `Security fixture ${uuid}`, message: "Isolated mock support test"
  } });
  expect(ticket.ok()).toBe(true);
  const ticketId = (await ticket.json()).ticket.id as string;

  // Use an actual support reply, verifying the response does not expose senderId.
  const reply = await page.request.post("/api/admin/support", { data: { ticketId, body: "Mock operator response", status: "IN_PROGRESS" } });
  expect(reply.ok()).toBe(true);
  keys((await reply.json()).message, ["id", "senderType", "body", "createdAt"]);

  const response = await page.request.get("/api/admin/orders?status=ALL");
  expect(response.ok()).toBe(true);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const orders = (await response.json()).orders;
  const row = orders.find((r: { id: string }) => r.id === order.id);
  expect(row).toBeDefined();
  keys(row, ["id","orderNumber","status","source","totalXtr","estimatedProfitUsd","realizedSupplierCostUsd","realizedProfitUsd","requiresManualReview","failureReason","supplierOrderId","preCheckoutApprovedAt","paidAt","expiresAt","createdAt","user","items","supplierAttempts"]);
  expect(row.items.length).toBeGreaterThan(0);
  expect(row.supplierAttempts.length).toBeGreaterThan(0);
  for (const line of row.items) keys(line, ["id","productTitleSnapshot","deliveryModeSnapshot","quantity"]);
  for (const attempt of row.supplierAttempts) keys(attempt, ["id","attemptNumber","status","supplierOrderId","acceptedCostUsd","errorCode","errorMessage"]);

  const txRes = await page.request.get("/api/admin/transactions");
  expect(txRes.ok()).toBe(true);
  expect(txRes.headers()["cache-control"]).toContain("no-store");
  const payment = (await txRes.json()).transactions.find((r: { order: { orderNumber: string } }) => r.order.orderNumber === order.orderNumber);
  expect(payment).toBeDefined();
  keys(payment, ["id","amountXtr","status","telegramPaymentChargeId","verifiedAt","order"]);

  const supportRes = await page.request.get("/api/admin/support");
  expect(supportRes.ok()).toBe(true);
  expect(supportRes.headers()["cache-control"]).toContain("no-store");
  const support = (await supportRes.json()).tickets.find((r: { id: string }) => r.id === ticketId);
  expect(support).toBeDefined();
  keys(support, ["id","ticketNumber","category","subject","status","user","order","messages"]);
  expect(support.messages.length).toBeGreaterThanOrEqual(2);
  for (const message of support.messages) keys(message, ["id","senderType","body","createdAt"]);

  const refundRes = await page.request.post(`/api/miniapp/orders/${order.id}/refund`, { headers, data: { reason: "Isolated security regression fixture" } });
  expect(refundRes.ok()).toBe(true);
  expect(refundRes.headers()["cache-control"]).toContain("no-store");
  const createdRefund = (await refundRes.json()).refund as Record<string, unknown>;
  keys(createdRefund, ["id", "status", "requestedXtr"]);

  const refunds = await page.request.get("/api/admin/refunds");
  expect(refunds.ok()).toBe(true);
  expect(refunds.headers()["cache-control"]).toContain("no-store");
  const refund = (await refunds.json()).refunds.find((r: { order: { orderNumber: string } }) => r.order.orderNumber === order.orderNumber);
  expect(refund).toBeDefined();
  keys(refund, ["id","status","requestedXtr","reason","externalRefundError","refundClaimedAt","externalConfirmedAt","externalEvidenceSource","createdAt","user","order"]);
  // Reject only the fixture's own refund to avoid leaving a pending request that could affect later tests.
  const processed = await page.request.post(`/api/admin/refunds/${refund.id}/process`, { data: { approve: false, adminNote: "Isolated test cleanup" } });
  expect(processed.ok()).toBe(true);
  expect(processed.headers()["cache-control"]).toContain("no-store");
  keys((await processed.json()).refund, ["id", "status", "requestedXtr", "processedAt"]);

  const auditRes = await page.request.get("/api/admin/audit-logs");
  expect(auditRes.ok()).toBe(true);
  expect(auditRes.headers()["cache-control"]).toContain("no-store");
  const { logs } = await auditRes.json();
  expect(logs.length).toBeGreaterThan(0);
  for (const log of logs) keys(log, ["id","actorType","actorId","actorRole","action","targetType","targetId","createdAt"]);
  const productsRes = await page.request.get("/api/admin/products");
  expect(productsRes.ok()).toBe(true);
  expect(productsRes.headers()["cache-control"]).toContain("no-store");
  const products = (await productsRes.json()).products;
  expect(products.length).toBeGreaterThan(0);
  for (const p of products) {
    expect(p).not.toHaveProperty("metadataJson");
    keys(p.category, ["id","name","slug"]);
  }
  const supplierRes = await page.request.get("/api/admin/supplier");
  expect(supplierRes.ok()).toBe(true);
  expect(supplierRes.headers()["cache-control"]).toContain("no-store");
  const supplier = await supplierRes.json();
  expect(supplier.health.lastError).toBeNull();
  for (const log of supplier.syncLogs) expect(log).not.toHaveProperty("errorMessage");
  const invalidFilter = await page.request.get("/api/admin/orders?status=INVALID_TEST_STATUS");
  expect(invalidFilter.status()).toBe(400);
  expect((await invalidFilter.json()).error.code).toBe("INVALID_ORDER_STATUS");
});

test("read-only operators cannot use product mutation status to probe record existence", async ({ page, browser }) => {
  await login(page, ownerEmail, ownerPassword);
  const listing = await page.request.get("/api/admin/products");
  expect(listing.ok()).toBe(true);
  const products = (await listing.json()).products as Array<{ id: string; markupPercentage: string; resaleAuthorized: boolean; isActive: boolean }>;
  expect(products.length).toBeGreaterThan(0);
  const product = products[0]!;
  const email = `p01-${randomUUID()}@example.test`;
  const password = `Test-only-${randomUUID()}`;
  const created = await page.request.post("/api/admin/users", { data: { email, password, name: "Security test analyst", role: "ANALYST" } });
  expect(created.ok()).toBe(true);
  const { user } = await created.json() as { user: { id: string } };
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3100" });
  try {
    const operator = await context.newPage();
    await login(operator, email, password);
    const nonexistent = `missing-${randomUUID()}`;
    for (const id of [product.id, nonexistent]) {
      for (const data of [{ markupPercentage: 12 }, { resaleAuthorized: true, isActive: false, authorizationNote: "Fixture evidence" }, { authorizationNote: "Fixture note" }]) {
        const result = await operator.request.patch(`/api/admin/products/${id}`, { data });
        expect(result.status()).toBe(403);
        expect((await result.json()).error.code).toBe("FORBIDDEN");
      }
    }
    const mixed = await page.request.patch(`/api/admin/products/${product.id}`, { data: { markupPercentage: 12, isActive: false } });
    expect(mixed.status()).toBe(400);
    expect((await mixed.json()).error.code).toBe("SEPARATE_PRODUCT_ACTIONS");
    const combined = await page.request.patch(`/api/admin/products/${product.id}`, { data: { resaleAuthorized: true, isActive: true, authorizationNote: "Fixture evidence" } });
    expect(combined.status()).toBe(400);
    expect((await combined.json()).error.code).toBe("SEPARATE_PUBLICATION");
    const noEvidence = await page.request.patch(`/api/admin/products/${product.id}`, { data: { resaleAuthorized: true, isActive: false } });
    expect(noEvidence.status()).toBe(400);
    expect((await noEvidence.json()).error.code).toBe("AUTHORIZATION_EVIDENCE_REQUIRED");
    const after = (await (await page.request.get("/api/admin/products")).json()).products.find((p: { id: string }) => p.id === product.id);
    expect(after.markupPercentage).toBe(product.markupPercentage);
    expect(after.resaleAuthorized).toBe(product.resaleAuthorized);
    expect(after.isActive).toBe(product.isActive);
  } finally {
    await context.close();
    expect((await page.request.patch("/api/admin/users", { data: { userId: user.id, isActive: false } })).ok()).toBe(true);
  }
});

test("enforces request byte/JSON bounds, prevents owner self-lockout, and validates positive authorize/publish plus role separation", async ({ page, browser, request }) => {
  // 1. Streaming chunked body > 16 KB (no Content-Length) and malformed JSON hit deterministic errors
  const chunkRes = await sendChunkedJson("/api/admin/auth/login", [
    '{"email":"admin@tindiovault.local","password":"',
    "A".repeat(20_000),
    '"}'
  ]);
  expect(chunkRes.status).toBe(413);
  expect((chunkRes.body.error as { code?: string })?.code).toBe("PAYLOAD_TOO_LARGE");

  const malformed = await sendChunkedJson("/api/admin/auth/login", ["{malformed-json"]);
  expect(malformed.status).toBe(400);
  expect((malformed.body.error as { code?: string })?.code).toBe("INVALID_JSON");

  const oversizedPw = await request.post("/api/admin/auth/login", {
    data: { email: ownerEmail, password: "X".repeat(129) }
  });
  expect(oversizedPw.status()).toBe(400);

  // Oversized supplier webhook is bounded with 413 before parsing
  const oversizedWebhook = await sendChunkedJson("/api/supplier/webhook", [
    '{"pad":"',
    "W".repeat(270 * 1024),
    '"}'
  ]);
  expect(oversizedWebhook.status).toBe(413);

  // 2. Owner cannot disable or demote self / last active SUPER_ADMIN
  await login(page, ownerEmail, ownerPassword);
  const me = (await (await page.request.get("/api/admin/auth/me")).json()).admin as { id: string };
  const selfDisable = await page.request.patch("/api/admin/users", { data: { userId: me.id, isActive: false } });
  expect(selfDisable.status()).toBe(409);
  expect((await selfDisable.json()).error.code).toBe("SELF_MODIFICATION_BLOCKED");

  // 3. OPS_MANAGER can positively authorize and publish separately; SUPPORT_AGENT cannot touch pricing/catalog/refunds
  const listing = await page.request.get("/api/admin/products");
  const unauth = (await listing.json()).products.find((p: { sku: string }) => p.sku === "TV-UNAUTH-GRAY-KEY") as { id: string };
  expect(unauth).toBeTruthy();

  const opsEmail = `ops-${randomUUID()}@example.test`;
  const supEmail = `sup-${randomUUID()}@example.test`;
  const opPw = `Test-only-${randomUUID()}`;
  const opsCreated = await (await page.request.post("/api/admin/users", { data: { email: opsEmail, password: opPw, name: "Positive Ops Manager", role: "OPS_MANAGER" } })).json();
  const supCreated = await (await page.request.post("/api/admin/users", { data: { email: supEmail, password: opPw, name: "Scoped Support Agent", role: "SUPPORT_AGENT" } })).json();

  const opsCtx = await browser.newContext({ baseURL: "http://127.0.0.1:3100" });
  const supCtx = await browser.newContext({ baseURL: "http://127.0.0.1:3100" });
  try {
    const opsPage = await opsCtx.newPage();
    await login(opsPage, opsEmail, opPw);

    const authOk = await opsPage.request.patch(`/api/admin/products/${unauth.id}`, {
      data: { resaleAuthorized: true, isActive: false, authorizationNote: "Positive phase P01 fixture evidence" }
    });
    expect(authOk.ok()).toBe(true);
    const authJson = (await authOk.json()).product;
    expect(authJson.resaleAuthorized).toBe(true);
    expect(authJson.isActive).toBe(false);

    const pubOk = await opsPage.request.patch(`/api/admin/products/${unauth.id}`, {
      data: { isActive: true, authorizationNote: "Separate publish confirmation" }
    });
    expect(pubOk.ok()).toBe(true);
    expect((await pubOk.json()).product.isActive).toBe(true);

    // SUPPORT_AGENT can read support tickets (200) but receives 403 on catalog/refund mutations
    const supPage = await supCtx.newPage();
    await login(supPage, supEmail, opPw);
    expect((await supPage.request.get("/api/admin/support")).status()).toBe(200);
    expect((await supPage.request.patch(`/api/admin/products/${unauth.id}`, { data: { isActive: false } })).status()).toBe(403);
    expect((await supPage.request.post("/api/admin/refunds/none/process", { data: { approve: false } })).status()).toBe(403);
  } finally {
    await page.request.patch(`/api/admin/products/${unauth.id}`, {
      data: { resaleAuthorized: false, isActive: false, authorizationNote: "Restore isolated unverified state" }
    });
    await opsCtx.close();
    await supCtx.close();
    await page.request.patch("/api/admin/users", { data: { userId: opsCreated.user.id, isActive: false } });
    await page.request.patch("/api/admin/users", { data: { userId: supCreated.user.id, isActive: false } });
  }
});
