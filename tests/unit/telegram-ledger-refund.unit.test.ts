import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@tindiovault/db";
import {
  incomingMatches,
  outgoingRefundMatches,
  persistRefundEvidence,
  processRefundRequest,
  readTelegramLedgerPage,
  reconcileRefund,
  resetEnvCache,
  validateLedgerOffset,
  type LedgerTransaction
} from "@tindiovault/core";

const envKeys = [
  "NODE_ENV",
  "ENABLE_LIVE_PAYMENTS",
  "ENABLE_TELEGRAM_LEDGER_READS",
  "ENABLE_LIVE_SUPPLIER_PURCHASES",
  "SUPPLIER_ADAPTER_MODE",
  "BOT_TOKEN",
  "DELIVERY_ENCRYPTION_KEY",
  "ADMIN_SESSION_SECRET",
  "TELEGRAM_WEBHOOK_SECRET",
  "SUPPLIER_WEBHOOK_SECRET",
  "ADMIN_SEED_PASSWORD",
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_MINIAPP_URL"
] as const;

const savedEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
const originalFetch = globalThis.fetch;

afterEach(() => {
  for (const k of envKeys) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  globalThis.fetch = originalFetch;
  resetEnvCache();
});

function baseTarget(overrides: Partial<Parameters<typeof incomingMatches>[1]> = {}) {
  return {
    telegramId: "777001",
    invoicePayload: "inv_test_payload",
    amountXtr: 150,
    earliest: new Date("2026-12-01T00:00:00Z"),
    chargeId: "tg_charge_001",
    ...overrides
  };
}

function validIncomingTx(): LedgerTransaction {
  return {
    id: "tg_charge_001",
    amount: 150,
    date: Math.floor(Date.now() / 1000),
    source: {
      type: "user",
      transaction_type: "invoice_payment",
      user: { id: 777001 },
      invoice_payload: "inv_test_payload"
    }
  };
}

describe("P03 Telegram ledger validation, matching, and refund evidence guards", () => {
  it("validates bounded ledger offsets and pagination without invoking fetch when disabled", async () => {
    expect(validateLedgerOffset(0)).toBe(0);
    expect(validateLedgerOffset(1_000_000)).toBe(1_000_000);
    for (const bad of [-1, 1_000_001, 1.5, Number.NaN]) {
      expect(() => validateLedgerOffset(bad)).toThrow(/Invalid ledger offset/);
    }

    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    process.env.ENABLE_TELEGRAM_LEDGER_READS = "false";
    process.env.BOT_TOKEN = "7123456789:AAH_test_token_no_read_when_disabled";
    resetEnvCache();
    await expect(readTelegramLedgerPage(0)).rejects.toThrow(/Telegram ledger access is disabled/);
    expect(fetchSpy).not.toHaveBeenCalled();

    process.env.ENABLE_TELEGRAM_LEDGER_READS = "true";
    process.env.BOT_TOKEN = "0000000000:REPLACE_WITH_DEV_BOT_TOKEN";
    resetEnvCache();
    await expect(readTelegramLedgerPage(0)).rejects.toThrow(/Telegram ledger access is disabled/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("validates ledger schema, pagination nextOffset, >2MB response limit, and redacts token errors", async () => {
    const token = "7123456789:AAH_secret_ledger_token_unit_test";
    process.env.ENABLE_TELEGRAM_LEDGER_READS = "true";
    process.env.BOT_TOKEN = token;
    resetEnvCache();

    const makePage = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `tx_${i}`,
        amount: 100,
        date: 1_765_000_000,
        source: { type: "user", transaction_type: "invoice_payment", user: { id: 777001 }, invoice_payload: "p" }
      }));

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true, result: { transactions: makePage(100) } }), { status: 200 })) as typeof fetch;
    const fullPage = await readTelegramLedgerPage(200);
    expect(fullPage.transactions).toHaveLength(100);
    expect(fullPage.nextOffset).toBe(300);

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true, result: { transactions: makePage(2) } }), { status: 200 })) as typeof fetch;
    const tailPage = await readTelegramLedgerPage(300);
    expect(tailPage.transactions).toHaveLength(2);
    expect(tailPage.nextOffset).toBeNull();

    // >100 items fails closed
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true, result: { transactions: makePage(101) } }), { status: 200 })) as typeof fetch;
    await expect(readTelegramLedgerPage(0)).rejects.toThrow(/Telegram ledger could not be read or validated/);

    // Invalid schema (negative date / unsafe amount) fails closed
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ ok: true, result: { transactions: [{ id: "tx_bad", amount: 100, date: -5 }] } }),
        { status: 200 }
      )) as typeof fetch;
    await expect(readTelegramLedgerPage(0)).rejects.toThrow(/Telegram ledger could not be read or validated/);

    // >2 MB streaming body limit cancels and fails closed
    let canceled = false;
    const bigStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(600 * 1024).fill(97));
      },
      cancel() {
        canceled = true;
      }
    });
    globalThis.fetch = (async () => new Response(bigStream, { status: 200 })) as typeof fetch;
    await expect(readTelegramLedgerPage(0)).rejects.toThrow(/Telegram ledger could not be read or validated/);
    expect(canceled).toBe(true);

    // Provider error containing bot token never leaks into thrown error
    globalThis.fetch = (async () => {
      throw new Error(`request to https://api.telegram.org/bot${token}/getStarTransactions failed`);
    }) as typeof fetch;
    try {
      await readTelegramLedgerPage(0);
      expect.unreachable("Expected ledger read failure");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).not.toContain(token);
      expect(msg).toBe("Telegram ledger could not be read or validated; financial state remains unchanged");
    }
  });

  it("rejects fractional nanostar amounts, direction mismatches, non-invoice/subscription rows, wrong users, and DEV-SIM IDs", () => {
    const incoming = validIncomingTx();
    const target = baseTarget();
    const outgoing: LedgerTransaction = { id: incoming.id, amount: incoming.amount, date: incoming.date, receiver: incoming.source };

    expect(incomingMatches(incoming, target)).toBe(true);
    expect(outgoingRefundMatches(outgoing, { ...target, chargeId: target.chargeId! })).toBe(true);
    expect(
      outgoingRefundMatches(
        { id: incoming.id, amount: incoming.amount, date: incoming.date, receiver: { type: "user", transaction_type: "invoice_payment", user: { id: 777001 } } },
        { ...target, chargeId: target.chargeId! }
      )
    ).toBe(true);

    // Direction inversion rejected
    expect(outgoingRefundMatches(incoming, { ...target, chargeId: target.chargeId! })).toBe(false);
    expect(incomingMatches(outgoing, target)).toBe(false);
    expect(incomingMatches({ ...incoming, receiver: incoming.source }, target)).toBe(false);
    expect(outgoingRefundMatches({ ...outgoing, source: incoming.source }, { ...target, chargeId: target.chargeId! })).toBe(false);

    // Fractional / non-positive / wrong user / wrong amount / wrong payload rejected
    expect(incomingMatches({ ...incoming, nanostar_amount: 500_000_000 }, target)).toBe(false);
    expect(outgoingRefundMatches({ ...outgoing, nanostar_amount: 1 }, { ...target, chargeId: target.chargeId! })).toBe(false);
    expect(incomingMatches({ ...incoming, amount: 0 }, target)).toBe(false);
    expect(outgoingRefundMatches({ ...outgoing, amount: -150 }, { ...target, chargeId: target.chargeId! })).toBe(false);
    expect(incomingMatches({ ...incoming, amount: 151 }, target)).toBe(false);
    expect(outgoingRefundMatches({ ...outgoing, receiver: { ...outgoing.receiver!, user: { id: 999999 } } }, { ...target, chargeId: target.chargeId! })).toBe(false);
    expect(outgoingRefundMatches({ ...outgoing, id: "other_charge" }, { ...target, chargeId: target.chargeId! })).toBe(false);
    expect(incomingMatches({ ...incoming, source: { ...incoming.source!, invoice_payload: "other" } }, target)).toBe(false);
    expect(outgoingRefundMatches({ ...outgoing, receiver: { ...outgoing.receiver!, invoice_payload: "other" } }, { ...target, chargeId: target.chargeId! })).toBe(false);

    // Non-invoice / subscription / DEV-SIM rejected
    expect(incomingMatches({ ...incoming, source: { ...incoming.source!, transaction_type: "gift" } }, target)).toBe(false);
    expect(incomingMatches({ ...incoming, source: { ...incoming.source!, type: "channel" } }, target)).toBe(false);
    expect(incomingMatches({ ...incoming, source: { ...incoming.source!, subscription_period: 2592000 } }, target)).toBe(false);
    expect(incomingMatches({ ...incoming, id: "DEV-SIM-XTR-1" }, baseTarget({ chargeId: "DEV-SIM-XTR-1" }))).toBe(false);
    expect(outgoingRefundMatches({ ...outgoing, id: "DEV-SIM-XTR-1" }, { ...baseTarget({ chargeId: "DEV-SIM-XTR-1" }), chargeId: "DEV-SIM-XTR-1" })).toBe(false);
  });

  it("blocks synthetic MOCK receipts in production, client/mode mismatches, and attemptCount > 0 PENDING claims", async () => {
    const noopPrisma = {
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          order: { findUnique: async () => ({ userId: "u1" }) },
          $queryRaw: async () => [{ id: "u1" }],
          refundRequest: {
            findUnique: async () => ({ orderId: "o1" }),
            findUniqueOrThrow: async () => ({
              id: "r1",
              orderId: "o1",
              userId: "u1",
              status: "PENDING",
              attemptCount: 1,
              externalConfirmedAt: null,
              telegramChargeId: "tg_real_1",
              requestedXtr: 100,
              user: { telegramId: "777001" },
              order: {
                id: "o1",
                userId: "u1",
                totalXtr: 100,
                status: "FULFILLED",
                items: [{ id: "i1" }],
                payments: [],
                supplierAttempts: []
              }
            })
          }
        }),
      refundRequest: {
        findUnique: async () => ({
          id: "r_mock",
          status: "PROCESSING",
          userId: "u1",
          requestedXtr: 100,
          telegramChargeId: "DEV-SIM-1",
          externalConfirmedAt: null,
          user: { telegramId: "777001" },
          order: {
            userId: "u1",
            totalXtr: 100,
            invoicePayload: "inv",
            payments: [
              {
                telegramPaymentChargeId: "DEV-SIM-1",
                status: "VERIFIED",
                currency: "XTR",
                amountXtr: 100,
                verifiedAt: new Date()
              }
            ]
          }
        })
      }
    } as unknown as PrismaClient;

    // Invalid evidence source / far-future confirmedAt / mode mismatch
    await expect(
      persistRefundEvidence(noopPrisma, {
        adminId: "a1",
        adminRole: "OPS_MANAGER",
        refundRequestId: "r1",
        chargeId: "tg_real_1",
        source: "CLIENT_CLAIM" as never,
        confirmedAt: new Date()
      })
    ).rejects.toThrow(/Invalid refund evidence/);

    await expect(
      persistRefundEvidence(noopPrisma, {
        adminId: "a1",
        adminRole: "OPS_MANAGER",
        refundRequestId: "r1",
        chargeId: "tg_real_1",
        source: "TELEGRAM_ACK",
        confirmedAt: new Date(Date.now() + 600_000)
      })
    ).rejects.toThrow(/Invalid refund evidence/);

    await expect(
      persistRefundEvidence(noopPrisma, {
        adminId: "a1",
        adminRole: "OPS_MANAGER",
        refundRequestId: "r1",
        chargeId: "tg_real_1",
        source: "MOCK",
        confirmedAt: new Date()
      })
    ).rejects.toThrow(/Refund evidence mode mismatch/);

    // Production env blocks MOCK receipts completely
    process.env.NODE_ENV = "production";
    process.env.DELIVERY_ENCRYPTION_KEY = "a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddeeff";
    process.env.ADMIN_SESSION_SECRET = "unit_test_non_default_admin_session_secret_32_bytes";
    process.env.TELEGRAM_WEBHOOK_SECRET = "unit_test_non_default_tg_webhook_secret";
    process.env.SUPPLIER_WEBHOOK_SECRET = "unit_test_non_default_supplier_webhook_secret";
    process.env.ADMIN_SEED_PASSWORD = "UnitTest!StrongAdminSeedPassword123";
    process.env.BOT_TOKEN = "7123456789:AAH_prod_fixture_unit_test_token_12345";
    process.env.NEXT_PUBLIC_APP_URL = "https://example.test";
    process.env.NEXT_PUBLIC_MINIAPP_URL = "https://example.test/miniapp";
    resetEnvCache();
    await expect(
      persistRefundEvidence(noopPrisma, {
        adminId: "a1",
        adminRole: "OPS_MANAGER",
        refundRequestId: "r1",
        chargeId: "DEV-SIM-1",
        source: "MOCK",
        confirmedAt: new Date()
      })
    ).rejects.toThrow(/Synthetic refunds are disabled/);

    process.env.NODE_ENV = "test";
    resetEnvCache();

    // PENDING row with attemptCount > 0 cannot re-run external refund
    const externalSpy = vi.fn();
    await expect(
      processRefundRequest(noopPrisma, {
        adminId: "a1",
        adminRole: "OPS_MANAGER",
        refundRequestId: "r1",
        approve: true,
        livePaymentsEnabled: true,
        telegramRefundFn: externalSpy
      })
    ).rejects.toThrow(/cannot be re-run automatically/);
    expect(externalSpy).not.toHaveBeenCalled();

    // Mock refund never performs live ledger lookup
    await expect(
      reconcileRefund(
        noopPrisma,
        { adminId: "a1", adminRole: "OPS_MANAGER", refundRequestId: "r_mock", offset: 0 },
        async () => {
          throw new Error("Should not read ledger for mock charge");
        }
      )
    ).rejects.toThrow(/Unconfirmed mock refund/);
  });
});
