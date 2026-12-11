# Changelog

All notable changes to `@nextsparkjs/mobile` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0-beta.209] - 2026-12-11

### Changed

- The peer ranges are `react` `^19.2.0` (it was `^19.1.0`), `expo` `>=55.0.0` (it was `>=54.0.0`) and `react-native` `>=0.83.0` (it was `>=0.75.0`): the versions Expo SDK 55 brings (React 19.2, React Native 0.83), so the ranges no longer accept a combination that cannot run together. A project on Expo SDK 54 or older gets unmet peer warnings: it stays on 0.1.0-beta.208 of this package or moves to Expo SDK 55 or later. (#705)

## [0.1.0-beta.203] - 2026-11-16

### Changed

- The mobile template, `create-nextspark-app` and the development app test with `@testing-library/react-native` `^14.1.0`, which expo-router 58 asks for as a peer. Version 14 renders through `test-renderer` (pinned to `1.3.0`, the version jest-expo 58 depends on) instead of `react-test-renderer`, makes `render`, `renderHook`, `fireEvent` and `act` async, and ships the `toBeOnTheScreen`, `toHaveTextContent` and the other matchers itself, so `@testing-library/jest-native` and its `setupFilesAfterEnv` entry are gone from the template's `jest.config.js`. To upgrade an existing project (Node 22.14 or later, React 19): `pnpm remove @testing-library/jest-native react-test-renderer @types/react-test-renderer`, `pnpm add -D @testing-library/react-native@^14.1.0 test-renderer@1.3.0`, delete `setupFilesAfterEnv: ['@testing-library/jest-native/extend-expect']` from `jest.config.js`, and `await` every `render`, `renderHook`, `fireEvent.*` and `act` in your tests (the `rntl-v14-async-functions` codemod does most of it). Strings rendered outside a `<Text>` now throw in tests, as they do on a device. (#449)

## [0.1.0-beta.202] - 2026-11-11

### Fixed

- The repository's development app (`apps/mobile`) resolves one copy of React, React Native, Expo and React Query for the packages it bundles from source. Before, it loaded a second React from `packages/mobile/node_modules` and failed at the first hook ("Cannot read property 'useState' of null") on a device or simulator. Projects generated from the template install the packages from npm and were not affected. (#286)

### Changed

- The mobile template and `@nextsparkjs/mobile` ask for `@babel/core` ^7.29.6, and the package's build uses `glob` 14.
- The README notes that with Xcode 26.3 a freshly generated project does not build, because `expo-modules-jsi` 58.0.22 fails to compile; it needs a patch release of Expo's package or a newer Xcode. (#286)
- The mobile template and `create-nextspark-app` declare `@preeternal/react-native-cookie-manager` `7.0.0` (React Native's New Architecture only, which is the only one React Native 0.88 has). The two calls the package makes, `get(url)` and `clearAll()`, keep their signatures, and the peer range `>=6.3.0` is unchanged. An existing project moves with `pnpm add @preeternal/react-native-cookie-manager@7.0.0` and a new `expo prebuild`. (#286)

- The mobile template and `create-nextspark-app` declare `react-native` `0.88.1` and `react-native-safe-area-context` `~5.11.1`, the versions Expo SDK 58 now lists, and the template's `tsconfig.json` includes `nativewind-env.d.ts`, so `expo-doctor` reports nothing on a new project and does not rewrite the file. (#286)

## [0.1.0-beta.201] - 2026-11-06

### Changed

- No changes in `@nextsparkjs/mobile`; the version follows the other packages. The contracts it reads change with core: see core's upgrade note on `packages/contracts`.

## [0.1.0-beta.200] - 2026-11-04

### Upgrading from 0.1.0-beta.199

- **Render `AuthProvider` inside `QueryProvider`.** `AuthProvider` now reads the query client with `useQueryClient` to clear the cache on sign-in and sign-out, so an app that mounts it outside `QueryProvider` fails with "No QueryClient set". The order in the README already has `QueryProvider` outside (#375).

### Fixed

- The `mobile/` template's `jest.config.js` maps `@nextsparkjs/mobile` and its subpaths to the built files, so Jest in a generated app can import the package without extra configuration. The package exports only an `import` condition, which Jest's `require` resolution cannot use, and a test that imported a module using the package failed before any mock applied. The package's `exports` are unchanged, so Metro resolves the same files. A project generated earlier adds the two `moduleNameMapper` entries from the template (#381).
- `AuthProvider` clears the TanStack Query cache on sign-out, when a sign-in completes and when a stored session is found invalid, so a list cached by one session is not served to the next one signed in on the same device. `AuthProvider` now reads the client with `useQueryClient`, so it must be rendered inside `QueryProvider` (the order in the README) (#375).
- `selectTeam` resets the TanStack Query cache once the new team is persisted, so a screen shows its loading state until the new team's data arrives instead of the lists of the previous team. The app layout no longer calls `invalidateQueries()` on a team change (#387).

## [0.1.0-beta.199] - 2026-11-02

### Added

- `QueryProvider` accepts optional `client` and `defaultOptions` props: an injected `QueryClient` is the one provided to the tree, and `defaultOptions` are merged over the current defaults in a client the provider creates. Without props the shared `queryClient` and its defaults are unchanged (#336).
- The `mobile/` template's `app.config.ts` lists `blockedPermissions` in its `android` block, empty, with a commented list of permissions libraries commonly add to the manifest (camera, audio recording, storage), and the README explains how to review the merged manifest (#337).

### Changed

- Tested with Expo SDK 58 (React Native 0.88, React 19.3). The `expo-device` peer range no longer stops at `<9.0.0`, so SDK 58 (`expo-device` `~58.0.5`) satisfies it; the other peer ranges are unchanged and still accept Expo SDK 54 and later. The `mobile/` template and the `create-nextspark-app` wizard install the SDK 58 set, with `expo-splash-screen` configured through its config plugin and `@expo/metro-runtime` declared.
- The `mobile/` template and `create-nextspark-app` declare the test and type tooling Expo SDK 58 lists: `jest` `~30.5.2`, `@types/jest` `30.0.0` and `typescript` `~6.0.3` (before: Jest 29 and TypeScript 5). The template `tsconfig.json` sets `"types": ["jest", "node"]` and `nativewind-env.d.ts` declares `*.css`, which TypeScript 6 needs to check `import "./globals.css"`; a project that upgrades `typescript` to 6 adds the same two lines and drops `baseUrl` from its `tsconfig.json` (TypeScript 6 reports it as deprecated). `@testing-library/react-native` stays on 13; version 14 makes `render` and `renderHook` asynchronous.

### Fixed

- `AuthLoginMethod` includes `'github'`, `'microsoft'` and `'apple'` (and the new `SocialLoginMethod`), the methods core accepts in `auth.methods`, so a mobile `app.config.ts` that lists them type-checks. The login screen draws no button for them: mobile has a native flow for email code, email and password, and Google only (#286).
- A release build (`__DEV__` false) with neither `extra.apiUrl` nor `EXPO_PUBLIC_API_URL` now throws a clear "API URL is not configured" error when the client loads, instead of sending every request to a localhost URL. Development keeps the dev server host and localhost fallbacks (#317).

## [0.1.0-beta.198] - 2026-10-09

### Upgrading from 0.1.0-beta.197

- **A native build needs `expo-dev-client`.** `expo run:ios` and `expo run:android` build a debug app that opens the bundler through the `expo-dev-client` launcher; without it the app ignores the link the CLI opens and shows "No script URL provided". New projects have it. An existing project adds it with `pnpm add expo-dev-client@~6.0.21` (Expo SDK 54) in `mobile/` and rebuilds.

### Added

- The template ships `expo-dev-client` (`~6.0.21`, Expo SDK 54), and the generated monorepo lists it in `mobile/package.json`. The `ios` and `android` scripts run `expo run:ios` and `expo run:android` (a native build) instead of `expo start --ios` and `--android`.

### Fixed

- The authenticated top bar keeps below the status bar: it uses the top safe area inset, so on a phone with a notch or Dynamic Island the clock no longer overlaps the greeting, and the status icons no longer overlap the header buttons. An existing project takes the fix by copying `src/components/navigation/TopBar.tsx` from the template.

### Documentation

- The README has a "Running on a simulator or emulator" section: the development build, the 14 minutes of the first `pod install` and 15 of the first native build measured on a cold cache, how the bundler port reaches the app (`--port` and `RCT_jsLocation`), why a production build of the web app needs HTTPS (the `Secure` session cookie is not sent over `http://localhost`), and the Android emulator address.

## [0.1.0-beta.197] - 2026-10-08

No changes; version aligned with core.

## [0.1.0-beta.196] - 2026-10-07

No changes; version aligned with core.

## [0.1.0-beta.195] - 2026-10-07

### Upgrading from 0.1.0-beta.194

- **The client no longer sends `Authorization: Bearer <session token>`.** Core has no bearer plugin: the session cookie (native cookie store) is what authenticated, and the header was read as an API key,
  rejected after a ~100 ms delay on every request. The token is still stored, but it no longer says a session exists: the app asks the server (see Fixed). An app that uses an API key passes it in
  `headers` as before. **Expo web:** cookie-authenticated writes are origin-checked: add the Expo web origin to `CORS_ADDITIONAL_ORIGINS` on the API (see the README).
- **`updateProfile({ name, image })` no longer type-checks:** use `firstName`, `lastName` and `language` (`name` is derived from them; core never accepted `name` or `image` there). The `User` type gains `firstName`, `lastName` and `language`.

### Changed

- **API:** `UpdateProfileInput` is `{ firstName, lastName, language }`. `updatePreferences()` calls run one after another; across devices the last write wins.

### Fixed

- **Signing in again with a session still active, and signing out, work from native apps.** The client sends `Origin: <API origin>` on native (never on web, never over an `Origin` you set): Better Auth refused
  cookie-authenticated POSTs without one (403 `MISSING_OR_NULL_ORIGIN`). Sign-out now revokes the session on the server; before, the server answered 403 and the app only cleared local state.
  If the API host differs from `BETTER_AUTH_URL` / `NEXT_PUBLIC_APP_URL`, add it to `CORS_ADDITIONAL_ORIGINS`.
- **Session after reinstalling the app (iOS):** the Keychain outlives an uninstall, so the stored token and user made a fresh install believe it was signed in and the first call got a 401. `apiClient.init()` now clears
  credentials found with no cookie in the native cookie store (which an uninstall does empty; needs `@preeternal/react-native-cookie-manager`, otherwise the server decides), and `restoreSession` treats Better Auth's
  answer of "no session" (200 with a `null` body, which `authApi.getSession()` used to turn into a `TypeError`) as signed out instead of falling back to the stored user; any other body (a proxy's page, a 204) is not an answer and keeps the stored state. A server that cannot be reached still keeps the stored user. `init()` clears only the stored credentials, not the cookies of other hosts.
  New `hasNativeCookies(url)` in `@nextsparkjs/mobile/lib`.
- **API:** `usersApi.getCurrentUser()` and `updateProfile()` call `/api/v1/users/me`, which core now serves (#209). `getPreferences()`/`updatePreferences()` no longer call `/api/v1/users/me/preferences`, which no core route backs:
  they read and write the user's `preferences` metadata (`/api/v1/users/:id/meta/preferences`).

## [0.1.0-beta.194] - 2026-10-06

### Fixed

- **Template:** ships `__tests__/utils.test.ts` and a Jest `transformIgnorePatterns` that works under pnpm, so a new project's `pnpm test` passes. `react-native-worklets` is pinned to `0.5.1` and `@types/react` to `~19.1.10` (what Expo SDK 54 expects; `expo-doctor` 18/18).

## [0.1.0-beta.192] - 2026-09-30

### Breaking

- **Types (beta):** `PaginatedResponse<T>` is now `{ success, data, info }` (`ApiListResponse<T>`) and `SingleResponse<T>` is
  `{ success, data, info }` (`ApiSuccessResponse<T>`), which is what the API sends. `PaginatedResponse` used to be typed
  `{ data, meta: { total, page, limit, totalPages } }`, but the API never sent a `meta`: code that read `response.meta.*` compiled and
  got `undefined`. It now fails to compile; read the pagination from `response.info` (`page`, `limit`, `total`, `totalPages`,
  `hasNextPage`, `hasPrevPage`). The `createEntityApi` example is updated accordingly.

### Added

- Exported `ApiInfo`, `PaginationInfo`, `ApiSuccessResponse`, `ApiListResponse` and `ApiErrorResponse` (the response envelopes; the same
  shapes as the generated `@project/contracts`).

### Changed

- The mobile template imports its entity API types (`Task`, `Customer`, ...) from `@project/contracts`, the portable contracts package
  `nextspark prepare` generates from the web project's entities (a workspace package in a web+mobile project).

### Fixed

- The template's `package.json` declares the packages its own configs make Metro load (`react-native-css-interop`, `react-native-worklets`,
  `babel-preset-expo`, `expo-device`); under pnpm's isolated layout `expo export` failed on a fresh project without them.
