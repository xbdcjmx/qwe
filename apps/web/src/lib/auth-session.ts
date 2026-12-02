import { getApiBase } from "./server-connection";

export interface Account {
  id: string;
  username: string;
  email?: string | null;
  emailVerified?: boolean;
  nickname?: string;
  school?: string;
  major?: string;
  grade?: string;
  studentNo?: string;
  bio?: string;
  avatarUrl?: string;
}

export interface LoginSession {
  account: Account;
  token: string;
  mediaToken: string;
  expiresAt: string;
}

export const AUTH_STORAGE_KEY = "scholarpulse:auth";
const SCOPED_KEY_PREFIX = "scholarpulse:account:";
let documentSession: LoginSession | null | undefined;
let documentServer: string | undefined;

/** 处理server。 */
function server(): string {
  return getApiBase() || window.location.origin;
}

/** 校验认证会话对象结构是否合法，防止损坏响应污染内存与本地存储。 */
export function isValidAuthSession(value: unknown): value is LoginSession {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<LoginSession>;
  return (
    typeof candidate.token === "string" &&
    candidate.token.length > 0 &&
    Boolean(candidate.account) &&
    typeof candidate.account === "object" &&
    typeof candidate.account.id === "string" &&
    /^[a-f0-9]{32}$/.test(candidate.account.id)
  );
}

/** 获取认证会话课堂实录。 */
export function getAuthSession(): LoginSession | null {
  if (typeof window === "undefined") return null;
  if (documentSession !== undefined) {
    if (documentServer !== server()) return null;
    if (documentSession !== null && !isValidAuthSession(documentSession)) {
      documentSession = null;
      try {
        localStorage.removeItem(AUTH_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
      return null;
    }
    return documentSession;
  }
  documentServer = server();
  documentSession = null;
  try {
    const saved = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || "{}");
    if (saved.server === documentServer && isValidAuthSession(saved.session)) {
      documentSession = saved.session;
    }
  } catch {
    // Browsing with storage disabled starts a fresh local session.
  }
  return documentSession ?? null;
}

/** 保存认证会话课堂实录。 */
export function saveAuthSession(session: LoginSession): void {
  if (!isValidAuthSession(session)) {
    throw new Error("服务端返回的登录会话格式异常，请核对后端地址后重试。");
  }
  if (typeof window !== "undefined") {
    documentServer = server();
    documentSession = session;
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ server: documentServer, session }));
  }
}

/** 更新认证会话账号。 */
export function updateAuthAccount(account: Account): void {
  const current = getAuthSession();
  if (!current) return;
  saveAuthSession({ ...current, account });
}

/** 获取媒体资源Token。 */
export function getMediaToken(): string {
  return getAuthSession()?.mediaToken ?? "";
}

/** 移除认证会话课堂实录。 */
export function removeAuthSession(): void {
  if (typeof window !== "undefined") {
    documentServer = server();
    documentSession = null;
    localStorage.removeItem(AUTH_STORAGE_KEY);
  }
}

/** 处理认证会话headers。 */
export function authHeaders(init?: HeadersInit, target?: string): Headers {
  const headers = new Headers(init);
  const session = getAuthSession();
  if (session) {
    let sameOrigin = !target;
    if (target) {
      try {
        sameOrigin =
          new URL(target, window.location.href).origin ===
          new URL(server(), window.location.href).origin;
      } catch {
        sameOrigin = false;
      }
    }
    if (sameOrigin) {
      headers.set("Authorization", `Bearer ${session.token}`);
    }
  }
  return headers;
}

/** 处理认证会话websocketprotocols。 */
export function authWebSocketProtocols(): string[] {
  const session = getAuthSession();
  return session ? ["scholarpulse", session.token] : [];
}

/** 处理账号本地存储key。 */
export function accountStorageKey(key: string): string {
  const id = getAuthSession()?.account?.id;
  return id ? `${SCOPED_KEY_PREFIX}${id}:${key}` : key;
}

/** 清空账号本地存储。 */
export function clearAccountStorage(storage: Storage): void {
  const id = getAuthSession()?.account?.id;
  if (!id) return;
  const prefix = `${SCOPED_KEY_PREFIX}${id}:`;
  for (const key of Object.keys(storage)) {
    if (key.startsWith(prefix)) storage.removeItem(key);
  }
}
