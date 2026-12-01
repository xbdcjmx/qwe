#!/usr/bin/env bash
# 智脉笔记（Android）阿里云服务器一键发布热更新脚本（Linux）
# 用法：./scripts/publish_ota.sh 1.0.1 "修复截图导课并优化小组件" [--mandatory]
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "用法: $0 <版本号，如 1.0.1> [更新说明] [--mandatory]"
  exit 1
fi

VERSION="$1"
NOTES="${2:-功能体验优化与已知问题修复}"
MANDATORY="false"
if [ "${3:-}" = "--mandatory" ]; then
  MANDATORY="true"
fi
MIN_NATIVE_CODE="${MIN_NATIVE_VERSION_CODE:-1}"
API_BASE="${NEXT_PUBLIC_API_BASE_URL:-http://47.102.215.236:8080}"
API_BASE="${API_BASE%/}"
WS_BASE="${NEXT_PUBLIC_WS_BASE:-${API_BASE/#http/ws}}"

if ! echo "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9]+)?$'; then
  echo "版本号格式不合法：$VERSION（示例：1.0.1）"
  exit 1
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WEB_DIR="$REPO_ROOT/apps/web"
OUT_DIR="$WEB_DIR/out"
OTA_DIR="$REPO_ROOT/data/ota"

echo "[1/4] 正在构建智脉笔记 v${VERSION} 静态热更新包（API: ${API_BASE}）..."
cd "$WEB_DIR"
rm -rf .next out
CAPACITOR_BUILD=1 \
NEXT_PUBLIC_STATIC_EXPORT=1 \
NEXT_PUBLIC_APP_WEB_VERSION="$VERSION" \
NEXT_PUBLIC_API_BASE_URL="$API_BASE" \
NEXT_PUBLIC_WS_BASE="$WS_BASE" \
NEXT_PUBLIC_WEB_BASE_URL="$API_BASE" \
npm run build

if [ ! -f "$OUT_DIR/index.html" ]; then
  echo "错误：未生成 out/index.html"
  exit 1
fi

echo "[2/4] 正在压缩生成 ZIP 更新包..."
mkdir -p "$OTA_DIR"
ZIP_NAME="zhimai-web-${VERSION}.zip"
ZIP_PATH="$OTA_DIR/$ZIP_NAME"
rm -f "$ZIP_PATH"
(cd "$OUT_DIR" && zip -qr "$ZIP_PATH" .)

echo "[3/4] 正在计算 SHA-256 并原子更新 latest.json..."
SHA256="$(sha256sum "$ZIP_PATH" | awk '{print $1}')"
SIZE_BYTES="$(stat -c%s "$ZIP_PATH" 2>/dev/null || stat -f%z "$ZIP_PATH")"
PUBLISHED_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

python3 - "$OTA_DIR/latest.json" "$VERSION" "$MIN_NATIVE_CODE" "$NOTES" "$MANDATORY" "$ZIP_NAME" "$SHA256" "$SIZE_BYTES" "$PUBLISHED_AT" <<'PY'
import json, os, sys
target, ver, min_code, notes, mandatory, fname, sha, size, pub = sys.argv[1:]
payload = {
    "version": ver,
    "minNativeVersionCode": int(min_code),
    "releaseNotes": notes,
    "mandatory": mandatory == "true",
    "fileName": fname,
    "sha256": sha,
    "sizeBytes": int(size),
    "publishedAt": pub,
}
tmp = target + ".tmp"
with open(tmp, "w", encoding="utf-8") as fh:
    json.dump(payload, fh, ensure_ascii=False, indent=2)
os.replace(tmp, target)
PY

echo "[4/4] 发布成功！已安装的安卓端「智脉笔记」下次打开将自动弹窗提示更新至 v${VERSION}。"
echo "  更新包 : $ZIP_PATH (${SIZE_BYTES} bytes)"
echo "  SHA256 : $SHA256"
echo "  清单   : $OTA_DIR/latest.json"
