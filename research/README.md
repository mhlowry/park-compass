# Research notes

The app reads four data files from the repo root. Everything under `research/`
is the raw material they are built from.

| File the app loads | Built from | How |
|---|---|---|
| `updates.json` (vegan menus, refurbs, park news) | `research/vegan.json`, `research/refurbs.json` | merged by hand / scheduled refresh |
| `hm.json` (Hidden Mickey checklist) | `research/hm_mk.json`, `hm_ep.json`, `hm_hs.json`, `hm_ak.json` | `python3 tools/build_hm.py` |
| `model.json` (wait-time predictions) | ride wait history | see `research/analysis.md` |
| `quests.json` | edited by hand | |

## Hidden Mickeys (second pass, Dec 25 2026: 284 entries)

The second pass added 34 entries and confirmed or sharpened about 20 more. The
free sources are close to exhausted: most new finds now need either
hiddenmickeyguide.com or AllEars (Steve Barrett), which block automated
fetching, or a visit. Entries only visible from a paid Lightning Lane line are
left out. Carousel of Progress is skipped until it reopens (late May 2027);
the Conservation Station murals are flagged "Possibly gone" after the 2026
Bluey makeover; five Animal Kingdom entries from a single fan guide are kept
but labeled "Unconfirmed".
Still open per park: MK (TRON, Be Our Guest dining rooms, Town Square Theater,
Emporium, Mad Tea Party, Liberty Tree Tavern, Princess Fairytale Hall,
Cinderella's Royal Table, Tiana's queue); EPCOT (Awesome Planet, the films,
ImageWorks, Norway beyond Frozen, World Showcase shop interiors, Test Track
since 2025; the Northwest Mercantile fish may be gone); HS (the theaters,
Walt Disney Presents, Docking Bay 7, Oga's, Savi's, more of Rise); AK (the
Oasis, Harambe beyond the market, Asia restaurants and shops, Satu'li, Tiffins,
Flame Tree, Adventurers Outpost).

## Hidden Mickeys (v1: first pass, Dec 2026)

Each entry is `{id, p, where, item, zone, hint, spot, confidence, src}`.
`item` is the first 8 characters of a themeparks.wiki id (from `data.js`) or
`null` for shops, restaurants and walkways. `confidence` is `recent` when a
2023–2026 source confirms the Mickey is still there, `older` otherwise.
Hints and spots are written in our own words; `src` is the page that
documents it.

To add entries, edit the park file and run `python3 tools/build_hm.py`. It
checks ids are unique and drops an `item` that doesn't match the park's
catalog.

### What to cover next

**Magic Kingdom:** TRON (no written source found yet), Space Mountain queue,
inside Be Our Guest, Town Square Theater, Main Street shops (Emporium,
Crystal Arts), Laugh Floor, Astro Orbiter, Mad Tea Party, Casey Jr., Hall of
Presidents, Liberty Tree Tavern, Gaston's Tavern inside, Princess Fairytale
Hall, Cinderella's Royal Table, Tiana's queue, the rest of Haunted Mansion.
Re-check the seven entries based only on 2020 captions (Mansion hoofprints
and bathtub tomb, Pirates shop coins, Casting Agency door, camel necklace,
PhilharMagic hallway, Pinocchio painting). Big Thunder's rusty gears predate
its refurbishment. Carousel of Progress was skipped because it reopens
reimagined in 2027.

**EPCOT:** The Seas ride itself, Awesome Planet, Short Film Festival, the
Canada and China films, the American Adventure show, ImageWorks, Norway
beyond Frozen, more China and Mexico interiors, World Showcase shops and
restaurants, World Celebration Gardens, Club Cool, International Gateway.
Test Track has nothing confirmed since its 2025 redo. Several 2026 entries
rest on one fan post with little detail (Frozen spectacles and gears, Space
220 ship, UK ironwork, France dock rope, Jasmine mural, Mitsukoshi pearls).

**Hollywood Studios:** Indiana Jones set and Outpost shop, the Beauty and the
Beast, Fantasmic! and Frozen theaters, Animation Courtyard shows, Echo Lake
restaurants (50's Prime Time Café, Dockside Diner, Oasis Canteen), Hollywood
Boulevard shops, Docking Bay 7, Oga's, Savi's, more of Rise of the
Resistance. The six entries sourced from orlandovillas.com are old and loose.
Mama Melrose's two Mickeys can come back once it's confirmed open.

**Animal Kingdom:** the Oasis and entrance, Harambe beyond the market (Dawa
Bar, theater, train station), Asia restaurants and shops (Yak & Yeti, Mandala
Gifts, Serka Zong, Caravan Stage), Satu'li Canteen, Tiffins, Nomad Lounge,
Adventurers Outpost, Flame Tree Barbecue, more Tree of Life carvings,
Wildlife Express, Gorilla Falls. Check whether the Conservation Station murals
survived the 2026 Bluey overlay (those five are marked `older`). Twelve
entries rest only on mymagictrip.app; treat them as the weakest.

### Sources

Worked well: findmickeys.com (dated fan photo posts, the best proof a Mickey
is still there), TouringPlans "Five Things to Know" pages, disneydining.com,
disneytips.com, mickeyvisit.com, disneylists.com, tripster.com,
themouseforless.com, laughingplace.com. wdwnt.com and attractionsmagazine.com
open in a browser-style fetch but not plain curl.

Blocked for automated fetching: allears.net (Steve Barrett's detailed
columns), disneyfoodblog.com, wdwinfo.com, wdwmagic.com, Reddit, fandom.
hiddenmickeyguide.com was unreachable from the research sandbox. Getting
Barrett's material would roughly double each park's list.

## Viewing spots (Dec 25, 2026)

`viewing.json` covers 9 nighttime shows and parades (32 spots), each with a
busy-night and quiet-night claim time and the nearest catalog entry for the
walk. Sources: Disney Tourist Blog, TouringPlans, BlogMickey, Inside the Magic,
WDWNT, Disney's own pages (AllEars and Undercover Tourist from search
summaries only; they refuse automated fetching).

Uncertain, worth re-checking before the next trip:
- Starlight claim times: sources disagree widely (TouringPlans ~2.5 h early in
  Town Square during its debut; Disney Tourist Blog under an hour). The file
  uses middle values.
- Adventure Friends Cavalcade claim times are estimates; no source gives any.
- Disney Movie Magic / Wonderful World of Animation spot advice is mostly
  2019–2022, and the plaza outside the Chinese Theater had construction in 2026.
- Luminous may be replaced (2026 rumor of an IllumiNations return).
- A few spots point at seasonal or roaming catalog entries for their location
  (Meet Asha, Matsuriza, the Rose & Crown musician, The Record Setters,
  Wilderness Explorers). `tools/build_viewing.py` falls back to the show itself
  if one of those ids disappears from `data.js`.
