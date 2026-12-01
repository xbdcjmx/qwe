/**
 * Zero-Knowledge Device-Local Credential Vault for Educational Portal Quick-Fill.
 *
 * Security Invariants:
 * - Credentials are encrypted locally on-device using Web Crypto AES-GCM when available.
 * - Stored strictly in device-local storage; NEVER transmitted to backend APIs, logs, or telemetry.
 * - Used solely to populate local WebView login form inputs on explicit user tap.
 */

export interface PortalCredentialEntry {
  scopeKey: string;
  label: string;
  username: string;
  password: string;
  updatedAt: string;
}

interface StoredVaultRecord {
  scopeKey: string;
  label: string;
  iv: string;
  cipherText: string;
  mode: "aes-gcm" | "local-obf";
  updatedAt: string;
}

const VAULT_KEY_STORAGE = "scholarpulse.portal.vault.key.v1";
const VAULT_RECORDS_STORAGE = "scholarpulse.portal.vault.records.v1";
const DEVICE_SALT = "sp-portal-local-vault-2026";

/** 处理base64。 */
function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/** 处理base64。 */
function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/** 判断是否允许React Hook：管理webcrypto。 */
function canUseWebCrypto(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.crypto !== "undefined" &&
    typeof window.crypto.subtle !== "undefined"
  );
}

/** 获取创建aeskey。 */
async function getOrCreateAesKey(): Promise<CryptoKey | null> {
  if (!canUseWebCrypto() || typeof window === "undefined") {
    return null;
  }
  try {
    let rawB64 = window.localStorage.getItem(VAULT_KEY_STORAGE);
    let rawBytes: Uint8Array;
    if (rawB64) {
      rawBytes = fromBase64(rawB64);
    } else {
      rawBytes = new Uint8Array(32);
      window.crypto.getRandomValues(rawBytes);
      rawB64 = toBase64(rawBytes);
      window.localStorage.setItem(VAULT_KEY_STORAGE, rawB64);
    }
    return await window.crypto.subtle.importKey(
      "raw",
      rawBytes.buffer as ArrayBuffer,
      { name: "AES-GCM" },
      false,
      ["encrypt", "decrypt"],
    );
  } catch {
    return null;
  }
}

/** 处理xor字节大小。 */
function xorBytes(input: Uint8Array, keyStr: string): Uint8Array {
  const encoder = new TextEncoder();
  const keyBytes = encoder.encode(keyStr);
  const out = new Uint8Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    out[i] = input[i] ^ keyBytes[i % keyBytes.length];
  }
  return out;
}

/** 处理encryptpayload。 */
async function encryptPayload(secretJson: string): Promise<{
  iv: string;
  cipherText: string;
  mode: "aes-gcm" | "local-obf";
}> {
  const encoder = new TextEncoder();
  const data = encoder.encode(secretJson);
  const key = await getOrCreateAesKey();
  if (key && typeof window !== "undefined") {
    const iv = new Uint8Array(12);
    window.crypto.getRandomValues(iv);
    const encrypted = await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv.buffer as ArrayBuffer },
      key,
      data.buffer as ArrayBuffer,
    );
    return {
      iv: toBase64(iv),
      cipherText: toBase64(new Uint8Array(encrypted)),
      mode: "aes-gcm",
    };
  }
  const obf = xorBytes(data, DEVICE_SALT);
  return {
    iv: "",
    cipherText: toBase64(obf),
    mode: "local-obf",
  };
}

/** 处理decryptpayload。 */
async function decryptPayload(record: StoredVaultRecord): Promise<{
  username: string;
  password: string;
} | null> {
  const decoder = new TextDecoder();
  try {
    if (record.mode === "aes-gcm") {
      const key = await getOrCreateAesKey();
      if (!key) return null;
      const iv = fromBase64(record.iv);
      const cipherBytes = fromBase64(record.cipherText);
      const plainBuffer = await window.crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv.buffer as ArrayBuffer },
        key,
        cipherBytes.buffer as ArrayBuffer,
      );
      const parsed = JSON.parse(decoder.decode(plainBuffer)) as {
        username?: string;
        password?: string;
      };
      return {
        username: parsed.username ?? "",
        password: parsed.password ?? "",
      };
    }
    const plainBytes = xorBytes(fromBase64(record.cipherText), DEVICE_SALT);
    const parsed = JSON.parse(decoder.decode(plainBytes)) as {
      username?: string;
      password?: string;
    };
    return {
      username: parsed.username ?? "",
      password: parsed.password ?? "",
    };
  } catch {
    return null;
  }
}

/** 读取rawrecords。 */
function readRawRecords(): StoredVaultRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(VAULT_RECORDS_STORAGE);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredVaultRecord[]) : [];
  } catch {
    return [];
  }
}

/** 写入rawrecords。 */
function writeRawRecords(records: StoredVaultRecord[]): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(VAULT_RECORDS_STORAGE, JSON.stringify(records));
}

/** 处理deriveoriginscopekey。 */
export function deriveOriginScopeKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    return u.origin;
  } catch {
    return "default-portal";
  }
}

/** 列出vaultentrymeta。 */
export async function listVaultEntryMeta(): Promise<
  Array<{ scopeKey: string; label: string; updatedAt: string; cryptoMode: "aes-gcm" | "local-obf" }>
> {
  return readRawRecords().map((r) => ({
    scopeKey: r.scopeKey,
    label: r.label,
    updatedAt: r.updatedAt,
    cryptoMode: r.mode,
  }));
}

/** 保存vaultentry。 */
export async function saveVaultEntry(entry: {
  scopeKey: string;
  label: string;
  username: string;
  password: string;
}): Promise<void> {
  const cleanScope = entry.scopeKey.trim() || "default-portal";
  const encrypted = await encryptPayload(
    JSON.stringify({ username: entry.username, password: entry.password }),
  );
  const nowIso = new Date().toISOString();
  const nextRecord: StoredVaultRecord = {
    scopeKey: cleanScope,
    label: entry.label.trim() || cleanScope,
    iv: encrypted.iv,
    cipherText: encrypted.cipherText,
    mode: encrypted.mode,
    updatedAt: nowIso,
  };
  const existing = readRawRecords().filter((r) => r.scopeKey !== cleanScope);
  existing.unshift(nextRecord);
  writeRawRecords(existing);
}

/** 获取vaultentry。 */
export async function getVaultEntry(scopeKey: string): Promise<PortalCredentialEntry | null> {
  const target = readRawRecords().find((r) => r.scopeKey === scopeKey);
  if (!target) return null;
  const creds = await decryptPayload(target);
  if (!creds) return null;
  return {
    scopeKey: target.scopeKey,
    label: target.label,
    username: creds.username,
    password: creds.password,
    updatedAt: target.updatedAt,
  };
}

/** 删除vaultentry。 */
export function deleteVaultEntry(scopeKey: string): void {
  const remaining = readRawRecords().filter((r) => r.scopeKey !== scopeKey);
  writeRawRecords(remaining);
}

/** 处理filldocumentlogininputs。 */
export function fillDocumentLoginInputs(
  doc: Document,
  username: string,
  password: string,
): number {
  let filled = 0;
  const applyValue = (input: HTMLInputElement, val: string) => {
    const win = doc.defaultView || window;
    const descriptor = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value");
    if (descriptor?.set) {
      descriptor.set.call(input, val);
    } else {
      input.value = val;
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.dispatchEvent(new Event("blur", { bubbles: true }));
  };

  const inspectDoc = (targetDoc: Document) => {
    const inputs = Array.from(targetDoc.querySelectorAll("input")).filter((el) => {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      return type !== "hidden" && type !== "submit" && type !== "button" && type !== "checkbox" && !el.disabled;
    });

    const pwdInputs = inputs.filter(
      (el) => (el.getAttribute("type") || "").toLowerCase() === "password",
    );
    for (const pwd of pwdInputs) {
      if (password) {
        applyValue(pwd, password);
        filled += 1;
      }
      const idx = inputs.indexOf(pwd);
      const candidateUser =
        inputs
          .slice(0, idx)
          .reverse()
          .find((el) => {
            const t = (el.getAttribute("type") || "text").toLowerCase();
            return t === "text" || t === "email" || t === "tel";
          }) ||
        inputs.find((el) => /user|account|xh|zjh|name|id|login|sno/i.test(`${el.name} ${el.id} ${el.placeholder}`));
      if (candidateUser && username) {
        applyValue(candidateUser, username);
        filled += 1;
      }
    }
  };

  inspectDoc(doc);
  const frames = Array.from(doc.querySelectorAll("iframe"));
  for (const frame of frames) {
    try {
      if (frame.contentDocument) {
        inspectDoc(frame.contentDocument);
      }
    } catch {
      // Cross-origin frame skipped cleanly
    }
  }
  return filled;
}

/** 构建credentialautofillscript。 */
export function buildCredentialAutofillScript(username: string, password: string): string {
  const safeUser = JSON.stringify(username);
  const safePass = JSON.stringify(password);
  return `(function(){
  try {
    var u = ${safeUser};
    var p = ${safePass};
    var count = 0;
    function fire(el, val) {
      var proto = (el.ownerDocument.defaultView || window).HTMLInputElement.prototype;
      var desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && desc.set) desc.set.call(el, val); else el.value = val;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new Event("blur", { bubbles: true }));
      count++;
    }
    function walk(d) {
      var all = Array.prototype.slice.call(d.querySelectorAll("input")).filter(function(el){
        var t = (el.type || "text").toLowerCase();
        return t !== "hidden" && t !== "submit" && t !== "button" && !el.disabled;
      });
      var pwds = all.filter(function(el){ return (el.type || "").toLowerCase() === "password"; });
      pwds.forEach(function(pwd){
        if (p) fire(pwd, p);
        var idx = all.indexOf(pwd);
        for (var i = idx - 1; i >= 0; i--) {
          var t = (all[i].type || "text").toLowerCase();
          if (t === "text" || t === "email" || t === "tel") {
            if (u) fire(all[i], u);
            break;
          }
        }
      });
      Array.prototype.slice.call(d.querySelectorAll("iframe")).forEach(function(f){
        try { if (f.contentDocument) walk(f.contentDocument); } catch (e) {}
      });
    }
    walk(document);
    return JSON.stringify({ filled: count });
  } catch (e) {
    return JSON.stringify({ filled: 0, error: String(e) });
  }
})();`;
}
