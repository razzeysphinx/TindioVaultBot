import { z } from "zod";
import { getEnv } from "../config/env.js";

const partner = z.object({ type: z.string(), transaction_type: z.string().optional(),
  user: z.object({ id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }).optional(),
  invoice_payload: z.string().max(256).optional(), subscription_period: z.number().optional() });
const transaction = z.object({ id: z.string().min(1).max(512), amount: z.number().int().safe(),
  nanostar_amount: z.number().int().optional(), date: z.number().int().positive(), source: partner.optional(), receiver: partner.optional() });
const response = z.object({ ok: z.literal(true), result: z.object({ transactions: z.array(transaction).max(100) }) });
export type LedgerTransaction = z.infer<typeof transaction>;
export type LedgerPage = { transactions: LedgerTransaction[]; nextOffset: number | null };
export type LedgerReader = (offset: number) => Promise<LedgerPage>;
export const LEDGER_LIMIT = 100;
export function validateLedgerOffset(offset: number) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) throw new Error("Invalid ledger offset");
  return offset;
}

async function readLimitedBody(res: Response) {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("Empty Telegram ledger response");
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      if (!value) continue;
      size += value.length;
      if (size > 2 * 1024 * 1024) { await reader.cancel(); throw new Error("Telegram ledger response too large"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const combined = new Uint8Array(size); let i = 0;
  for (const chunk of chunks) { combined.set(chunk, i); i += chunk.length; }
  return JSON.parse(new TextDecoder().decode(combined)) as unknown;
}

export async function readTelegramLedgerPage(offset: number): Promise<LedgerPage> {
  validateLedgerOffset(offset);
  const env = getEnv();
  if (!env.ENABLE_TELEGRAM_LEDGER_READS || env.BOT_TOKEN.includes("REPLACE_WITH")) throw new Error("Telegram ledger access is disabled");
  try {
    const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getStarTransactions?offset=${offset}&limit=${LEDGER_LIMIT}`, { method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error("Telegram ledger request failed");
    const parsed = response.parse(await readLimitedBody(res));
    return { transactions: parsed.result.transactions, nextOffset: parsed.result.transactions.length === LEDGER_LIMIT && offset + LEDGER_LIMIT <= 1_000_000 ? offset + LEDGER_LIMIT : null };
  } catch { throw new Error("Telegram ledger could not be read or validated; financial state remains unchanged"); }
}

export type LedgerTarget = { telegramId: string; invoicePayload: string; amountXtr: number; earliest: Date; chargeId?: string };
function validCommon(t: LedgerTransaction, target: LedgerTarget) {
  return t.amount === target.amountXtr && t.amount > 0 && (t.nanostar_amount ?? 0) === 0 &&
    (!target.chargeId || t.id === target.chargeId) && !t.id.startsWith("DEV-SIM-") &&
    Number.isSafeInteger(t.date) && t.date * 1000 >= target.earliest.getTime() - 60_000 &&
    t.date * 1000 <= Date.now() + 300_000;
}
function validPartner(p: LedgerTransaction["source"], target: LedgerTarget) {
  return p?.type === "user" && p.transaction_type === "invoice_payment" &&
    p.user && String(p.user.id) === target.telegramId && p.subscription_period === undefined;
}
export function incomingMatches(t: LedgerTransaction, target: LedgerTarget) {
  return Boolean(validCommon(t, target) && !t.receiver && validPartner(t.source, target) && t.source?.invoice_payload === target.invoicePayload);
}
export function outgoingRefundMatches(t: LedgerTransaction, target: LedgerTarget & { chargeId: string }) {
  // Original charge id is mandatory; payload may be omitted on outgoing ledger records.
  return Boolean(validCommon(t, target) && !t.source && validPartner(t.receiver, target) &&
    (t.receiver?.invoice_payload === undefined || t.receiver.invoice_payload === target.invoicePayload));
}
