#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

sdk=''
for root in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}"; do
  if [[ -n "$root" && -d "$root/platforms/android-36" ]]; then
    sdk=$root
    break
  fi
done
if [[ -z "$sdk" && ( "${CI:-}" == true || "${GITHUB_ACTIONS:-}" == true ) ]]; then
  echo 'Android SDK platform android-36 is required in CI; refusing to skip Gradle.' >&2
  exit 1
fi

before=$(git status --porcelain=v1 --untracked-files=all)
printf '%s  %s\n' '7d3a4ac4de1c32b59bc6a4eb8ecb8e612ccd0cf1ae1e99f66902da64df296172' \
  android/gradle/wrapper/gradle-wrapper.jar | sha256sum --check
(
  cd web
  npm ci
  npm run typecheck
  npm test
  VITE_BUILD_TARGET=capacitor npm run build
  npx --no-install cap sync android
)
python3 scripts/check_apk.py assets android/app/src/main/assets

if [[ -n "$sdk" ]]; then
  test -f "$sdk/platforms/android-36/android.jar"
  (
    cd android
    export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
    ./gradlew --no-daemon :app:testDebugUnitTest :app:lintRelease :app:assembleRelease
  )
else
  echo 'SKIP Gradle (local only): Android SDK platform android-36 not installed. No SDK downloaded.'
fi

after=$(git status --porcelain=v1 --untracked-files=all)
if [[ "$before" != "$after" ]]; then
  echo 'Native build or cap sync dirtied the worktree:' >&2
  diff -u <(printf '%s\n' "$before") <(printf '%s\n' "$after") >&2 || true
  exit 1
fi
echo 'Git status unchanged after cap sync and native checks.'
