"use client";

import { useState } from "react";
import {
  BookmarkCheck,
  Check,
  Copy,
  MessageCircle,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { APP_WEB_VERSION } from "@/lib/ota-updater";

const AUTHOR_WECHAT = "xbdcjmx";

/** 页面组件：渲染关于页视图并管理页面交互状态。 */
export default function AboutPage() {
  const [copied, setCopied] = useState(false);

  /** 复制开发者微信号到剪贴板并展示短暂成功反馈。 */
  async function handleCopyWechat() {
    try {
      await navigator.clipboard.writeText(AUTHOR_WECHAT);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = AUTHOR_WECHAT;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2400);
  }

  return (
    <AppShell
      active="about"
      title="关于智脉笔记"
      mobileBack={{ href: "/settings", label: "我的" }}
      hideMobileNav={true}
    >
      <div className="page-focus space-y-5 py-3 pb-10">
        {/* 顶部品牌标识卡 */}
        <section className="liquid-glass-card flex flex-col items-center px-6 py-8 text-center">
          <span className="liquid-glass-primary flex h-16 w-16 items-center justify-center rounded-[20px]">
            <BookmarkCheck className="h-8 w-8" strokeWidth={2} />
          </span>
          <h2 className="mt-4 text-[21px] font-semibold tracking-tight text-fg">
            智脉笔记
          </h2>
          <p className="mt-1 text-[13px] font-medium text-fg-subtle">
            ScholarPulse · 版本 v{APP_WEB_VERSION}
          </p>
          <p className="mt-3 max-w-md text-[13.5px] leading-relaxed text-fg-muted">
            专注高效学习与知识沉淀的 AI 助手，集无广告课表、课堂分人录音、本地课件仓库与通用记忆 AI 助教于一体。
          </p>
        </section>

        {/* 联系作者与问题反馈 */}
        <section className="space-y-2">
          <h3 className="px-1 text-[12.5px] font-semibold text-fg-subtle">
            反馈与联系作者
          </h3>
          <div className="liquid-glass-card divide-y divide-stroke/55 overflow-hidden dark:divide-white/10">
            <div className="flex items-center justify-between gap-3 px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                  <MessageCircle className="h-[18px] w-[18px]" />
                </span>
                <div className="min-w-0">
                  <p className="text-[14.5px] font-medium text-fg">作者微信</p>
                  <p className="mt-0.5 text-[12.5px] text-fg-subtle" data-testid="about-author-wechat">
                    {AUTHOR_WECHAT}
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="about-copy-wechat-btn"
                onClick={() => void handleCopyWechat()}
                className="liquid-glass-btn pressable inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-primary"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? "已复制" : "复制微信号"}</span>
              </button>
            </div>

            <div className="px-4 py-3 text-[12.5px] leading-relaxed text-fg-subtle">
              遇到使用 Bug、高校教务导课适配问题，或有新功能想法，欢迎直接添加作者微信（{AUTHOR_WECHAT}）反馈，我会尽快排查修复。
            </div>
          </div>
        </section>

        {/* 核心特性与隐私说明 */}
        <section className="space-y-2">
          <h3 className="px-1 text-[12.5px] font-semibold text-fg-subtle">
            软件信息与隐私承诺
          </h3>
          <div className="liquid-glass-card divide-y divide-stroke/55 overflow-hidden dark:divide-white/10">
            <div className="flex items-start gap-3 px-4 py-3.5">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Sparkles className="h-[18px] w-[18px]" />
              </span>
              <div className="min-w-0">
                <p className="text-[14.5px] font-medium text-fg">个人资料库与记忆联动</p>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-fg-subtle">
                  支持自由接入主流大模型 API；通用 AI 助教可自主检索你的笔记、课件、作业、闪卡与课表，回答有据可查。
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 px-4 py-3.5">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400">
                <ShieldCheck className="h-[18px] w-[18px]" />
              </span>
              <div className="min-w-0">
                <p className="text-[14.5px] font-medium text-fg">本地优先与密钥安全</p>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-fg-subtle">
                  语音转写与说话人分离支持本地离线推理；你的 API 密钥与教务密码不会向任何第三方明文泄露。
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between px-4 py-3.5 text-[14px]">
              <span className="text-fg-muted">当前版本</span>
              <span className="font-medium text-fg">v{APP_WEB_VERSION} (2026)</span>
            </div>
          </div>
        </section>

        <footer className="pt-2 text-center text-[12px] text-fg-subtle">
          <p>© 2026 智脉笔记 ScholarPulse · 用心做好每一处学习体验</p>
        </footer>
      </div>
    </AppShell>
  );
}
