import { z } from "zod";

const Connection = z.object({ k: z.string().min(8).max(1024), u: z.string().max(2048) });

export type StockLaraCredentials = Readonly<{ baseUrl: string; apiKey: string }>;

export function resolveStockLaraCredentials(input: {
  connectionCode?: string;
  baseUrl?: string;
  apiKey?: string;
}): StockLaraCredentials {
  try {
    const code = input.connectionCode?.trim();
    let key = input.apiKey?.trim() ?? "";
    let url = input.baseUrl?.trim() ?? "";
    if (code) {
      if (!/^conn_[A-Za-z0-9+/]+={0,2}$/.test(code) || code.length > 8192) throw new Error();
      const b64 = code.slice(5);
      const decoded = Buffer.from(b64, "base64");
      if (decoded.toString("base64").replace(/=+$/, "") !== b64.replace(/=+$/, "")) {
        throw new Error();
      }
      const data = Connection.parse(JSON.parse(decoded.toString("utf8")));
      if ((key && key !== data.k) || (url && url.replace(/\/$/, "") !== data.u.replace(/\/$/, ""))) {
        throw new Error();
      }
      key = data.k;
      url = data.u;
    }
    const parsed = new URL(url);
    if (
      parsed.protocol !== "https:" ||
      parsed.hostname !== "larastock.store" ||
      parsed.port ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      parsed.pathname === "/" ||
      !/^[A-Za-z0-9_/-]+$/.test(parsed.pathname) ||
      !/^[A-Za-z0-9._~-]{8,1024}$/.test(key)
    ) {
      throw new Error();
    }
    return { baseUrl: parsed.toString().replace(/\/$/, ""), apiKey: key };
  } catch {
    throw new Error("Invalid or conflicting Stock Lara credential configuration");
  }
}
