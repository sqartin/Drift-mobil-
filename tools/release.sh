#!/usr/bin/env bash
# Builds the release files into release/:
#   KAZE-Drift-v<ver>.apk / -play.aab                 real ads (KAZE Drift's AdMob units)
#   KAZE-Drift-v<ver>-test-ads.apk / -test-ads-play.aab  Google's test ads only ("Test Ad", safe to click)
# The test build's versionCode is one below the live one (android/app/build.gradle). The APKs are signed with the
# debug key (side-loading), the AABs with the upload key from android/keystore.properties (Google Play).
set -euo pipefail
cd "$(dirname "$0")/.."
BT=$(ls -d "${ANDROID_HOME:-/opt/android-sdk}"/build-tools/* | tail -1)
VER=$(sed -n 's/^def appVersionName = "\(.*\)"/\1/p' android/app/build.gradle)
TMP=$(mktemp -d)
mkdir -p release

build() { # $1: live | test
  local suffix="" vite_env="" gradle_arg=""
  if [ "$1" = test ]; then suffix="-test-ads"; vite_env=1; gradle_arg="-PadsTest=true"; fi
  VITE_ADS_TEST=$vite_env npm run build
  npx cap sync android
  for i in 1 2 3; do
    (cd android && ./gradlew assembleRelease bundleRelease -q $gradle_arg) && break
    [ "$i" = 3 ] && exit 1; echo "gradle failed, retrying"; sleep 30
  done
  "$BT/zipalign" -f -p 4 android/app/build/outputs/apk/release/app-release.apk "$TMP/aligned.apk"
  "$BT/apksigner" sign --ks ~/.android/debug.keystore --ks-pass pass:android --ks-key-alias androiddebugkey \
    --out "release/KAZE-Drift-v$VER$suffix.apk" "$TMP/aligned.apk"
  rm -f release/*.idsig
  cp android/app/build/outputs/bundle/release/app-release.aab "release/KAZE-Drift-v$VER$suffix-play.aab"
  echo "built release/KAZE-Drift-v$VER$suffix.apk and -play.aab"
}

build test
build live   # last, so the android project is left with the live build
rm -rf "$TMP"
