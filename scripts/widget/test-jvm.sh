#!/usr/bin/env bash
# No Android SDK or SDK stubs: exercise the production state reader, projection,
# layout budget and scheduler policy. APK CI compiles the Android adapters too.
set -euo pipefail
cd "$(dirname "$0")/../.."
lib=${KOTLIN_LIB:-"$HOME/.local/opt/gradle-9.6.0/lib"}
test -f "$lib/kotlin-compiler-embeddable-2.3.21.jar"
dir=$(mktemp -d "$PWD/scripts/widget/.jvm-XXXXXX")
trap 'rm -rf "$dir"' EXIT
cp="$lib/kotlin-stdlib-2.3.21.jar"
dependency() {
  local file="$dir/${1##*/}.jar"
  curl --fail --silent --show-error --max-time 60 "https://repo.maven.apache.org/maven2/$1.jar" -o "$file"
  printf '%s  %s\n' "$2" "$file" | sha256sum --check
  cp="$cp:$file"
}
dependency junit/junit/4.13.2/junit-4.13.2 8e495b634469d64fb8acfa3495a065cbacc8a0fff55ce1e31007be4c16dc57d3
dependency org/hamcrest/hamcrest-core/1.3/hamcrest-core-1.3 66fdef91e9739348df7a096aa384a5685f4e875584cce89386a7a47251c4d8e9
k=io/github/amidrent/fpmi
java -Xmx1g -XX:ActiveProcessorCount=2 -XX:TieredStopAtLevel=1 -cp "$lib/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -language-version 2.2 -api-version 2.2 -jvm-target 17 -no-stdlib -no-reflect -classpath "$cp" -d "$dir/tests.jar" \
  android/app/src/main/java/$k/{state/*.kt,widget/{WidgetModel,WidgetPalette,WidgetScheduler,WidgetLayout}.kt} \
  android/app/src/test/java/$k/{state/*.kt,widget/*.kt}
java -XX:ActiveProcessorCount=2 -Djava.io.tmpdir="$dir" -Duser.timezone=Pacific/Honolulu -cp "$cp:$dir/tests.jar" \
  org.junit.runner.JUnitCore io.github.amidrent.fpmi.{state.{StateStoreTest,SnapshotVerifierTest,TimeAndProjectionTest},widget.{WidgetModelTest,WidgetSchedulerTest}}
