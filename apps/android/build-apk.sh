#!/usr/bin/env bash
# Manual debug APK build (equivalent output to ./gradlew assembleDebug).
# Used because this environment's egress proxy resets Java/Gradle plugin
# downloads while curl works; see BUILD-PROOF.md. Toolchain in ~/workspace/tools.
set -euo pipefail
export JAVA_HOME="${JAVA_HOME:-$HOME/workspace/tools/jdk}"
export PATH="$JAVA_HOME/bin:$PATH"
SDK="${ANDROID_HOME:-$HOME/workspace/tools/android-sdk}"
BT="$SDK/build-tools/34.0.0"
ANDROID_JAR="$SDK/platforms/android-34/android.jar"
KOTLINC="$HOME/workspace/tools/kotlinc/bin/kotlinc"
STDLIB="$HOME/workspace/tools/kotlinc/lib/kotlin-stdlib.jar"
cd "$(dirname "$0")"
rm -rf build/manual && mkdir -p signing build/manual/compiled build/manual/gen app/build/outputs/apk/debug

"$BT/aapt2" compile --dir app/src/main/res -o build/manual/compiled/res.zip
# aapt2 needs package= in manifest; AGP takes it from namespace, so inject into a build copy only.
sed 's|<manifest |<manifest package="ai.moonbase.vantelune.v2" |' app/src/main/AndroidManifest.xml > build/manual/AndroidManifest.xml
"$BT/aapt2" link -o build/manual/base.apk -I "$ANDROID_JAR" \
  --manifest build/manual/AndroidManifest.xml \
  --java build/manual/gen --min-sdk-version 29 --target-sdk-version 34 \
  --version-code 6 --version-name 0.5.0 \
  build/manual/compiled/res.zip

"$KOTLINC" -classpath "$ANDROID_JAR" -jvm-target 17 \
  -d build/manual/classes.jar \
  app/src/main/java/ai/moonbase/vantelune/MainActivity.kt

"$BT/d8" --lib "$ANDROID_JAR" --min-api 29 --output build/manual \
  build/manual/classes.jar "$STDLIB"

cp build/manual/base.apk build/manual/unsigned.apk
(cd build/manual && zip -q unsigned.apk classes.dex)
"$BT/zipalign" -f 4 build/manual/unsigned.apk build/manual/aligned.apk

if [ ! -f signing/vantelune-debug.keystore ]; then
  "$JAVA_HOME/bin/keytool" -genkeypair -keystore signing/vantelune-debug.keystore \
    -storepass android -keypass android -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Android Debug,O=Vantelune Prototype,C=US" >/dev/null 2>&1
fi
OUT=app/build/outputs/apk/debug/app-debug.apk
"$BT/apksigner" sign --ks signing/vantelune-debug.keystore --ks-pass pass:$DEBUG_KEYSTORE_PASSWORD \
  --key-pass pass:$DEBUG_KEYSTORE_PASSWORD --out "$OUT" build/manual/aligned.apk
"$BT/apksigner" verify --verbose "$OUT"
"$BT/aapt" dump badging "$OUT" | head -5
cp "$OUT" Vantelune-Android-v0.5.0.apk
ls -lh Vantelune-Android-v0.5.0.apk
sha256sum Vantelune-Android-v0.5.0.apk
