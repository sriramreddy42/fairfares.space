# iOS release checklist

For the next release, include the [ride calling rollout checks](RIDE_CALLING_RELEASE.md) for both platforms.

## Open follow-up from 0.1.21 (98)

The upload succeeded, but Xcode reported missing dSYMs for React.framework, ReactNativeDependencies.framework and hermes.framework.

- [ ] Before the next build, check the installed React Native and Hermes versions for matching vendor dSYMs or a supported build configuration that generates them. Include matching symbols in the archive.
- [ ] Compare each embedded framework binary with its dSYM using `xcrun dwarfdump --uuid`. Verify the UUID for each shipped architecture matches. Record the build number and results here.
- [ ] After upload, check the distribution log for “Upload Symbols Failed” and confirm the three warnings are gone before closing this issue.

If matching symbols remain unavailable, keep this item open and report the diagnostic limitation. This warning alone does not require a release hold.

## Build 99 verification

The React Native and Hermes 0.81.5 prebuilt release packages contained no dSYMs. The signed 0.1.21 (99) archive was checked with `xcrun dwarfdump --uuid`. No matching symbol bundles were present.

| Framework | arm64 UUID |
| --- | --- |
| React | 76FBCEE9-3517-30B3-9DC6-62C4E914E908 |
| ReactNativeDependencies | B35F1182-B82E-3372-8A74-A4FE502C0906 |
| hermes | 80D5528F-2C78-3B90-B90F-747E89A9F880 |

For a future release, test the Podfile's `ios.buildReactNativeFromSource` option and Hermes's `RCT_BUILD_HERMES_FROM_SOURCE=true` in a separate build. Verify the resulting symbols and runtime before changing the release configuration. Symbols from a new build cannot repair older builds unless their UUIDs match.

## Build 100 verification

For 0.1.22 (100), the installed React Native and Hermes 0.81.5 release packages still contained no dSYMs. The Podfile supports building React Native from source, and Hermes supports RCT_BUILD_HERMES_FROM_SOURCE. The production build kept the tested prebuilt configuration. A separate source build and runtime verification remain open.

The signed archive passed codesign verification on the Mac. The arm64 FairFares app and its dSYM both have UUID 7759B6BA-636A-38BD-9A4C-8E496CDBFFEC. The three framework UUIDs matched the build 99 table above. Neither the archive dSYMs nor the Mac's indexed symbols contained matching UUIDs for those frameworks.

Xcode reported upload success and three Upload Symbols Failed warnings for React, ReactNativeDependencies and hermes. Keep the build 98 follow-up open.

## Current release-readiness check (2026-12-28)

- [x] Backend test suite: 735 tests passed, 0 failures, 0 errors.
- [x] Mobile TypeScript check: `npm run typecheck` passed.
- [x] React Native version checked: 0.81.5.
- [ ] Physical-device push, background/terminated-app, map, and ETA validation.
- [ ] New iOS archive and dSYM UUID comparison.

Unresolved release warning: the previous build 98/99/100 diagnostics still show missing matching dSYMs for React.framework, ReactNativeDependencies.framework, and hermes.framework. No new archive was created during this check, so upload-symbol status remains unresolved and must be reported separately from the test status.

## Build 110 upload

On 2026-12-28, Xcode archived and uploaded version 0.1.26, build 110 successfully to App Store Connect. The package is processing and has not been submitted for review. Xcode still reported one unresolved warning: the Hermes framework UUID `80D5528F-2C78-3B90-B90F-747E89A9F880` has no matching dSYM in the archive. Upload status is successful; symbol status remains unresolved.

## Build 118 archive verification

The latest local archive is version `0.1.26 (118)` from 2026-12-29. `xcrun dwarfdump --uuid` reports the Hermes binary UUID `80D5528F-2C78-3B90-B90F-747E89A9F880` (arm64), but the archive contains no Hermes dSYM. It contains only the FairFares app and extension dSYMs, so the Hermes symbol warning remains unresolved. This is recorded separately from any future upload result.

Code/test checks passed. Physical-device map/GPS/push/background validation and a new upload remain outstanding.

## Build 118 source-build Hermes verification

The separate verification archive was built with `RCT_BUILD_HERMES_FROM_SOURCE=1` and completed successfully. It still produced no Hermes dSYM: the embedded Hermes binary has UUID `80D5528F-2C78-3B90-B90F-747E89A9F880`, while the archive contains only the FairFares app and extension dSYMs. Therefore the missing-Hermes-symbol warning is not fixed by this source-build attempt and remains an unresolved diagnostic warning. The archive itself is successful; no App Store upload was performed by this verification.
