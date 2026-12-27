"use client";

import { useEffect, useState } from "react";
import { Download, Share } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

import { useInstallOffer } from "./native-install";

const DISMISS_KEY = "penny.pwa.install.dismissed";

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  if (/iphone|ipad|ipod/i.test(ua)) return true;
  // iPadOS reports a desktop Safari user agent but has touch.
  return /macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
}

function isIosNonSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  // Chrome, Firefox, Edge and Opera on iOS cannot install to the home screen.
  return /CriOS|FxiOS|EdgiOS|OPiOS/i.test(navigator.userAgent);
}

function isDesktopShell(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Electron\//i.test(navigator.userAgent);
}

function wasDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberDismissal(): void {
  try {
    window.localStorage.setItem(DISMISS_KEY, "1");
  } catch {
    // Private mode; the prompt can appear again next launch.
  }
}

// Native installation is user-initiated in Settings. Only show fallback instructions here.
export function InstallPrompt() {
  const t = useTranslations("pwa");
  const native = useInstallOffer();
  const [visible, setVisible] = useState(false);
  const ios = isIos();
  const insecure = typeof window !== "undefined" && window.isSecureContext === false;

  useEffect(() => {
    if (isStandalone() || isDesktopShell() || wasDismissed()) return;
    if (!(isIos() && !isIosNonSafari()) && window.isSecureContext !== false) return;
    const timer = window.setTimeout(() => {
      if (wasDismissed() || isStandalone()) return;
      rememberDismissal();
      setVisible(true);
    }, 1200);
    const installed = () => {
      window.clearTimeout(timer);
      rememberDismissal();
      setVisible(false);
    };
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("appinstalled", installed);
      window.clearTimeout(timer);
    };
  }, []);

  if (native || !visible) return null;

  const dismiss = () => {
    rememberDismissal();
    setVisible(false);
  };

  const title = insecure ? t("httpsTitle") : t("iosTitle");
  const body = insecure ? t("httpsBody") : t("iosBody");

  return (
    <aside
      role="region"
      aria-label={t("title")}
      className="fixed inset-x-3 bottom-[calc(10rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-lg rounded-2xl border border-border bg-card p-4 shadow-lg md:inset-x-auto md:end-6 md:bottom-6"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          {ios && !insecure ? (
            <Share className="size-5" aria-hidden />
          ) : (
            <Download className="size-5" aria-hidden />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{body}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={dismiss}>
              {t("gotIt")}
            </Button>
          </div>
        </div>
      </div>
    </aside>
  );
}
