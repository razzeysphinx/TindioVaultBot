import Script from "next/script";
import { MiniAppShell } from "@/components/miniapp/miniapp-shell";

export default function MiniAppPage() {
  return (
    <>
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" />
      <MiniAppShell />
    </>
  );
}
