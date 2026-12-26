#!/bin/bash
# Glimpse (MotoGPS) —— iOS 16 兼容版一键编译脚本
# 用法：
#   chmod +x build_ios16_onekey.sh
#   ./build_ios16_onekey.sh                      # 产出未签名 IPA（需自行重签）
#   TEAM_ID=你的AppleTeamID ./build_ios16_onekey.sh   # 顺带产出 development 签名 IPA
#
# 产物默认输出到 ~/Desktop/Glimpse-iOS16/
# 前置条件：macOS + 完整 Xcode 16+（命令行工具指向 Xcode）、Homebrew
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")" && pwd)"
IOS_DIR="$REPO_ROOT/platforms/ios"
OUT_DIR="${OUT_DIR:-$HOME/Desktop/Glimpse-iOS16}"
TEAM_ID="${TEAM_ID:-}"
BUNDLE_ID="${BUNDLE_ID:-org.example.motogps}"

echo "=================================================="
echo " Glimpse iOS 16 一键编译"
echo " 仓库: $REPO_ROOT"
echo " 输出: $OUT_DIR"
echo "=================================================="

# ---------- 0. 环境检查 ----------
if [[ "$(uname)" != "Darwin" ]]; then
  echo "错误：本脚本必须在 macOS 上运行。" >&2
  exit 1
fi
if ! xcode-select -p >/dev/null 2>&1 || [[ "$(xcode-select -p)" != *"Xcode.app"* ]]; then
  echo "提示：当前命令行工具可能不是完整 Xcode，尝试切换…" >&2
  sudo xcode-select -s /Applications/Xcode.app 2>/dev/null || true
fi
xcodebuild -version

# ---------- 1. 确认部署目标是 iOS 16 ----------
TARGET_IOS="$(grep -A2 'deploymentTarget:' "$IOS_DIR/project.yml" | grep 'iOS:' | head -1 | sed -E 's/.*iOS: *"([0-9.]+)".*/\1/')"
echo "工程部署目标: iOS $TARGET_IOS"
if [[ "$TARGET_IOS" != "16.0" ]]; then
  echo "警告：project.yml 的部署目标不是 16.0（当前 $TARGET_IOS）。" >&2
fi

# ---------- 2. 安装 / 检查 XcodeGen ----------
if ! command -v xcodegen >/dev/null 2>&1; then
  echo "未找到 xcodegen，尝试用 Homebrew 安装…"
  if command -v brew >/dev/null 2>&1; then
    brew install xcodegen
  else
    echo "错误：请先安装 Homebrew，或手动执行 brew install xcodegen" >&2
    exit 1
  fi
else
  echo "xcodegen: $(xcodegen --version)"
fi

# ---------- 3. 生成 Xcode 工程 ----------
echo ">>> 生成 Xcode 工程（XcodeGen）"
(cd "$IOS_DIR" && xcodegen generate --spec project.yml)

# ---------- 4. 编译（未签名）----------
mkdir -p "$OUT_DIR"
DERIVED="$OUT_DIR/DerivedData"
echo ">>> 编译 Release-iphoneos（未签名）"
xcodebuild \
  -project "$IOS_DIR/MotoGPS.xcodeproj" \
  -scheme MotoGPS \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$DERIVED" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO DEVELOPMENT_TEAM= \
  clean build

APP_PATH="$DERIVED/Build/Products/Release-iphoneos/Glimpse.app"
if [[ ! -d "$APP_PATH" ]]; then
  echo "错误：编译产物不存在：$APP_PATH" >&2
  exit 1
fi

# ---------- 5. 校验最低系统版本 ----------
MIN_OS="$(/usr/libexec/PlistBuddy -c 'Print :MinimumOSVersion' "$APP_PATH/Info.plist")"
echo "编译产物 MinimumOSVersion = $MIN_OS"
if [[ "$MIN_OS" != "16.0" ]]; then
  echo "警告：产物最低系统版本不是 16.0（当前 $MIN_OS），iOS 16 设备可能无法安装。" >&2
fi

VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP_PATH/Info.plist")"
BUILD="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$APP_PATH/Info.plist")"

# ---------- 6. 打包未签名 IPA ----------
STAGING="$(mktemp -d)"
trap 'rm -rf "$STAGING"' EXIT
mkdir -p "$STAGING/Payload"
ditto "$APP_PATH" "$STAGING/Payload/Glimpse.app"
UNSIGNED_IPA="$OUT_DIR/Glimpse-${VERSION}-${BUILD}-ios16-unsigned.ipa"
ditto -c -k --keepParent "$STAGING/Payload" "$UNSIGNED_IPA"
echo ">>> 未签名 IPA: $UNSIGNED_IPA"

# ---------- 7. 可选：development 签名（可直接安装）----------
if [[ -n "$TEAM_ID" ]]; then
  echo ">>> 使用 TEAM_ID=$TEAM_ID 进行 development 签名"
  SIGN_DIR="$OUT_DIR/Signed"
  mkdir -p "$SIGN_DIR"
  cat > "$SIGN_DIR/exportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>development</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>${TEAM_ID}</string>
</dict>
</plist>
EOF
  xcodebuild \
    -project "$IOS_DIR/MotoGPS.xcodeproj" \
    -scheme MotoGPS \
    -configuration Release \
    -destination 'generic/platform=iOS' \
    -derivedDataPath "$SIGN_DIR/DerivedData" \
    CODE_SIGNING_ALLOWED=YES CODE_SIGNING_REQUIRED=YES \
    DEVELOPMENT_TEAM="$TEAM_ID" \
    PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID" \
    -allowProvisioningUpdates \
    archive -archivePath "$SIGN_DIR/Glimpse.xcarchive"
  xcodebuild -exportArchive \
    -archivePath "$SIGN_DIR/Glimpse.xcarchive" \
    -exportOptionsPlist "$SIGN_DIR/exportOptions.plist" \
    -exportPath "$SIGN_DIR/export"
  echo ">>> 已签名 IPA 输出目录: $SIGN_DIR/export"
else
  cat > "$OUT_DIR/exportOptions.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>development</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>REPLACE_WITH_YOUR_TEAM_ID</string>
</dict>
</plist>
EOF
  echo ">>> 已生成 exportOptions.plist 模板；如需签名，设置 TEAM_ID 重跑，"
  echo "    或用 AltStore/Sideloadly 等对未签名 IPA 重签安装。"
fi

(cd "$OUT_DIR" && shasum -a 256 "$(basename "$UNSIGNED_IPA")" > SHA256SUMS.txt)

echo "=================================================="
echo " 完成！输出目录: $OUT_DIR"
echo " - $(basename "$UNSIGNED_IPA")（未签名，iOS 16 兼容）"
echo " - SHA256SUMS.txt"
echo "=================================================="
