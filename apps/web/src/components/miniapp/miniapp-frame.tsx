"use client";

import * as React from "react";
import Script from "next/script";
import { DialogPortalScope } from "@/components/ui/dialog";

type Theme = "light" | "dark";
type TelegramThemeApi = {
  colorScheme?: string;
  onEvent?: (event: "themeChanged", callback: () => void) => void;
  offEvent?: (event: "themeChanged", callback: () => void) => void;
};

export function MiniAppFrame({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = React.useState<Theme>("light");
  const [container, setContainer] = React.useState<HTMLDivElement | null>(null);
  const [sdkReady, setSdkReady] = React.useState(false);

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
  }, [sdkReady]);

  return (
    <>
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" onReady={() => setSdkReady(true)} />
      <div ref={setContainer} className="tv-miniapp-frame" data-theme={theme} data-testid="miniapp-frame">
        <DialogPortalScope container={container}>{children}</DialogPortalScope>
      </div>
    </>
  );
}
