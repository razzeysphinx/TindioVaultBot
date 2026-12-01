import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createTelegramBot } from "@tindiovault/bot";
import { getEnv, redactString } from "@tindiovault/core";

export async function POST(req: NextRequest) {
  const env = getEnv();
  const headerSecret = req.headers.get("x-telegram-bot-api-secret-token") ?? "";

  const a = Buffer.from(headerSecret, "utf8");
  const b = Buffer.from(env.TELEGRAM_WEBHOOK_SECRET, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ ok: false, error: "Invalid webhook secret" }, { status: 401 });
  }

  try {
    const update = await req.json();
    const bot = createTelegramBot();
    await bot.init();
    await bot.handleUpdate(update);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(
      "Telegram webhook error:",
      redactString(err instanceof Error ? err.message : String(err))
    );
    return NextResponse.json({ ok: false, error: "Webhook processing failed" }, { status: 500 });
  }
}
