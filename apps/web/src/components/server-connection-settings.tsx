"use client";

import { Capacitor } from "@capacitor/core";
import { useEffect, useState } from "react";
import { getApiBase, parseServerOrigin, readServerOverride, saveServerOverride } from "@/lib/server-connection";

/** UI 组件：渲染serverconnection设置界面与交互。 */
export function ServerConnectionSettings() {
  const [defaultAddress, setDefaultAddress] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    setDefaultAddress(getApiBase());
    setAddress(readServerOverride());
  }, []);

  if (defaultAddress === null) return null;

  /** 校验并保存用户输入的后端服务器地址，随后检测连通性。 */
  async function applyAddress(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    let origin = "";
    if (address.trim()) {
      try {
        origin = parseServerOrigin(address);
      } catch {
        setFeedback("请输入服务根地址，例如 https://api.example.com。");
        return;
      }
    }

    setBusy(true);
    setFeedback("");
    try {
      if (origin) {
        const response = await fetch(`${origin}/api/v1/health`, {
          cache: "no-store",
          signal: AbortSignal.timeout(6000),
        });
        const health = response.ok ? await response.json() : null;
        if (!health || !["ok", "degraded"].includes(health.status)) {
          setFeedback("未收到 ScholarPulse 的健康检查响应，请核对后端地址。");
          return;
        }
      }
      saveServerOverride(origin);
      window.location.assign("/");
    } catch {
      setFeedback("连不上后端。请检查服务是否已启动，以及手机和电脑是否在同一网络。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void applyAddress(event)} className="card space-y-2 p-4">
      <label htmlFor="scholarpulse-server" className="block text-[14px] font-medium text-fg">
        后端连接
      </label>
      <p className="text-[11px] text-fg-subtle">当前 {defaultAddress || "未设置"}。留空可恢复随包地址。</p>
      <div className="flex gap-2">
        <input
          id="scholarpulse-server"
          type="url"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder="https://api.example.com"
          className="input-base !min-h-[36px] min-w-0 flex-1 !py-1.5 !text-[12px]"
        />
        <button type="submit" disabled={busy} className="rounded-lg bg-primary px-3 py-2 text-[12px] text-white disabled:opacity-50">
          {busy ? "正在连接…" : "测试并保存"}
        </button>
      </div>
      {feedback && <p role="status" className="text-[12px] text-danger">{feedback}</p>}
    </form>
  );
}
