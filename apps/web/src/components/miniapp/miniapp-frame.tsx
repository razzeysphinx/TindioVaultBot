"use client";

import * as React from "react";
import Script from "next/script";
import { DialogPortalScope } from "@/components/ui/dialog";
import { MiniAppSdkContext, type SdkState } from "./sdk-state";

type Theme = "light" | "dark";
type TelegramThemeApi = {
  colorScheme?: string;
  onEvent?: (event: "themeChanged", callback: () => void) => void;
  offEvent?: (event: "themeChanged", callback: () => void) => void;
};

export function MiniAppFrame({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = React.useState<Theme>("light");
  const [container, setContainer] = React.useState<HTMLDivElement | null>(null);
  const [sdkState, setSdkState] = React.useState<SdkState>("loading");

  React.useEffect(() => {
    // An already injected Telegram SDK (or a deterministic test bridge) can be used immediately.
    if (window.Telegram?.WebApp?.initData) setSdkState("ready");
    // Never leave a regular browser on a permanent spinner if the external SDK is blocked.
    const timer = window.setTimeout(() => {
      setSdkState((current) => (current === "loading" ? "unavailable" : current));
    }, 3000);
    return () => window.clearTimeout(timer);
  }, []);

  React.useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const tg = window.Telegram?.WebApp as TelegramThemeApi | undefined;
    const update = () => {
      const current = window.Telegram?.WebApp as TelegramThemeApi | undefined;
      const scheme = current?.colorScheme;
      setTheme(scheme === "light" || scheme === "dark" ? scheme : media.matches ? "dark" : "light");
    };
    update();
    if (typeof media.addEventListener === "function") media.addEventListener("change", update);
    else media.addListener?.(update);
    tg?.onEvent?.("themeChanged", update);
    return () => {
      if (typeof media.removeEventListener === "function") media.removeEventListener("change", update);
      else media.removeListener?.(update);
      tg?.offEvent?.("themeChanged", update);
    };
  }, [sdkState]);

  return (
    <>
      <Script
        src="https://telegram.org/js/telegram-web-app.js"
        strategy="afterInteractive"
        onReady={() => setSdkState("ready")}
        onError={() => setSdkState((current) => (current === "ready" ? current : "unavailable"))}
      />
      <div ref={setContainer} className="tv-miniapp-frame" data-theme={theme} data-testid="miniapp-frame">
        <MiniAppSdkContext.Provider value={sdkState}>
          <DialogPortalScope container={container}>{children}</DialogPortalScope>
        </MiniAppSdkContext.Provider>
      </div>
    </>
  );
}
