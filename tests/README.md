# Tests

Needs Node and Playwright with Chromium (`npm i -g playwright && npx playwright install chromium`).

**Two-phone test** (`e2e.js`): two browser contexts, Michael and Audrey, on a
local copy of the site, with live data, weather and the Nostr relays faked
(the fake relay checks event ids and signatures like a real one, and one relay
is "down"). It runs on a fake clock and fakes an open park from the saved feed.
It covers starting a trip, joining from the invite link, vetoes, max wait, the
walking trail, showtimes, plans, quests and Hidden Mickey finds syncing.

    tests/fetch-fixtures.sh
    node tests/e2e.js . tests/fixtures tests/out    # screenshots go to tests/out

It ends with `ERRORS: none` when everything passed.

**Smart features** (same file, `SCENARIO=smart`): one phone at 2:30 PM on the
day the fixtures were fetched (fetch them the same day), with rain arriving in ~15 minutes. Checks the rain alert and an indoor pick,
choosing a parade viewing spot, the veto prompt after three skips, walking
pace learned from four walks taken 40% slower than estimated, and the
"posted waits run high for you" note on a ride logged twice.

    SCENARIO=smart node tests/e2e.js . tests/fixtures tests/out

**Real relay test** (`realsync.js`): two browsers syncing through the actual
public relays (posts a little encrypted test data that expires in 45 days).

    node tests/realsync.js .
