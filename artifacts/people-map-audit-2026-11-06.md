# People map audit — November 6, 2026

## Verified live
The simulator screenshot from the completed Houston search shows Houston centered and 0 discoverable users / 0 company-school matches. No FairFares member markers appear. This is a successful city lookup, not a 404.
The subsequent native crash report identifies XCTAutomationSession on the crashed thread. It is evidence of an automation-related crash, not proof of a map-rendering crash.

## Reproduced against an isolated database
- A verified member with a housing listing is backfilled successfully, but still returns total=0 while both local_connection_discoverable and relocation_discoverable are off.
- Enabling local_connection_discoverable for the same fixture produces total=1 and Amazon companyMatches=1.
- With the member saved as Denver, CO: Denver, CO returns 1; Denver,CO and Denver, Colorado return 0 with unresolved coordinates; Denver returns coordinates but total=0.
- The app attempts to resolve city suggestions first, so these raw API failures are most exposed when suggestions fail or labels stored for existing members differ.
- Amazon Inc does not match stored Amazon. Only case and outer whitespace differences are tolerated.
- The viewer is excluded from their own city count.
- A simulated SQLite OperationalError produces an ordinary total=0 response, hiding an operational failure.

## Additional code findings
1. Profile discovery controls enable suggestions, not city-map visibility. There is no localConnectionDiscoverable switch in ProfileScreen.
2. The housing form only offers map consent for a confirmed move to a different city. Same-city residents cannot enable map presence there.
3. Backfill fills missing fields only, uses the latest usable public housing/Ask listing, skips guest/suspended users, and retains consent flags. It does not infer company names. Unlinked listings cannot identify a member.
4. Housing search company text filters the map request; it does not save the viewer's employer. Signup/profile company collection remains incomplete.
5. All people in a city collapse into one city marker. A company match enlarges the entire city marker, not matching individuals. The passed boosted member property is not used by the native renderer.
6. The API returns the full eligible total but only 24 representative profiles. The marker callout displays only three text lines and provides no paginated member list.
7. City matching uses exact lower(trim()) string equality, without canonical city IDs.
8. SQLite query errors are swallowed; a failure after the count could also leave a positive count with no sampled profiles.
9. Map opening still scans contacts and can show a no-contacts alert before a city search, even though city discovery does not require contact matches.
10. The top count/legend overlap was fixed locally by moving the legend to the bottom; city search no longer uses the Contacts/Mutuals labels.

## Recommended order
1. Add clear resident/mover map visibility controls; preserve explicit opt-outs.
2. Use canonical city keys for stored values and incoming searches.
3. Return a retryable server error for failed database queries instead of an empty city.
4. Add optional company/school collection with normalized matching.
5. Add an accessible member list from the city cluster, with Living here / Moving here and company-match labels.
6. Separate contact import from opening the city map.

## Limits
No direct production database audit was performed, so the exact number of Houston accounts excluded by each rule and the migration's affected-user count remain unknown. The controlled tests establish failure paths, not the distribution of production data. No user consent flags were changed by this audit.
