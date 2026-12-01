"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { PublicMeetingShareView } from "@/components/public-meeting-share-view";

/** UI 组件：渲染分享导入小组会议查询inner界面与交互。 */
function ShareMeetingQueryInner() {
  const token = useSearchParams().get("token") || "";
  return <PublicMeetingShareView shareToken={token} />;
}

/** 页面组件：渲染分享导入小组会议static视图并管理页面交互状态。 */
export default function ShareMeetingStaticPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-[13px] text-fg-subtle">
          正在载入共享会议纪要…
        </div>
      }
    >
      <ShareMeetingQueryInner />
    </Suspense>
  );
}
