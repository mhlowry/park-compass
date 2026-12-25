# Park Compass

A tiny, whimsical Walt Disney World helper for Michael and Audrey. Open it on
your phone, tap **Next**, and it tells you what to do now, using live waits,
how far away things are, showtimes, what you've already done, your vetoes and
your maximum wait.

**Live at:** https://mhlowry.github.io/park-compass/

## How it works

- **No accounts.** One phone starts a trip and gets an invite link (Settings →
  Invite). The other phone opens the link and joins. Each phone remembers who
  it belongs to. Journal, ratings, plans, quests and Hidden Mickey finds sync
  between the phones, end-to-end encrypted with a key from the trip code,
  through public [Nostr](https://nostr.com) relays (several at once, so any one
  being down doesn't matter). The relays only see scrambled text. The signing
  library is `vendor/secp256k1.js` ([noble-secp256k1](https://github.com/paulmillr/noble-secp256k1), MIT).
- **Live data** from [ThemeParks.wiki](https://themeparks.wiki) (waits,
  status, hours, showtimes, ticketed events) and
  [Open-Meteo](https://open-meteo.com) (weather, sunset). Read in the browser;
  nothing is stored on a server.
- **Never suggests anything that costs money.** Lightning Lanes, food and
  paid add-ons are things you log yourself.

## Files

| File | What it is |
|---|---|
| `index.html`, `app.js` | the whole app (no build step) |
| `data.js` | the attraction catalog: ids, areas, coordinates, appeal (built by `tools/build_data.py`) |
| `updates.json` | vegan menu finds, refurbishments and park news; edit to keep fresh |
| `quests.json` | shared quests and checklists |
| `hm.json` | Hidden Mickey checklist (built by `tools/build_hm.py` from `research/hm_*.json`) |
| `model.json` | wait-time prediction model (built by `tools/analyze_waits.py`; see `research/analysis.md`) |
| `.github/workflows/waits.yml` | collects waits every 10 min and rebuilds `model.json` every 6 h |

Research notes, sources and what to look into next are in `research/`.

Not affiliated with Disney.
