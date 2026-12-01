"use client";

import dynamic from "next/dynamic";
import { useEffect, type ReactNode } from "react";

import { installHardwareBackHandler } from "@/lib/back-navigation";
import { installNativeLifecycleIfAvailable } from "@/lib/app-lifecycle";
import { QueryProvider } from "@/queries/provider";
import { ThemeProvider } from "./theme-provider";
import { GlobalRecorderProvider } from "./global-recorder-provider";
import { NavigationStackProvider } from "@/components/NavigationStackProvider";
import { AUTH_STORAGE_KEY } from "@/lib/auth-session";

const ShareImportModal = dynamic(
  () => import("@/components/share-import-modal").then((mod) => mod.ShareImportModal),
  { ssr: false },
);

const OtaUpdateModal = dynamic(
  () => import("@/components/ota-update-modal").then((mod) => mod.OtaUpdateModal),
  { ssr: false },
);

/** UI 组件：渲染app全局提供器界面与交互。 */
export function AppProviders({ children }: { children: ReactNode }) {
  useEffect(() => installHardwareBackHandler(), []);
  useEffect(() => installNativeLifecycleIfAvailable(), []);
  useEffect(() => {
    let cleanupReview: (() => void) | null = null;
    let cleanupReminders: (() => void) | null = null;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void import("@/lib/offline-review").then((mod) => {
        if (!cancelled) cleanupReview = mod.installOfflineReviewAutoSync();
      });
      void import("@/lib/study-reminders").then((mod) => {
        if (!cancelled) cleanupReminders = mod.installStudyRemindersAutoSync();
      });
    }, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      cleanupReview?.();
      cleanupReminders?.();
    };
  }, []);
  useEffect(() => {
    const onAccountChanged = (event: StorageEvent) => {
      if (event.key === AUTH_STORAGE_KEY || event.key === null) window.location.assign("/");
    };
    window.addEventListener("storage", onAccountChanged);
    return () => window.removeEventListener("storage", onAccountChanged);
  }, []);

  return (
    <QueryProvider>
      <ThemeProvider>
        <NavigationStackProvider>
          <GlobalRecorderProvider>
            {children}
            <ShareImportModal />
            <OtaUpdateModal />
          </GlobalRecorderProvider>
        </NavigationStackProvider>
      </ThemeProvider>
    </QueryProvider>
  );
}
