"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Code2,
  ExternalLink,
  HelpCircle,
  KeyRound,
  LayoutGrid,
  Monitor,
  MoreHorizontal,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  createSemester,
  errorMessage,
  fetchSemesters,
  importSemesterCourses,
  parseWebViewImport,
  resolveUrl,
  submitImportFeedback,
} from "@/lib/api";
import {
  collectFromNativePortal,
  hasNativePortalBrowser,
} from "@/lib/in-app-browser";
import { getMediaToken } from "@/lib/auth-session";
import {
  collectWebViewPayloadFromDocument,
  sanitizeHtmlFragment,
  TIMETABLE_IMPORT_HELP_STEPS,
  validatePortalUrl,
} from "@/lib/portal-collector";
import {
  deleteVaultEntry,
  deriveOriginScopeKey,
  fillDocumentLoginInputs,
  getVaultEntry,
  saveVaultEntry,
} from "@/lib/credential-vault";
import type {
  ImportIssueType,
  ImportMode,
  NormalizedCourse,
  UserAgentMode,
  WebViewCapturePayload,
} from "@/lib/types";

/** UI 组件：渲染导入browserinner界面与交互。 */
function ImportBrowserInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const paramUrl = searchParams.get("customUrl") || searchParams.get("loginUrl") || "";
  const systemId = searchParams.get("systemId");
  const systemType = searchParams.get("systemType") || "generic";
  const adapterId = searchParams.get("adapterId");
  const initialSemesterId = searchParams.get("semesterId") || "";
  const initialTitle = searchParams.get("title") || "教学管理信息服务平台";
  const initialUa = (searchParams.get("ua") as UserAgentMode) || "desktop";

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const escapeBounceCountRef = useRef(0);
  const autoNativeLaunchedRef = useRef(false);
  const [currentUrl, setCurrentUrl] = useState(paramUrl);
  const [urlDraft, setUrlDraft] = useState(paramUrl);
  const [pageTitle, setPageTitle] = useState(initialTitle);
  const [uaMode, setUaMode] = useState<UserAgentMode>(initialUa);
  const [zoomScale, setZoomScale] = useState(1.0);
  const [cacheEpoch, setCacheEpoch] = useState(0);
  const [useProxyMode, setUseProxyMode] = useState(true);
  const [mediaToken, setMediaToken] = useState("");
  const [mounted, setMounted] = useState(false);
  const [frameLoading, setFrameLoading] = useState(false);

  useEffect(() => {
    setMediaToken(getMediaToken());
    setMounted(true);
  }, []);
  const [frameSlowNotice, setFrameSlowNotice] = useState(false);
  const proxySessionRef = useRef<string>(
    `sp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
  );
  const proxiedBufferedRef = useRef<{
    url: string;
    html: string;
    frames: Array<{ url: string; html: string; text: string; payloads: Array<{ url: string; text: string }> }>;
    xhrPayloads: Array<{ url: string; text: string }>;
  } | null>(null);

  // Compact tools drawer + HTML/XHR collector fallback
  const [toolsSheetOpen, setToolsSheetOpen] = useState(false);
  const [captureDrawerOpen, setCaptureDrawerOpen] = useState(false);
  const [rawHtmlInput, setRawHtmlInput] = useState("");
  const [xhrJsonInput, setXhrJsonInput] = useState("");

  // Parsing & Import Preview state
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [parsedCourses, setParsedCourses] = useState<NormalizedCourse[]>([]);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [parseStage, setParseStage] = useState<string | null>(null);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [importMode, setImportMode] = useState<ImportMode>("replace_jw_only");

  // Modals: Wrong URL / Credential Vault / Help
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [issueType, setIssueType] = useState<ImportIssueType>("wrong_url");
  const [suggestedUrl, setSuggestedUrl] = useState(paramUrl);
  const [issueDesc, setIssueDesc] = useState("");
  const [attachSanitizedHtml, setAttachSanitizedHtml] = useState(false);
  const [feedbackBusy, setFeedbackBusy] = useState(false);

  const [vaultOpen, setVaultOpen] = useState(false);
  const [vaultUser, setVaultUser] = useState("");
  const [vaultPass, setVaultPass] = useState("");
  const [vaultHasSaved, setVaultHasSaved] = useState(false);

  const [helpOpen, setHelpOpen] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const originScope = deriveOriginScopeKey(currentUrl || "https://default.portal.local");

  const resolvedFrameSrc = (() => {
    if (!mounted || !currentUrl || !currentUrl.startsWith("http")) return "";
    if (!useProxyMode || !mediaToken) return currentUrl;
    const mt = `&mediaToken=${encodeURIComponent(mediaToken)}`;
    const queryPath = `/import/portal-proxy?session=${encodeURIComponent(proxySessionRef.current)}&ua=${encodeURIComponent(uaMode)}&v=${cacheEpoch}${mt}&url=${encodeURIComponent(currentUrl)}`;
    if (hasNativePortalBrowser()) {
      return resolveUrl(queryPath);
    }
    return `/api/v1${queryPath}`;
  })();

  const expectedFrameOrigin = (() => {
    if (!resolvedFrameSrc || typeof window === "undefined") return "";
    try {
      return new URL(resolvedFrameSrc, window.location.origin).origin;
    } catch {
      return window.location.origin;
    }
  })();

  const launchNativePortalSession = useCallback(async () => {
    if (!hasNativePortalBrowser() || !currentUrl || !currentUrl.startsWith("http")) return false;
    setErrorMsg(null);
    setStatusNotice("正在内置教务浏览器中打开，请完成登录后点击底部「识别导课」。");
    try {
      const nativeRaw = await collectFromNativePortal(currentUrl, {
        userAgentMode: uaMode,
        title: pageTitle,
        systemType,
      });
      if (!nativeRaw) {
        setStatusNotice("已返回网页导入视图，也可直接点击下方「识别导课」。");
        return false;
      }
      setParsing(true);
      const parsedPayload = JSON.parse(nativeRaw) as WebViewCapturePayload;
      const res = await parseWebViewImport({
        ...parsedPayload,
        systemType: parsedPayload.systemType || systemType,
        adapterId: adapterId || null,
      });
      if (res.status === "ok" && res.courses.length > 0) {
        setParsedCourses(res.courses);
        setParseWarnings(res.warnings);
        setParseStage(res.parseStage ?? null);
        setPreviewModalOpen(true);
        return true;
      }
      setErrorMsg(res.warnings[0] || "未检测到课表结构，请确认已进入「个人课表」页面。");
      return true;
    } catch (err) {
      const msg = errorMessage(err).message;
      if (msg && !msg.includes("已取消")) {
        setErrorMsg(msg);
      } else {
        setStatusNotice("已返回网页视图，可点击上方刷新或「识别导课」。");
      }
      return false;
    } finally {
      setParsing(false);
    }
  }, [adapterId, currentUrl, pageTitle, systemType, uaMode]);

  useEffect(() => {
    if (!mounted || !hasNativePortalBrowser()) return;
    if (!currentUrl || !currentUrl.startsWith("http")) return;
    if (autoNativeLaunchedRef.current) return;
    autoNativeLaunchedRef.current = true;
    void launchNativePortalSession();
  }, [currentUrl, launchNativePortalSession, mounted]);

  useEffect(() => {
    if (!currentUrl || !currentUrl.startsWith("http")) {
      setFrameLoading(false);
      setFrameSlowNotice(false);
      return;
    }
    setFrameLoading(true);
    setFrameSlowNotice(false);
    const timer = window.setTimeout(() => {
      setFrameSlowNotice(true);
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [resolvedFrameSrc]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (iframeRef.current?.contentWindow && event.source !== iframeRef.current.contentWindow) {
        return;
      }
      if (expectedFrameOrigin && event.origin && event.origin !== expectedFrameOrigin) {
        return;
      }
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== "object") return;
      if (data.type === "SCHOLARPULSE_URL_CHANGED" && typeof data.url === "string") {
        setUrlDraft(data.url);
        if (typeof data.title === "string" && data.title.trim()) {
          setPageTitle(data.title.trim());
        }
        setFrameLoading(false);
        setFrameSlowNotice(false);
      } else if (data.type === "SCHOLARPULSE_DOM_RESULT") {
        proxiedBufferedRef.current = {
          url: typeof data.url === "string" ? data.url : currentUrl,
          html: typeof data.html === "string" ? data.html : "",
          frames: Array.isArray(data.frames) ? data.frames : [],
          xhrPayloads: Array.isArray(data.xhrPayloads) ? data.xhrPayloads : [],
        };
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [currentUrl, expectedFrameOrigin]);

  const syncIframeTitle = useCallback(() => {
    setFrameLoading(false);
    setFrameSlowNotice(false);
    try {
      const win = iframeRef.current?.contentWindow;
      const loc = win?.location;
      if (
        useProxyMode &&
        mediaToken &&
        loc &&
        loc.origin === window.location.origin &&
        loc.pathname &&
        !loc.pathname.startsWith("/api/v1/import/portal-proxy")
      ) {
        if (escapeBounceCountRef.current < 3 && currentUrl.startsWith("http")) {
          escapeBounceCountRef.current += 1;
          const activeRemoteUrl =
            (win as unknown as { __SCHOLARPULSE_TARGET_URL__?: string } | null)?.__SCHOLARPULSE_TARGET_URL__ ||
            currentUrl;
          let rel = `${loc.pathname}${loc.search}${loc.hash}`;
          if (loc.pathname.startsWith("/api/v1/import/")) {
            rel = `${loc.pathname.slice("/api/v1/import/".length)}${loc.search}${loc.hash}`;
          } else if (loc.pathname.startsWith("/api/v1/")) {
            rel = `../${loc.pathname.slice("/api/v1/".length)}${loc.search}${loc.hash}`;
          } else if (loc.pathname.startsWith("/api/")) {
            rel = `../../${loc.pathname.slice("/api/".length)}${loc.search}${loc.hash}`;
          }
          const recoveredUrl = new URL(rel || "/", activeRemoteUrl).href;
          const mt = `&mediaToken=${encodeURIComponent(mediaToken)}`;
          const queryPath = `/import/portal-proxy?session=${encodeURIComponent(proxySessionRef.current)}&ua=${encodeURIComponent(uaMode)}&v=${cacheEpoch}${mt}&url=${encodeURIComponent(recoveredUrl)}`;
          loc.replace(hasNativePortalBrowser() ? resolveUrl(queryPath) : `/api/v1${queryPath}`);
          return;
        }
        escapeBounceCountRef.current = 0;
        setErrorMsg("教务页面尝试跳出内嵌容器，已自动恢复原登录入口。");
        setCacheEpoch((v) => v + 1);
        return;
      }
      escapeBounceCountRef.current = 0;
      const doc = iframeRef.current?.contentDocument;
      if (doc?.title && doc.title.trim()) {
        setPageTitle(doc.title.trim());
      }
    } catch {
      // Cross-origin frame
    }
  }, [cacheEpoch, currentUrl, mediaToken, uaMode, useProxyMode]);

  useEffect(() => {
    if (!useProxyMode || !mediaToken || !currentUrl.startsWith("http")) return;
    const origOpen = window.open;
    window.open = ((rawUrl?: string | URL, target?: string, features?: string) => {
      const s = typeof rawUrl === "string" ? rawUrl.trim() : rawUrl instanceof URL ? rawUrl.href : "";
      const frameWin = iframeRef.current?.contentWindow;
      if (s && frameWin) {
        if (s.includes("/api/v1/import/portal-proxy")) {
          frameWin.location.replace(s);
          return frameWin;
        }
        try {
          const activeRemoteUrl =
            (frameWin as unknown as { __SCHOLARPULSE_TARGET_URL__?: string }).__SCHOLARPULSE_TARGET_URL__ ||
            currentUrl;
          const parsed = new URL(s, window.location.href);
          let resolvedTarget = s;
          if (parsed.origin === window.location.origin) {
            let rel = `${parsed.pathname}${parsed.search}${parsed.hash}`;
            if (parsed.pathname.startsWith("/api/v1/import/")) {
              rel = `${parsed.pathname.slice("/api/v1/import/".length)}${parsed.search}${parsed.hash}`;
            } else if (parsed.pathname.startsWith("/api/v1/")) {
              rel = `../${parsed.pathname.slice("/api/v1/".length)}${parsed.search}${parsed.hash}`;
            } else if (parsed.pathname.startsWith("/api/")) {
              rel = `../../${parsed.pathname.slice("/api/".length)}${parsed.search}${parsed.hash}`;
            }
            resolvedTarget = new URL(rel, activeRemoteUrl).href;
          } else {
            resolvedTarget = parsed.href;
          }
          if (/^https?:/i.test(resolvedTarget)) {
            const mt = `&mediaToken=${encodeURIComponent(mediaToken)}`;
            const queryPath = `/import/portal-proxy?session=${encodeURIComponent(proxySessionRef.current)}&ua=${encodeURIComponent(uaMode)}&v=${cacheEpoch}${mt}&url=${encodeURIComponent(resolvedTarget)}`;
            frameWin.location.replace(
              hasNativePortalBrowser() ? resolveUrl(queryPath) : `/api/v1${queryPath}`,
            );
            return frameWin;
          }
        } catch {
          // Fall through to native window.open
        }
      }
      return origOpen.call(window, rawUrl, target, features);
    }) as typeof window.open;
    return () => {
      window.open = origOpen;
    };
  }, [cacheEpoch, currentUrl, mediaToken, uaMode, useProxyMode]);

  useEffect(() => {
    let active = true;
    getVaultEntry(originScope)
      .then((entry) => {
        if (!active) return;
        if (entry) {
          setVaultUser(entry.username);
          setVaultPass(entry.password);
          setVaultHasSaved(true);
        } else {
          setVaultUser("");
          setVaultPass("");
          setVaultHasSaved(false);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [originScope]);

  const handleSmartBack = useCallback(() => {
    const fallback = initialSemesterId
      ? `/timetable/systems?semesterId=${encodeURIComponent(initialSemesterId)}`
      : "/timetable/systems";
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }
    router.replace(fallback);
  }, [initialSemesterId, router]);

  useEffect(() => {
    const onRootBack = () => handleSmartBack();
    window.addEventListener("scholarpulse:root-back", onRootBack);
    return () => window.removeEventListener("scholarpulse:root-back", onRootBack);
  }, [handleSmartBack]);

  const handleNavigateUrl = () => {
    setErrorMsg(null);
    const check = validatePortalUrl(urlDraft);
    if (!check.valid) {
      setErrorMsg(check.reason || "请输入有效的 http:// 或 https:// 网址");
      return;
    }
    setCurrentUrl(check.normalized || urlDraft.trim());
    setSuggestedUrl(check.normalized || urlDraft.trim());
    setCacheEpoch((n) => n + 1);
    setToolsSheetOpen(false);
  };

  const toggleUaMode = () => {
    const next: UserAgentMode = uaMode === "desktop" ? "mobile" : "desktop";
    setUaMode(next);
    setCacheEpoch((n) => n + 1);
    setStatusNotice(`已切换为${next === "mobile" ? "手机版 (Mobile)" : "电脑版 (Desktop)"}视图。`);
  };

  const handleSaveAndFillCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      if (vaultUser.trim() || vaultPass) {
        await saveVaultEntry({
          scopeKey: originScope,
          label: pageTitle || originScope,
          username: vaultUser.trim(),
          password: vaultPass,
        });
        setVaultHasSaved(true);
      }
      let filledCount = 0;
      const doc = iframeRef.current?.contentDocument;
      if (doc) {
        filledCount = fillDocumentLoginInputs(doc, vaultUser.trim(), vaultPass);
      }
      setVaultOpen(false);
      setStatusNotice(
        filledCount > 0
          ? `已使用本机加密保险箱自动填入 ${filledCount} 个输入框。`
          : "已在本机加密保存账密（绝不上传云端）。",
      );
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    }
  };

  const handleDeleteVault = () => {
    deleteVaultEntry(originScope);
    setVaultUser("");
    setVaultPass("");
    setVaultHasSaved(false);
    setStatusNotice("已清除本机保存的站点账密。");
  };

  const handleRecognizeImport = async () => {
    setErrorMsg(null);
    setStatusNotice(null);
    setParsing(true);
    try {
      const domSnapshots: Array<{ frameUrl: string; frameId: string; html: string }> = [];
      const interceptedApiPayloads: Array<{ endpoint: string; responseJson: string }> = [];

      // Request DOM & XHR capture via proxy bridge postMessage as well as direct document traversal
      if (useProxyMode && iframeRef.current?.contentWindow) {
        try {
          proxiedBufferedRef.current = null;
          iframeRef.current.contentWindow.postMessage(
            { type: "SCHOLARPULSE_EXTRACT_DOM", requestId: Date.now() },
            expectedFrameOrigin || window.location.origin,
          );
          await new Promise((resolve) => setTimeout(resolve, 260));
        } catch {
          // ignore postMessage failures
        }
      }

      try {
        const doc = iframeRef.current?.contentDocument;
        const win = iframeRef.current?.contentWindow as unknown as {
          __SCHOLARPULSE_CAPTURED_PAYLOADS__?: Array<{ url?: string; text?: string }>;
        } | null;
        if (doc) {
          const iframePayload = collectWebViewPayloadFromDocument(doc, {
            systemType,
            adapterId,
            urlOverride: currentUrl || undefined,
          });
          domSnapshots.push(...(iframePayload.domSnapshots ?? []));
          interceptedApiPayloads.push(...(iframePayload.interceptedApiPayloads ?? []));
        }
        for (const p of win?.__SCHOLARPULSE_CAPTURED_PAYLOADS__ || []) {
          if (p?.text && p.text.trim()) {
            interceptedApiPayloads.push({ endpoint: p.url || "proxy-win-xhr", responseJson: p.text });
          }
        }
      } catch {
        // Cross-origin frame skipped
      }

      const bridged = proxiedBufferedRef.current;
      if (bridged) {
        if (bridged.html.trim() && !domSnapshots.some((d) => d.frameId === "proxy-root")) {
          domSnapshots.push({
            frameUrl: bridged.url || currentUrl || "about:blank",
            frameId: "proxy-root",
            html: sanitizeHtmlFragment(bridged.html),
          });
        }
        bridged.frames.forEach((fr, idx) => {
          if (fr.html && fr.html.trim()) {
            domSnapshots.push({
              frameUrl: fr.url || bridged.url || "about:blank",
              frameId: `proxy-frame-${idx}`,
              html: sanitizeHtmlFragment(fr.html),
            });
          }
          (fr.payloads || []).forEach((p) => {
            if (p.text && p.text.trim()) {
              interceptedApiPayloads.push({ endpoint: p.url || "proxy-frame-xhr", responseJson: p.text });
            }
          });
        });
        bridged.xhrPayloads.forEach((p) => {
          if (p.text && p.text.trim()) {
            interceptedApiPayloads.push({ endpoint: p.url || "proxy-xhr", responseJson: p.text });
          }
        });
      }

      if (rawHtmlInput.trim()) {
        domSnapshots.push({
          frameUrl: currentUrl || "about:blank",
          frameId: "manual-paste",
          html: sanitizeHtmlFragment(rawHtmlInput),
        });
      }
      if (xhrJsonInput.trim()) {
        interceptedApiPayloads.push({
          endpoint: "manual-xhr-json",
          responseJson: xhrJsonInput.trim(),
        });
      }

      if (domSnapshots.length === 0 && interceptedApiPayloads.length === 0 && hasNativePortalBrowser() && currentUrl) {
        setParsing(false);
        const launched = await launchNativePortalSession();
        if (launched) return;
        setParsing(true);
      }

      const res = await parseWebViewImport({
        url: currentUrl || "about:blank",
        title: pageTitle,
        systemType,
        adapterId: adapterId || null,
        clientParsedCourses: [],
        domSnapshots,
        interceptedApiPayloads,
      });

      if (res.status === "ok" && res.courses.length > 0) {
        setParsedCourses(res.courses);
        setParseWarnings(res.warnings);
        setParseStage(res.parseStage ?? null);
        setPreviewModalOpen(true);
      } else {
        setParseWarnings(res.warnings);
        setErrorMsg(
          res.warnings[0] ||
            "当前页面未提取到课表。如学校教务阻止跨域内嵌，可展开采集区粘贴网页源码或使用 Android 客户端导入。",
        );
        setCaptureDrawerOpen(true);
      }
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    } finally {
      setParsing(false);
    }
  };

  const handleConfirmImport = async () => {
    if (parsedCourses.length === 0) return;
    setImporting(true);
    setErrorMsg(null);
    try {
      let targetSemesterId = initialSemesterId;
      if (!targetSemesterId) {
        const all = await fetchSemesters();
        const cur = all.find((s) => s.isCurrent) || all[0];
        if (cur) {
          targetSemesterId = cur.id;
        } else {
          const now = new Date();
          const created = await createSemester({
            name: `${now.getFullYear()}-${now.getFullYear() + 1} 第${now.getMonth() >= 7 ? 1 : 2}学期`,
            totalWeeks: 20,
            isCurrent: true,
          });
          targetSemesterId = created.id;
        }
      }

      const result = await importSemesterCourses(targetSemesterId, {
        semesterId: targetSemesterId,
        source: "jw_import",
        importMode,
        courses: parsedCourses,
      });

      setPreviewModalOpen(false);
      router.push(
        `/timetable?semesterId=${encodeURIComponent(result.semesterId)}&imported=1&count=${result.importedCount}&replaced=${result.replacedCount}`,
      );
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    } finally {
      setImporting(false);
    }
  };

  const handleSubmitFeedback = async (applyNewUrlImmediately: boolean) => {
    setErrorMsg(null);
    const cleanSuggested = suggestedUrl.trim();
    if (cleanSuggested) {
      const check = validatePortalUrl(cleanSuggested);
      if (!check.valid) {
        setErrorMsg(check.reason || "新网址格式无效。");
        return;
      }
    }

    if (applyNewUrlImmediately && cleanSuggested) {
      setCurrentUrl(cleanSuggested);
      setUrlDraft(cleanSuggested);
      setCacheEpoch((n) => n + 1);
    }

    setFeedbackBusy(true);
    try {
      let sanitizedSnap: string | null = null;
      if (attachSanitizedHtml && rawHtmlInput.trim()) {
        sanitizedSnap = sanitizeHtmlFragment(rawHtmlInput);
      }

      await submitImportFeedback({
        schoolSystemId: systemId || null,
        currentUrl: currentUrl && currentUrl.startsWith("http") ? currentUrl : null,
        issueType,
        suggestedUrl: cleanSuggested || null,
        description: issueDesc.trim() || null,
        sanitizedHtml: sanitizedSnap,
      });

      setFeedbackOpen(false);
      setStatusNotice(applyNewUrlImmediately ? "已更新并加载新网址。" : "已记录网址反馈。");
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    } finally {
      setFeedbackBusy(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-4xl flex-col px-1.5 pb-20 pt-[env(safe-area-inset-top,0px)] sm:px-3">
      {/* Clean Single-Row Top Bar matching Screenshots 3 & 4 */}
      <header className="liquid-glass sticky top-1.5 z-30 mx-0.5 mt-1.5 flex h-12 items-center justify-between rounded-[22px] px-2 sm:px-3">
        <button
          type="button"
          onClick={handleSmartBack}
          className="pressable inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-primary"
          aria-label="返回"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          <span>返回</span>
        </button>

        <h1 className="min-w-0 flex-1 truncate px-2 text-center text-[15px] font-semibold text-fg" data-testid="import-browser-title">
          {pageTitle}
        </h1>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setFeedbackOpen(true)}
            className="rounded-lg px-2 py-1 text-[13px] font-medium text-[#4B7BFF] hover:bg-blue-50"
            data-testid="wrong-url-btn"
          >
            网址有误?
          </button>
          <button
            type="button"
            onClick={() => setToolsSheetOpen((v) => !v)}
            className="liquid-glass-btn pressable flex h-8 w-8 items-center justify-center rounded-full text-fg-muted hover:text-fg"
            aria-label="更多浏览器选项"
            data-testid="toggle-capture-panel-btn"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Expandable Browser Options Strip (keeps main top bar ultra-clean) */}
      {toolsSheetOpen ? (
        <div className="liquid-glass-sheet mx-0.5 mt-2 rounded-[22px] px-3 py-2.5">
          <div className="flex items-center gap-2">
            <input
              type="url"
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder="https://jw.example.edu/"
              className="input-base flex-1 !py-1.5 font-mono text-[12px]"
            />
            <button type="button" onClick={handleNavigateUrl} className="btn-secondary !px-3 !py-1.5 !text-[12px]">
              访问
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleUaMode}
              data-testid="ua-toggle-btn"
              className="liquid-glass-btn pressable inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11.5px] font-medium text-fg"
            >
              {uaMode === "mobile" ? <Smartphone className="h-3.5 w-3.5 text-[#4B7BFF]" /> : <Monitor className="h-3.5 w-3.5 text-[#4B7BFF]" />}
              {uaMode === "mobile" ? "手机视图" : "电脑视图"}
            </button>
            <button
              type="button"
              onClick={() => {
                setUseProxyMode((prev) => !prev);
                setCacheEpoch((n) => n + 1);
              }}
              className="liquid-glass-btn pressable inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11.5px] font-medium text-fg"
            >
              {useProxyMode ? "兼容模式" : "直连模式"}
            </button>
            <button
              type="button"
              onClick={() => setCacheEpoch((n) => n + 1)}
              className="liquid-glass-btn pressable inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11.5px] text-fg"
            >
              <RefreshCw className="h-3.5 w-3.5" /> 刷新重载
            </button>
            <button
              type="button"
              onClick={() => setCaptureDrawerOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11.5px] font-medium text-[#4B7BFF] dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300"
            >
              <Code2 className="h-3.5 w-3.5" /> {captureDrawerOpen ? "收起手动导入区" : "手动导入与诊断"}
            </button>
            {currentUrl && currentUrl.startsWith("http") ? (
              <a
                href={currentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="liquid-glass-btn pressable inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11.5px] text-fg"
              >
                <ExternalLink className="h-3.5 w-3.5" /> 外部打开
              </a>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Main WebView Container */}
      <main className="flex flex-1 flex-col pb-20">
        {/* 教务本地零存密透明说明条 */}
        <div
          data-testid="portal-privacy-notice"
          className="mx-3 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200/80 bg-emerald-50/85 px-3 py-2 text-[11.5px] text-emerald-900"
        >
          <span className="inline-flex items-center gap-1.5 leading-snug">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>
              <strong>本地零存密承诺：</strong>教务密码绝不上传云端服务器，仅在当前设备完成登录并解析课表课程字段（不采集学籍/成绩）。
            </span>
          </span>
          <button
            type="button"
            onClick={() => setVaultOpen(true)}
            className="shrink-0 rounded-full bg-white/85 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-white"
          >
            本机填充保险库
          </button>
        </div>

        {statusNotice ? (
          <div className="mx-3 mt-2 flex items-center justify-between rounded-xl bg-emerald-50 px-3 py-1.5 text-[12px] text-emerald-800">
            <span>{statusNotice}</span>
            <button type="button" onClick={() => setStatusNotice(null)} className="text-emerald-700">收起</button>
          </div>
        ) : null}
        {errorMsg ? (
          <div className="mx-3 mt-2 flex items-center justify-between rounded-xl bg-rose-50 px-3 py-1.5 text-[12px] text-rose-700">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => setErrorMsg(null)} className="text-rose-700">关闭</button>
          </div>
        ) : null}

        <div className="liquid-glass-card relative mx-0.5 mt-2 flex-1 overflow-hidden !rounded-[24px]">
          {resolvedFrameSrc ? (
            <div className="relative h-[calc(100vh-8rem)] min-h-[460px] w-full overflow-auto bg-white">
              {frameLoading ? (
                <div className="pointer-events-none absolute inset-x-2.5 top-2 z-10 flex items-center justify-between rounded-2xl liquid-glass-banner px-3 py-1.5 text-[11.5px] text-[#4B7BFF]">
                  <span>正在加载教务页面{useProxyMode ? "（已开启兼容防拦截代理）" : ""}…</span>
                  {frameSlowNotice ? (
                    <a
                      href={currentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="liquid-glass-btn pressable pointer-events-auto rounded-xl px-2.5 py-0.5 font-medium text-[#4B7BFF]"
                    >
                      新窗口打开
                    </a>
                  ) : null}
                </div>
              ) : null}
              <div
                style={{
                  transform: `scale(${zoomScale})`,
                  transformOrigin: "top left",
                  width: `${100 / zoomScale}%`,
                  height: `${100 / zoomScale}%`,
                }}
              >
                <iframe
                  key={`${resolvedFrameSrc}-${cacheEpoch}-${uaMode}`}
                  ref={iframeRef}
                  src={resolvedFrameSrc}
                  title={pageTitle}
                  onLoad={syncIframeTitle}
                  className="h-full min-h-[460px] w-full border-0"
                  sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-modals"
                />
              </div>
            </div>
          ) : (
            <div className="flex h-72 flex-col items-center justify-center gap-2 px-6 text-center text-[13px] text-fg-muted">
              <p>点击右上角「⋯」可填写教务网址、切换浏览视图或粘贴课表页面内容。</p>
            </div>
          )}

          {captureDrawerOpen ? (
            <section className="liquid-glass-sheet mx-0.5 mt-2 rounded-[24px] p-4" data-testid="manual-collector-panel">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[13.5px] font-bold text-fg">手动粘贴课表内容（自动隐私脱敏）</h2>
                <button
                  type="button"
                  onClick={() => setCaptureDrawerOpen(false)}
                  className="text-[11.5px] text-fg-muted hover:text-fg"
                >
                  收起
                </button>
              </div>
              <p className="mt-1 text-[11.5px] text-fg-muted">
                如果学校教务禁止内嵌访问，可在电脑或外部浏览器打开课表页，复制网页源代码后粘贴到下方再点「识别导课」。
              </p>
              <textarea
                rows={4}
                value={rawHtmlInput}
                onChange={(e) => setRawHtmlInput(e.target.value)}
                placeholder="在此粘贴教务课表页面的网页内容或表格源码…"
                className="input-base mt-2.5 w-full font-mono text-[12px]"
                data-testid="collector-html-input"
              />
              <details className="mt-2.5 rounded-xl border border-stroke/60 bg-surface-muted/40 px-3 py-2">
                <summary className="cursor-pointer text-[11.5px] font-medium text-fg-muted">
                  高级采集诊断（可选粘贴教务接口数据）
                </summary>
                <textarea
                  rows={3}
                  value={xhrJsonInput}
                  onChange={(e) => setXhrJsonInput(e.target.value)}
                  placeholder="高级用户可选粘贴课表接口返回的 JSON 数据…"
                  className="input-base mt-2 w-full font-mono text-[12px]"
                  data-testid="collector-xhr-input"
                />
              </details>
            </section>
          ) : null}
        </div>
      </main>

      {/* Bottom 5-Key Dock with Centered Floating Blue Circle matching Screenshots 3 & 4 */}
      <footer className="liquid-glass-pill fixed inset-x-3 bottom-2.5 z-30 mx-auto max-w-2xl rounded-[28px] pt-1.5 pb-2">
        <div className="mx-auto grid max-w-md grid-cols-5 items-end px-1 text-center">
          <button
            type="button"
            onClick={() => setZoomScale((s) => Math.max(0.4, Number((s - 0.15).toFixed(2))))}
            disabled={zoomScale <= 0.4}
            className="flex flex-col items-center justify-center py-1 text-[10.5px] text-fg-muted hover:text-fg disabled:opacity-40"
          >
            <ZoomOut className="h-5 w-5 stroke-[1.6]" />
            <span className="mt-1">页面缩小</span>
          </button>

          <button
            type="button"
            onClick={() => setZoomScale((s) => Math.min(2.0, Number((s + 0.15).toFixed(2))))}
            disabled={zoomScale >= 2.0}
            className="flex flex-col items-center justify-center py-1 text-[10.5px] text-fg-muted hover:text-fg disabled:opacity-40"
          >
            <ZoomIn className="h-5 w-5 stroke-[1.6]" />
            <span className="mt-1">页面放大</span>
          </button>

          {/* Centered Floating Blue Circle CTA */}
          <button
            type="button"
            disabled={parsing}
            onClick={() => void handleRecognizeImport()}
            className="relative -top-2 flex flex-col items-center justify-center"
            data-testid="recognize-import-btn"
          >
            <span className="liquid-glass-primary pressable flex h-12 w-12 items-center justify-center rounded-full">
              <LayoutGrid className="h-5 w-5" />
            </span>
            <span className="mt-1 text-[10.5px] font-medium text-fg-muted">
              {parsing ? "识别中..." : "识别导课"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setVaultOpen(true)}
            className="flex flex-col items-center justify-center py-1 text-[10.5px] text-fg-muted hover:text-fg"
            data-testid="quick-fill-btn"
          >
            <KeyRound className="h-5 w-5 stroke-[1.6]" />
            <span className="mt-1">快速填充账密</span>
          </button>

          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            className="flex flex-col items-center justify-center py-1 text-[10.5px] text-fg-muted hover:text-fg"
            data-testid="help-tutorial-btn"
          >
            <HelpCircle className="h-5 w-5 stroke-[1.6]" />
            <span className="mt-1">帮助教程</span>
          </button>
        </div>
      </footer>

      {/* Modal 1: Wrong URL / Feedback Modal */}
      {feedbackOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 backdrop-blur-[8px] px-4" role="dialog" aria-modal="true" aria-label="网址有误反馈">
          <div className="w-full max-w-md rounded-[28px] liquid-glass-sheet p-5">
            <div className="flex items-center justify-between border-b border-white/35 dark:border-white/10 pb-3">
              <h3 className="text-[16px] font-bold text-fg">网址有误 / 教务反馈</h3>
              <button type="button" onClick={() => setFeedbackOpen(false)} className="rounded-lg p-1 text-slate-400">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 space-y-3">
              <select value={issueType} onChange={(e) => setIssueType(e.target.value as ImportIssueType)} className="input-base">
                <option value="wrong_url">学校入口网址有误或已变更</option>
                <option value="blank_page">网页加载空白 / 提示不兼容</option>
                <option value="parse_failed">已进入课表页但识别失败</option>
              </select>
              <input
                type="url"
                value={suggestedUrl}
                onChange={(e) => setSuggestedUrl(e.target.value)}
                placeholder="输入正确网址（可立即切换加载）"
                className="input-base"
              />
              <textarea
                rows={2}
                value={issueDesc}
                onChange={(e) => setIssueDesc(e.target.value)}
                placeholder="补充说明（选填）"
                className="input-base w-full"
              />
              <label className="flex items-start gap-2 rounded-xl bg-surface-muted/70 p-2.5 text-[12px] text-fg-muted">
                <input
                  type="checkbox"
                  checked={attachSanitizedHtml}
                  onChange={(e) => setAttachSanitizedHtml(e.target.checked)}
                  className="mt-0.5"
                />
                <span>允许附带自动脱敏后的页面结构（已自动剔除账号密码与登录凭据）</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" disabled={feedbackBusy} onClick={() => void handleSubmitFeedback(false)} className="btn-secondary !text-[12px]">
                  仅提交
                </button>
                <button type="button" disabled={feedbackBusy || !suggestedUrl.trim()} onClick={() => void handleSubmitFeedback(true)} className="rounded-xl liquid-glass-primary pressable px-4 py-2 text-[12px] font-semibold text-white">
                  保存并立即加载新网址
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Modal 2: Device-Local Encrypted Credential Vault */}
      {vaultOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 backdrop-blur-[8px] px-4" role="dialog" aria-modal="true" aria-label="本机快速填充账密保险箱">
          <form onSubmit={handleSaveAndFillCredentials} className="w-full max-w-md rounded-[28px] liquid-glass-sheet p-5">
            <div className="flex items-center justify-between border-b border-white/35 dark:border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-600" />
                <h3 className="text-[16px] font-bold text-fg">快速填充账密</h3>
              </div>
              <button type="button" onClick={() => setVaultOpen(false)} className="rounded-lg p-1 text-slate-400">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 rounded-xl bg-emerald-50 p-3 text-[12px] text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200">
              本机加密保存，账密仅在你主动点击时填入当前登录表单，绝不上传至任何服务器。
            </div>
            <div className="mt-3 space-y-3">
              <input type="text" value={vaultUser} onChange={(e) => setVaultUser(e.target.value)} placeholder="学号 / 教务账号" className="input-base" />
              <input type="password" value={vaultPass} onChange={(e) => setVaultPass(e.target.value)} placeholder="教务密码（仅本机存储）" className="input-base" />
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-white/35 dark:border-white/10 pt-3">
              {vaultHasSaved ? (
                <button type="button" onClick={handleDeleteVault} className="inline-flex items-center gap-1 text-[12px] text-rose-600">
                  <Trash2 className="h-3.5 w-3.5" /> 清除本机凭据
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button type="button" onClick={() => setVaultOpen(false)} className="btn-secondary !text-[12px]">取消</button>
                <button type="submit" className="rounded-xl liquid-glass-primary pressable px-4 py-2 text-[12px] font-semibold text-white">保存并填入</button>
              </div>
            </div>
          </form>
        </div>
      ) : null}

      {/* Modal 3: Help Tutorial */}
      {helpOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 backdrop-blur-[8px] px-4" role="dialog" aria-modal="true" aria-label="导课帮助教程">
          <div className="w-full max-w-md rounded-[28px] liquid-glass-sheet p-5">
            <div className="flex items-center justify-between border-b border-white/35 dark:border-white/10 pb-3">
              <h3 className="text-[16px] font-bold text-fg">导课帮助教程</h3>
              <button type="button" onClick={() => setHelpOpen(false)} className="rounded-lg p-1 text-slate-400">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 space-y-2.5">
              {TIMETABLE_IMPORT_HELP_STEPS.map((item) => (
                <div key={item.step} className="liquid-glass-card flex gap-3 !rounded-2xl p-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#4B7BFF] text-[12px] font-bold text-white">
                    {item.step}
                  </span>
                  <div>
                    <p className="text-[13px] font-bold text-fg">{item.title}</p>
                    <p className="mt-0.5 text-[12px] text-slate-600">{item.description}</p>
                  </div>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setHelpOpen(false)} className="mt-4 w-full rounded-xl liquid-glass-primary pressable py-2.5 text-[13px] font-semibold text-white">
              知道了
            </button>
          </div>
        </div>
      ) : null}

      {/* Modal 4: Parsed Courses Review */}
      {previewModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/35 backdrop-blur-[8px] sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="解析结果确认导入">
          <div className="liquid-glass-sheet flex max-h-[88vh] w-full max-w-lg flex-col rounded-t-[28px] sm:rounded-[28px]">
            <div className="flex items-center justify-between border-b border-white/35 dark:border-white/10 px-5 py-4">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                <div>
                  <h3 className="text-[16px] font-bold text-fg">识别到 {parsedCourses.length} 节课程</h3>
                  <p className="text-[11px] text-fg-muted">
                    {parseStage ? "已完成智能课表识别，请确认后写入课表" : "请核对以下课程信息"}
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setPreviewModalOpen(false)} className="rounded-lg p-1 text-slate-400">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {parseWarnings.length > 0 ? (
                <div className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-[12px] text-amber-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{parseWarnings[0]}</span>
                </div>
              ) : null}
              <select value={importMode} onChange={(e) => setImportMode(e.target.value as ImportMode)} className="input-base">
                <option value="replace_jw_only">仅替换旧教务课（完整保留手动添课与蹭课）</option>
                <option value="merge">智能去重并合并到当前课表</option>
                <option value="overwrite_all">清空该学期全部排课后写入</option>
              </select>
              <div className="space-y-2">
                {parsedCourses.map((c, idx) => (
                  <div key={`${c.courseHash || c.name}-${idx}`} className="liquid-glass-card !rounded-2xl p-3 text-[12px]">
                    <p className="font-bold text-fg">{c.name}</p>
                    <p className="mt-0.5 text-slate-600">
                      周{["一", "二", "三", "四", "五", "六", "日"][c.dayOfWeek - 1]} · 第{c.startSection}-{c.endSection}节 · {c.rawWeekText || `${c.weeks.join(",")}周`}
                    </p>
                  </div>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-white/35 dark:border-white/10 px-5 py-3.5">
              <button type="button" onClick={() => setPreviewModalOpen(false)} className="btn-secondary !text-[13px]">返回</button>
              <button type="button" disabled={importing} onClick={() => void handleConfirmImport()} data-testid="confirm-import-courses-btn" className="rounded-xl liquid-glass-primary pressable px-5 py-2 text-[13px] font-semibold text-white">
                {importing ? "写入中..." : "确认导入课表"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 页面组件：渲染webview导入视图并管理页面交互状态。 */
export default function WebViewImportPage() {
  return (
    <Suspense fallback={<div className="p-6 text-center text-[13px] text-slate-500">正在打开导课浏览器...</div>}>
      <ImportBrowserInner />
    </Suspense>
  );
}
