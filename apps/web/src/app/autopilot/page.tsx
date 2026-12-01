"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { ErrorRouting } from "@/components/error-routing";
import { startAutopilot, toApiError, type ApiError } from "@/lib/api";

// Preserve existing classroom links while using the actual recording workflow.
/** 页面组件：渲染一键沉浸上课视图并管理页面交互状态。 */
export default function AutopilotPage() {
  const router = useRouter();
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("sessionId");
    const slotId = params.get("slotId");
    if (sessionId) {
      router.replace(`/capture?sessionId=${encodeURIComponent(sessionId)}`);
    } else if (slotId) {
      let active = true;
      startAutopilot({ slotId, deviceOrigin: "phone" })
        .then((result) => { if (active) router.replace(`/capture?sessionId=${encodeURIComponent(result.session.id)}`); })
        .catch((caught) => { if (active) setError(toApiError(caught)); });
      return () => { active = false; };
    } else {
      router.replace("/capture");
    }
  }, [router]);

  return <AppShell active="capture" title="课堂采集" mobileBack={{ href: "/", label: "首页" }}>
    {error ? <div className="space-y-4"><ErrorRouting error={error} /><Link className="btn-primary" href="/capture">选择课堂</Link></div>
      : <p role="status" className="p-6 text-fg-muted">正在打开课堂…</p>}
  </AppShell>;
}
