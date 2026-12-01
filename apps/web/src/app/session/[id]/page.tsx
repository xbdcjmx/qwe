import { Suspense } from "react";

import { SessionWorkspace } from "@/components/session-workspace";

/**
 * Web 构建保持动态路由（零变化）：`dynamicParams = true` 允许任意课堂 id。
 *
 * 打包构建（CAPACITOR_BUILD=1）时 `output: "export"` 只导出
 * `generateStaticParams()` 给出的占位页；静态导出没有请求期服务端，
 * 因此 `dynamicParams` 在导出环境不参与路由判定（Next 15 也不允许该字段
 * 使用条件表达式，写表达式会让构建失败）。
 */
export const dynamicParams = true;

/** 生成staticparams。 */
export function generateStaticParams(): Array<{ id: string }> {
  return process.env.CAPACITOR_BUILD === "1" ? [{ id: "sample" }] : [];
}

/** 页面组件：渲染课堂实录视图并管理页面交互状态。 */
export default async function SessionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense
      fallback={
        <div className="container-page py-16 text-center text-[12px] text-fg-subtle">
          正在打开课堂…
        </div>
      }
    >
      <SessionWorkspace sessionId={id} />
    </Suspense>
  );
}