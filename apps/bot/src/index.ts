import { getEnv, redactString } from "@tindiovault/core";
import { getPrisma } from "@tindiovault/db";
import { createTelegramBot } from "./bot.js";

export { createTelegramBot, escapeHtml } from "./bot.js";

const isEntry =
  process.argv[1]?.replace(/\\/g, "/").endsWith("/index.ts") ||
  process.argv[1]?.replace(/\\/g, "/").endsWith("/index.js");

if (isEntry) {
  const env = getEnv();
  if (env.BOT_TOKEN.includes("REPLACE_WITH")) {
    console.warn(
      "BOT_TOKEN is still using placeholder value; set a real dev BOT_TOKEN before starting polling."
    );
    process.exit(0);
  }

  if (env.BOT_MODE !== "polling") {
    console.log(
      `BOT_MODE=${env.BOT_MODE}; bot polling process exiting so Telegram webhook handler receives updates exclusively.`
    );
    process.exit(0);
  }

  const bot = createTelegramBot();
  const prisma = getPrisma();

  bot.api
    .setMyCommands([
      { command: "start", description: "Open TindioVault main menu" },
      { command: "products", description: "Browse product categories and variants" },
      { command: "search", description: "Search verified digital products" },
      { command: "cancel", description: "Cancel current input and return to menu" },
      { command: "support", description: "Open a customer support ticket" },
      { command: "paysupport", description: "Telegram Stars payment & refund help" },
      { command: "terms", description: "View Terms and Conditions" }
    ])
    .catch((err) => console.warn("setMyCommands warning:", redactString(String(err))));

  const shutdown = async () => {
    await bot.stop();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  bot
    .start({
      onStart: (botInfo) => {
        console.log(
          `TindioVault bot @${botInfo.username} started in polling mode (livePayments=${env.ENABLE_LIVE_PAYMENTS})`
        );
      }
    })
    .catch((err) => {
      console.error("Bot fatal error:", redactString(err instanceof Error ? err.message : String(err)));
      process.exit(1);
    });
}
