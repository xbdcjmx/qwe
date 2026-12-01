"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { CourseReport } from "@/components/course-report";

/** UI 组件：渲染课程学习报告from查询界面与交互。 */
function CourseReportFromQuery() {
  const courseId = useSearchParams().get("courseId");
  return <CourseReport courseId={courseId} />;
}

/** 页面组件：渲染课程学习报告查询视图并管理页面交互状态。 */
export default function CourseReportQueryPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[50vh] items-center justify-center text-[13px] text-fg-subtle">
          正在打开学科学习报告…
        </div>
      }
    >
      <CourseReportFromQuery />
    </Suspense>
  );
}
