"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { AppShell } from "@/components/app-shell";
import { SessionWorkspace } from "@/components/session-workspace";

/** UI 组件：渲染课堂实录from查询界面与交互。 */
function SessionFromQuery() {
  const params = useSearchParams();
  const id = params.get("id");

  if (!id) {
    return (
      <AppShell
        active="workspace"
        title="课堂审阅"
        subtitle="静态导出入口 · 需要 ?id= 指定课堂"
      >
        <section className="card p-8 text-center" data-testid="session-query-missing">
          <h2 className="font-serif text-lg font-semibold">缺少课堂标识</h2>
          <p className="mx-auto mt-2 max-w-md text-[12px] leading-6 text-fg-muted">
            打包版（静态导出）使用 <code className="rounded bg-surface-muted px-1">/session?id=课堂ID</code>{" "}
            打开课堂；Web 版仍使用 <code className="rounded bg-surface-muted px-1">/session/课堂ID</code>。
          </p>
          <div className="mt-4 flex items-center justify-center gap-2">
            <Link href="/capture" className="btn-primary">
              返回采集
            </Link>
            <Link href="/workspace" className="btn-ghost">
              去知识工作台
            </Link>
          </div>
        </section>
      </AppShell>
    );
  }

  return <SessionWorkspace sessionId={id} />;
}

/** 页面组件：渲染课堂实录查询视图并管理页面交互状态。 */
export default function SessionQueryPage() {
  return (
    <Suspense
      fallback={
        <div className="container-page py-16 text-center text-[12px] text-fg-subtle">
          正在打开课堂…
        </div>
      }
    >
      <SessionFromQuery />
    </Suspense>
  );
}