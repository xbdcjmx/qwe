import { CircleCheck, ShieldAlert, ShieldCheck } from "lucide-react";

import { cn, confidenceTone, percent } from "@/lib/utils";

interface ConfidenceBadgeProps {
  score: number;
  needsReview?: boolean;
  verified?: boolean;
  className?: string;
}

/** UI 组件：渲染confidencebadge界面与交互。 */
export function ConfidenceBadge({
  score,
  needsReview = false,
  verified = false,
  className,
}: ConfidenceBadgeProps) {
  if (verified) {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-md border border-primary/20 bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-medium text-primary tabular-nums",
          className,
        )}
      >
        <CircleCheck className="h-3 w-3" />
        人工已核对
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums",
        confidenceTone(score, needsReview),
        className,
      )}
    >
      {needsReview ? <ShieldAlert className="h-3 w-3" /> : <ShieldCheck className="h-3 w-3" />}
      置信度 {percent(score)}
    </span>
  );
}