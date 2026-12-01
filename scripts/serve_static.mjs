import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? "apps/web/out");
const port = Number(process.argv[3] ?? 4001);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

function resolveFile(pathname) {
  const candidates = [];
  if (pathname.endsWith("/")) candidates.push(path.join(root, pathname, "index.html"));
  else {
    candidates.push(path.join(root, pathname));
    candidates.push(path.join(root, `${pathname}.html`));
    candidates.push(path.join(root, pathname, "index.html"));
  }
  for (const candidate of candidates) {
    if (!candidate.startsWith(root)) continue;
    try {
      const stat = fs.statSync(candidate);
      if (stat.isFile()) return candidate;
    } catch {
      /* try next */
    }
  }
  return null;
}

const portalExecutable = process.env.SCHOLARPULSE_PORTAL_PREVIEW_EXE;
const collectScript = fileURLToPath(new URL(
  "../apps/web/android/app/src/main/res/raw/portal_timetable.js", import.meta.url,
));
let portalProcess;

function replyJson(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(body);
}

function openPortalPreview(request, response) {
  if (request.method !== "POST" || request.headers.origin !== `http://127.0.0.1:${port}`
    || request.headers["x-scholarpulse-preview"] !== "portal") {
    replyJson(response, 403, "{}");
    return;
  }
  if (process.platform !== "win32" || !portalExecutable || !fs.existsSync(portalExecutable)) {
    replyJson(response, 503, "{}");
    return;
  }
  if (portalProcess) {
    replyJson(response, 409, "{}");
    return;
  }

  const child = spawn(portalExecutable, [collectScript], { stdio: ["ignore", "pipe", "ignore"] });
  portalProcess = child;
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    output += chunk;
    if (output.length > 200000) child.kill();
  });
  child.on("error", () => {
    if (!response.destroyed && !response.writableEnded) replyJson(response, 502, "{}");
  });
  child.on("close", (code) => {
    portalProcess = undefined;
    if (response.destroyed || response.writableEnded) return;
    replyJson(response, code === 0 ? 200 : 502, code === 0 ? output.trim() || "{}" : "{}");
  });
  response.on("close", () => {
    if (!response.writableEnded) child.kill();
  });
}

const server = http.createServer((request, response) => {
  try {
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    const pathname = decodeURIComponent(url.pathname);
    if (pathname === "/_preview/portal") {
      openPortalPreview(request, response);
      return;
    }
    const file = resolveFile(pathname);
    if (!file) {
      const notFound = path.join(root, "404.html");
      response.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      if (fs.existsSync(notFound)) fs.createReadStream(notFound).pipe(response);
      else response.end("Not Found");
      return;
    }
    const ext = path.extname(file).toLowerCase();
    response.writeHead(200, {
      "Content-Type": types[ext] ?? "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
    });
    fs.createReadStream(file).pipe(response);
  } catch (error) {
    response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    response.end(`static server error: ${error instanceof Error ? error.message : String(error)}`);
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Serving ${root} at http://127.0.0.1:${port}`);
});