import { CourseReport } from "@/components/course-report";

export const dynamicParams = true;

/** 生成staticparams。 */
export function generateStaticParams() {
  return process.env.CAPACITOR_BUILD === "1" ? [{ courseId: "sample" }] : [];
}

/** 页面组件：渲染课程学习报告视图并管理页面交互状态。 */
export default async function CourseReportPage({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  return <CourseReport courseId={courseId} />;
}
