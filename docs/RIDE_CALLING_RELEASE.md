# Ride calling rollout

Include the backend and both mobile clients in the next scheduled release. Keep production unchanged until the mobile builds are ready.

- [ ] Follow [the iOS checklist](IOS_RELEASE.md) and prepare Android and iOS builds with the ride contact helpers.
- [ ] Run `node scripts/check-ride-contact.mjs` and `npx tsc --noEmit` from mobile. Run the ride contact and chat regression tests on the backend.
- [ ] Test both clients against the updated backend with a driver and two riders. Confirm the dialer targets the selected person from Upcoming, Chitthi and the live trip. Use test numbers. The native dialer displays the number.
- [ ] Verify pending requests have no ride call access. Check acceptance, pickup and travel. After one passenger cancels or finishes, verify that only the remaining active passenger can still call the driver.
- [ ] Check the previous clients against the new backend before rollout. iOS 100 and Android 60 rely on otherPhone for the Chitthi call button. Ride chats will lose that shortcut when the backend stops returning the number. Confirm messaging remains available and communicate the need to update.
- [ ] Coordinate backend activation with store availability. Verify calling and messaging again after rollout.
