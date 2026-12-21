#!/usr/bin/env bash
# Local L1 without an Android SDK. CI additionally runs the real Android Gradle tasks.
set -euo pipefail
cd "$(dirname "$0")/../.."
lib=${KOTLIN_LIB:-"$HOME/.local/opt/gradle-9.6.0/lib"}
test -e "$lib/kotlin-compiler-embeddable-2.3.21.jar"
dir=$PWD/android/app/build/ota-test
mkdir -p "$dir"
dependency() {
  local file="$dir/${1##*/}.jar"
  if [[ ! -f $file ]]; then
    curl --fail --silent --show-error --max-time 60 "https://repo.maven.apache.org/maven2/$1.jar" -o "$file"
  fi
  printf '%s  %s\n' "$2" "$file" | sha256sum --check
  cp="$cp:$file"
}
cp="$lib/kotlin-stdlib-2.3.21.jar"
dependency org/bouncycastle/bcprov-jdk18on/1.87/bcprov-jdk18on-1.87 12d2d3dd82a9ec15e92ec7c7943ee64f6097c6dc12c07e984f1693b77565b9aa
dependency junit/junit/4.13.2/junit-4.13.2 8e495b634469d64fb8acfa3495a065cbacc8a0fff55ce1e31007be4c16dc57d3
dependency org/hamcrest/hamcrest-core/1.3/hamcrest-core-1.3 66fdef91e9739348df7a096aa384a5685f4e875584cce89386a7a47251c4d8e9
# Exercise real generated chunks, fonts, HTML and CSP as well as the small
# checked-in vectors. Do not replace the current web/dist or cap sync output.
export FPMI_TEST_NATIVE_DIST="$dir/native" FPMI_TEST_VECTOR="$dir/test-vector.json"
VITE_BUILD_TARGET=capacitor FPMI_OTA_SERIAL=1 npm --prefix web run build -- --outDir "$FPMI_TEST_NATIVE_DIST" --emptyOutDir
TMPDIR="$dir" node --test --test-name-pattern='isolated CLI' scripts/ota/ota.test.mjs
k=io/github/amidrent/fpmi
java -Xmx1g -XX:ActiveProcessorCount=2 -XX:TieredStopAtLevel=1 -cp "$lib/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -language-version 2.2 -api-version 2.2 -jvm-target 17 -no-stdlib -no-reflect -classpath "$cp" -d "$dir/tests.jar" \
  android/app/src/main/java/$k/{NativePolicy.kt,state/*.kt,ota/{BootSession,Journal,Manifest,Download,SafeZip,SlotStore}.kt} \
  android/app/src/test/java/$k/{NativePolicyTest.kt,state/*.kt,ota/*.kt}
java -XX:ActiveProcessorCount=2 -Djava.io.tmpdir="$dir" -cp "$cp:$dir/tests.jar" org.junit.runner.JUnitCore \
  io.github.amidrent.fpmi.{NativePolicyTest,state.{StateStoreTest,SnapshotVerifierTest,TimeAndProjectionTest},ota.{ManifestTest,ArchiveTest,BootSessionTest}}
