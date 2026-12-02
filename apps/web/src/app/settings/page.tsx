"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  BadgeCheck,
  BellRing,
  BrainCircuit,
  ChevronRight,
  Coins,
  Compass,
  Download,
  HardDrive,
  Info,
  Loader2,
  Mail,
  Moon,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Trash2,
  User,
  UserX,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { ThemeToggle } from "@/components/theme-toggle";
import { Dialog } from "@/components/ui/dialog";
import { ServerConnectionSettings } from "@/components/server-connection-settings";
import {
  ApiError,
  cleanCompiledAudio,
  deleteCurrentAccount,
  downloadPersonalDataExport,
  errorMessage,
  fetchPrivacySettings,
  fetchUsageStats,
  typedCall,
  updatePrivacySettings,
  type PrivacySettingsOut,
} from "@/lib/api";
import type { UsageStatsOut } from "@/lib/types";
import {
  clearAccountStorage,
  getAuthSession,
  isValidAuthSession,
  removeAuthSession,
  saveAuthSession,
  updateAuthAccount,
  type Account,
  type LoginSession,
} from "@/lib/auth-session";
import {
  checkPhonePermissions,
  isNative,
  openPhonePermissionSettings,
  requestSinglePhonePermission,
  type PhonePermissionItem,
  type PhonePermissionStatus,
} from "@/lib/device";
import { deleteAccountDb } from "@/lib/db";
import { writeOnboardingTourSeen } from "@/lib/onboarding-state";
import {
  APP_WEB_VERSION,
  dispatchManualUpdateCheck,
  getInstalledAppVersionInfo,
} from "@/lib/ota-updater";
import { getApiBase } from "@/lib/server-connection";

interface SendCodeResponse {
  sent: boolean;
  email: string;
  purpose: string;
  delivery: "smtp" | "dev_preview";
  expiresInSec: number;
  cooldownSec: number;
  debugCode?: string | null;
}

const PERM_STATUS_LABELS: Record<PhonePermissionStatus, { text: string; cls: string }> = {
  granted: { text: "已开启", cls: "bg-success/12 text-success" },
  limited: { text: "按需使用", cls: "bg-sky-500/12 text-sky-700 dark:text-sky-300" },
  prompt: { text: "待授权", cls: "bg-amber-500/12 text-amber-700 dark:text-amber-300" },
  denied: { text: "已拒绝", cls: "bg-danger/12 text-danger" },
  unsupported: { text: "受限/不支持", cls: "bg-surface-muted text-fg-subtle" },
};

/** 页面组件：渲染设置视图并管理页面交互状态。 */
export default function SettingsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [user, setUser] = useState<Account | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authStatusMsg, setAuthStatusMsg] = useState<string | null>(null);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authTab, setAuthTab] = useState<"login" | "register" | "reset">("login");
  const [loginMethod, setLoginMethod] = useState<"password" | "code">("password");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authCode, setAuthCode] = useState("");
  const [regNickname, setRegNickname] = useState("");
  const [regSchool, setRegSchool] = useState("");
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeCooldown, setCodeCooldown] = useState(0);
  const [previewCodeHint, setPreviewCodeHint] = useState<string | null>(null);

  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profNickname, setProfNickname] = useState("");
  const [profEmail, setProfEmail] = useState("");
  const [profSchool, setProfSchool] = useState("");
  const [profMajor, setProfMajor] = useState("");
  const [profGrade, setProfGrade] = useState("");
  const [profStudentNo, setProfStudentNo] = useState("");
  const [profBio, setProfBio] = useState("");

  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const [purgeLocal, setPurgeLocal] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [permModalOpen, setPermModalOpen] = useState(false);
  const [permBusyKey, setPermBusyKey] = useState<PhonePermissionItem["key"] | null>(null);
  const [permItems, setPermItems] = useState<PhonePermissionItem[]>([]);
  const [permMessage, setPermMessage] = useState<string | null>(null);

  const [privacy, setPrivacy] = useState<PrivacySettingsOut | null>(null);
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [privacyBusy, setPrivacyBusy] = useState<null | "toggle" | "clean" | "export" | "delete">(null);
  const [deleteAccountModalOpen, setDeleteAccountModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null);
  const [monthUsage, setMonthUsage] = useState<UsageStatsOut | null>(null);
  const [appVersionLabel, setAppVersionLabel] = useState<string>(APP_WEB_VERSION);
  const [updateCheckBusy, setUpdateCheckBusy] = useState(false);
  const [nativePlatform, setNativePlatform] = useState(false);

  useEffect(() => {
    setNativePlatform(isNative());
    void getInstalledAppVersionInfo()
      .then((info) => setAppVersionLabel(info.currentVersion))
      .catch(() => null);
    const onCheckResult = (event: Event) => {
      setUpdateCheckBusy(false);
      const detail = (event as CustomEvent<{ status?: string; version?: string; message?: string }>).detail;
      if (detail?.status === "latest") {
        setNotice(`当前已是最新版本 v${detail.version || appVersionLabel}`);
      } else if (detail?.status === "error") {
        setNotice(detail.message || "检查更新失败，请检查网络连接或服务器地址。");
      }
    };
    window.addEventListener("sp:check-app-update-result", onCheckResult);
    return () => window.removeEventListener("sp:check-app-update-result", onCheckResult);
  }, [appVersionLabel]);

  const loadPrivacy = async () => {
    try {
      const data = await fetchPrivacySettings();
      setPrivacy(data);
    } catch {
      /* ignore when unconfigured or offline */
    }
  };

  useEffect(() => {
    void loadPrivacy();
    fetchUsageStats({ period: "month" })
      .then(setMonthUsage)
      .catch(() => null);
  }, [user?.id]);

  const formatBytes = (bytes: number): string => {
    if (!bytes || bytes <= 0) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  /** 切换“笔记整理后自动清理原始录音”隐私开关并同步服务端。 */
  async function handleToggleAutoCleanAudio() {
    if (privacyBusy) return;
    const nextValue = !(privacy?.autoCleanAudioAfterCompile ?? false);
    setPrivacyBusy("toggle");
    try {
      const updated = await updatePrivacySettings({ autoCleanAudioAfterCompile: nextValue });
      setPrivacy(updated);
      setNotice(
        nextValue
          ? "已开启：课堂编译生成笔记后，将自动清理原始大音频文件（保留转写文本与笔记）。"
          : "已关闭编译后自动清理音频。",
      );
    } catch (error) {
      setNotice(errorMessage(error).message);
    } finally {
      setPrivacyBusy(null);
    }
  }

  /** 清理已完成整理课堂的冗余原始录音文件以释放存储空间。 */
  async function handleCleanCompiledAudio() {
    if (privacyBusy) return;
    setPrivacyBusy("clean");
    try {
      const res = await cleanCompiledAudio();
      setPrivacy(res);
      setNotice(
        res.cleanedFiles > 0
          ? `已清理 ${res.cleanedFiles} 个已编译音频文件，释放 ${formatBytes(res.bytesFreed)}（逐字稿与笔记完整保留）。`
          : "当前没有可清理的已编译原始大音频。",
      );
    } catch (error) {
      setNotice(errorMessage(error).message);
    } finally {
      setPrivacyBusy(null);
    }
  }

  /** 打包并下载当前账号的全部个人学习数据归档文件。 */
  async function handleExportAllPersonalData() {
    if (privacyBusy) return;
    setPrivacyBusy("export");
    try {
      const blob = await downloadPersonalDataExport();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `scholarpulse-personal-export-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      setNotice("已打包导出全部个人数据（ZIP 含课程、笔记、闪卡、词库、专题、会议与课表）。");
    } catch (error) {
      setNotice(errorMessage(error).message);
    } finally {
      setPrivacyBusy(null);
    }
  }

  /** 校验注销确认信息并永久删除当前用户账号与本地登录态。 */
  async function handleDeleteAccount() {
    if (privacyBusy || deleteConfirmText.trim() !== "注销") return;
    setPrivacyBusy("delete");
    setDeleteAccountError(null);
    try {
      await deleteCurrentAccount();
      await deleteAccountDb().catch(() => null);
      clearAccountStorage(localStorage);
      clearAccountStorage(sessionStorage);
      removeAuthSession();
      queryClient.clear();
      setUser(null);
      setPrivacy(null);
      setDeleteAccountModalOpen(false);
      setDeleteConfirmText("");
      setNotice("账号已注销，云端账号目录及本机缓存已彻底清理。");
    } catch (error) {
      setDeleteAccountError(errorMessage(error).message);
    } finally {
      setPrivacyBusy(null);
    }
  }

  useEffect(() => {
    const session = getAuthSession();
    if (!session) return;
    setUser(session.account);
    typedCall<Account>("/auth/me")
      .then((fresh) => {
        if (fresh && typeof fresh === "object" && typeof fresh.id === "string" && fresh.id) {
          setUser(fresh);
          updateAuthAccount(fresh);
        }
      })
      .catch((error) => {
        if (error instanceof ApiError && error.status === 401) {
          removeAuthSession();
          setUser(null);
          setNotice("登录已过期，请使用邮箱重新登录。");
        } else {
          setNotice(errorMessage(error).message);
        }
      });
  }, []);

  useEffect(() => {
    if (codeCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCodeCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [codeCooldown]);

  /** 按指定模式（登录/注册/找回密码）打开账号认证弹窗。 */
  function openAuthDialog(mode: "login" | "register" = "login") {
    setAuthTab(mode);
    setLoginMethod("password");
    setAuthError(null);
    setAuthStatusMsg(null);
    setPreviewCodeHint(null);
    setAuthPassword("");
    setAuthCode("");
    setAuthModalOpen(true);
  }

  /** 打开个人资料编辑弹窗并回填昵称、学校与专业信息。 */
  function openProfileEditor() {
    if (!user) return;
    setProfNickname(user.nickname || "");
    setProfEmail(user.email || (user.username.includes("@") ? user.username : ""));
    setProfSchool(user.school || "");
    setProfMajor(user.major || "");
    setProfGrade(user.grade || "");
    setProfStudentNo(user.studentNo || "");
    setProfBio(user.bio || "");
    setProfileError(null);
    setProfileModalOpen(true);
  }

  /** 向目标邮箱请求发送验证码并启动冷却倒计时。 */
  async function handleSendCode() {
    if (codeBusy || codeCooldown > 0) return;
    if (isNative() && !getApiBase()) {
      setAuthError("手机端尚未配置后端服务器地址，请先关闭弹窗，在下方「后端连接」中填写地址并保存。");
      return;
    }
    const email = authEmail.trim();
    if (!email || !email.includes("@")) {
      setAuthError("请先输入有效的邮箱地址。");
      return;
    }
    const purpose =
      authTab === "register" ? "register" : authTab === "reset" ? "reset_password" : "login";
    setCodeBusy(true);
    setAuthError(null);
    setAuthStatusMsg(null);
    setPreviewCodeHint(null);
    try {
      const res = await typedCall<SendCodeResponse>("/auth/send-code", {
        method: "POST",
        body: JSON.stringify({ email, purpose }),
      });
      if (!res || typeof res !== "object" || typeof res.sent !== "boolean") {
        throw new Error("服务端返回异常，请核对「后端连接」地址后重试。");
      }
      setCodeCooldown(res.cooldownSec || 60);
      if (res.delivery === "dev_preview" && res.debugCode) {
        setPreviewCodeHint(res.debugCode);
        setAuthStatusMsg("当前为本地预览模式（部署云服务器配置 SMTP 后将真实发送至邮箱）。");
      } else {
        setAuthStatusMsg("验证码已发送至你的邮箱，10 分钟内有效，请注意查收。");
      }
    } catch (error) {
      setAuthError(errorMessage(error).message);
    } finally {
      setCodeBusy(false);
    }
  }

  /** 提交登录、注册、验证码登录或重置密码表单并更新认证会话。 */
  async function handleAuthSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (authBusy) return;
    if (isNative() && !getApiBase()) {
      setAuthError("手机端尚未配置后端服务器地址，请先关闭弹窗，在下方「后端连接」中填写地址并保存。");
      return;
    }
    const email = authEmail.trim();
    if (!email) {
      setAuthError("请输入邮箱地址。");
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    setAuthStatusMsg(null);
    try {
      if (authTab === "reset") {
        const resetRes = await typedCall<{ reset: boolean }>("/auth/reset-password", {
          method: "POST",
          body: JSON.stringify({
            email,
            code: authCode.trim(),
            newPassword: authPassword,
          }),
        });
        if (!resetRes || typeof resetRes !== "object" || !resetRes.reset) {
          throw new Error("密码重置响应异常，请核对后端地址后重试。");
        }
        setAuthTab("login");
        setLoginMethod("password");
        setAuthCode("");
        setAuthPassword("");
        setPreviewCodeHint(null);
        setAuthStatusMsg("密码已重置，请使用新密码登录。");
        return;
      }

      let session: LoginSession;
      if (authTab === "login") {
        if (loginMethod === "code") {
          session = await typedCall<LoginSession>("/auth/login-code", {
            method: "POST",
            body: JSON.stringify({ email, code: authCode.trim() }),
          });
        } else {
          session = await typedCall<LoginSession>("/auth/login", {
            method: "POST",
            body: JSON.stringify({ email, password: authPassword }),
          });
        }
      } else {
        session = await typedCall<LoginSession>("/auth/register", {
          method: "POST",
          body: JSON.stringify({
            email,
            password: authPassword,
            ...(authCode.trim() ? { code: authCode.trim() } : {}),
            ...(regNickname.trim() ? { nickname: regNickname.trim() } : {}),
            ...(regSchool.trim() ? { school: regSchool.trim() } : {}),
          }),
        });
      }

      if (!isValidAuthSession(session)) {
        throw new Error("登录响应格式异常，请核对「后端连接」中的服务器地址是否正确。");
      }

      saveAuthSession(session);
      setUser(session.account);
      queryClient.clear();
      setAuthPassword("");
      setAuthCode("");
      setPreviewCodeHint(null);
      setAuthModalOpen(false);
      setNotice(authTab === "register" ? "邮箱注册成功，已自动登录。" : "已登录账号。");
    } catch (error) {
      setAuthError(errorMessage(error).message);
    } finally {
      setAuthBusy(false);
    }
  }

  /** 保存修改后的用户个人资料并同步刷新本地账号缓存。 */
  async function handleSaveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (profileBusy) return;
    setProfileBusy(true);
    setProfileError(null);
    try {
      const updated = await typedCall<Account>("/auth/profile", {
        method: "PUT",
        body: JSON.stringify({
          nickname: profNickname.trim(),
          ...(profEmail.trim() ? { email: profEmail.trim() } : {}),
          school: profSchool.trim(),
          major: profMajor.trim(),
          grade: profGrade.trim(),
          studentNo: profStudentNo.trim(),
          bio: profBio.trim(),
        }),
      });
      setUser(updated);
      updateAuthAccount(updated);
      setProfileModalOpen(false);
      setNotice("个人资料已保存到后台。");
    } catch (error) {
      setProfileError(errorMessage(error).message);
    } finally {
      setProfileBusy(false);
    }
  }

  /** 注销当前服务端会话令牌并清理本机缓存的登录状态。 */
  async function handleLogout() {
    if (authBusy) return;
    setAuthBusy(true);
    setLogoutError(null);
    try {
      // Finish the server request before applying the user's local deletion choice.
      try {
        await typedCall<void>("/auth/logout", { method: "POST" });
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error;
      }
      if (purgeLocal) {
        await deleteAccountDb();
        clearAccountStorage(localStorage);
        clearAccountStorage(sessionStorage);
      }
      removeAuthSession();
      queryClient.clear();
      setUser(null);
      setLogoutModalOpen(false);
      setNotice("已退出登录。");
    } catch (error) {
      setLogoutError(errorMessage(error).message);
    } finally {
      setAuthBusy(false);
    }
  }

  /** 打开移动端系统权限检测弹窗并实时刷新各项权限状态。 */
  async function openPermModal() {
    setPermModalOpen(true);
    setPermMessage(null);
    setPermItems(await checkPhonePermissions());
  }

  /** 按用户点击触发单项系统权限（麦克风/相机/相册/通知）授权申请。 */
  async function handleRequestSinglePermission(key: PhonePermissionItem["key"]) {
    if (permBusyKey) return;
    setPermBusyKey(key);
    setPermMessage(null);
    try {
      const res = await requestSinglePhonePermission(key);
      setPermItems(res.items);
      setPermMessage(res.message);
    } finally {
      setPermBusyKey(null);
    }
  }

  const displayName = user
    ? user.nickname?.trim() || user.email || user.username
    : "登录邮箱账号";
  const displayEmail = user ? user.email || user.username : "";
  const nativeUnconfiguredApi = isNative() && !getApiBase();

  return (
    <AppShell active="settings" title="我的">
      <div className="page-focus space-y-4 py-2 pb-6 lg:py-3">
        {notice && (
          <p role="status" className="rounded-xl bg-primary/8 px-3.5 py-2 text-[13px] text-primary">
            {notice}
          </p>
        )}

        <section className="card space-y-3 p-5" data-testid="settings-account-card">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-lg font-semibold text-primary">
                {user ? displayName.slice(0, 1).toUpperCase() : <User className="h-6 w-6" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-[16px] font-semibold" data-testid="account-display-name">
                    {displayName}
                  </h2>
                  {user?.emailVerified ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-success/12 px-2 py-0.5 text-[10.5px] font-medium text-success">
                      <BadgeCheck className="h-3 w-3" />
                      邮箱已验证
                    </span>
                  ) : null}
                </div>
                {user ? (
                  <p className="mt-0.5 flex min-w-0 items-center gap-1 text-[12px] text-fg-muted" data-testid="account-email-text">
                    <Mail className="h-3 w-3 shrink-0" />
                    <span className="min-w-0 truncate">{displayEmail}</span>
                  </p>
                ) : (
                  <p className="mt-1 text-[12px] text-fg-muted">
                    登录后多端同步课表、笔记与档案
                  </p>
                )}
              </div>
            </div>
            {user ? (
              <button
                type="button"
                data-testid="settings-edit-profile-btn"
                onClick={openProfileEditor}
                className="liquid-glass-btn pressable inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12.5px] font-medium text-fg"
              >
                <Pencil className="h-3.5 w-3.5" />
                编辑资料
              </button>
            ) : (
              <button
                type="button"
                className="btn-primary"
                onClick={() => openAuthDialog("login")}
              >
                登录 / 注册
              </button>
            )}
          </div>

          {user && (user.school || user.major || user.grade || user.studentNo || user.bio) ? (
            <div className="border-t border-stroke/50 pt-3 text-[12px]" data-testid="account-profile-summary">
              <div className="flex flex-wrap gap-1.5">
                {user.school ? (
                  <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-fg-muted">
                    {user.school}
                  </span>
                ) : null}
                {user.major ? (
                  <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-fg-muted">
                    {user.major}
                  </span>
                ) : null}
                {user.grade ? (
                  <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-fg-muted">
                    {user.grade}
                  </span>
                ) : null}
                {user.studentNo ? (
                  <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-fg-subtle">
                    学号 {user.studentNo}
                  </span>
                ) : null}
              </div>
              {user.bio ? (
                <p className="mt-2 break-words leading-5 text-fg-subtle">{user.bio}</p>
              ) : null}
            </div>
          ) : null}
        </section>

        <section
          data-testid="settings-main-menu"
          className="card divide-y divide-stroke/50 overflow-hidden"
        >
          <Link
            href="/settings/models"
            className="flex min-h-[54px] items-center gap-3 px-4 py-3 transition hover:bg-white/45 dark:hover:bg-white/10"
          >
            <BrainCircuit className="h-5 w-5 shrink-0 text-primary" />
            <span className="flex-1 text-[14px]">模型配置</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
          </Link>
          <Link
            href="/settings/usage"
            data-testid="settings-usage-link"
            className="flex min-h-[54px] items-center gap-3 px-4 py-3 transition hover:bg-white/45 dark:hover:bg-white/10"
          >
            <Coins className="h-5 w-5 shrink-0 text-amber-500" />
            <span className="flex-1 text-[14px]">AI 用量看板</span>
            {monthUsage ? (
              <span
                data-testid="settings-usage-badge"
                className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-primary dark:bg-primary/20 dark:text-blue-300"
              >
                {monthUsage.totalTokens > 0
                  ? `本月 ¥${(monthUsage.estimatedCostCny ?? 0).toFixed(2)}`
                  : "本月 ¥0.00"}
              </span>
            ) : null}
            <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
          </Link>
          <button
            type="button"
            data-testid="settings-permissions-btn"
            onClick={() => void openPermModal()}
            className="flex min-h-[54px] w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/45 dark:hover:bg-white/10"
          >
            <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600" />
            <span className="flex-1 text-[14px]">系统权限管理</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
          </button>
          <button
            type="button"
            data-testid="settings-privacy-btn"
            onClick={() => {
              setPrivacyModalOpen(true);
              void loadPrivacy();
            }}
            className="flex min-h-[54px] w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/45 dark:hover:bg-white/10"
          >
            <HardDrive className="h-5 w-5 shrink-0 text-primary" />
            <span className="flex-1 text-[14px]">隐私与数据管理</span>
            {privacy && privacy.cleanableAudioFiles > 0 ? (
              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-fg-muted">
                {privacy.cleanableAudioFiles} 个音频可清
              </span>
            ) : null}
            <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
          </button>
          <Link
            href="/archive"
            data-testid="settings-archive-link"
            className="flex min-h-[54px] items-center gap-3 px-4 py-3 transition hover:bg-white/45 dark:hover:bg-white/10"
          >
            <Archive className="h-5 w-5 shrink-0 text-amber-600" />
            <span className="flex-1 text-[14px]">学期归档库</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
          </Link>
          <Link
            href="/settings/reminders"
            data-testid="settings-reminders-link"
            className="flex min-h-[54px] items-center gap-3 px-4 py-3 transition hover:bg-white/45 dark:hover:bg-white/10"
          >
            <BellRing className="h-5 w-5 shrink-0 text-primary" />
            <span className="flex-1 text-[14px]">提醒与桌面小组件</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
          </Link>
          <div
            data-testid="settings-theme"
            className="flex min-h-[54px] items-center justify-between gap-3 px-4 py-2.5"
          >
            <span className="flex items-center gap-3 text-[14px]">
              <Moon className="h-5 w-5 shrink-0 text-fg-muted" />
              外观
            </span>
            <ThemeToggle compact />
          </div>
          <button
            type="button"
            data-testid="settings-onboarding-replay-btn"
            onClick={() => {
              writeOnboardingTourSeen(false);
              router.push("/?tour=1");
            }}
            className="flex min-h-[54px] w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/45 dark:hover:bg-white/10"
          >
            <Compass className="h-5 w-5 shrink-0 text-sky-500" />
            <span className="flex-1 text-[14px]">新手引导</span>
            <span className="text-[11.5px] text-fg-subtle">随时重温</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
          </button>
          <button
            type="button"
            data-testid="settings-check-update-btn"
            disabled={updateCheckBusy}
            onClick={() => {
              setUpdateCheckBusy(true);
              dispatchManualUpdateCheck();
            }}
            className="flex min-h-[54px] w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/45 dark:hover:bg-white/10 disabled:opacity-60"
          >
            {updateCheckBusy ? (
              <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" />
            ) : (
              <RefreshCw className="h-5 w-5 shrink-0 text-primary" />
            )}
            <span className="flex-1 text-[14px]">检查软件更新</span>
            <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-fg-muted">
              v{appVersionLabel}
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
          </button>
          <Link
            href="/about"
            className="flex min-h-[54px] items-center gap-3 px-4 py-3 transition hover:bg-white/45 dark:hover:bg-white/10"
          >
            <Info className="h-5 w-5 shrink-0 text-fg-muted" />
            <span className="flex-1 text-[14px]">关于智脉笔记</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" />
          </Link>
        </section>

        <ServerConnectionSettings />

        {user && (
          <button
            type="button"
            data-testid="settings-logout-btn"
            className="btn-ghost mb-8 w-full text-danger lg:mb-2"
            onClick={() => {
              setPurgeLocal(false);
              setLogoutError(null);
              setLogoutModalOpen(true);
            }}
          >
            退出登录
          </button>
        )}
      </div>

      {/* 邮箱登录 / 注册 / 重置密码弹窗 */}
      <Dialog
        open={authModalOpen}
        onClose={() => {
          if (!authBusy && !codeBusy) {
            setAuthPassword("");
            setAuthCode("");
            setAuthModalOpen(false);
          }
        }}
        title={authTab === "register" ? "邮箱注册" : authTab === "reset" ? "重置密码" : "邮箱登录"}
      >
        <form onSubmit={(event) => void handleAuthSubmit(event)} className="space-y-3.5">
          {authTab !== "reset" ? (
            <div className="flex gap-2">
              {(["login", "register"] as const).map((tab) => (
                <button
                  type="button"
                  key={tab}
                  disabled={authBusy}
                  aria-pressed={authTab === tab}
                  className={authTab === tab ? "btn-primary" : "btn-ghost"}
                  onClick={() => {
                    setAuthTab(tab);
                    setAuthError(null);
                    setAuthStatusMsg(null);
                    setPreviewCodeHint(null);
                  }}
                >
                  {tab === "login" ? "邮箱登录" : "邮箱注册"}
                </button>
              ))}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setAuthTab("login");
                setAuthError(null);
                setAuthStatusMsg(null);
              }}
              className="text-[12.5px] text-primary hover:underline"
            >
              ← 返回邮箱登录
            </button>
          )}

          {nativeUnconfiguredApi ? (
            <p className="rounded-xl border border-amber-300/60 bg-amber-50/85 px-3 py-2 text-[12px] text-amber-800">
              手机端尚未配置后端地址：请先关闭弹窗，在下方「后端连接」填写云端或局域网服务器地址后再登录。
            </p>
          ) : null}

          {authTab === "login" ? (
            <div className="flex items-center justify-between text-[12px]">
              <div className="inline-flex rounded-xl bg-surface-muted p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setLoginMethod("password");
                    setAuthError(null);
                  }}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    loginMethod === "password"
                      ? "bg-surface font-semibold text-fg shadow-xs dark:bg-white/15"
                      : "text-fg-muted"
                  }`}
                >
                  密码登录
                </button>
                <button
                  type="button"
                  data-testid="auth-switch-code-login"
                  onClick={() => {
                    setLoginMethod("code");
                    setAuthError(null);
                  }}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    loginMethod === "code"
                      ? "bg-surface font-semibold text-fg shadow-xs dark:bg-white/15"
                      : "text-fg-muted"
                  }`}
                >
                  验证码登录
                </button>
              </div>
              <button
                type="button"
                data-testid="auth-forgot-password"
                onClick={() => {
                  setAuthTab("reset");
                  setAuthError(null);
                  setAuthStatusMsg(null);
                }}
                className="text-fg-muted hover:text-primary"
              >
                忘记密码？
              </button>
            </div>
          ) : null}

          <label className="block text-[13px]">
            邮箱
            <input
              data-autofocus
              data-testid="auth-email-input"
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              maxLength={120}
              disabled={authBusy}
              placeholder="name@example.com"
              value={authEmail}
              onChange={(event) => setAuthEmail(event.target.value)}
              className="input-base mt-1.5"
            />
          </label>

          {authTab === "register" || authTab === "reset" || (authTab === "login" && loginMethod === "code") ? (
            <div>
              <label className="block text-[13px]">
                邮箱验证码
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  data-testid="auth-code-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={12}
                  required={authTab !== "register"}
                  disabled={authBusy}
                  placeholder="6 位数字验证码"
                  value={authCode}
                  onChange={(event) => setAuthCode(event.target.value)}
                  className="input-base min-w-0 flex-1 font-mono"
                />
                <button
                  type="button"
                  data-testid="auth-send-code-btn"
                  disabled={codeBusy || codeCooldown > 0 || authBusy}
                  onClick={() => void handleSendCode()}
                  className="btn-ghost shrink-0 whitespace-nowrap !px-3 !text-[12.5px]"
                >
                  {codeBusy ? "发送中…" : codeCooldown > 0 ? `${codeCooldown}s 后重发` : "发送验证码"}
                </button>
              </div>
              {previewCodeHint ? (
                <div
                  data-testid="auth-dev-code-hint"
                  className="mt-1.5 flex items-center justify-between gap-2 rounded-xl bg-sky-50/90 px-3 py-1.5 text-[12px] text-sky-800"
                >
                  <span>测试验证码：{previewCodeHint}</span>
                  <button
                    type="button"
                    onClick={() => setAuthCode(previewCodeHint)}
                    className="font-medium text-primary hover:underline"
                  >
                    填入验证码
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {authTab !== "login" || loginMethod === "password" ? (
            <label className="block text-[13px]">
              {authTab === "reset" ? "新密码" : "密码"}
              <input
                data-testid="auth-password-input"
                type="password"
                autoComplete={authTab === "login" ? "current-password" : "new-password"}
                required
                minLength={authTab === "login" ? 1 : 8}
                maxLength={128}
                disabled={authBusy}
                value={authPassword}
                onChange={(event) => setAuthPassword(event.target.value)}
                className="input-base mt-1.5"
              />
              {authTab !== "login" ? (
                <span className="mt-1 block text-[12px] text-fg-muted">至少 8 个字符</span>
              ) : null}
            </label>
          ) : null}

          {authTab === "register" ? (
            <div className="grid grid-cols-2 gap-2.5">
              <label className="block text-[12.5px] text-fg-muted">
                昵称（选填）
                <input
                  data-testid="auth-reg-nickname"
                  type="text"
                  maxLength={80}
                  disabled={authBusy}
                  placeholder="怎么称呼你"
                  value={regNickname}
                  onChange={(event) => setRegNickname(event.target.value)}
                  className="input-base mt-1"
                />
              </label>
              <label className="block text-[12.5px] text-fg-muted">
                学校（选填）
                <input
                  data-testid="auth-reg-school"
                  type="text"
                  maxLength={120}
                  disabled={authBusy}
                  placeholder="所在院校名称"
                  value={regSchool}
                  onChange={(event) => setRegSchool(event.target.value)}
                  className="input-base mt-1"
                />
              </label>
            </div>
          ) : null}

          {authStatusMsg ? (
            <p role="status" className="text-[12.5px] text-primary">
              {authStatusMsg}
            </p>
          ) : null}
          {authError ? (
            <p role="alert" className="text-[13px] text-danger">
              {authError}
            </p>
          ) : null}

          <button type="submit" disabled={authBusy} className="btn-primary w-full">
            {authBusy
              ? "正在处理…"
              : authTab === "reset"
                ? "确认重置密码"
                : authTab === "register"
                  ? "邮箱注册并登录"
                  : "登录邮箱"}
          </button>
        </form>
      </Dialog>

      {/* 个人资料编辑弹窗（保存至后台账户库） */}
      <Dialog
        open={profileModalOpen}
        onClose={() => {
          if (!profileBusy) setProfileModalOpen(false);
        }}
        title="编辑个人资料"
        description="个人信息将保存在后台服务器，跨设备登录自动同步"
        testId="profile-dialog"
      >
        <form onSubmit={(event) => void handleSaveProfile(event)} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-[12.5px] text-fg-muted">
              昵称
              <input
                data-autofocus
                data-testid="profile-nickname-input"
                type="text"
                maxLength={80}
                disabled={profileBusy}
                placeholder="输入显示昵称"
                value={profNickname}
                onChange={(e) => setProfNickname(e.target.value)}
                className="input-base mt-1"
              />
            </label>
            <label className="block text-[12.5px] text-fg-muted">
              绑定邮箱
              <input
                data-testid="profile-email-input"
                type="email"
                maxLength={120}
                disabled={profileBusy}
                placeholder="name@example.com"
                value={profEmail}
                onChange={(e) => setProfEmail(e.target.value)}
                className="input-base mt-1"
              />
            </label>
            <label className="block text-[12.5px] text-fg-muted">
              学校 / 院校
              <input
                data-testid="profile-school-input"
                type="text"
                maxLength={120}
                disabled={profileBusy}
                placeholder="输入所在学校"
                value={profSchool}
                onChange={(e) => setProfSchool(e.target.value)}
                className="input-base mt-1"
              />
            </label>
            <label className="block text-[12.5px] text-fg-muted">
              专业方向
              <input
                data-testid="profile-major-input"
                type="text"
                maxLength={120}
                disabled={profileBusy}
                placeholder="输入所学专业"
                value={profMajor}
                onChange={(e) => setProfMajor(e.target.value)}
                className="input-base mt-1"
              />
            </label>
            <label className="block text-[12.5px] text-fg-muted">
              年级 / 学届
              <input
                data-testid="profile-grade-input"
                type="text"
                maxLength={40}
                disabled={profileBusy}
                placeholder="输入年级"
                value={profGrade}
                onChange={(e) => setProfGrade(e.target.value)}
                className="input-base mt-1"
              />
            </label>
            <label className="block text-[12.5px] text-fg-muted">
              学号（选填）
              <input
                data-testid="profile-studentno-input"
                type="text"
                maxLength={64}
                disabled={profileBusy}
                placeholder="仅自己可见"
                value={profStudentNo}
                onChange={(e) => setProfStudentNo(e.target.value)}
                className="input-base mt-1"
              />
            </label>
          </div>
          <label className="block text-[12.5px] text-fg-muted">
            个人简介 / 学习目标
            <textarea
              data-testid="profile-bio-input"
              rows={3}
              maxLength={300}
              disabled={profileBusy}
              placeholder="记录本学期学习目标或个人签名…"
              value={profBio}
              onChange={(e) => setProfBio(e.target.value)}
              className="input-base mt-1 min-h-[80px]"
            />
          </label>
          {profileError ? (
            <p role="alert" className="text-[12.5px] text-danger">
              {profileError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={profileBusy}
              onClick={() => setProfileModalOpen(false)}
              className="btn-ghost"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="profile-save-btn"
              disabled={profileBusy}
              className="btn-primary inline-flex items-center gap-1.5"
            >
              {profileBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {profileBusy ? "保存中…" : "保存个人资料"}
            </button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={logoutModalOpen}
        onClose={() => {
          if (!authBusy) setLogoutModalOpen(false);
        }}
        title="退出登录"
        preventBackdropClose={authBusy}
        footer={
          <div className="flex w-full items-center justify-end gap-2">
            <button
              type="button"
              className="liquid-glass-action !min-h-[40px]"
              disabled={authBusy}
              onClick={() => setLogoutModalOpen(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="pressable inline-flex min-h-[40px] items-center justify-center rounded-xl bg-solid-danger px-4 text-[13.5px] font-semibold text-white transition hover:bg-solid-danger/90 disabled:opacity-50"
              disabled={authBusy}
              onClick={() => void handleLogout()}
            >
              {authBusy ? "正在退出…" : "退出登录"}
            </button>
          </div>
        }
      >
        <label className="flex items-start gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={purgeLocal}
            disabled={authBusy}
            onChange={(event) => setPurgeLocal(event.target.checked)}
            className="mt-1"
          />
          同时清理此账号在本机的缓存、草稿和待上传记录
        </label>
        {logoutError && <p role="alert" className="mt-3 text-[13px] text-danger">{logoutError}</p>}
      </Dialog>

      <Dialog
        open={privacyModalOpen}
        onClose={() => {
          if (!privacyBusy) setPrivacyModalOpen(false);
        }}
        title="隐私与数据自主管理"
        description="你的课堂笔记、音频与课表均归属个人独立工作区，可随时清理大音频、导出或注销。"
        testId="settings-privacy-card"
      >
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-stroke/60 bg-surface-muted/40 px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-fg">整理笔记后自动清理原始大音频</p>
              <p className="mt-0.5 text-[11.5px] text-fg-subtle">
                保留转写逐字稿与课堂笔记，仅自动移除原始音频文件以释放空间
                {privacy ? `（当前音频 ${privacy.audioFilesCount} 个 · ${formatBytes(privacy.audioBytesTotal)}）` : ""}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={privacy?.autoCleanAudioAfterCompile ?? false}
              data-testid="privacy-auto-clean-toggle"
              disabled={privacyBusy !== null}
              onClick={() => void handleToggleAutoCleanAudio()}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                privacy?.autoCleanAudioAfterCompile ? "bg-primary" : "bg-slate-300 dark:bg-slate-600"
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-xs transition-transform ${
                  privacy?.autoCleanAudioAfterCompile ? "translate-x-5.5" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              data-testid="privacy-clean-audio-btn"
              disabled={privacyBusy !== null}
              onClick={() => void handleCleanCompiledAudio()}
              className="liquid-glass-btn pressable flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[12.5px] font-medium text-fg disabled:opacity-50"
            >
              {privacyBusy === "clean" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
              ) : (
                <Trash2 className="h-3.5 w-3.5 text-amber-600" />
              )}
              <span>
                清理已整理音频
                {privacy && privacy.cleanableAudioFiles > 0
                  ? ` (${privacy.cleanableAudioFiles})`
                  : ""}
              </span>
            </button>

            <button
              type="button"
              data-testid="privacy-export-all-btn"
              disabled={privacyBusy !== null}
              onClick={() => void handleExportAllPersonalData()}
              className="liquid-glass-btn pressable flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-[12.5px] font-medium text-primary disabled:opacity-50"
            >
              {privacyBusy === "export" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>一键导出全部个人数据 (ZIP)</span>
            </button>
          </div>

          {user ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-danger/25 bg-danger/5 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-medium text-danger">注销账号并彻底清理云端目录</p>
                <p className="text-[11px] text-fg-subtle">
                  不可撤销：将永久删除登录凭证、账号独立数据库与存储目录
                </p>
              </div>
              <button
                type="button"
                data-testid="settings-delete-account-btn"
                disabled={privacyBusy !== null}
                onClick={() => {
                  setPrivacyModalOpen(false);
                  setDeleteConfirmText("");
                  setDeleteAccountError(null);
                  setDeleteAccountModalOpen(true);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-danger/35 bg-white px-3 py-1.5 text-[12px] font-medium text-danger transition hover:bg-danger/10"
              >
                <UserX className="h-3.5 w-3.5" />
                <span>注销账号</span>
              </button>
            </div>
          ) : null}
        </div>
      </Dialog>

      <Dialog
        open={deleteAccountModalOpen}
        onClose={() => {
          if (privacyBusy !== "delete") setDeleteAccountModalOpen(false);
        }}
        title="确认注销账号并清理所有数据"
        description="注销后将永久删除云端账号目录、课程、笔记、音频、闪卡及本机缓存，无法恢复。建议先点击「一键导出全部个人数据」备份。"
        testId="delete-account-dialog"
        footer={
          <div className="flex w-full items-center justify-end gap-2">
            <button
              type="button"
              disabled={privacyBusy === "delete"}
              onClick={() => setDeleteAccountModalOpen(false)}
              className="btn-ghost"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="confirm-delete-account-btn"
              disabled={privacyBusy === "delete" || deleteConfirmText.trim() !== "注销"}
              onClick={() => void handleDeleteAccount()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-solid-danger px-4 py-2 text-[13px] font-medium text-white disabled:opacity-45"
            >
              {privacyBusy === "delete" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{privacyBusy === "delete" ? "正在注销清理…" : "永久注销并清理"}</span>
            </button>
          </div>
        }
      >
        <label className="block text-[12.5px] text-fg-muted">
          请输入「<span className="font-semibold text-danger">注销</span>」以确认删除账号与全部数据：
          <input
            type="text"
            data-testid="delete-account-confirm-input"
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            placeholder="输入 注销"
            disabled={privacyBusy === "delete"}
            className="input-base mt-1.5"
          />
        </label>
        {deleteAccountError ? (
          <p role="alert" className="mt-2.5 text-[12.5px] text-danger">
            {deleteAccountError}
          </p>
        ) : null}
      </Dialog>

      <Dialog
        open={permModalOpen}
        onClose={() => setPermModalOpen(false)}
        title="系统权限管理"
        description="按需单独申请各项权限，随时可在手机系统设置中调整"
        testId="permissions-dialog"
        footer={
          isNative() ? (
            <div className="flex w-full items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void openPhonePermissionSettings()}
                className="btn-ghost"
              >
                前往系统设置
              </button>
            </div>
          ) : undefined
        }
      >
        <div className="space-y-2.5">
          {permMessage ? (
            <p role="status" className="rounded-xl bg-primary/8 px-3 py-2 text-[12.5px] text-primary">
              {permMessage}
            </p>
          ) : null}
          {permItems.map((item) => {
            const badge = PERM_STATUS_LABELS[item.status];
            const isGranted = item.status === "granted";
            const showRequestBtn =
              item.status === "prompt" ||
              item.status === "denied" ||
              (item.status === "limited" && nativePlatform);
            const isBusy = permBusyKey === item.key;
            return (
              <div
                key={item.key}
                data-testid={`perm-row-${item.key}`}
                className="flex items-center justify-between gap-3 rounded-2xl border border-stroke/60 px-3.5 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[14px] font-medium text-fg">{item.label}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}>
                      {badge.text}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[12px] text-fg-subtle">
                    {item.detail || item.description}
                  </div>
                </div>
                {showRequestBtn && !isGranted ? (
                  <button
                    type="button"
                    data-testid={`perm-request-${item.key}`}
                    disabled={permBusyKey !== null}
                    onClick={() => void handleRequestSinglePermission(item.key)}
                    className="liquid-glass-btn pressable inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-medium text-primary disabled:opacity-50"
                  >
                    {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    <span>{isBusy ? "申请中…" : item.status === "denied" ? "重新申请" : "申请权限"}</span>
                  </button>
                ) : null}
              </div>
            );
          })}
          {typeof window !== "undefined" && !isNative() && window.isSecureContext === false ? (
            <p className="rounded-xl border border-amber-300/60 bg-amber-50/80 px-3 py-2 text-[12px] text-amber-800">
              提示：当前正通过局域网 HTTP 打开，手机浏览器会限制麦克风权限；如需在手机网页录音，请使用 HTTPS 或安卓客户端。
            </p>
          ) : null}
        </div>
      </Dialog>
    </AppShell>
  );
}