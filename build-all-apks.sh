#!/bin/bash
# Builds release APKs for the customer, rider and shop-owner apps and (optionally) installs them
# on a phone connected by USB (USB debugging on). Run from anywhere:
#   bash /Users/apple/Documents/citysante/build-all-apks.sh            # build + install
#   bash /Users/apple/Documents/citysante/build-all-apks.sh build      # build only
#   bash /Users/apple/Documents/citysante/build-all-apks.sh rider      # one app (customer | rider | shop-owner)

set -e
ROOT="/Users/apple/Documents/citysante"
OUT="$HOME/Desktop/Isanthe-APKs"
export JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home
export ANDROID_HOME=~/Library/Android/sdk
ADB="$ANDROID_HOME/platform-tools/adb"

MODE="all"
APPS=(customer rider shop-owner)
case "$1" in
  build) MODE="build" ;;
  customer|rider|shop-owner) APPS=("$1") ;;
esac

mkdir -p "$OUT"
DONE=()

for app in "${APPS[@]}"; do
  echo ""
  echo "================  $app  ================"
  cd "$ROOT/mobile/$app"
  npm install --no-audit --no-fund
  npx expo prebuild --platform android --clean
  echo "sdk.dir=$ANDROID_HOME" > android/local.properties
  (cd android && ./gradlew assembleRelease)
  cp android/app/build/outputs/apk/release/app-release.apk "$OUT/isanthe-$app.apk"
  echo "Built: $OUT/isanthe-$app.apk"
  DONE+=("$app")
done

if [ "$MODE" = "all" ]; then
  if "$ADB" devices | grep -w device >/dev/null; then
    for app in "${DONE[@]}"; do
      echo "Installing $app ..."
      # -r keeps data. If it fails with a signature mismatch, uninstall the old app on the phone first.
      "$ADB" install -r "$OUT/isanthe-$app.apk" || echo "!! Install of $app failed (uninstall the old app first)"
    done
  else
    echo "No phone detected by adb. APKs are in $OUT — copy them to the phone and install."
  fi
fi

echo ""
echo "All done. APKs: $OUT"
