const mode = process.argv[2];
const token = process.env.P07_BOT_TOKEN ?? "";
const expected = (process.env.P07_TEST_BOT_USERNAME ?? "").replace(/^@/, "");
const secret = process.env.P07_WEBHOOK_SECRET ?? "";
const origin = process.env.P07_WEB_ORIGIN ?? "";
let stage = "safety";

async function tg(method, body = {}) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000)
  });
  const data = await response.json();
  if (!response.ok || data.ok !== true) throw new Error("Telegram request failed");
  return data.result;
}

try {
  if (
    !["discover", "configure", "inspect", "remove"].includes(mode) ||
    process.env.P07_TEST_BOT_CONFIRMED !== "true" ||
    !/^\d{6,14}:[A-Za-z0-9_-]{25,}$/.test(token) ||
    !/^[A-Za-z][A-Za-z0-9_]{3,28}bot$/i.test(expected)
  ) {
    throw new Error("Blocked");
  }
  stage = "identity";
  const me = await tg("getMe");
  if (me.is_bot !== true || me.username?.toLowerCase() !== expected.toLowerCase()) {
    throw new Error("Wrong bot");
  }
  stage = "webhook-status";
  const info = await tg("getWebhookInfo");
  if (mode === "discover") {
    if (info.url) throw new Error("Existing webhook");
    stage = "tester-discovery";
    const updates = await tg("getUpdates", { limit: 100, timeout: 0, allowed_updates: ["message"] });
    const ids = [
      ...new Set(
        updates
          .filter(
            (u) =>
              u.message?.chat?.type === "private" &&
              u.message?.from?.is_bot === false &&
              /^\/start(?:\s|$)/.test(u.message?.text ?? "")
          )
          .map((u) => String(u.message.from.id))
      )
    ];
    console.log(JSON.stringify({ result: "LOCAL_TESTER_IDS", ids }));
  } else {
    const url = new URL(origin);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      !url.hostname.endsWith(".up.railway.app")
    ) {
      throw new Error("Wrong origin");
    }
    const target = `${url.origin}/api/telegram/webhook`;
    if (info.url && info.url !== target) throw new Error("Different webhook; do not overwrite");
    if (mode === "configure") {
      stage = "configure";
      if (
        process.env.P07_CI_AND_HOSTED_GATES_CONFIRMED !== "true" ||
        !/^[A-Za-z0-9_-]{32,256}$/.test(secret)
      ) {
        throw new Error("Blocked");
      }
      await tg("setWebhook", {
        url: target,
        secret_token: secret,
        max_connections: 1,
        allowed_updates: ["message", "callback_query", "pre_checkout_query"],
        drop_pending_updates: false
      });
    }
    if (mode === "remove") {
      stage = "remove";
      if (info.url === target) await tg("deleteWebhook", { drop_pending_updates: false });
    }
    stage = "verification";
    const after = await tg("getWebhookInfo");
    if (mode === "configure" && after.url !== target) throw new Error("Not registered");
    if (mode === "remove" && after.url) throw new Error("Not removed");
    console.log(
      JSON.stringify({
        result: "TEST_BOT_STATUS",
        registered: after.url === target,
        pendingUpdates: after.pending_update_count,
        hasLastError: Boolean(after.last_error_date)
      })
    );
  }
} catch {
  console.error(
    JSON.stringify({
      result: "BLOCKED_OR_FAILED",
      stage,
      detail: "Suppressed; inspect private test configuration"
    })
  );
  process.exitCode = 1;
}
