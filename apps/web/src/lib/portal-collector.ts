/**
 * WebView Portal Collector, Sanitizer & XHR/Fetch Interceptor Bridge.
 *
 * Responsibilities:
 * - Strips PII/sensitive fields (password inputs, hidden CSRF/token fields, scripts, styles, base64 URIs)
 *   before snapshots ever leave the client.
 * - Traverses main document + same-origin iframes (BFS) to capture tables & schedule grids.
 * - Hooks XHR & Fetch JSON payloads to capture dynamic Vue/React educational portals.
 */

import type { WebViewCapturePayload } from "./types";

export const DESKTOP_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

export const MOBILE_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36";

export const TIMETABLE_IMPORT_HELP_STEPS = [
  {
    step: 1,
    title: "进入当前学期教务课表页",
    description:
      "在上方内置浏览器中登录你的学校教务/研究生门户，导航到「学生个人课表」或「本学期课表」查询页面。",
  },
  {
    step: 2,
    title: "遇到空白页或排版错乱？切换 UA",
    description:
      "若页面只显示 PC 菜单或出现白屏，可点击右上角切换「电脑版 / 手机版」UA 后重新加载页面。",
  },
  {
    step: 3,
    title: "使用下方「快速填充账密」",
    description:
      "你保存在本机的账号密码采用本地加密存储，仅用于一键填入当前网页表单，绝不上传至任何服务器。",
  },
  {
    step: 4,
    title: "确认完整课表展示后点击「识别导课」",
    description:
      "待表格或卡片中的课程全部渲染完毕后点击底部居中「识别导课」按钮，确认预览后即可一键导入。",
  },
];

/** 校验教务门户地址。 */
export function validatePortalUrl(rawUrl: string): { valid: boolean; reason?: string; normalized?: string } {
  const cleaned = rawUrl.trim();
  if (!cleaned) {
    return { valid: false, reason: "请输入教务系统网址。" };
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { valid: false, reason: "仅支持 http:// 或 https:// 协议网址。" };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, reason: "网址中不可包含账号或密码凭据。" };
    }
    return { valid: true, normalized: parsed.toString() };
  } catch {
    return { valid: false, reason: "网址格式不正确，请输入完整 URL（例如 https://jw.example.edu/）。" };
  }
}

/**
 * Strip sensitive and noisy elements from raw HTML before transmission or storage.
 */
/** 清洗转义htmlfragment。 */
export function sanitizeHtmlFragment(rawHtml: string): string {
  if (!rawHtml) return "";
  let out = rawHtml;
  // Strip script, style, svg, noscript blocks
  out = out.replace(/<script\b[\s\S]*?<\/script>/gi, "");
  out = out.replace(/<style\b[\s\S]*?<\/style>/gi, "");
  out = out.replace(/<svg\b[\s\S]*?<\/svg>/gi, "");
  out = out.replace(/<noscript\b[\s\S]*?<\/noscript>/gi, "");
  // Strip inline base64 data URIs
  out = out.replace(/data:image\/[^;"'\s)]+;base64,[A-Za-z0-9+/=]+/gi, "");
  // Strip password inputs and hidden CSRF / token / viewstate fields completely
  out = out.replace(/<input\b[^>]*type\s*=\s*["']?password["']?[^>]*>/gi, "");
  out = out.replace(
    /<input\b[^>]*type\s*=\s*["']?hidden["']?[^>]*>/gi,
    "",
  );
  out = out.replace(
    /\s(value|data-token)\s*=\s*["'][^"']*(?:csrf|token|viewstate|ticket|session)[^"']*["']/gi,
    "",
  );
  // Strip inline event handlers like onclick=
  out = out.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  return out.trim();
}

export interface DocumentCollectorOptions {
  systemType?: string;
  adapterId?: string | null;
  urlOverride?: string;
  interceptedApiPayloads?: Array<{ endpoint: string; responseJson: string }>;
}

/**
 * Extracts sanitized DOM snapshots from a Document + same-origin child iframes (up to depth 4)
 * and builds a canonical WebViewCapturePayload.
 */
/** 处理collectwebviewpayloaddocument。 */
export function collectWebViewPayloadFromDocument(
  doc: Document,
  options: DocumentCollectorOptions = {},
): WebViewCapturePayload {
  const snapshots: Array<{ frameUrl: string; frameId: string; html: string }> = [];
  const queue: Array<{ doc: Document; frameUrl: string; frameId: string; depth: number }> = [
    {
      doc,
      frameUrl: options.urlOverride || doc.location?.href || "about:blank",
      frameId: "main",
      depth: 0,
    },
  ];
  const seenDocs = new Set<Document>();

  while (queue.length > 0 && snapshots.length < 16) {
    const item = queue.shift()!;
    if (seenDocs.has(item.doc)) continue;
    seenDocs.add(item.doc);

    const cloneRoot = (item.doc.body || item.doc.documentElement)?.cloneNode(true) as HTMLElement | null;
    let html = "";
    if (cloneRoot) {
      cloneRoot
        .querySelectorAll("script, style, svg, noscript, input[type='password'], input[type='hidden']")
        .forEach((el) => el.remove());
      html = sanitizeHtmlFragment(cloneRoot.innerHTML || "");
    }
    if (html) {
      snapshots.push({
        frameUrl: item.frameUrl,
        frameId: item.frameId,
        html,
      });
    }

    if (item.depth < 4) {
      const iframes = Array.from(item.doc.querySelectorAll("iframe"));
      iframes.forEach((frame, idx) => {
        try {
          if (frame.contentDocument) {
            queue.push({
              doc: frame.contentDocument,
              frameUrl: frame.src || item.frameUrl,
              frameId: frame.id || frame.name || `iframe-${item.depth + 1}-${idx}`,
              depth: item.depth + 1,
            });
          }
        } catch {
          // Cross-origin frame ignored cleanly
        }
      });
    }
  }

  const runtimeHooks = (
    (doc.defaultView as unknown as { __spInterceptedApi?: Array<{ endpoint: string; responseJson: string }> } | null)
      ?.__spInterceptedApi || []
  ).concat(options.interceptedApiPayloads || []);

  const rawHref = options.urlOverride || doc.location?.href || "";
  let safeUrl = rawHref;
  try {
    const parsed = new URL(rawHref);
    parsed.username = "";
    parsed.password = "";
    safeUrl = parsed.toString();
  } catch {
    safeUrl = "";
  }

  return {
    url: safeUrl,
    title: doc.title || "",
    systemType: options.systemType || "generic",
    adapterId: options.adapterId ?? null,
    clientParsedCourses: [],
    domSnapshots: snapshots,
    interceptedApiPayloads: runtimeHooks.slice(0, 20),
  };
}

/**
 * In-page XHR/Fetch interceptor script (for Android WebView / iframe telemetry hooks).
 */
export const PORTAL_XHR_HOOK_JS = `(function(){
  if (window.__spHookInstalled) return;
  window.__spHookInstalled = true;
  window.__spInterceptedApi = window.__spInterceptedApi || [];
  function pushPayload(endpoint, text) {
    if (!text || text.length > 800000) return;
    var trimmed = text.trim();
    if (trimmed[0] !== "{" && trimmed[0] !== "[") return;
    try {
      JSON.parse(trimmed);
      window.__spInterceptedApi.push({ endpoint: String(endpoint || ""), responseJson: trimmed });
      if (window.__spInterceptedApi.length > 20) window.__spInterceptedApi.shift();
    } catch (e) {}
  }
  if (window.fetch) {
    var origFetch = window.fetch;
    window.fetch = function() {
      var url = arguments[0] && arguments[0].url ? arguments[0].url : String(arguments[0] || "");
      return origFetch.apply(this, arguments).then(function(resp){
        try { resp.clone().text().then(function(t){ pushPayload(url, t); }); } catch(e){}
        return resp;
      });
    };
  }
  var origOpen = XMLHttpRequest.prototype.open;
  var origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url) {
    this.__spUrl = url;
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function() {
    var xhr = this;
    xhr.addEventListener("load", function(){
      try {
        if (xhr.responseType === "" || xhr.responseType === "text") {
          pushPayload(xhr.__spUrl, xhr.responseText);
        }
      } catch (e) {}
    });
    return origSend.apply(this, arguments);
  };
})();`;

/**
 * Unified WebView Collector JS (returns serialized WebViewCapturePayload JSON string).
 */
export const PORTAL_COLLECTOR_JS = `(function(){
  function sanitizeHtml(raw) {
    return String(raw || "")
      .replace(/<script\\b[\\s\\S]*?<\\/script>/gi, "")
      .replace(/<style\\b[\\s\\S]*?<\\/style>/gi, "")
      .replace(/<svg\\b[\\s\\S]*?<\\/svg>/gi, "")
      .replace(/<noscript\\b[\\s\\S]*?<\\/noscript>/gi, "")
      .replace(/data:image\\/[^;"'\\s)]+;base64,[A-Za-z0-9+/=]+/gi, "")
      .replace(/<input\\b[^>]*type\\s*=\\s*["']?(?:password|hidden)["']?[^>]*>/gi, "");
  }
  var snapshots = [];
  var queue = [{ doc: document, frameUrl: location.href, frameId: "main", depth: 0 }];
  var seen = [];
  while (queue.length > 0 && snapshots.length < 12) {
    var cur = queue.shift();
    if (seen.indexOf(cur.doc) !== -1) continue;
    seen.push(cur.doc);
    try {
      var root = cur.doc.body || cur.doc.documentElement;
      if (root) {
        var clone = root.cloneNode(true);
        Array.prototype.slice.call(
          clone.querySelectorAll("script,style,svg,noscript,input[type='password'],input[type='hidden']")
        ).forEach(function(n){ if (n && n.parentNode) n.parentNode.removeChild(n); });
        var html = sanitizeHtml(clone.innerHTML);
        if (html) snapshots.push({ frameUrl: cur.frameUrl, frameId: cur.frameId, html: html });
      }
      if (cur.depth < 4) {
        Array.prototype.slice.call(cur.doc.querySelectorAll("iframe")).forEach(function(f, idx){
          try {
            if (f.contentDocument) {
              queue.push({
                doc: f.contentDocument,
                frameUrl: f.src || cur.frameUrl,
                frameId: f.id || f.name || ("iframe-" + idx),
                depth: cur.depth + 1
              });
            }
          } catch (e) {}
        });
      }
    } catch (e) {}
  }
  return JSON.stringify({
    url: location.href,
    title: document.title || "",
    systemType: "generic",
    clientParsedCourses: [],
    domSnapshots: snapshots,
    interceptedApiPayloads: (window.__spInterceptedApi || []).slice(0, 20)
  });
})();`;
