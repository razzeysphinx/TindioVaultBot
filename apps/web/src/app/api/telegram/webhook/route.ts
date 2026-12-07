import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createTelegramBot } from "@tindiovault/bot";
import { getEnv, redactString } from "@tindiovault/core";
import { readBoundedJson, jsonError } from "@/lib/server-auth";

let cachedWebhookBot: ReturnType<typeof createTelegramBot> | null = null;
let cachedWebhookInit: Promise<void> | null = null;

export async function POST(req: NextRequest) {
  const env = getEnv();
  if (env.BOT_MODE !== "webhook") {
    return NextResponse.json(
      { ok: false, error: "Telegram webhook endpoint disabled while BOT_MODE=polling" },
      { status: 503 }
    );
  }

  const headerSecret = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  const a = Buffer.from(headerSecret, "utf8");
  const b = Buffer.from(env.TELEGRAM_WEBHOOK_SECRET, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ ok: false, error: "Invalid webhook secret" }, { status: 401 });
  }

  try {
    const rawBody = await readBoundedJson(req, 512 * 1024);
    if (!rawBody.ok) return rawBody.error;
    if (
      !rawBody.data ||
      typeof rawBody.data !== "object" ||
      Array.isArray(rawBody.data) ||
      typeof (rawBody.data as { update_id?: unknown }).update_id !== "number"
    ) {
      return jsonError(400, "INVALID_UPDATE", "Invalid Telegram update payload");
    }
    if (!cachedWebhookBot) {
      cachedWebhookBot = createTelegramBot();
      cachedWebhookInit = cachedWebhookBot.init().catch((err) => {
        cachedWebhookBot = null;
        cachedWebhookInit = null;
        throw err;
      });
    }
    const bot = cachedWebhookBot;
    const ready = cachedWebhookInit;
    await ready;
    await bot.handleUpdate(
      rawBody.data as Parameters<typeof bot.handleUpdate>[0]
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(
      "Telegram webhook error:",
      redactString(err instanceof Error ? err.message : String(err))
    );
    return NextResponse.json({ ok: false, error: "Webhook processing failed" }, { status: 500 });
  }
}
