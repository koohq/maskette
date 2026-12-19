#!/bin/bash
# Installs Maskette from its .dmg on a GitHub macOS runner the way a user
# would, and drives it through the accessibility API (ax.swift): what
# Gatekeeper shows for the ad-hoc signed app in English, Japanese and
# Chinese; whether the window reaches the backend, finds CLIs that only the
# login shell's PATH has, opens the sample in the editor and saves
# downloads; whether an API key saved in the Keychain still reads after an
# update re-signs the app; and what WebGL does in a plain WKWebView. Every step leaves a screenshot and accessibility dumps in the
# output folder, and report.txt says what happened. A step that fails is
# noted and the rest still run; the summary at the end lists the main steps
# that did not work, and any of them fails the job.
#
# Usage: run.sh <folder with the .dmg> <ax tool> <output folder>
set -u

dmg_dir=$1
ax=$2
here=$(cd "$(dirname "$0")" && pwd)
out=$3
mkdir -p "$out"
report=$out/report.txt
: >"$report"

app=/Applications/Maskette.app
volume=/Volumes/Maskette
id=app.maskette
ui_agent=com.apple.coreservices.uiagent
dmg_agent=com.apple.frameworks.diskimages.diuiagent
system_settings=com.apple.systempreferences
security_agent=com.apple.SecurityAgent
local_auth=com.apple.LocalAuthentication.UIAgent
notifications=com.apple.UserNotificationCenter
privacy_pane=x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension
data="$HOME/Library/Application Support/$id"

note() { printf '%s\n' "$*" | tee -a "$report"; }
# What did not work, for the summary at the end; any of it fails the job.
failures=""
failed() {
  note "FAILED: $*"
  failures="$failures
- $*"
}
summary() {
  section "Summary"
  if [ -z "$failures" ]; then
    note "every step worked"
    exit 0
  fi
  note "what did not work:$failures"
  exit 1
}
section() {
  note ""
  note "== $*"
}
# Runs a command, noting it and its output.
run() {
  note "\$ $*"
  "$@" 2>&1 | tee -a "$report"
  return "${PIPESTATUS[0]}"
}
press() { run "$ax" press "$@"; }

shots=0
# A screenshot, the apps that have windows, and a dump of each app named.
shot() {
  local name bundle
  shots=$((shots + 1))
  name=$(printf '%02d-%s' "$shots" "$1")
  shift
  screencapture -x "$out/$name.png" || note "screencapture failed"
  "$ax" apps >"$out/$name.apps.txt" 2>&1
  for bundle in "$@"; do
    "$ax" dump "$bundle" >"$out/$name.$bundle.txt" 2>&1
  done
  note "-> $name"
}

# The language of the apps started from now on, and of the agents that
# show Gatekeeper's dialogs and the Finder. The dialog agent outlived
# killall once and kept the language it started with, so it is restarted
# through launchd too, and notes whether it really was.
set_language() {
  local before after
  defaults write -g AppleLanguages -array "$1"
  defaults write -g AppleLocale "$2"
  before=$(pgrep -x CoreServicesUIAgent | tr '\n' ' ')
  killall CoreServicesUIAgent "System Settings" Finder 2>/dev/null
  launchctl kickstart -k "gui/$(id -u)/com.apple.coreservices.uiagent" >/dev/null 2>&1
  sleep 3
  after=$(pgrep -x CoreServicesUIAgent | tr '\n' ' ')
  if [ -n "$before" ] && [ "$before" = "$after" ]; then
    sudo killall CoreServicesUIAgent 2>&1 | tee -a "$report"
    sleep 3
    after=$(pgrep -x CoreServicesUIAgent | tr '\n' ' ')
  fi
  note "languages: $(defaults read -g AppleLanguages 2>&1 | tr -d ' \n'), dialog agent: ${before:-none} -> ${after:-none}"
}

app_pid() { pgrep -f "$app/Contents/MacOS/" | head -1; }
# Opens the app as a double-click does, without waiting for open: it does
# not return while Gatekeeper's dialog is up.
opener=""
launch() {
  local target=${1:-$app}
  note "\$ open $target &"
  open "$target" >>"$report" 2>&1 &
  opener=$!
}
# Waits up to $1 seconds for that open to return, and notes how it ended.
launched() {
  local status
  [ -n "$opener" ] || return 0
  for _ in $(seq "$1"); do
    kill -0 "$opener" 2>/dev/null || break
    sleep 1
  done
  if kill -0 "$opener" 2>/dev/null; then
    note "open had not returned after $1 s; stopping it"
    kill "$opener" 2>/dev/null
  fi
  wait "$opener" 2>/dev/null
  status=$?
  note "open returned $status"
  opener=""
}
quit_app() {
  local pid
  pid=$(app_pid)
  if [ -n "$pid" ]; then
    kill "$pid"
    sleep 3
  fi
}

sample="サンプル：猫耳の女の子"
# Back to the project list, starting the app again if a download took the
# window away from Maskette's own page.
to_list() {
  if "$ax" wait "$id" 5 "$sample" >/dev/null 2>&1; then return 0; fi
  press "$id" "全てのプロジェクト" "All projects" "所有项目"
  if "$ax" wait "$id" 10 "$sample" >/dev/null 2>&1; then return 0; fi
  note "the window shows no project list; starting the app again"
  quit_app
  launch
  run "$ax" wait "$id" 60 "$sample"
  launched 10
}

# As a browser marks what it downloads.
quarantine() {
  run xattr -w com.apple.quarantine "0083;$(printf %x "$(date +%s)");Safari;$(uuidgen)" "$1"
}

section "Runner"
run sw_vers
run uname -m
run spctl --status
if spctl --status 2>&1 | grep -q disabled; then
  run sudo spctl --master-enable
  run spctl --status
fi
run "$ax" trusted
run dscl . -read "/Users/$USER" UserShell
note "$(system_profiler SPDisplaysDataType 2>/dev/null | grep -E 'Chipset Model|Metal|Resolution|UI Looks like')"
note "codex: $(command -v codex || echo none), claude: $(command -v claude || echo none)"

section "Install from the .dmg (Japanese)"
dmg=$(ls "$dmg_dir"/*.dmg | head -1)
note "dmg: $dmg"
quarantine "$dmg"
set_language ja ja_JP
run open "$dmg"
# The .dmg should mount without asking to accept a license. An older one
# asked to accept the GPL; accept it so the rest can still be tried.
asked=no
for _ in $(seq 60); do
  [ -d "$volume/Maskette.app" ] && break
  if [ "$asked" = no ] && "$ax" wait "$dmg_agent" 1 "Agree" "同意する" >/dev/null 2>&1; then
    asked=yes
    sleep 1
    shot dmg-license "$dmg_agent"
    press "$dmg_agent" "Agree" "同意する"
  fi
  sleep 1
done
note "license agreement shown: $asked"
[ "$asked" = no ] || failed "the .dmg asked to accept the license"
sleep 4
shot dmg-window com.apple.finder
if [ ! -d "$volume/Maskette.app" ]; then
  failed "the .dmg did not open from the Finder"
  note "\$ yes | hdiutil attach -nobrowse $dmg"
  yes | hdiutil attach -nobrowse "$dmg" 2>&1 | tail -3 | tee -a "$report"
fi
run ditto "$volume/Maskette.app" "$app"
if [ ! -d "$app" ]; then
  failed "the app could not be installed; nothing else can be tried"
  summary
fi
if [ -f "$app/Contents/Resources/LICENSE" ]; then
  note "the GPL text is in the app: $(head -1 "$app/Contents/Resources/LICENSE")"
else
  failed "the GPL text is not in the app"
fi
run xattr -l "$app"
if ! xattr -p com.apple.quarantine "$app" >/dev/null 2>&1; then
  note "the copy is not quarantined; marking it as a download would be"
  quarantine "$app"
fi
run hdiutil detach "$volume" || run hdiutil detach -force "$volume"

section "Gatekeeper"
run spctl --assess --type execute -vvv "$app"
run codesign -dvv "$app"
for language in "en en_US" "ja ja_JP" "zh-Hans zh_CN"; do
  set -- $language
  section "Gatekeeper ($1)"
  set_language "$1" "$2"
  launch
  sleep 6
  shot "gatekeeper-$1" "$ui_agent"
  press "$ui_agent" "Done" "完了" "完成"
  launched 10
  if [ -n "$(app_pid)" ]; then
    note "the app started: Gatekeeper did not stop it"
    quit_app
  fi
  run open "$privacy_pane"
  sleep 6
  run "$ax" scroll "$system_settings" "Open Anyway" "このまま開く" "仍要打开"
  sleep 1
  shot "privacy-$1" "$system_settings"
done

section "Open Anyway (ja)"
set_language ja ja_JP
run open "$privacy_pane"
sleep 6
run "$ax" scroll "$system_settings" "このまま開く"
press "$system_settings" "このまま開く"
sleep 4
shot open-anyway-1 "$system_settings" "$ui_agent" "$security_agent" "$local_auth"
# It asks once more, in a dialog like the first one.
press "$ui_agent" "このまま開く" "Open Anyway"
sleep 6
shot open-anyway-2 "$system_settings" "$ui_agent" "$security_agent" "$local_auth"
# No password is given: cancel any prompt for one.
asked_password=no
for agent in "$security_agent" "$local_auth"; do
  if "$ax" wait "$agent" 1 "パスワード" "password" >/dev/null 2>&1; then
    asked_password=yes
    note "$agent asked for a password; it is cancelled"
  fi
done
press "$security_agent" "キャンセル" "Cancel"
press "$local_auth" "キャンセル" "Cancel"
sleep 2
if [ -n "$(app_pid)" ]; then
  note "the app started after Open Anyway"
  run "$ax" wait "$id" 60 "$sample" "Sample: cat-eared girl" "示例：猫耳女孩" || note "its window showed no project list"
  shot opened-anyway "$id"
  quit_app
elif [ "$asked_password" = yes ]; then
  note "the app did not start, as no password was given"
else
  note "the app did not start after Open Anyway"
fi
# A dialog left up keeps the app waiting for Gatekeeper (error -10673).
press "$ui_agent" "完了" "Done" "キャンセル" "Cancel"
killall "System Settings" 2>/dev/null

section "Launch (ja)"
quit_app
rm -rf "$data" "$HOME/Library/WebKit/$id" "$HOME/Library/Caches/$id"
run xattr -dr com.apple.quarantine "$app"
# CLIs that only the login shell's PATH has, as with Homebrew or npm.
fake=$HOME/maskette-check-cli
mkdir -p "$fake"
for name in codex claude; do
  printf '#!/bin/sh\necho "fake %s: $*"\necho "PATH=$PATH"\nexit 3\n' "$name" >"$fake/$name"
  chmod +x "$fake/$name"
done
for rc in .zshrc .zprofile .bash_profile .bashrc; do
  printf '\nexport PATH="%s:$PATH"\n' "$fake" >>"$HOME/$rc"
done
set_language ja ja_JP
started=$SECONDS
launch
run "$ax" wait "$id" 90 "$sample" "Sample: cat-eared girl" "示例：猫耳女孩" || failed "the project list with the sample did not show"
note "the list showed after $((SECONDS - started)) s"
launched 10
sleep 3
shot home "$id" "$ui_agent"
pid=$(app_pid)
note "app pid: ${pid:-none}"
if [ -n "$pid" ]; then
  ps -wwE -o command= -p "$pid" | tr ' ' '\n' | grep -E '^(PATH|SHELL|LANG|HOME)=' | tee -a "$report"
fi

section "Export the sample (.maskette)"
press "$id" "プロジェクトの操作" "Project actions" "项目操作"
sleep 1
press "$id" "エクスポート（.maskette）" ".maskette"
sleep 6
shot export "$id" "$notifications"
press "$notifications" "許可" "Allow" "OK"
sleep 3
run ls -la "$HOME/Downloads"
ls "$HOME"/Downloads/*.maskette >/dev/null 2>&1 || failed "the export saved no .maskette in Downloads"

section "Open the sample in the editor"
to_list
press "$id" "$sample"
run "$ax" wait "$id" 30 "front-1" || failed "the sample did not open"
sleep 2
shot workspace "$id"
started=$SECONDS
press "$id" "front-1"
run "$ax" wait "$id" 120 "キーポイント認識済み" "Landmarks ready" "关键点已识别" || failed "the landmarks of front-1 were not ready"
note "landmarks after $((SECONDS - started)) s"
sleep 2
shot editor "$id"
note "the canvas shows no image on the runner: its WebGL draws but never reaches the screen (see the WKWebView step)"

section "Download the version"
press "$id" "ダウンロード" "Download" "下载"
sleep 6
shot download "$id" "$notifications"
press "$notifications" "許可" "Allow" "OK"
sleep 3
run ls -la "$HOME/Downloads"
ls "$HOME"/Downloads | grep -q -v -E "\.maskette$|^\.localized$" || failed "the version download saved nothing in Downloads"

section "Settings"
if ! "$ax" wait "$id" 5 "front-1" >/dev/null 2>&1; then
  note "the window left the project after the download"
  to_list
fi
press "$id" "設定" "Settings" "设置"
run "$ax" wait "$id" 20 "チャットアシスタント" "Chat assistant" "对话助手" || failed "Settings did not open"
sleep 2
shot settings "$id"
# Each CLI's row: its button, its name, then what the app found.
rows=$(grep -h -A2 -E "AXRadioButton t=(Codex CLI|Claude Code CLI) " "$out"/*-settings."$id".txt | grep -v "^--$" | sed 's/^ *//')
printf '%s\n' "$rows" | tee -a "$report"
if [ "$(printf '%s\n' "$rows" | grep -c -E "v=(利用可能|Available|可用) @")" -ge 2 ]; then
  note "Settings found the CLIs that only the login shell's PATH has"
else
  failed "Settings did not find the CLIs that only the login shell's PATH has"
fi

# API keys live in the Keychain. An ad-hoc signature is bound to the app's
# exact code, so an update re-signs it as another app: does macOS then ask
# before the new version may read the key the old one saved? The settings
# store reads every key when the app starts.
section "API key in the Keychain"
key_field="OpenRouter の API キー"
run "$ax" scroll "$id" "$key_field"
# A made-up key: nothing reads it but the app.
run "$ax" type "$id" "$key_field" "test-key-0123456789abcdef"
press "$id" "保存" "Save" "保存"
if run "$ax" wait "$id" 15 "設定済み" "Set " "已设置"; then
  note "the key was saved"
else
  failed "the key was not saved"
fi
shot key-saved "$id" "$security_agent"
# Its attributes only: -g or -w would print the key.
run security find-generic-password -s "$id" -a "api_key:openrouter.ai"

section "Keychain after an update"
quit_app
cdhash() { codesign -dvvv "$app" 2>&1 | sed -n 's/^CDHash=//p'; }
before=$(cdhash)
# What an update changes: the version, and so the signature.
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion 0.1.4.1" "$app/Contents/Info.plist" ||
  /usr/libexec/PlistBuddy -c "Add :CFBundleVersion string 0.1.4.1" "$app/Contents/Info.plist"
run codesign --force --sign - --preserve-metadata=entitlements,flags,runtime "$app"
note "code hash before: $before, after: $(cdhash)"
started=$SECONDS
launch
sleep 8
asked_keychain=no
if "$ax" wait "$security_agent" 3 "キーチェーン" "keychain" "钥匙串" >/dev/null 2>&1; then
  asked_keychain=yes
  note "macOS asked before the re-signed app could read the Keychain"
else
  note "macOS did not ask for the Keychain"
fi
shot keychain-after-update "$id" "$security_agent"
if "$ax" wait "$id" 2 "$sample" "Sample: cat-eared girl" "示例：猫耳女孩" >/dev/null 2>&1; then
  note "the project list showed while the question was up"
else
  note "the project list did not show while the question was up"
fi
# Answer every question with Deny: the login password is not known here.
denied=0
while [ "$denied" -lt 6 ] && "$ax" wait "$security_agent" 2 "キーチェーン" "keychain" "钥匙串" >/dev/null 2>&1; do
  press "$security_agent" "拒否" "Deny" "拒绝"
  denied=$((denied + 1))
  sleep 2
done
note "questions denied: $denied"
if run "$ax" wait "$id" 60 "$sample" "Sample: cat-eared girl" "示例：猫耳女孩"; then
  note "the list showed $((SECONDS - started)) s after the start"
else
  failed "the re-signed app showed no project list"
fi
launched 10
press "$id" "設定" "Settings" "设置"
if run "$ax" wait "$id" 20 "チャットアシスタント" "Chat assistant" "对话助手"; then
  sleep 2
  shot settings-after-update "$id"
  grep -h -o -E "t=OpenRouter の API キー[^@]*" "$out"/*-settings-after-update."$id".txt | head -2 | tee -a "$report"
fi
[ "$asked_keychain" = yes ] || [ "$denied" -gt 0 ] || note "(no Keychain question: the key read as before)"

section "Logs"
quit_app
run ls -la "$data"
log show --last 30m --style compact \
  --predicate 'process == "maskette" || (process BEGINSWITH "com.apple.WebKit" && (messageType == error || messageType == fault))' \
  >"$out/system-log.txt" 2>&1
note "system log: $(wc -l <"$out/system-log.txt") lines"
for crash in "$HOME"/Library/Logs/DiagnosticReports/*askette*; do
  [ -e "$crash" ] && cp "$crash" "$out/" && note "crash report: $crash"
done
# The runner's virtual GPU draws WebGL but does not put it on the screen, so
# the editor's canvas looks empty there. A plain WKWebView, as Tauri gives the
# app, shows a test page: its results say what WebKit can do, and the
# screenshot shows which canvases reach the screen.
section "WebGL in a plain WKWebView"
page=$HOME/maskette-webgl.html
cp "$here/webgl.html" "$page"
viewer=$HOME/WebViewCheck.app
viewer_id=app.maskette.webviewcheck
mkdir -p "$viewer/Contents/MacOS"
cat >"$viewer/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>$viewer_id</string>
  <key>CFBundleExecutable</key><string>WebViewCheck</string>
  <key>CFBundleName</key><string>WebViewCheck</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict></plist>
PLIST
if run swiftc -O -o "$viewer/Contents/MacOS/WebViewCheck" "$here/webview.swift"; then
  run open "$viewer" --args "$page"
  run "$ax" wait "$viewer_id" 60 "webgl: done" || note "the web view showed no result"
  sleep 2
  shot webview "$viewer_id"
  grep -h -o -E "[tv]=(context|webgl)[^@]*" "$out"/*-webview."$viewer_id".txt | sort -u | tee -a "$report"
  pkill -f "$viewer/Contents/MacOS/" 2>/dev/null
else
  note "the web view could not be built"
fi

summary
