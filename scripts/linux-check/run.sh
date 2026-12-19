#!/bin/bash
# Runs as root in a fresh Ubuntu or Debian container with nothing else
# installed. Installs the .deb the way the README says (apt install ./<file>
# in the Downloads folder), checks that every library the app and WebKit's
# processes link resolves, then starts the app as the desktop entry would and
# looks at what it did.
# Usage: run.sh <folder with the .deb> <output folder>
set -u
deb_dir=$1
out=$2
mkdir -p "$out"
report=$out/report.txt
: >"$report"
failed=0
note() { echo "$*" | tee -a "$report"; }
fail() {
  note "FAIL: $*"
  failed=1
}
installed() { dpkg-query -W -f '${db:Status-Abbrev}${Package}\n' | sed -n 's/^ii //p' | sort; }

# shellcheck source=/dev/null
. /etc/os-release
note "system: $PRETTY_NAME"
export DEBIAN_FRONTEND=noninteractive

deb=$(find "$deb_dir" -name '*.deb' | head -1)
if [ -z "$deb" ]; then
  fail "no .deb in $deb_dir"
  exit 1
fi
name=$(basename "$deb")
note "package: $name"

# A user with the distribution's own defaults for a home, as on a desktop.
useradd -m -s /bin/bash test_user
user_home=/home/test_user
note "home mode: $(stat -c %a "$user_home")"
mkdir -p "$user_home/Downloads"
cp "$deb" "$user_home/Downloads/"
chown -R test_user:test_user "$user_home/Downloads"

installed >"$out/packages-before.txt"
note "packages before: $(wc -l <"$out/packages-before.txt")"

note "== apt install"
apt-get update >"$out/apt-update.log" 2>&1 || fail "apt-get update"
# `sudo apt install ./<file>` in the README; root needs no sudo here.
if (cd "$user_home/Downloads" && apt install -y "./$name") >"$out/apt-install.log" 2>&1; then
  note "apt install: ok"
else
  fail "apt install (see apt-install.log)"
fi
grep -E "newly installed|Need to get|additional disk space|Installing:|Download size|Space needed" \
  "$out/apt-install.log" | tee -a "$report"
# The notice apt gives when `_apt` cannot read the file in the home.
grep -i "unsandboxed" "$out/apt-install.log" | tee -a "$report"
installed >"$out/packages-after.txt"
comm -13 "$out/packages-before.txt" "$out/packages-after.txt" >"$out/packages-added.txt"
note "packages added: $(wc -l <"$out/packages-added.txt")"

note "== libraries"
for f in /usr/bin/maskette /usr/lib/Maskette/gstreamer-1.0/*.so /usr/lib/*/webkit2gtk-4.1/WebKit*Process; do
  if [ ! -e "$f" ]; then
    fail "missing: $f"
    continue
  fi
  missing=$(ldd "$f" 2>&1 | grep "not found")
  if [ -n "$missing" ]; then
    fail "$f: $missing"
  else
    note "ok: $f"
  fi
done
if [ -e /usr/share/doc/maskette/copyright ]; then
  note "license: $(head -1 /usr/share/doc/maskette/copyright)"
else
  fail "no /usr/share/doc/maskette/copyright"
fi
grep -E "^(Exec|Name|Categories)=" /usr/share/applications/Maskette.desktop | tee -a "$report"

note "== launch"
# Tools for this check only, added after the libraries were looked at.
apt-get install -y --no-install-recommends xvfb xauth dbus iproute2 procps curl \
  >"$out/apt-tools.log" 2>&1 || fail "installing the check's tools"
Xvfb :99 -screen 0 1280x800x24 -nolisten tcp >"$out/xvfb.log" 2>&1 &
sleep 2
# As a desktop session would: a runtime folder and a session bus, and only
# what the desktop entry gives (Exec=maskette, no terminal, a plain PATH).
uid=$(id -u test_user)
mkdir -p "/run/user/$uid"
chown test_user:test_user "/run/user/$uid"
chmod 700 "/run/user/$uid"
runuser -u test_user -- env -i HOME="$user_home" USER=test_user LOGNAME=test_user SHELL=/bin/bash \
  PATH=/usr/bin:/bin LANG=C.UTF-8 DISPLAY=:99 XDG_RUNTIME_DIR="/run/user/$uid" \
  setsid dbus-run-session -- maskette >"$out/maskette.log" 2>&1 </dev/null &
port=
for _ in $(seq 1 60); do
  sleep 1
  port=$(ss -ltnp 2>/dev/null | grep '"maskette"' | grep -oE '127\.0\.0\.1:[0-9]+' | head -1)
  [ -n "$port" ] && break
done
if [ -n "$port" ]; then
  note "backend: listening on $port"
else
  fail "the app did not start its backend"
fi
sleep 10
# 401 without the token the window has: the backend answers.
[ -n "$port" ] && note "health without a token: $(curl -s -o /dev/null -w '%{http_code}' "http://$port/api/health")"
note "web processes:"
pgrep -a -f 'WebKit(Web|Network)Process' | grep -oE 'WebKit[A-Za-z]+Process' | sort | uniq -c | tee -a "$report"
if [ -n "$port" ]; then
  conns=$(ss -tnp 2>/dev/null | grep "$port" | grep -oE 'users:\(\("[^"]+"' | sort | uniq -c)
  note "connections to the backend:"
  note "${conns:-  (none)}"
  echo "$conns" | grep -q WebKitNetwork || fail "the window did not reach the backend"
fi
data=$user_home/.local/share/app.maskette
if [ -d "$data" ]; then
  note "data:"
  find "$data" -maxdepth 2 | sed "s#$user_home#~#" | head -20 | tee -a "$report"
else
  fail "no $data"
fi
pkill -x maskette
sleep 2
note "== log (last lines)"
tail -20 "$out/maskette.log" | tee -a "$report"

chmod -R a+rX "$out"
if [ "$failed" = 0 ]; then note "RESULT: ok"; else note "RESULT: failed"; fi
exit "$failed"
