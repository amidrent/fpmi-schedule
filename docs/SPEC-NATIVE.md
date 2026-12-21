# Native offline Android app: Capacitor + Kotlin

**Stage 2, proposed contract.** Baseline: `e3989961943b0ab66f63fdbbae7e53ba27e0ac75` on the `v0.0.4` release line. This is a plan, not a shipped APK. Sections 1–9 define behavior; section 10 scopes the implementation; section 11 lists decisions to settle before the affected tickets. New paths and APIs below do not exist at baseline.

## 1. Goals, non-goals and hard constraints

- A fresh APK install must reach a usable profile picker and real timetable in airplane mode, even with empty browser storage. A slow or blocked network must not delay first paint. An incomplete or inconsistent response must not replace good data. Offline means **last verified publication**, not guaranteed freshness.
- Upgrade the signed `v0.0.4` TWA in place. Run independently of Chrome, Digital Asset Links, GitHub Pages availability and any particular CDN. Keep the direct `fpmi-schedule.apk` distribution channel.
- Add a real Android home-screen widget and opt-in local lesson reminders in `Europe/Minsk`. Both work without opening React, without a running Activity and without a network connection.
- Update three things independently: public schedule data, authenticated web assets (OTA, no reinstall), and signed APKs for native changes. A failure in one channel must not invalidate the others.
- Keep one `web/` React application for Web, installed PWA, Telegram Mini App (`@bsu_fpmi_schedule_bot`), Android and future iOS. Preserve profiles, bookmarks, filters, search, free rooms, common windows, maps, session information, diff history, link sharing and `.ics` export.
- **$0 today.** No Google Play listing, paid update service, Apple enrollment, accounts, authentication, analytics, server push (FCM/APNs), booking UI, student lists or collection of student PII. No replacement timetable frontend. No background polling requirement for timetables.

[DESIGN.md](../DESIGN.md) and `web/src/tokens.css` govern all new surfaces. Use self-hosted Onest (400–700), `proportional-nums`, aligned columns, matte surfaces, semantic accents, no glow or neon. Respect safe areas, reduced motion, generous grouped settings and at least 44×44 CSS px touch targets. Omit `ГК` in room labels (`438`, `1008 ФМО`); keep building names where the building itself is the subject. No U+00B7 middots or U+2192 arrows in visible Russian copy. No fake lessons, status bars, personal examples or secrets.

## 2. Current state and migration

| Concern | TWA v0.0.4 (shipping architecture) | Tauri v2 (checked-in alternative) | Capacitor + Kotlin (target) |
| --- | --- | --- | --- |
| Entry and first run | `android-twa/` launches the Pages site in a trusted browser, falling back to Custom Tabs. First load needs internet. | `src-tauri/tauri.conf.json` points to `../web/dist`, HTTPS scheme, CSP tied to the Pages data origin. | Local APK assets under `https://localhost`, no remote start URL or SW. Android System WebView is required, a TWA-capable browser is not. |
| Native work | Browser owns storage and rendering. No shared Kotlin state, widget or alarms in this project. | Rust bootstrap plus opener only. Widget, local notifications and the updater would still need platform integration and an additional Rust/mobile boundary. | One Android Gradle app; a small Capacitor plugin shares a store with `AppWidgetProvider` and `AlarmManager`. No WebView in workers or receivers. |
| Updates | Pages + Workbox update the site. APK changes only update the wrapper. | Optional newer-APK link check in `useSchedule.ts`; no signed web-slot updater. | Kotlin verifies signed OTA bundles and selects a local boot slot; native changes remain APK-only. |
| Distribution | Release brief reports about 825 KB; README rounds to about 1 MB. No release binary in this checkout. | No Tauri APK job in the two workflows. | Larger self-contained release; measure the actual signed artifact, not a projected size. |

Capacitor wins here because the new features are Android OS entry points, not because Tauri cannot host them. Keep data semantics in the shared TS code and the smallest necessary offline reader, timers and trust decisions in Kotlin. Do not stack the two native runtimes.

### Existing build and release identity

- `web/package.json` is `0.0.4` (React 19, Vite 6, strict TypeScript, Tailwind 4). `web/vite.config.ts` injects `__APP_VERSION__`, honors `VITE_BASE_PATH` and currently disables `VitePWA` only for `VITE_BUILD_TARGET=tauri`.
- `android-twa/app/build.gradle` uses AGP `9.5.3`, `minSdk 24`, `compileSdk/targetSdk 36`, Android Browser Helper `2.8.0`. The manifest launches `com.google.androidbrowserhelper.trusted.LauncherActivity` at `https://amidrent.github.io/fpmi-schedule/`, verifies the host/path and declares browser-specific splash/file-provider plumbing. `icons.gradle` derives launcher artwork from `web/public/icon-512.png`. Backups and device transfer of app files/preferences are excluded.
- `.github/workflows/android-apk.yml` currently runs manually or on selected `main` pushes, with Java 17, Gradle `9.6.1`, SDK 36 and build-tools `36.0.0`. It assembles and lints unsigned release, aligns, signs outside Gradle, checks certificate SHA-256, alignment, package, launcher and size below 10 MiB. It uploads `fpmi-schedule-android-apk` for 14 days; it does **not** publish a GitHub Release.
- Keep namespace and **`applicationId = io.github.amidrent.fpmi`**, the same permanent `fpmi-release` signing identity and the existing pinned release certificate check. The four actual Actions secret names are `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. Fail closed if any are missing; never substitute a debug or newly generated key. A matching alias alone proves nothing.
- `versionName` comes from `web/package.json`, not the OTA manifest. Keep `versionCode = major * 1_000_000 + minor * 1_000 + patch`, three decimal components each 0–999, positive total, canonical unpadded releases only. `v0.0.4` = **4**, `v0.1.0` = **1000**, `v1.0.0` = **1000000**. For signing, require a code strictly greater than all published codes, including corrective releases. Compare parsed integers, not tag strings. Verify the final APK with `aapt2`, `apksigner` and `zipalign` and expect `io.github.amidrent.fpmi.MainActivity`, not the TWA launcher.
- `src-tauri/` contains Rust 2024 (`rust-version` 1.92), Cargo manifest/lock, `build.rs`, `src/main.rs`, mobile-capable `src/lib.rs`, CLI package/lock (`2.13.1`), Tauri config (`0.0.4`, same identifier), adaptive icon XML and `capabilities/default.json` for opening approved source/release links. Generated Android files are ignored. `web/tests/session.test.ts` directly imports that capability; migrate the assertion, do not just delete the file. The optional Tauri `data/app-version.json` is neither one of the three parser outputs nor published by the current Pages workflow.

### Upgrade, user state and rollback

1. Android package continuity does **not** transfer site data. The TWA uses the chosen browser's `https://amidrent.github.io` origin; the WebView uses a different storage partition and `https://localhost`. Neither `fpmi:*` localStorage (`active`, `profiles`, `homeKey`, legacy `home`, `palette`, `mode`, `density`, `tourDone`) nor IndexedDB `fpmi-offline-v1` auto-copies. Never attempt to read the browser's storage directly. README's different-signature `v0.0.1`/`v0.0.2` exception still applies.
2. Proposed migration: disclose the change before download and on first native launch; choose the profile again once, recreate bookmarks/preferences, leave the old browser data alone. Closing the first picker explicitly selects the whole faculty as today. Alternative D1: first deploy user-triggered local JSON export on the old site, then validate and preview an import in Android. Export only versioned profile/filter and appearance settings, never caches, Telegram parameters or permission grants. No silent overwrite or network transfer. This alternative needs added scope before T1.
3. Build the candidate alongside the two existing trees. Switch the APK job to the new candidate, retain the prior workflow revision, both source trees, old site and Digital Asset Links for rollback testing. Do not release intermediate builds. On a test device install the genuine `v0.0.4`, save a profile, then `adb install -r fpmi-schedule.apk` without clearing data. Verify package replacement, no second app, the disclosed one-time choice and persistence across the next signed upgrade.
4. Before publication, reject a bad candidate and keep the previous distribution. After publication, use OTA rollback for web-only faults or rebuild the last good native sources with the same signer and a **higher** code; never require a downgrade, uninstall or data clear. A temporary TWA recovery would see browser data again, not native settings. Keep a recoverable source revision and compatible state reader. Retirement is a separate, gated PR after T6, never part of scaffolding.

## 3. Architecture and platform boundary

```text
parser/sync.py -> one publication -> CDN / mirror roots from config/endpoints.json
                                            |
                                  app sync (syncStore.ts)
                                            | validate complete Snapshot
APK seed + user changes --------> FpmiBridgePlugin -> atomic native-state.json
                                                      |         |          |
                                                  WebView    widget    AlarmManager
signed web build -> OTA manifest + ZIP -> Kotlin verifier -> local A/B WebView assets
```

`web/src/lib/native.ts` is the only shared UI gateway to platform APIs. Depend on typed capabilities, not user-agent strings. Sketch of the binding contract (JSON types below; a missing method is an unsupported capability, never success):

```ts
type Host = 'web' | 'pwa' | 'telegram' | 'android' | 'ios'
type Access = 'unsupported' | 'prompt' | 'granted' | 'denied' | 'blocked'
type LaunchTarget = { view: 'today' }
interface NativeAdapter {
  host: Host
  readState?(): Promise<NativeState | null>
  readEmbeddedSnapshot?(): Promise<Snapshot>
  commitState?(input: { expectedRevision: number; state: NativeState }): Promise<{ revision: number }>
  bootInfo?(): Promise<{ versionName: string; versionCode: number; bundleVersion: number }>
  confirmBoot?(input: { bundleVersion: number }): Promise<void>
  checkOta?(): Promise<'current' | 'staged' | 'needs-apk' | 'offline' | 'error'>
  notificationAccess?(requestPost: boolean): Promise<{ post: Access; exact: Access }>
  reminderStatus?(): Promise<{ nextAt: string | null; reason: 'off' | 'blocked' | 'empty' | 'scheduled' }>
  openSystemSettings?(panel: 'notifications' | 'exact'): Promise<void>
  onTarget?(handler: (target: LaunchTarget) => void): () => void
  openExternal?(url: string): Promise<void>
  saveCalendar?(ics: string): Promise<void>
}
```

- **Web/PWA:** no native imports at module evaluation, no plugin calls. Keep `BASE_URL`, the SW's shell precache excluding `data/**`, 3-second `NetworkFirst` runtime cache, atomic IndexedDB `confirmed/latest`, and guarded `controllerchange` reload (protect dialogs, editors, hidden tabs and the 60-second loop guard). Do not turn the PWA into an OTA client.
- **Telegram:** retain `web/src/lib/telegram.ts` and `main.tsx` handshake, optional `ready`/`expand`, insets, BackButton cleanup, haptics and header/background/bottom bar from `--ground`. Load the SDK only for the existing Telegram launch signals on web. Ordinary browsers and native boots must not fetch it. No bot credentials or identity processing.
- **Android:** require both the native build target and Capacitor's native platform/plugin check; lazy-bind `FpmiBridge` to `FpmiBridgePlugin`. A production native build missing a required binding must report a local recovery error, not navigate online. Do not branch on `window.Telegram` in the privileged context. Route Android Back through the topmost sheet, then Activity navigation. Consume cold and warm `today` targets exactly once after hydration. Never pass arbitrary intent URLs to WebView.
- Replace the native branches in `App.tsx`, `useSchedule.ts` and `Extras.tsx` through this boundary. Share a **public site** URL, not localhost or a data-only mirror. Open approved HTTPS source, attribution and release links externally on user action; retain the exact session source set checked in `web/tests/session.test.ts`. Use Android's system document picker for the generated `.ics` rather than relying on WebView blob downloads. No arbitrary filesystem, shell, raw intent or URL-fetch bridge.
- Keep the Tauri path functional until retirement. Android About displays installed APK and running web versions separately; manual check reports offline/error/current/staged/needs-APK, not a fictitious SW reload. A staged bundle takes effect on the next clean boot. An incompatible update offers the configured Releases link, never a silent install.

## 4. Decoupled endpoints and complete publications

### Configuration and origin policy

Add **one** public `config/endpoints.json`. This is the initial proposed layout, not a claim that an OTA service already exists:

```json
{
  "dataBases": ["https://amidrent.github.io/fpmi-schedule/"],
  "otaManifestUrls": ["https://amidrent.github.io/fpmi-schedule/ota/ota-manifest.json"],
  "releasesUrl": "https://github.com/amidrent/fpmi-schedule/releases/",
  "shareBaseUrl": "https://amidrent.github.io/fpmi-schedule/"
}
```

- `dataBases` are site roots **before** `data/`; `otaManifestUrls` are complete manifest URLs and their containing directories bound ZIP locations. Arrays are ordered, deduplicated, at most three per channel; data requires at least one, OTA may be empty to disable. `releasesUrl` and `shareBaseUrl` are independent directory URLs. Reject missing/unknown keys, non-strings and malformed values at build time. Normalize a single trailing slash on directories.
- Generate TS defaults, native resource allowlists and native WebView CSP from the same validated build input. A CI build override (`FPMI_ENDPOINTS_JSON`, public build input) must replace the whole document and pass the same checks. Migrate `VITE_DATA_BASE_URL` as a legacy single-root input for Tauri, not a second runtime authority. Web/PWA/Telegram keep same-origin `BASE_URL` as their default to support subpaths and previews. No device-editable remote config. An OTA cannot add trust roots; changing native trust requires an APK.
- Accept only absolute HTTPS, exact canonical host, default TLS port, path segment boundaries and the configured purpose. Reject userinfo, fragments, surprising query strings, encoded separators/dot segments, traversal, cleartext, IP/host tricks and redirects. Construct cache-busting queries locally. Check raw and parsed URLs, not string prefixes. No credentials, cookies, referrer or profile in sync/OTA requests. Serve JSON with correct MIME and CORS for the WebView origin and approved web origins; no CORS dependency for Kotlin downloads.
- To move to Cloudflare Pages or a custom domain, publish the **same verified triple** and signed artifacts there, test TLS/CORS/cache behavior and signed URLs, then ship both roots before changing priority. Keep old paths available for installed clients. Each OTA mirror needs a signature covering its actual ZIP URL. A data-only mirror need not host the public UI. D4 governs timing.

### Data channel (not OTA)

`parser/sync.py` reads `config/semester.json`, requires all four valid books and at least 900 normalized slots, stages the files under `web/public/data/`, and replaces `schedule`, `diff`, then `version` last. At the pinned baseline there are 975 slots, eight bells and an empty first diff (`previousHash=null`). These are test observations, not permanent app constants. `.github/workflows/sync-deploy.yml` runs on `main` push, dispatch and `0 3 * * *` UTC. It restores the tracked triple when the hash is unchanged, persists a changed baseline only on scheduled/manual runs, builds with the Pages base and deploys `web/dist`. Keep those semantics. A mirror must not independently regenerate timestamps or compute a new diff.

1. Reuse `web/src/lib/model.ts`, `syncStore.ts` and `parser/fpmi_schedule_parser/schema.py`. Refresh **after** local render on Android, then when visible every 10 minutes, on return to foreground and online. Coalesce concurrent requests and ignore disposed results. Use `no-store` and a 5-second deadline per root for the whole attempt.
2. Fetch `data/version.json?t=<ms>` and strictly decode `Version`. If the hash is unchanged, keep the confirmed object and last meaningful diff without re-fetching the bodies. For a different hash require a strictly later valid UTC `generatedAt` than the confirmed snapshot. An older marker cannot roll data back; equal timestamp with different hash is inconsistent. A deliberate data correction needs a new publication.
3. Fetch `data/schedule.json?v=<contentHash>` and `data/diff.json?v=<contentHash>` in parallel **from that root**. On timeout, transport failure, non-success HTTP or a stale mirror, discard the attempt and restart at the next marker. Never pair bodies across roots, responses or embedded assets. Schema, split-publication or digest failures are integrity errors: reject the entire candidate, retain good state, report stale/error and retry a fresh sweep later. Do not mask corruption by installing the seed.
4. Before use, bound decoded bytes (16 KiB marker, 2 MiB schedule, 4 MiB diff), reject duplicate JSON keys, invalid UTF-8, excess depth (>32), non-finite numbers and unexpected structures. Enforce the closed schemas in section 5, valid civil dates, ordered semester boundaries, Monday parity anchor, unique slot IDs, **exact facet invariants** matching `parser/fpmi_schedule_parser/schema.py` (each facet equals the sorted unique projection from `slots`; `courses` subset of `1..4`; `kinds` subset of allowed slot kinds; no orphan or missing values), and **exact bell invariants** (all 8 entries have `pair` strictly `[1,2,3,4,5,6,7,8]` in order, `start < end`, and strictly ascending non-overlapping intervals `bells[i].end <= bells[i+1].start`). Preserve nullable and ambiguous source times; do not invent missing ends. Reject malformed facet/bell fixtures in T1 and T3 unit tests. The publisher's 900-slot check is not a hard-coded count of today's lessons in the UI.
5. Preserve every `verifySnapshot` invariant: schema 1 on **version and schedule** (not on diff), lowercase 64-hex `version.contentHash == schedule.contentHash == diff.currentHash`, all three `generatedAt` equal, positive `slotCount == slots.length`, eight bells, facets present and `diffCount == added.length + removed.length + changed.length`. Validate change IDs/fields and before/after shapes. `previousHash` may be null on first publication or differ from the local hash after missed days; the diff is the publisher's last delta, not a patch to apply.
6. Recompute SHA-256 over UTF-8 of exactly `{semesterConfig, books, slots}` using Python `json.dumps(sort_keys=True, separators=(',', ':'), ensure_ascii=True)` parity: sort nested object keys, preserve array order and nulls, use lowercase escaped UTF-16 units for non-ASCII and DEL. Do not hash raw download bytes, timestamps, bells, facets, warnings or diff. Test Python, TS and Kotlin against the tracked publication. This hash detects inconsistency, **not** a malicious publisher able to rewrite both marker and data. Treat all strings as text and validate every external link independently.
7. Commit one verified `Snapshot`, never incremental mutations. Web keeps the current in-memory fallback if IndexedDB is denied. Android follows section 5. Keep the saved-date notice on failure and the change-count banner and acknowledgment on a new publication. Offline/empty mirrors are not a reason to erase data or reset preferences.

## 5. Offline cold start and shared state

### Boot and ownership

- Build `web/dist` with `VITE_BUILD_TARGET=capacitor`, base `/`, no PWA plugin, registration, remote script or `server.url`. Set `web/capacitor.config.ts` to `webDir: 'dist'`, Android project `../android`, hostname `localhost`, Android scheme `https`. Copy the complete native build into APK assets, including `web/public/data/{version,schedule,diff}.json` as `data/`, `fonts/onest.css`, all four local Onest WOFF2 subsets, OFL notice, lazy chunks, session data and maps. Verify the actual packaged files, not just the build directory.
- Native chooses a verified web slot first. The WebView reads the last committed state or seeds from the **APK's own** verified three files via `readEmbeddedSnapshot`, independent of the OTA slot. Even when `navigator.onLine` is true, do not race the first render against a remote request, a permission prompt or an update check. On APK replacement adopt a newer verified seed by the same freshness rules, preserving choices. Never replace newer stored data with an older seed.
- Hydrate React from that record before any persistence effect runs. Do not let empty WebView preferences overwrite native state. Use the existing localStorage/IndexedDB paths only on browser-based hosts and legacy Tauri. Bridge state travels as bounded UTF-8 JSON, not as `Intent` extras or WorkManager input. Keep native decoding and hashing off the main thread.
- `FpmiBridgePlugin` is the sole writer to private `filesDir/schedule/native-state.json`. Same-process readers and writer share a lock and IO dispatcher; no separate receiver process. The JSON record, not WebView storage, is authoritative on Android. Use private `SharedPreferences` only for small derived bookkeeping (last reconciled revision, alarm IDs, delivery ledger); never divide a logical state commit between preferences and a file. No cloud backup, device transfer, external storage or payload logs.
- Initialize `revision=1` with expected revision 0, `active=null`, no bookmarks, `homeKey=""`, standard density, tour incomplete, graphite/system, notifications disabled and proposed lead 10. Resolve normal subsequent launches with `profiles.ts` semantics: saved home by `profileKey`, else last active. If the home choice changes the effective filters, commit them and the rebuilt selection together. `null` means no choice; a non-null `blank()` means the faculty. A widget tap restores the **current committed selection**, not a different pinned home. Browser query/demo state, draft filters, nested previews and searches never silently reconfigure widgets or alarms.
- Serialize all confirmed changes: active profile, filters, bookmarks/home, appearance, density, tour, reminder toggle/lead, or a newer **complete** snapshot. Build the next selection in the same transaction. Serialize writes in JS; native validates input and performs compare-and-swap (`expectedRevision == current`, `state.revision == current + 1`). On conflict re-read, reapply only the intended change, revalidate freshness and retry; a late sync must not revert new settings. Skip identical writes. A candidate OTA cannot write state before boot confirmation.
- Use `AtomicFile.startWrite`/`finishWrite`/`failWrite` (or durable temp, fsync and same-directory rename), validate bytes before replacement, and keep the previous verified generation separately for corruption recovery. Readers use `openRead` under the same lock. Acknowledge only durable commits, then enqueue widget refresh and alarm reconciliation. On process death repair any revision mismatch on next boot, worker, broadcast or launch. Corrupt current: try the previous valid generation, then the embedded seed. Suppress reminders on either recovery path until the user opts in again; an older generation must not revive withdrawn consent. An unknown **newer** schema is read-only recovery, not permission to overwrite it.
- On disk full/IO failure, keep the prior committed record, clearly report unsaved changes and allow retry. A first-run verified seed remains usable in memory. Do not schedule against uncommitted choices. Opt-out takes priority: cancel immediately, suppress rearming while the save is unresolved and offer OS notification settings if it cannot be persisted. Never report a failed change as saved. If no local copy verifies, show a local repair/reinstall action; no endless splash or remote code fallback.

### `native-state.json` v1 (normative JSON Schema, Draft 2020-12)

The document is UTF-8, at most 8 MiB after serialization, no duplicate keys. Validate formats and cross-field rules as well as shape on both sides of the bridge. `snapshot` embeds the original triple so a reader cannot observe a new profile with a half-written timetable. `selection` is a compact ordered index, not a second calendar.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object", "additionalProperties": false,
  "required": ["schemaVersion", "revision", "timeZone", "snapshot", "active", "profiles", "homeKey", "density", "tourDone", "appearance", "notifications", "selection"],
  "if": {"properties": {"active": {"type": "null"}}},
  "then": {"properties": {
    "selection": {"type": "array", "maxItems": 0},
    "notifications": {"type": "object", "properties": {"enabled": {"const": false}}}
  }},
  "properties": {
    "schemaVersion": {"const": 1},
    "revision": {"type": "integer", "minimum": 1, "maximum": 9007199254740991},
    "timeZone": {"const": "Europe/Minsk"},
    "snapshot": {"$ref": "#/$defs/snapshot"},
    "active": {"anyOf": [{"type": "null"}, {"$ref": "#/$defs/filters"}]},
    "profiles": {"type": "array", "items": {
      "type": "object", "additionalProperties": false, "required": ["name", "filters"],
      "properties": {"name": {"type": "string"}, "filters": {"$ref": "#/$defs/filters"}}
    }},
    "homeKey": {"type": "string"}, "density": {"enum": ["standard", "compact"]}, "tourDone": {"type": "boolean"},
    "appearance": {
      "type": "object", "additionalProperties": false, "required": ["palette", "mode"],
      "properties": {"palette": {"enum": ["graphite", "onyx", "stone", "twilight"]}, "mode": {"enum": ["system", "light", "dark"]}}
    },
    "notifications": {
      "type": "object", "additionalProperties": false, "required": ["enabled", "leadMinutes"],
      "properties": {"enabled": {"type": "boolean"}, "leadMinutes": {"enum": [5, 10, 15]}}
    },
    "selection": {"type": "array", "items": {
      "type": "object", "additionalProperties": false, "required": ["id", "title", "room"],
      "properties": {"id": {"$ref": "#/$defs/id"}, "title": {"type": "string"}, "room": {"type": "string"}}
    }}
  },
  "$defs": {
    "strings": {"type": "array", "items": {"type": "string"}},
    "nullableText": {"type": ["string", "null"]},
    "hash": {"type": "string", "pattern": "^[0-9a-f]{64}$"},
    "id": {"type": "string", "pattern": "^[0-9a-f]{12}(#([2-9]|[1-9][0-9]+))?$"},
    "date": {"type": "string", "format": "date"},
    "stamp": {"type": "string", "format": "date-time", "pattern": "Z$"},
    "clock": {"type": "string", "pattern": "^([01][0-9]|2[0-3]):[0-5][0-9]$"},
    "maybeClock": {"anyOf": [{"$ref": "#/$defs/clock"}, {"type": "null"}]},
    "kind": {"enum": ["lecture", "practice", "lab", "ksr", "other"]},
    "course": {"type": "integer", "minimum": 1, "maximum": 4},
    "filters": {
      "type": "object", "additionalProperties": false, "required": ["c", "s", "g", "sg", "d", "t", "a", "k", "b", "r", "p", "q"],
      "properties": {
        "c": {"$ref": "#/$defs/strings"}, "s": {"$ref": "#/$defs/strings"}, "g": {"$ref": "#/$defs/strings"},
        "sg": {"$ref": "#/$defs/strings"}, "d": {"$ref": "#/$defs/strings"}, "t": {"$ref": "#/$defs/strings"},
        "a": {"$ref": "#/$defs/strings"}, "k": {"type": "array", "items": {"$ref": "#/$defs/kind"}},
        "b": {"$ref": "#/$defs/strings"}, "r": {"$ref": "#/$defs/strings"},
        "p": {"enum": ["all", "odd", "even"]}, "q": {"type": "string"}
      }
    },
    "snapshot": {
      "type": "object", "additionalProperties": false, "required": ["version", "schedule", "diff"],
      "properties": {"version": {"$ref": "#/$defs/version"}, "schedule": {"$ref": "#/$defs/schedule"}, "diff": {"$ref": "#/$defs/diff"}}
    },
    "version": {
      "type": "object", "additionalProperties": false, "required": ["schemaVersion", "generatedAt", "contentHash", "slotCount", "diffCount"],
      "properties": {
        "schemaVersion": {"const": 1}, "generatedAt": {"$ref": "#/$defs/stamp"}, "contentHash": {"$ref": "#/$defs/hash"},
        "slotCount": {"type": "integer", "minimum": 1}, "diffCount": {"type": "integer", "minimum": 0}
      }
    },
    "semester": {
      "type": "object", "additionalProperties": false, "required": ["year", "term", "semesterStart", "semesterEnd", "evenWeekStart", "folderUrl"],
      "properties": {
        "year": {"type": "string"}, "term": {"enum": ["autumn", "spring"]},
        "semesterStart": {"$ref": "#/$defs/date"}, "semesterEnd": {"$ref": "#/$defs/date"}, "evenWeekStart": {"$ref": "#/$defs/date"},
        "folderUrl": {"type": "string", "format": "uri"}, "bookIds": {"type": "object", "additionalProperties": {"type": "string"}}
      }
    },
    "facets": {
      "type": "object", "additionalProperties": false,
      "required": ["courses", "groups", "subgroups", "streams", "departments", "teachers", "disciplines", "kinds", "buildings", "rooms"],
      "properties": {
        "courses": {"type": "array", "items": {"$ref": "#/$defs/course"}}, "groups": {"$ref": "#/$defs/strings"},
        "subgroups": {"$ref": "#/$defs/strings"}, "streams": {"$ref": "#/$defs/strings"}, "departments": {"$ref": "#/$defs/strings"},
        "teachers": {"$ref": "#/$defs/strings"}, "disciplines": {"$ref": "#/$defs/strings"},
        "kinds": {"type": "array", "items": {"$ref": "#/$defs/kind"}}, "buildings": {"$ref": "#/$defs/strings"}, "rooms": {"$ref": "#/$defs/strings"}
      }
    },
    "schedule": {
      "type": "object", "additionalProperties": false,
      "required": ["schemaVersion", "generatedAt", "contentHash", "semesterConfig", "slots", "books", "syncWarnings", "facets", "bells"],
      "properties": {
        "schemaVersion": {"const": 1}, "generatedAt": {"$ref": "#/$defs/stamp"}, "contentHash": {"$ref": "#/$defs/hash"},
        "semesterConfig": {"$ref": "#/$defs/semester"}, "slots": {"type": "array", "minItems": 1, "items": {"$ref": "#/$defs/slot"}},
        "books": {"type": "array", "minItems": 4, "maxItems": 4, "items": {
          "type": "object", "additionalProperties": false, "required": ["id", "name", "course", "semester"],
          "properties": {"id": {"type": "string"}, "name": {"type": "string"}, "course": {"$ref": "#/$defs/course"}, "semester": {"type": "integer", "minimum": 1, "maximum": 8}}
        }},
        "syncWarnings": {"$ref": "#/$defs/strings"}, "facets": {"$ref": "#/$defs/facets"},
        "bells": {"type": "array", "minItems": 8, "maxItems": 8, "items": {
          "type": "object", "additionalProperties": false, "required": ["pair", "start", "end"],
          "properties": {"pair": {"type": "integer", "minimum": 1, "maximum": 8}, "start": {"$ref": "#/$defs/clock"}, "end": {"$ref": "#/$defs/clock"}}
        }}
      }
    },
    "slot": {
      "type": "object", "additionalProperties": false,
      "required": ["id", "course", "weekday", "discipline", "kind", "phase", "phaseInferred", "ambiguities", "groupKeys", "groups", "teachers", "roomRaw", "building", "roomNumber", "rooms", "bounds", "explicitDates", "start", "end", "altTime"],
      "properties": {
        "id": {"$ref": "#/$defs/id"}, "course": {"$ref": "#/$defs/course"}, "weekday": {"type": "integer", "minimum": 1, "maximum": 7},
        "discipline": {"type": "string"}, "kind": {"$ref": "#/$defs/kind"}, "phase": {"enum": ["every", "even", "odd", "conflict"]},
        "phaseInferred": {"type": "boolean"}, "ambiguities": {"$ref": "#/$defs/strings"}, "groupKeys": {"$ref": "#/$defs/strings"},
        "groups": {"type": "array", "minItems": 1, "items": {
          "type": "object", "additionalProperties": false, "required": ["group", "subgroup", "stream"],
          "properties": {"group": {"type": "string"}, "subgroup": {"$ref": "#/$defs/nullableText"}, "stream": {"$ref": "#/$defs/nullableText"}, "department": {"type": "string"}}
        }},
        "teachers": {"$ref": "#/$defs/strings"}, "roomRaw": {"$ref": "#/$defs/nullableText"}, "building": {"type": "string"},
        "roomNumber": {"$ref": "#/$defs/nullableText"}, "rooms": {"$ref": "#/$defs/strings"},
        "bounds": {
          "type": "object", "additionalProperties": false, "required": ["from", "to"],
          "properties": {"from": {"anyOf": [{"type": "null"}, {"$ref": "#/$defs/date"}]}, "to": {"anyOf": [{"type": "null"}, {"$ref": "#/$defs/date"}]}}
        },
        "explicitDates": {"type": "array", "items": {"$ref": "#/$defs/date"}},
        "start": {"$ref": "#/$defs/maybeClock"}, "end": {"$ref": "#/$defs/maybeClock"},
        "altTime": {"anyOf": [{"type": "null"}, {
          "type": "object", "additionalProperties": false, "required": ["start", "end"],
          "properties": {"start": {"$ref": "#/$defs/maybeClock"}, "end": {"$ref": "#/$defs/maybeClock"}}
        }]}
      }
    },
    "diff": {
      "type": "object", "additionalProperties": false, "required": ["generatedAt", "previousHash", "currentHash", "added", "removed", "changed"],
      "properties": {
        "generatedAt": {"$ref": "#/$defs/stamp"}, "previousHash": {"anyOf": [{"type": "null"}, {"$ref": "#/$defs/hash"}]}, "currentHash": {"$ref": "#/$defs/hash"},
        "added": {"type": "array", "items": {"$ref": "#/$defs/slot"}}, "removed": {"type": "array", "items": {"$ref": "#/$defs/slot"}},
        "changed": {"type": "array", "items": {
          "type": "object", "additionalProperties": false, "required": ["id", "before", "after", "fields"],
          "properties": {
            "id": {"$ref": "#/$defs/id"}, "before": {"$ref": "#/$defs/slot"}, "after": {"$ref": "#/$defs/slot"},
            "fields": {"type": "array", "uniqueItems": true, "minItems": 1, "items": {"enum": ["start", "end", "altTime", "roomRaw", "building", "teachers"]}}
          }
        }}
      }
    }
  }
}
```

### Projection and time rules shared by T3, T5 and T6

- Use `profiles.ts` validation, `cleanName` and unique `profileKey` values; `homeKey` is empty for last used or a valid key (`?` is the faculty key). Only explicit applied settings enter the record. Notification authorization is OS state, never a JSON grant. With `active=null`, `selection=[]` and `notifications.enabled=false`.
- TS computes `selection` exactly once per changed profile/filter or snapshot: `slots.filter(s => matches(s, active)).sort(byTime)` mapped to `{id: s.id, title: widgetSubject(s.discipline), room: roomLabel(s)}`. Native MUST validate unique IDs, membership, sort order, **and** exact `title`/`room` equality against `widgetSubject(s.discipline)` and `roomLabel(s)` (or recompute both natively) so a corrupted/broken bundle can never leak teacher names or wrong rooms into the widget or notifications. Recompute at hydration if inconsistent; reject dangling references natively. The OS consumes this index, never unfiltered slots or arbitrary JS alarm timestamps. Use shared test vectors to catch drift.
- `filters.ts` keys `c,s,g,sg,d,t,a,k,b,r` are course, stream, group, subgroup, department, teacher, discipline, kind, building and room; `p` is week, `q` is applied search. Preserve its same-group conjunction, whole-group inclusion for either subgroup, room/building pairing and normalized search. `a` is a **visible allowlist of raw spellings**, not a hidden list; `[]` means all. Do not compare translated labels. Hiding a grouped subject removes every spelling from a nonempty inclusion list.
- Kotlin implements `time.ts`/`agenda.ts` date decisions over those ordered IDs. Use `ZoneId.of("Europe/Minsk")`, real instants and civil days (desugar `java.time` on API 24–25). Never use demo clocks, selected browsing date, device zone, ISO week number or a fixed millisecond week across local dates. Parity is even iff `floor(daysBetween(evenWeekStart, date) / 7)` is even, including negative offsets. A specific `p` excludes the entire other week, even for `every` lessons. For example, the tracked `evenWeekStart` is 2026-09-07: 2026-09-01 is odd and 2026-09-07 even.
- Intersect inclusive semester and nullable slot bounds. Require matching phase and then `explicitDates` membership if nonempty, otherwise ISO weekday. Inferred `every` stays weekly. `conflict` may be displayed with `Уточнить неделю` on either parity but must not trigger a reminder. `effective(slot) = slot.altTime ?? slot` selects the **whole** interval; a missing alternate end is not a reason to borrow the original end. Only `start < end` with both known is timed. Use half-open `[start,end)`, preserve exact start/end transitions and skip uncertain times for countdowns. Regression vectors from the publication: `14:30–15:50` with a 10-minute lead fires at `14:20` on an eligible day; the alternate `14:50` with null end produces no alarm.

## 6. Signed OTA web bundles

### Boundary and manifest

Assume a stale or compromised CDN, a modified manifest and ZIP, interrupted storage and a validly signed but broken frontend. HTTPS plus a SHA-256 supplied by that same host cannot authenticate code: an attacker controlling both can replace both. Require **Ed25519 signature verification in Kotlin and SHA-256 of the exact ZIP**. TLS remains mandatory. A compromised signing key, compromised APK or rooted device is outside that guarantee.

`ota-manifest.json` is a closed UTF-8 object, at most 16 KiB, no duplicate keys. All eight fields are required:

| Field | Type and rule |
| --- | --- |
| `schemaVersion` | Integer `1` only. |
| `bundleVersion` | Positive JS-safe integer, strictly increasing per release channel. |
| `minNativeVersion` | Canonical `X.Y.Z` string parsed with section 2's code formula, never lexical comparison. |
| `publishedAt` | Valid UTC `YYYY-MM-DDTHH:mm:ssZ`; diagnostic, not an anti-replay clock. |
| `sha256` | Exactly 64 lowercase hex characters, digest of the downloaded ZIP bytes. |
| `sizeBytes` | Integer 1 through `maxBundleBytes = 10 * 1024 * 1024` (10 MiB), enforced while streaming. |
| `url` | Absolute allowed HTTPS URL for immutable `bundle-<bundleVersion>.zip` in this manifest's directory. |
| `signature` | Canonical standard padded Base64 of the 64-byte Ed25519 signature. |

1. The protected CI signer signs the UTF-8 RFC 8785 canonical JSON of **all seven other fields**, excluding `signature`, no BOM or trailing newline. Use established Ed25519 libraries, not custom crypto or a signature of just the digest. Test signer/verifier interoperability, including reordered input keys and one-field mutations. Bake the public key into Kotlin resources, never download it from the manifest. Keep the independent private key solely in Actions `OTA_SIGNING_PRIVATE_KEY`, never the Android keystore. Pin a verifier supporting the entire API range and test on the minimum API; no insecure fallback for missing providers.
2. Allocate `webBundleVersion = versionCode * 1000` to embedded assets; assign OTA serials `+1` through `+999` to the corresponding native release. Require `floor(bundleVersion / 1000)` to equal the code of `minNativeVersion` and a nonzero serial. If that native version is newer, offer an APK instead. Reject a candidate at/below the embedded floor, at/below the highest previously staged version, already blacklisted, or for another native series. Use 64-bit arithmetic. Never reuse a serial, even to correct a failed update. Only a local recovery to a previously verified slot or APK may go below the high-water mark, **never below the embedded floor**.
3. Check after confirmed local boot, at most once per 24 hours automatically, and on explicit About action. Use one in-flight job, bounded timeouts (5 seconds manifest, 60 seconds ZIP), no redirects. Try the next complete configured manifest on unavailable/stale mirrors; no unsigned fallback. Fail closed on invalid signatures, origin, size, version or schema. A missing endpoint is not an APK startup failure.
4. Only after signature, compatibility and URL checks, stream to private staging, enforcing the byte ceiling even without `Content-Length`. Require exact `sizeBytes` and SHA-256 before opening the ZIP. Reject encrypted entries, duplicate or case-colliding names, absolute/drive paths, backslashes, empty/dot/parent segments, control bytes, escaped separators, zip-slip, symlinks, hardlinks, special files, inconsistent headers and extraction outside the new directory. Use a ZIP reader exposing file modes; check canonical containment and create files without following links. Cap at 512 entries and 32 MiB total **actual expanded** bytes, including streamed entries. Abort on CRC, truncation, overflow or insufficient space.
5. Require a root `index.html`, a generated `bundle-meta.json` descriptor (`{"bundleVersion": <int64>, "minNativeVersion": "<X.Y.Z>"}`, emitted during the native Vite build and matched against the signed manifest before serving and against `confirmBoot({ bundleVersion })` so native never trusts JS echoing `bootInfo()`), and all referenced local JS/CSS/font/image chunks. Permit only the native web build's declared static assets. Exclude `data/`, service workers, source maps, executable native code, native config, keys and platform resources. Serve the active tree read-only at the same origin for the entire WebView lifetime, no stale cache across versions or fallback mixing of chunks. Apply native-enforced CSP to both APK and OTA pages (self scripts/fonts, no frames, workers, objects or eval; connect only to approved data roots). Block remote navigation, arbitrary file/content access, mixed content and release WebView debugging. Restrict bridge access to the trusted main document. Do not expose a JS-settable server base path or URL that could bypass the native slot selector.

### A/B state machine and publication

- Private `filesDir/ota/slot-a` and `filesDir/ota/slot-b` plus immutable APK fallback. Persist a single atomic journal containing active, previous good, pending, per-slot version/digest, high-water mark, attempt marker, failure counts and blacklist. Keep verified manifest and ZIP with the slot; validate the selected tree against its verified archive before serving. Only reuse an inactive slot when the current boot is healthy and no trial is pending; drop any old fallback reference to the reused slot first. Stage in a sibling temp directory, fsync, rename, then commit the pending pointer and high-water mark. Never swap files under a running page. A partial download or orphan cannot become bootable by directory enumeration. On irrecoverable journal corruption boot embedded and disable OTA until a higher signed APK restores a trusted floor.
- On the next cold launch check the APK floor, signature, files and blacklist again. Persist the trial marker **before** loading that slot. Start a native monotonic **8-second** watchdog when navigation starts. Only the current WebView instance may call `FpmiBridge.confirmBoot({ bundleVersion })` for its own built version after React mounts a usable dashboard or picker with a verified snapshot. No online precondition. Reject early, stale, duplicate or wrong-version confirmations. On success atomically promote the trial, retain the prior good fallback and permit writes.
- Timeout, renderer death or an uncleared attempt on restart counts as a failed boot. Immediately revert to previous good or embedded and recreate WebView once; no same-launch retry. Allow at most one explicit retry of the retained failed trial. After **two** failed starts/crashes blacklist that `bundleVersion` persistently. Track early post-confirm crashes too with a startup marker cleared after 30 seconds of healthy foreground operation or clean backgrounding. Never loop on the embedded fallback; offer recovery if even it fails. A new APK discards ineligible slots, keeps validated user data and enforces its new floor.
- Signing runs only on protected, reviewed native-target web builds. Produce the ZIP first, sign the manifest, independently verify both, then publish immutable bytes **before** replacing the manifest. For Pages, an owner-approved publication job maintains a separate static artifact branch `ota-public` containing only signed manifests and ZIPs. Trigger a Pages build after promotion; a branch push alone is not a `main` deploy.
- On every deployment copy only verified manifest/ZIP pairs from that branch to `web/dist/ota/` **after** the PWA build so daily sync cannot erase or precache them. Never execute code from the artifact branch. Keep the last promoted pair if a candidate fails. Before initial activation absence means OTA disabled; if even the last promoted pair cannot be verified, preserve the previous site and alert the maintainer. A separate OTA host removes this shared deployment failure mode. Never expose the signing secret to parser, Pages, PR or APK jobs.
- Test a manual rollback by publishing last-good web content under a **new higher** serial. On signing-key loss/compromise freeze publication, ship a higher signed APK with a replacement public key and reset eligible slots; do not trust an OTA key rotation. **Kotlin, plugins, permissions, icons, widget layouts, trust settings and incompatible bridge/state changes always require a signed APK.**

## 7. Android home-screen widget

Implement a resizable Android `AppWidgetProvider` using `RemoteViews` (Glance is acceptable only with equivalent behavior). This is distinct from the React `Widgets.tsx` carousel. Read one coherent `native-state.json` generation on a worker, with no WebView, JS engine, network, permission prompt or need to open the app. All instances follow the current applied profile.

| Size | Content and behavior |
| --- | --- |
| `2×1` compact | Current or nearest next subject, effective time range and room. Show a date if not today. Prioritize time and room over a long title. |
| `4×2` rich | Current and following non-overlapping lesson, room, countdown/progress bar and day summary such as `5 пар, до 16:15`. During a break show time to the next start. |

- Choose layout from actual host bounds on add/resize; supply size metadata and previews, not an assumption about launcher cell pixels. For `liveMetric`, take the first ordered active interval, else nearest known start, then search following allowed dates only through semester end. Use `followingLesson` start at or after current end. Use `daySummary`'s running maximum end, count lessons once and show gaps of at least 20 minutes without manufacturing gaps between overlapping classes. A shorter break is still a real countdown.
- Render `Выберите профиль` before selection, `Перерыв 10 мин`, `Пары на сегодня закончились`, `Сегодня выходной` on an empty Sunday, `Сегодня без пар` on another empty day, `Сегодня вне семестра` outside term and `Время уточняется` when today's **only** eligible lesson(s) have unknown time (or `altTime.end === null`) — never claiming an uncertain event is live, never inventing a start time, and skipping untimed lessons for countdowns and `followingLesson` (`D5`). When a day has at least one timed lesson, `liveMetric` and `followingLesson` follow the strict known-time rules above. Before first usable state show `Откройте расписание`. A future preview needs its own date, never today's live indicator. Add parity fixtures for an untimed-only day and `altTime.end === null`.
- Resolve `appearance.palette` and `mode` (`system` uses current OS night mode) on each render. Generate native semantic colors from `web/src/tokens.css`; compare all eight resolved combinations against `DESIGN.md`. Use flat progress, proportional figures and short natural Russian labels. WebView WOFF2 is not a launcher font API: bundle a licensed local Onest native font with OFL notice. Where RemoteViews cannot set the face or `pnum`, draw bounded text using native Canvas/Paint with proportional figures, expose equivalent accessible descriptions, honor font scaling and test launcher limits. No clipped times, personal bookmark names or teacher details on the home screen.
- Refresh on add, resize, committed state, relevant configuration change, reboot/unlock, package replacement, `ACTION_TIME_CHANGED` (`TIME_SET`), `ACTION_TIMEZONE_CHANGED` and `ACTION_DATE_CHANGED`. Set a 30-minute periodic fallback (`updatePeriodMillis=1800000`); use one shared next transition alarm at lesson start/end or Minsk midnight, exact only when allowed, inexact otherwise. Reconcile on each tick rather than relying on broadcasts restricted in the background. Cancel widget work when the last instance is removed. Do not wake every minute or promise exact refresh during Doze. Use a host countdown where supported; keep absolute clock times visible if refresh slips.
- A single immutable explicit Activity `PendingIntent` launches `MainActivity` directly, never a broadcast trampoline. Handle both cold launch and `onNewIntent`; dismiss stale overlays, exit demo and show Today for real Minsk time with `focusDate`'s semester/Sunday/week rules. Do not mutate filters just to show an excluded day. If unconfigured open the picker.

## 8. Offline local notifications

### Consent and platform behavior

- Android-only grouped row in `web/src/Settings.tsx`. Reminders are **off by default**. Offer 5, 10 or 15 minutes before start, proposed default 10 (D2). Explain which applied selection receives reminders, warn before enabling unfiltered faculty-wide reminders, and show the next scheduled time or the reason none can be scheduled. No opt-in from a URL, import, first run or OTA.
- On Android 13+ (API 33+) explain and request `POST_NOTIFICATIONS` only from the enable gesture. On denial/dismissal stay off; offer a user-initiated settings link if blocked, never a prompt loop. Check app and channel enablement again on resume and delivery on every supported version. On API 26+ create stable low-importance, silent, non-vibrating channel `lesson-reminders-v1`, label `Напоминания о парах`; never override user channel choices. On older APIs use equivalent quiet priority. Keep lock-screen detail private; show subject, effective start and room when unlocked, no names.
- On Android 12–16 (API 31–36) check `canScheduleExactAlarms()` before each exact request. `SCHEDULE_EXACT_ALARM` special access is optional, not a normal runtime permission or an onboarding prerequisite. No `USE_EXACT_ALARM` or battery exemption demand. If allowed use `setExactAndAllowWhileIdle`; otherwise or on `SecurityException` fall back to `setAndAllowWhileIdle` or an inexact window and label the timing approximate. Use supported APIs without the special-access check on 24–30. Revocation can cancel exact alarms and kill the process; reconcile on the next available trigger. Do not promise precise delivery under Doze, force-stop or OEM restrictions.

### Rolling reconciliation

1. Rebuild from the latest committed record on opt-in/out, lead change, profile or filter change, successful sync, reboot (`RECEIVE_BOOT_COMPLETED`, `BOOT_COMPLETED` after unlock), `MY_PACKAGE_REPLACED`, `TIMEZONE_CHANGED`, `TIME_SET`, date change, exact-access grant, app resume and after delivery. A unique daily WorkManager task with no network constraint refills the window even when no alarm fires. Use short receivers and bounded background work; do not boot WebView. Stop work, cancel pending reminders and clear displayed reminders on opt-out.
2. Enumerate the 14 Minsk civil dates **`[today .. today + 13]` inclusive**, then retain only dates inside `[semesterStart, semesterEnd]` (do not extend past `today + 13` before `semesterStart`). Recompute by calendar date, not by a fixed count of teaching days. Use the section 5 selection, real parity, bounds, explicit dates and `effective(slot)`. As in `ics.ts`, skip `conflict`, `dates-ambiguous`, `bounds-ambiguous` and missing/reversed times; `phase-unknown` normalized to inferred weekly is not a blanket exclusion. Never schedule session notes or demo data.
3. Convert each valid start in `Europe/Minsk` to an instant, subtract `leadMinutes`, discard past triggers, sort by trigger then ID, and deduplicate by **`(date, slot.id)`**, preserving collision suffixes such as `#2`. Group equal trigger instants into one wakeup with separate occurrence keys, then reconcile the earliest 49 reminder alarms plus at most one widget transition (**≤50** app-owned pending AlarmManager entries). Refill after each delivery so busy weeks roll forward.
4. Use explicit immutable broadcast `PendingIntent`s with a distinct action and trigger instant in the data URI (extras alone are not identity). Rebuild the due group from the private ledger, not from broadcast payloads. Store a private bounded ledger of pending keys, trigger instants, revision and delivered keys. Cancel removed keys, replace moved times or changed leads, leave unchanged keys idempotent. Serialize reconciliation with state writes and repair interrupted work from the authoritative revision. Persist a delivery claim before posting and use a stable notification tag per occurrence. Keep claims through the occurrence date to suppress repeats after reboot or clock changes.
5. At fire time reload current state and OS access, recheck the selected occurrence, lead and expected trigger, and suppress stale, duplicate, disabled, early or already-started events. A delayed alarm before start may still notify with the **actual** start time; never send a backlog. Update widget and refill the queue. Tap directly into Today's Activity. No push server, foreground service or permanent process.

## 9. Future iOS, no spend now

Do not create `ios/` in this rollout. If Apple Developer Program funding (currently budgeted at $99/year) is approved, add a Capacitor iOS target and Swift implementation of `native.ts`. Bundle the same web build, fonts and seed. Use an App Group container with atomic versioned state for the app and WidgetKit extension. Generate WidgetKit timelines from the same projection, request reloads after commits and map consent, stable IDs and a platform-bounded rolling window to `UNUserNotificationCenter`. Exercise the same date/filter fixtures and fallback states. No shared React rewrite, but native entitlements, extensions, signing, device acceptance and store policy review are real work. Default iOS OTA to disabled unless separately permitted; never assume Android's sideload/update rules apply.

## 10. Atomic implementation tickets

Paths below are repository-relative. Braces denote the exact listed alternatives; `**` permits only the named subtree. `K` = `android/app/src/main/java/io/github/amidrent/fpmi`, `U` = `android/app/src/test/java/io/github/amidrent/fpmi`, `I` = `android/app/src/androidTest/java/io/github/amidrent/fpmi`, `R` = `android/app/src/main/res`. Expand those aliases before assigning a ticket. No generated builds, synced asset copies, local SDK settings, passwords or private signing material in any diff. One reviewed commit/PR per ticket, except the deliberately separate retirement gate at the end. Run commands from the repository root. Commands for new tooling are deliverables of the named ticket, not claims about today's checkout.

### T1. Shared endpoints, platform interface and state serializer

**Depends on:** D1, D4; no implementation prerequisite. **Goal:** deterministic host selection, strict mirror/snapshot validation and one serializer with no browser regressions.

**AllowedPaths:** `config/{endpoints,native-state.schema}.json`, `web/{package.json,package-lock.json,vite.config.ts}`, `web/src/{main.tsx,App.tsx,useSchedule.ts}`, `web/src/lib/{native,nativeState,endpoints,syncStore}.ts`, `web/tests/{native,nativeState,endpoints,sync}.test.ts`, `web/tests/updates.test.tsx`, `web/tests/fixtures/native/**`.

**Accept:** extract the schema above; validate the tracked triple and reject malformed, stale, split, mixed-root and hash-altered input. Test unavailable primary, unchanged marker, CORS failure, browser storage denial, URL normalization, no native calls on Web/TG, unchanged Tauri path and safe SW behavior. Produce anonymized TS/Kotlin parity vectors for filters, alternate intervals, room labels, dates and projection order. Build both root and subpath PWA.

**L1:** `cd web && npm ci && npm run typecheck && npm test && npm run build && VITE_BASE_PATH=/fpmi-schedule/ npm run build`

### T2. Offline Android scaffold and release identity

**Depends on:** T1. **Goal:** an installable standalone candidate without changing the TWA or Tauri source trees.

**AllowedPaths:** `android/**` (new scaffold only), `.gitignore`, `web/{package.json,package-lock.json,capacitor.config.ts,vite.config.ts}`, `web/src/{main.tsx,App.tsx,Extras.tsx,useSchedule.ts}`, `web/src/lib/{native,ics}.ts`, `web/tests/{native,ics}.test.ts`, `web/tests/updates.test.tsx`, `.github/workflows/android-apk.yml`, `scripts/{verify_native.sh,check_apk.py,test_check_apk.py}`.

**Accept:** pin compatible Capacitor core/CLI/Android, JDK, Kotlin, Gradle wrapper/checksum and SDK versions in the build; use `android/app/build.gradle`, retain min 24 and target/compile 36. Record and exercise the minimum supported System WebView, with a local diagnostic rather than a blank screen on unsupported engines. Build local-only entry, external-link policy, `.ics` picker, correct icons and no TWA launcher, SW or Telegram network dependency. Until T3 load the verified packaged triple first. Set the candidate version and lock together. `scripts/verify_native.sh` must run web install/typecheck/tests, native Vite build, local pinned `cap sync android`, Gradle `:app:testDebugUnitTest :app:lintRelease :app:assembleRelease`, inspect packaged assets and fail if synced output dirties Git.

Update APK CI path filters for native, config and web inputs. Untrusted runs use unsigned builds only. Restrict signing to protected `main` dispatch, check all published release codes (including pre-releases, pending D6; all pages, fail on unavailable history or non-increase; floor at least 4), and verify the final version and identity per section 2. Keep the 10 MiB signed APK gate unless separately revised with measurements. Test bad certificate, missing secret flags, old launcher, overflow, non-increasing versions and offline cold start. Keep manual release approval separate from artifact upload.

**L1:** `python3 -m unittest discover -s scripts -p 'test_check_apk.py' && bash scripts/verify_native.sh`

### T3. Atomic Kotlin bridge and shared reader

**Depends on:** T1, T2. **Goal:** one authoritative Android record for React and background consumers.

**AllowedPaths:** `K/{MainActivity,FpmiBridgePlugin}.kt`, `K/state/**`, `U/state/**`, `I/state/**`, `android/app/build.gradle`, `android/app/src/main/AndroidManifest.xml`, `R/xml/{backup_rules,data_extraction_rules}.xml`, `web/src/{App.tsx,main.tsx,useSchedule.ts}`, `web/src/lib/{native,nativeState,syncStore}.ts`, `web/tests/{native,nativeState,sync}.test.ts`, `web/tests/fixtures/native/**`.

**Accept:** enforce section 5 for first launch, explicit selection, bookmark/home changes, appearance, notification settings and newer snapshots, including exact facet, ordered bell, and `selection` `title`/`room` validation. Create **`K/state/StateObservers.kt`** exposing a listener registry invoked synchronously/safely after every durable commit so T5 and T6 subscribe without duplicating persistence hooks. Kotlin and TS agree on tracked data hash, projection and Minsk temporal fixtures including the partial alternate interval. Exercise stale revisions, overlapping sync/user saves, process kill at write boundaries, denied storage, corrupt primary, newer schema, day rollover, missed reconciliation and recovery without internet. A skipped or rejected commit never schedules new work.

**L1:** `bash scripts/verify_native.sh && (cd android && ./gradlew :app:testDebugUnitTest --tests '*state.*')`

### T4. Signed web OTA, boot watchdog and release pipeline

**Depends on:** T2, T3. **Goal:** independently releasable web assets with authenticated installation and automatic local recovery.

**AllowedPaths:** `K/{MainActivity,FpmiBridgePlugin}.kt`, `K/ota/**`, `U/ota/**`, `I/ota/**`, `R/raw/ota_public_key.der`, `android/app/build.gradle`, `web/{vite.config.ts,package.json,package-lock.json}`, `web/src/{main.tsx,App.tsx,Extras.tsx,useSchedule.ts}`, `web/src/lib/native.ts`, `web/tests/{native.test.ts,updates.test.tsx}`, `scripts/ota/**`, `.github/workflows/{ota-bundle,sync-deploy,android-apk}.yml`, `config/endpoints.json`.

**Accept:** implement section 6, including protected signing, version allocation, `bundle-meta.json` generation and verification, verified Pages inclusion and no signing capability in deployment. Test generated ephemeral key round-trip, unknown key, edited fields, stale replay, wrong native floor, untrusted redirects, byte ceilings, bad ZIP modes/paths, missing chunks, offline boot, kill during swap, missing/wrong confirmation, 8-second timeout, two-crash quarantine, APK floor increase and rescue via higher serial. Serialize integration with T5 where bridge or Gradle files overlap. CI outputs are artifacts until separately authorized; the publication branch is not an implementation diff.

**L1:** `node --test scripts/ota/*.test.mjs && bash scripts/verify_native.sh && (cd android && ./gradlew :app:testDebugUnitTest --tests '*ota.*')`

### T5. Android home-screen widget

**Depends on:** T3, D3. **Goal:** responsive offline `2×1` and `4×2` widget using the committed selection.

**AllowedPaths:** `K/{MainActivity,FpmiBridgePlugin}.kt`, `K/widget/**`, `K/state/StateObservers.kt`, `U/widget/**`, `I/widget/**`, `android/app/build.gradle`, `android/app/src/main/AndroidManifest.xml`, `R/xml/fpmi_widget.xml`, `R/layout/fpmi_widget*.xml`, `R/drawable/fpmi_widget*.xml`, `R/values/widget*.xml`, `R/font/onest*.ttf`, `R/raw/onest_ofl.txt`, `scripts/widget/**`, `web/src/App.tsx`, `web/src/lib/native.ts`, `web/tests/native.test.ts`, `web/tests/fixtures/native/**`.

**Accept:** create **`K/widget/WidgetScheduler.kt`** owning the single shared next-transition `AlarmManager` entry consumed by both T5 and T6 (keeping app-owned entries `<= 50`), and subscribe to `K/state/StateObservers.kt` from T3. Test all eight resolved palettes, system changes, font scale, short/long titles, empty states, untimed-only day and `altTime.end === null`, actual and alternate intervals, breaks, midnight, Sunday, resize, multiple instances and direct cold/warm Today tap. Verify no WebView/network during updates and no widget alarms after removal. Compare widget logic to TS fixtures and generated colors to CSS. Serialize integration with T4 where bridge or Gradle files overlap.

**L1:** `node --test scripts/widget/*.test.mjs && bash scripts/verify_native.sh && (cd android && ./gradlew :app:testDebugUnitTest --tests '*widget.*')`

### T6. Opt-in reminders and cutover proof

**Depends on:** T3, T4, T5, D2. **Goal:** local reminders with permission-safe, bounded rescheduling and signed-device acceptance.

**AllowedPaths:** `K/{MainActivity,FpmiBridgePlugin}.kt`, `K/reminders/**`, `K/state/StateObservers.kt`, `K/widget/WidgetScheduler.kt`, `U/reminders/**`, `I/reminders/**`, `I/acceptance/**`, `android/app/build.gradle`, `android/app/src/main/AndroidManifest.xml`, `R/values/reminders.xml`, `R/drawable/ic_reminder.xml`, `web/src/{App.tsx,Settings.tsx,settings.css}`, `web/src/lib/{native,nativeState}.ts`, `web/tests/{native.test.ts,notifications.test.tsx}`, `web/tests/fixtures/native/**`, `scripts/verify_native.sh`, `README.md`.

**Accept:** subscribe to `K/state/StateObservers.kt` (T3) and coordinate alarm budgeting through `K/widget/WidgetScheduler.kt` (T5) so a committed state triggers both widget refresh and reminder reconciliation through the shared scheduler. Prove defaults, 5/10/15-minute offsets, denied posting/exact access, channel disable, reboot, idle delay, clock and zone changes, lead/profile/subgroup/parity/hidden-subject changes, sync cancellation, simultaneous IDs, post-delivery dedup, partial `altTime`, no past reminders and the 50-alarm bound. Pass steps 1–2 of the device gate below (step 3, the removal-only PR, is a separate follow-up after owner acceptance). Document the actual update and migration behavior without claiming publication.

**L1:** `bash scripts/verify_native.sh && (cd android && ./gradlew :app:testDebugUnitTest --tests '*reminders.*' :app:connectedDebugAndroidTest)` (connected test device required).

### Release and retirement gate (separate follow-up PR to T6)

1. On real hardware test a clean offline install, the signed TWA upgrade in section 2 and a subsequent signed native update. Record exact commit, APK digest, code, signer-match result, device API, WebView version and outcomes privately. Verify launch from a killed process with no prior cache, search and calendar export offline, restored network sync, widget after process death, reminder before a real matching lesson with the app closed, boot/unlock and offline OTA rollback. Do not equate force-stop with ordinary process death.
2. Cover API 24 plus Android 12, 13, 14, 15 and 16 (31, 33, 34, 35, 36) across devices/emulators, with at least one physical current Android device and an actual launcher. Test exact permission granted and absent, notification denial, time-zone travel and delayed delivery. Exercise signed OTA from the approved static origin, failover and the next Pages redeploy. Separately confirm Web/PWA offline reload after warm-up, subpath links and Telegram theme, navigation and safe areas. Screenshots and logs must be scrubbed. A debug emulator alone does not pass.
3. **Only after proof and owner acceptance**, open a removal-only PR. **AllowedPaths:** `android-twa/**`, `src-tauri/**`, `.gitignore`, `README.md`, `web/vite.config.ts`, `web/src/{App.tsx,useSchedule.ts}`, `web/src/lib/{native,endpoints,syncStore}.ts`, `web/tests/{session.test.ts,sync.test.ts,native.test.ts,endpoints.test.ts,updates.test.tsx}`, `.github/workflows/android-apk.yml`. Remove obsolete ignores, build branches, optional Tauri APK checks and tests, not the current Capacitor job or web SW. Replace the Rust opener import with a check against the new approved source-link policy. Leave historical tags and existing TWA site support intact.
4. **L1:** `bash scripts/verify_native.sh && bash scripts/verify_all.sh && ! git grep -inE 'android-twa|src-tauri|VITE_BUILD_TARGET.*tauri|data/app-version\.json' -- web .github/workflows .gitignore`. Prepare README dependencies, Playwright Chromium and the production screenshot prerequisite (`node scripts/verify_widget_prod.mjs` after a web build) for `verify_all.sh`. Re-run device smoke after removal. On regression revert the retirement PR; do not delete the rollback source history or publish automatically.

## 11. Open owner decisions and residual risks

| ID | User decision needed | Recommended default | Alternative and consequence |
| --- | --- | --- | --- |
| D1 | How should TWA users recover profiles? | One-time re-pick with advance notice, no transfer. | Add opt-in local export/import before cutover; saves bookmarks but requires a web release, validation and privacy UX. |
| D2 | Which lead is preselected after opt-in? | 10 minutes, reminders still off by default. | 5 for less interruption or 15 for longer walks. All three stay selectable. |
| D3 | Which size should the launcher preview and initial placement favor? | `4×2` for current, next and summary. | `2×1` for space; both layouts and resizing remain mandatory. |
| D4 | When to add a second host? | Ship Pages as the configured first root, add a verified free Cloudflare Pages mirror before public cutover if available. | Wait for a custom domain; installed single-root APKs need another APK to trust the new host. No domain purchase authorized. |
| D5 | How should an untimed-only day appear on the widget? | Render `Время уточняется` without a live dot (never invent a time); keep `liveMetric` strict when timed lessons exist. | Limit `Время уточняется` to detail cards and show `Сегодня без точного времени` on the widget. |
| D6 | Do pre-release tags count toward monotonic `versionCode`? | Count all published GitHub releases (including pre-releases) so an APK can never downgrade past any shipped tag. | Count only stable releases; a pre-release with a higher code could be skipped by T2's check. |

**Residual risks:** a schedule publisher controls unsigned data despite consistency checks; an unavailable single host can stall freshness; device power policy can delay OS work; WebView/launcher behavior varies; a lost APK signing identity breaks seamless upgrades. Validate the selected Capacitor toolchain and actual APK size before release. Do not weaken digest, signature, permission or offline gates to meet a size or delivery target.

## 12. Zero secrets and release hygiene

Only public configuration, public verification keys, source and anonymized fixtures belong in Git. Never commit signing files, raw credentials, local machine paths, contact data, user exports or private evidence. Release jobs use least privilege, protected input refs, isolated signing steps, temporary restricted files, no tracing, guaranteed cleanup and explicit upload allowlists. Never put private material in Vite variables, JS bundles, build caches, crash reports or screenshots. Test keys are ephemeral. No new grants, spend, pushes, tags, public releases or retirement are authorized by this document.
