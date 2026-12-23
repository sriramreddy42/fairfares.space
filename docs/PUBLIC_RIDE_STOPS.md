# Public carpool stops

The backend reads `public_ride_stops.json` once per process. Deploy the file
with the backend and restart workers after changing it. No database migration
or mobile release is needed to add another record. The mobile attribution link
requires the updated client.

## Reviewing a stop

1. Check the OpenStreetMap record and nearby features. Confirm the name,
   facility type and municipality. Distinguish bus, rail and metro stations.
   A station marker does not establish a safe or legal place to park.
2. Copy the public feature URL and coordinates into a record. Use a clear
   name and start the area with the town or city. Follow the attribution
   and licensing details in THIRD_PARTY_NOTICES.md.
3. Include specific aliases in local scripts and familiar spellings. Avoid
   broad terms such as a city name, "bus stand" or an ambiguous abbreviation.
   Spaces, periods, commas, parentheses, hyphens and case do not distinguish
   aliases. Exact aliases bypass external search, including on submission.
4. Add lookup tests covering the name, alternatives, a nearby different
   destination and a city-only query. Review the result in both directions.
   Remove or correct outdated entries at the source and restart workers.

Only reviewed public features belong here. Never import user search history,
home addresses, ride records or Google Places results. A Google selection in
the planner cannot create or change a catalogue record.

## Automatic public suggestions

No owner approval is needed. Three different verified accounts must select
the same eligible Google place for the same normalized query and city context
within 30 days. A competing place ID in that window suppresses the shortcut.
Missing context, recognizable street addresses and non-eligible types are skipped.
Each selection uses a signed receipt valid for 15 minutes.

The vote table holds digests and timestamps. Once a match qualifies, SQLite
retains its Google Place ID separately from the coordinates. The same ID can
be used after the votes age out. If two IDs qualify for the same search,
automatic suggestions stay disabled for that search.

Coordinates are reusable for up to 30 days from lookup. Reads never extend
that period. Startup and five-minute housekeeping remove expired rows.
FairFares database backups exclude the coordinate cache. The shared cache
does not persist Google address text. Its UI uses the current query and a
Google Maps pin link.

After expiry, Search more places can refresh the ID via Google Place Details.
Typing never requests a Google refresh. A 60-second database lease prevents
overlapping refreshes. Both search and refresh attempts consume the same
daily request budget. A failed refresh returns no stale coordinates. A missing
or no-longer-eligible place loses its ID mapping. The next explicit request
can perform a new search.
