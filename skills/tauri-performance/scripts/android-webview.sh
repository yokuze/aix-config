#!/bin/bash
# Prepares an Android device for a measurement of a Tauri app's WebView and prints the
# state that decides whether the measurement can run.
#
#    android-webview.sh <package> [local port] [deep link URL]
#
# It restarts the app, opens the deep link when one is given, and forwards the WebView's
# DevTools socket to the local port (default 9222) for `cdp.mjs`. The socket name has the
# app's process id, so run this again after each app restart. With `RESTART=0` it does
# not restart the app.
set -u

PACKAGE="${1:?usage: android-webview.sh <package> [local port] [deep link URL]}"
PORT="${2:-9222}"
URL="${3:-}"
START_WAIT_SECONDS="${START_WAIT_SECONDS:-8}"

LOCKED="$(adb shell dumpsys trust | grep -c 'deviceLocked=1')"
WAKEFULNESS="$(adb shell dumpsys power | grep -oE 'mWakefulness=[A-Za-z]+' | head -1)"

printf 'power: %s, locked users: %s\n' "$WAKEFULNESS" "$LOCKED"

if [ "$LOCKED" != "0" ]; then
   printf 'The device is locked. Its WebView is paused. Ask the user to unlock it.\n'
   exit 1
fi

adb forward --remove "tcp:$PORT" >/dev/null 2>&1

# RESTART=0 attaches to the running app and leaves it as it is.
if [ "${RESTART:-1}" = "1" ]; then
   adb shell am force-stop "$PACKAGE"

   if [ -n "$URL" ]; then
      adb shell am start -a android.intent.action.VIEW -d "'$URL'" "$PACKAGE" >/dev/null
   else
      adb shell monkey -p "$PACKAGE" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
   fi

   sleep "$START_WAIT_SECONDS"
fi

PID="$(adb shell pidof "$PACKAGE")"

if [ -z "$PID" ]; then
   printf 'The app is not running.\n'
   exit 1
fi

adb forward "tcp:$PORT" "localabstract:webview_devtools_remote_$PID" >/dev/null
printf 'pid %s, DevTools on http://127.0.0.1:%s/json\n' "$PID" "$PORT"
printf 'focus: %s\n' "$(adb shell dumpsys window | grep -o 'mCurrentFocus=.*')"
printf 'device pixels for each CSS pixel: %s\n' "$(adb shell wm density | grep -o '[0-9]*$' | tail -1 | awk '{ print $1 / 160 }')"
