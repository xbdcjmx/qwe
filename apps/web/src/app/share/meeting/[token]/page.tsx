import { Suspense } from "react";

import { PublicMeetingShareView } from "@/components/public-meeting-share-view";

export const dynamicParams = true;

/** 生成staticparams。 */
export function generateStaticParams(): Array<{ token: string }> {
  return process.env.CAPACITOR_BUILD === "1" ? [{ token: "sample" }] : [];
}

/** 页面组件：渲染public小组会议分享导入dynamic视图并管理页面交互状态。 */
export default async function PublicMeetingShareDynamicPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-[13px] text-fg-subtle">
          正在载入共享会议纪要…
        </div>
      }
    >
      <PublicMeetingShareView shareToken={token} />
    </Suspense>
  );
}
