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

/** 获取认证会话课堂实录。 */
export function getAuthSession(): LoginSession | null {
  if (typeof window === "undefined") return null;
  if (documentSession !== undefined) {
    return documentServer === server() ? documentSession : null;
  }
  documentServer = server();
  documentSession = null;
  try {
    const saved = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || "{}");
    if (saved.server === documentServer && typeof saved.session?.token === "string"
      && /^[a-f0-9]{32}$/.test(saved.session.account?.id ?? "")) {
      documentSession = saved.session;
    }
  } catch {
    // Browsing with storage disabled starts a fresh local session.
  }
  return documentSession ?? null;
}

/** 保存认证会话课堂实录。 */
export function saveAuthSession(session: LoginSession): void {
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
  if (session && (!target || new URL(target, window.location.href).origin === new URL(server()).origin)) {
    headers.set("Authorization", `Bearer ${session.token}`);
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
  const id = getAuthSession()?.account.id;
  return id ? `${SCOPED_KEY_PREFIX}${id}:${key}` : key;
}

/** 清空账号本地存储。 */
export function clearAccountStorage(storage: Storage): void {
  const id = getAuthSession()?.account.id;
  if (!id) return;
  const prefix = `${SCOPED_KEY_PREFIX}${id}:`;
  for (const key of Object.keys(storage)) {
    if (key.startsWith(prefix)) storage.removeItem(key);
  }
}
