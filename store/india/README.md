# FairFares India store package

Use the India custom store listing in Google Play Console. Keep the default store listing and other markets unchanged. Select India as the target country and add English (India) and Telugu translations. Listing targeting does not restrict release distribution. Check the release track's countries separately before submission. The repository's default production submission profile requests a completed rollout. Do not use it for a review-only release.

For Apple, review the Telugu localisation and the English (UK) copy for India. Localisations can appear in other storefronts. Keep shared metadata unchanged until the storefront scope is confirmed.

## Files

Each language folder contains the proposed title, short description, subtitle, search keywords, promotional text, release notes and screenshot captions in listing.json. Use description.txt for the long description and feature.png for the Google Play feature graphic. The English and Telugu graphics use the app launch logo without altering the artwork. Regenerate them with `node store/india/render.cjs` from the repository root.

## Screenshot capture plan

Use real app screens from a test account with example data. Avoid phone numbers, private chats, pickup PINs and exact residential addresses. Match captions to each screen in the order below.

1. Housing search with a locality and budget in rupees
2. Roommate preferences and move-in date
3. Hyderabad to Kamareddy carpool search with date, seats and departure time
4. A Chitthi conversation agreeing on a public pickup point
5. The active trip sharing sheet showing the share and stop controls, with no link visible
6. A trip map with an actual routed ETA when available and emergency call control
7. A neighbourhood discussion in Ask

Use the corresponding platform for each capture. Keep the feature graphic separate from screenshots. The app itself contains the logo on launch. Avoid adding a second logo over the phone UI.
