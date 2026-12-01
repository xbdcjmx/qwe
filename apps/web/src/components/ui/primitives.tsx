"use client";

import {
  forwardRef,
  isValidElement,
  useId,
  cloneElement,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";

import { cn } from "@/lib/utils";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
type ButtonSize = "sm" | "md" | "lg";
type BadgeTone = "neutral" | "info" | "success" | "warning" | "danger";

const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-on hover:bg-primary-hover active:opacity-95 shadow-xs",
  secondary: "border border-stroke bg-surface text-fg hover:bg-surface-muted hover:border-stroke-strong active:bg-surface-muted",
  ghost: "text-fg-muted hover:bg-surface-muted hover:text-fg active:bg-surface-muted",
  danger: "bg-danger text-white hover:opacity-90 active:opacity-95",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "min-h-[36px] px-3 text-[12px]",
  md: "min-h-[42px] px-3.5 text-[13px]",
  lg: "min-h-[46px] px-4 text-[14px]",
};

const badgeTones: Record<BadgeTone, string> = {
  neutral: "bg-surface-muted text-fg-muted border-stroke",
  info: "bg-info-soft text-info border-info-border",
  success: "bg-success-soft text-success border-success-border",
  warning: "bg-warning-soft text-warning border-warning-border",
  danger: "bg-danger-soft text-danger border-danger-border",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  pending?: boolean;
  invalid?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "primary", size = "md", pending = false, invalid = false, disabled, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={props.type ?? "button"}
      aria-busy={pending || undefined}
      aria-invalid={invalid || undefined}
      disabled={disabled || pending}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
        buttonVariants[variant],
        buttonSizes[size],
        invalid && "ring-2 ring-danger/50",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  variant?: ButtonVariant;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, variant = "ghost", className, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={props.type ?? "button"}
      aria-label={label}
      title={props.title ?? label}
      className={cn(
        "inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-transparent transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
        buttonVariants[variant],
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
});

/** UI 组件：渲染卡片界面与交互。 */
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("card", className)}>{children}</div>;
}

/** UI 组件：渲染sectionheader界面与交互。 */
export function SectionHeader({
  title,
  description,
  actions,
  level = 2,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  level?: 2 | 3;
  className?: string;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-3", className)}>
      <div className="min-w-0">
        <Heading className="heading-section">{title}</Heading>
        {description ? <p className="caption mt-1">{description}</p> : null}
      </div>
      {actions}
    </div>
  );
}

/** UI 组件：渲染badge界面与交互。 */
export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: BadgeTone }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium tracking-normal",
        badgeTones[tone],
      )}
    >
      {children}
    </span>
  );
}

const controlClass =
  "w-full rounded-lg border border-stroke bg-surface px-3 text-[13px] text-fg placeholder:text-fg-subtle transition-colors duration-150 focus:border-stroke-strong focus:outline-none focus:ring-1 focus:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-danger";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return <input ref={ref} className={cn(controlClass, "min-h-[44px]", className)} {...props} />;
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return <textarea ref={ref} className={cn(controlClass, "py-2.5 leading-6", className)} {...props} />;
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, ...props }, ref) {
    return <select ref={ref} className={cn(controlClass, "min-h-[44px]", className)} {...props} />;
  },
);

/** UI 组件：渲染field界面与交互。 */
export function Field({
  id,
  label,
  hint,
  error,
  children,
  className,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        id,
        "aria-describedby": describedBy,
        "aria-invalid": error ? true : undefined,
      })
    : children;

  return (
    <div className={cn("block", className)}>
      <label htmlFor={id} className="mb-1.5 block text-[12px] text-fg-muted">
        {label}
      </label>
      {control}
      {hint ? (
        <p id={hintId} className="caption mt-1">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="mt-1 text-[12px] text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** UI 组件：渲染empty状态界面与交互。 */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed border-stroke px-4 py-6 text-center">
      <p className="text-[13px] font-medium text-fg">{title}</p>
      {description ? <p className="caption mt-1">{description}</p> : null}
      {action ? <div className="mt-3 flex justify-center">{action}</div> : null}
    </div>
  );
}

/** UI 组件：渲染inline错误界面与交互。 */
export function InlineError({
  message,
  action,
}: {
  message: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger-border bg-danger-soft px-3 py-2.5 text-[12px] text-danger"
    >
      <span>{message}</span>
      {action}
    </div>
  );
}

/** UI 组件：渲染loading状态界面与交互。 */
export function LoadingState({ label = "正在加载…" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 p-4 text-[12px] text-fg-muted" role="status">
      <span
        aria-hidden
        className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-stroke border-t-primary"
      />
      {label}
    </div>
  );
}

/** UI 组件：渲染滚动area界面与交互。 */
export function ScrollArea({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cn("min-h-0 overflow-auto overscroll-contain", className)}
    >
      {children}
    </div>
  );
}

/** UI 组件：渲染statusregion界面与交互。 */
export function StatusRegion({ message }: { message: string }) {
  return (
    <div aria-live="polite" role="status" className="sr-only">
      {message}
    </div>
  );
}

/** UI 组件：渲染轻提示界面与交互。 */
export function Toast({ message, tone = "info" }: { message: string; tone?: BadgeTone }) {
  return (
    <div
      role="status"
      className={cn(
        "fixed bottom-24 left-1/2 z-[80] -translate-x-1/2 rounded-full border px-4 py-2 text-[12px] shadow-lift lg:bottom-6",
        badgeTones[tone],
      )}
    >
      {message}
    </div>
  );
}

/** React Hook：管理fieldid状态与副作用。 */
export function useFieldId(prefix: string): string {
  const id = useId();
  return `${prefix}-${id.replace(/[:]/g, "")}`;
}