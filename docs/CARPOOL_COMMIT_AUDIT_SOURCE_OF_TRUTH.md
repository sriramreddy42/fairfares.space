# Carpool commit-by-commit audit

This document is the source of truth for carpool compatibility work. It must be followed before another release build is recommended.

## Objective

Preserve every behavior introduced or improved since Ask carpool maps were introduced. The audit must catch small UI, map, timing, state, API, and styling changes—not only large features.

## Required process

### 1. Inspect every relevant commit

For every commit from the Ask-map foundation through the current release candidate:

- Read the complete patch with `git show`, not only the commit title.
- Record every changed file, function, condition, API field, database field, UI prop, constant, timer, cache rule, marker property, and test.
- Identify later commits that modify, replace, or remove the same code.
- Do not assume a later implementation preserved an earlier behavior.

### 2. Build a behavior inventory

Convert each code change into a user-visible or system behavior. Examples include:

- An accepted same-day ride appears before the driver starts.
- Future accepted rides remain scheduled.
- Map padding keeps labels and buttons visible.
- The FairFares car marker appears without an extra blue location pin.
- Driver GPS moves the car marker on the rider map.
- Stale GPS does not replace a fresh position.
- A route refreshes after app resume.
- Pickup and drop-off queues advance in the correct order.
- Driver/rider no-show deadlines appear at the correct time.
- Selected address labels remain separate from stored coordinates.
- Activity, Ask, and past rides show the same ride state.

Each inventory row must be marked:

- `PRESERVED_AND_TESTED`
- `PRESERVED_UNTESTED`
- `CHANGED`
- `MISSING`
- `NOT_APPLICABLE`

### 3. Trace the complete call path

For every behavior, trace and record:

```text
UI action or state
→ mobile function
→ API request
→ backend handler
→ database read/write
→ response fields
→ UI/map rendering
```

The behavior is not considered verified if any link is inferred rather than observed in source or test output.

### 4. Protect each behavior

For every `MISSING` or `PRESERVED_UNTESTED` behavior:

- Restore or implement the smallest compatible change.
- Add a focused regression test where a test harness exists.
- Record a manual simulator/device scenario where automated UI testing is unavailable.
- Re-run affected tests before moving to the next commit.

### 5. Test in layers

Required automated checks include:

- Mobile TypeScript compilation.
- Focused queue, no-show, route, GPS, and map tests.
- Carpool API integration tests.
- Activity summary/detail contract tests.
- Notification and ETA tests.
- Full backend test suite.

Automated success does not prove physical map rendering, GPS movement, push delivery, or button taps. Those require explicit simulator/device verification steps.

## Release rule

Do not recommend an archive or TestFlight upload until:

- Every relevant commit has been inspected.
- Every behavior has an inventory status.
- No behavior is marked `MISSING`.
- Any `PRESERVED_UNTESTED` item has a documented manual test.
- All automated suites pass.
- Build/version changes are checked separately from functional changes.

## Current audit baseline

- Ask-map foundation: `2a049a8e` / `66270ed4`.
- Current release candidate must be identified by commit, not inferred from an App Store build number.
- The audit must include all relevant commits between those points, including test-only and styling commits when they affect behavior or coverage.

## Evidence standard

If a behavior cannot be proven from a patch, current call path, test, or manual scenario, report it as unverified. Never describe it as complete based only on a commit title, a passing unrelated test, or an assumption about how the UI should work.
