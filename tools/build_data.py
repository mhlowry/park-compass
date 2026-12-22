#!/usr/bin/env python3
"""Build data.js (the attraction catalog) for Park Compass.

Usage: python3 tools/build_data.py <dir-with-children_*.json> > data.js

The children_<parkId>.json files come from
https://api.themeparks.wiki/v1/entity/<parkId>/children and give names, types
and map coordinates. META below adds what the feed does not know: land, kind,
thrill level, how much a typical adult couple wants it (appeal 0-5), minutes
it lasts, indoor/outdoor, and a fun line.
"""
import json, sys, glob, os, re

PARKS = {
    "75ea578a-adc8-4116-a54d-dccb60765ef9": "mk",
    "47f90d2c-e191-4239-a466-5892ef59a88b": "ep",
    "288747d1-8b4f-4a64-867e-ea7c9b27bad8": "hs",
    "1c84a229-8862-4648-9c71-378ddd2c7693": "ak",
}

# prefix: (land, kind, thrill 0-3, appeal 0-5, minutes, indoor 0/1, flags, fun line)
# kinds: ride, show, spectacular, parade, meet, walk, street
# flags: w = you get wet, x = hide, k = for little kids
M = {
 # ---------------- Magic Kingdom ----------------
 "f5aad2d4": ("Fantasyland","ride",0,3,11,1,"","It's a small world after all (it will be in your head for days)."),
 "de737ffc": ("Adventureland","walk",0,1,20,0,"","Treasure-map game. Yo ho."),
 "d9d12438": ("Tomorrowland","ride",1,2,2,0,"","Spin high above Tomorrowland. Best at night."),
 "de3309ca": ("Frontierland","ride",2,5,4,0,"","The wildest ride in the wilderness. Ride it after dark too."),
 "72c7343a": ("Tomorrowland","ride",0,3,5,1,"","Settle the score: who's the better Space Ranger?"),
 "f010bc01": ("Fantasyland","walk",0,0,10,0,"xk",""),
 "90d79335": ("Fantasyland","walk",0,0,5,0,"x",""),
 "0f57cecf": ("Frontierland","show",0,2,16,1,"","Air-conditioned bears with banjos."),
 "890fa430": ("Fantasyland","ride",0,2,2,0,"","Two flying elephants. Ride side by side."),
 "e76c93df": ("Fantasyland","show",0,2,20,1,"","Volunteer your partner for a role."),
 "2551a77d": ("Liberty Square","ride",0,5,9,1,"","999 happy haunts. Room for two more."),
 "796b0a25": ("Adventureland","ride",0,4,10,0,"","Holiday puns, the backside of water and lots of tinsel."),
 "0aae716c": ("Fantasyland","ride",1,2,2,0,"","Spin it as hard as you dare."),
 "888fb4a4": ("Main Street, U.S.A.","ride",0,1,5,0,"",""),
 "7c5e1e02": ("Fantasyland","show",0,3,12,1,"","Donald steals the show in 3D. Great AC break."),
 "e8f0b426": ("Tomorrowland","show",0,3,15,1,"","Text in a joke. You might get picked."),
 "86a41273": ("Fantasyland","ride",0,4,3,1,"","Fly over London at night. Short but classic."),
 "352feb94": ("Adventureland","ride",1,5,9,1,"","A pirate's life. Watch for the little drop."),
 "273ddb8d": ("Fantasyland","ride",0,1,2,0,"",""),
 "9d4d5229": ("Fantasyland","ride",2,5,3,0,"","Heigh-ho! Swing through the jewel mine."),
 "b2260923": ("Tomorrowland","ride",3,5,3,1,"","Coaster in the dark. Scream quietly."),
 "30fe3c64": ("Adventureland","walk",0,2,15,0,"","Climb the tree. Count the stairs."),
 "5a43d1a7": ("Tomorrowland","ride",3,5,2,0,"","Lean in and launch. Gorgeous at night."),
 "924a3b2c": ("Fantasyland","ride",1,1,1,0,"k",""),
 "2ebfb38c": ("Liberty Square","show",0,2,23,1,"","A quiet, air-conditioned sit."),
 "96455de6": ("Adventureland","ride",0,1,2,0,"k",""),
 "0d94ad60": ("Fantasyland","ride",0,3,4,1,"","Bounce with Tigger through the blustery day."),
 "73cb9445": ("Frontierland","ride",2,5,11,0,"w","Down the bayou, then a big splash."),
 "f163ddcd": ("Tomorrowland","ride",0,2,5,0,"","Grudge match on the speedway."),
 "ffcfeaa2": ("Tomorrowland","ride",0,4,10,0,"","Peak relaxation with a breeze and a peek into Space Mountain."),
 "3cba0cb4": ("Fantasyland","ride",0,3,6,1,"","Under the sea in a clamshell."),
 "e40ac396": ("Fantasyland","ride",0,2,20,0,"","All aboard. Sit down and let the park roll by."),
 "06c599f9": ("Frontierland","ride",0,2,20,0,"",""),
 "e39b831b": ("Main Street, U.S.A.","ride",0,2,20,0,"",""),
 "8183f3f2": ("Tomorrowland","show",0,3,21,1,"","There's a great big beautiful tomorrow (and AC)."),
 "6fd1e225": ("Adventureland","show",0,2,12,1,"","In the Tiki Room the birds sing words."),
 "ee56b2f3": ("Main Street, U.S.A.","parade",0,4,15,0,"","Grab curb space in Frontierland about 20 minutes early."),
 "f819079e": ("Main Street, U.S.A.","parade",0,2,5,0,"",""),
 "22b78ed9": ("Main Street, U.S.A.","spectacular",0,5,20,0,"","Fireworks over the castle. Hub grass or Main Street."),
 "d69261dc": ("Main Street, U.S.A.","parade",0,5,20,0,"","The nighttime parade. Glow mode on."),
 "4c31b3ad": ("Fantasyland","show",0,2,20,0,"",""),
 "46a67154": ("Fantasyland","show",0,3,10,0,"","A little castle snow moment."),
 "1eee22e8": ("Main Street, U.S.A.","street",0,2,15,0,"","Barbershop harmonies on Main Street."),
 "a0613b70": ("Main Street, U.S.A.","street",0,1,15,0,"",""),
 "1c708beb": ("Main Street, U.S.A.","street",0,1,15,0,"",""),
 "51392ca4": ("Main Street, U.S.A.","street",0,1,15,0,"",""),
 "5080709a": ("Fantasyland","meet",0,2,10,0,"",""),
 "012a211b": ("Fantasyland","meet",0,2,8,1,"",""),
 "cf4b2ba4": ("Fantasyland","meet",0,2,8,1,"",""),
 "166f2985": ("Fantasyland","meet",0,2,8,1,"",""),
 "b5d6d1d1": ("Fantasyland","meet",0,2,8,1,"",""),
 "a2d92647": ("Main Street, U.S.A.","meet",0,3,8,1,"","The big cheese himself."),
 "40737d3d": ("Fantasyland","meet",0,2,8,1,"",""),
 # ---------------- EPCOT ----------------
 "3d8f8f8f": ("World Discovery","walk",0,1,10,1,"k",""),
 "4f0df9e7": ("World Showcase","walk",0,1,10,1,"",""),
 "482169b9": ("World Nature","show",0,2,12,1,"",""),
 "8c8cd77d": ("World Showcase","show",0,2,15,1,"","Sing along in France."),
 "6f1d3b25": ("World Showcase","walk",0,1,10,1,"",""),
 "2ecc4fff": ("World Nature","walk",0,1,10,1,"",""),
 "61fb49f8": ("World Showcase","show",0,2,14,1,"",""),
 "35ed719b": ("World Celebration","show",0,2,18,1,"",""),
 "8d7ccdb1": ("World Showcase","ride",1,4,5,1,"","Let it go, then a little backwards drop."),
 "07dbeaea": ("World Showcase","walk",0,1,10,1,"",""),
 "22f48b73": ("World Showcase","ride",0,2,8,1,"","A cool boat ride inside the pyramid."),
 "e3549451": ("World Discovery","ride",3,5,3,1,"","Spinning coaster plus a mystery song. Pure joy."),
 "0f40274d": ("World Showcase","walk",0,1,10,1,"",""),
 "3e5f26ee": ("World Celebration","walk",0,1,10,1,"",""),
 "00666fe9": ("World Showcase","show",0,2,18,1,"",""),
 "75449e85": ("World Celebration","ride",0,3,6,1,"","One little spark... watch out for the smell room."),
 "dae68dee": ("World Nature","walk",0,3,15,0,"","Play with the water. Water plays back."),
 "3ace01d1": ("World Showcase","walk",0,0,5,0,"xk",""),
 "8f353879": ("World Nature","ride",0,3,14,1,"","Giant pumpkins and Mickey-shaped veggies."),
 "8f8746cb": ("World Showcase","walk",0,1,10,1,"",""),
 "5b6475ad": ("World Discovery","ride",3,3,6,1,"","Orange is the intense one. Green is the gentle one."),
 "18c533d6": ("World Showcase","walk",0,0,5,1,"x",""),
 "9053240b": ("World Celebration","walk",0,1,10,1,"",""),
 "ee070d46": ("World Showcase","show",0,2,14,1,"",""),
 "1e735ffb": ("World Showcase","ride",0,5,5,1,"","Shrink to rat size and run from the chef."),
 "7969166f": ("World Nature","walk",0,2,15,1,"","Manatees and turtles say hi."),
 "81b15dfd": ("World Nature","ride",1,5,5,1,"","Feet dangling, wind in your hair. Smell the oranges."),
 "480fde8f": ("World Celebration","ride",0,4,15,1,"","Up through the golf ball. Classic."),
 "66ff36de": ("World Showcase","walk",0,1,10,1,"",""),
 "37ae57c5": ("World Discovery","ride",2,5,5,1,"","Build a car, then floor it past 60 mph."),
 "1f542745": ("World Showcase","show",0,3,30,1,"","Big, beautiful and air-conditioned."),
 "fb076275": ("World Nature","ride",0,2,5,1,"",""),
 "57acb522": ("World Nature","show",0,2,15,1,"","Dude. Totally ask Crush a question."),
 "15041177": ("World Showcase","spectacular",0,5,50,0,"","The holiday story with choir and orchestra. Lines form early."),
 "3dbf1ff2": ("World Showcase","spectacular",0,5,20,0,"","Fireworks over the lagoon. Anywhere on the lagoon works."),
 "60cd5f33": ("World Showcase","show",0,3,20,0,"",""),
 "e48629ab": ("World Showcase","street",0,2,15,0,"",""),
 "3beaa9a5": ("World Showcase","street",0,3,15,0,"","Janitors who drum. Trust us."),
 "296d164a": ("World Showcase","street",0,3,15,0,"","Taiko drummers in Japan."),
 "83fed9d1": ("World Showcase","street",0,2,15,0,"",""),
 "ea730d0c": ("World Showcase","street",0,3,15,0,"",""),
 "c5f6c7e4": ("World Showcase","street",0,3,15,1,"","A cappella in the American rotunda. Goosebumps."),
 "fd8afd63": ("World Showcase","show",0,2,15,0,"",""),
 "41aba635": ("World Showcase","street",0,2,15,0,"",""),
 "6e70f3fb": ("World Showcase","street",0,1,15,0,"",""),
 "8e1a9a60": ("World Showcase","street",0,1,15,0,"",""),
 "e6838b82": ("World Showcase","street",0,2,15,0,"",""),
 "ec3e507a": ("World Showcase","street",0,2,15,0,"",""),
 "9d17a505": ("World Showcase","street",0,2,10,0,"",""),
 "dec242f1": ("World Showcase","street",0,2,15,0,"",""),
 "59077748": ("World Showcase","street",0,2,15,0,"",""),
 "605d5f43": ("World Showcase","street",0,2,15,0,"",""),
 "87d6511a": ("World Showcase","street",0,2,15,0,"",""),
 "67b07a13": ("World Showcase","street",0,2,15,0,"",""),
 "f8dfc8f9": ("World Showcase","street",0,2,15,0,"",""),
 "33bd3bad": ("World Showcase","meet",0,3,8,1,"",""),
 "67612787": ("World Celebration","meet",0,3,8,1,"",""),
 "016df02f": ("World Celebration","meet",0,2,8,1,"",""),
 # ---------------- Hollywood Studios ----------------
 "d56506e2": ("Toy Story Land","ride",1,2,3,0,"","The Claw chooses who will go."),
 "6e118e37": ("Hollywood Boulevard","ride",0,4,6,1,"","Step into the cartoon. Nothing can stop us now."),
 "34c4916b": ("Star Wars: Galaxy's Edge","ride",1,4,5,1,"","Pilot, gunner, or engineer? Fight over the seats."),
 "add7208f": ("Animation Courtyard","show",0,2,15,1,"",""),
 "632af5e9": ("Animation Courtyard","show",0,1,10,1,"",""),
 "e516f303": ("Sunset Boulevard","ride",3,5,2,1,"","Zero to 57 in 2.8 seconds, Muppet style."),
 "399aa0a1": ("Toy Story Land","ride",2,5,3,0,"","A Slinky with a launch. Pure joy."),
 "3b290419": ("Echo Lake","ride",1,3,7,1,"","Different planets every time."),
 "1a2e70d9": ("Star Wars: Galaxy's Edge","ride",1,5,18,1,"","The best ride in the world. You've been captured."),
 "6f6998e8": ("Sunset Boulevard","ride",3,5,4,1,"","Thirteen stories and a drop you won't see coming."),
 "20b5daa8": ("Toy Story Land","ride",0,4,7,1,"","Game on. The loser buys the next snack."),
 "9211adc9": ("Hollywood Boulevard","show",0,2,10,1,"",""),
 "d7669edc": ("Animation Courtyard","walk",0,2,15,1,"",""),
 "375197ac": ("Sunset Boulevard","show",0,4,30,0,"","Be our guest. Covered seating, live orchestra feel."),
 "1bbce25c": ("Animation Courtyard","show",0,1,20,1,"k",""),
 "90ab2c64": ("Hollywood Boulevard","spectacular",0,2,12,0,"",""),
 "69cb35f2": ("Sunset Boulevard","show",0,3,15,0,"","The villains get the spotlight."),
 "42328c39": ("Sunset Boulevard","spectacular",0,5,30,0,"","Mickey vs. the villains, with water and fire. Get seats 30+ min early."),
 "343de9f4": ("Star Wars: Galaxy's Edge","street",0,2,10,0,"",""),
 "d91a0e9a": ("Echo Lake","show",0,3,30,1,"","Sing it loud. Everyone else is."),
 "bc2c2ffe": ("Toy Story Land","street",0,2,10,0,"",""),
 "7357772c": ("Echo Lake","show",0,4,30,0,"","Stunts, explosions and a giant boulder."),
 "a7763ca6": ("Animation Courtyard","show",0,4,25,1,"","Puppetry and projection magic under the sea."),
 "847ab726": ("Hollywood Boulevard","street",0,1,10,0,"",""),
 "b1ed574f": ("Hollywood Boulevard","spectacular",0,4,15,0,"","Projections on the Chinese Theater. Stand back in the middle."),
 "02861a9b": ("Commissary Lane","meet",0,3,8,1,"",""),
 "79860074": ("Animation Courtyard","meet",0,2,8,1,"","No capes!"),
 "0e7426d1": ("Pixar Place","meet",0,2,8,0,"",""),
 "27f9fc86": ("Animation Courtyard","meet",0,2,8,1,"","Warm hugs."),
 "eea07a8d": ("Toy Story Land","meet",0,2,8,0,"",""),
 "c113b1cf": ("Animation Courtyard","meet",0,2,8,1,"",""),
 "30070790": ("Commissary Lane","meet",0,1,8,0,"k",""),
 # ---------------- Animal Kingdom ----------------
 "6fbe6d02": ("Rafiki's Planet Watch","walk",0,1,20,1,"",""),
 "24cf863c": ("Pandora","ride",2,5,5,1,"","Ride a banshee. Breathe in sync with it."),
 "d5dfc051": ("Rafiki's Planet Watch","walk",0,1,15,0,"k",""),
 "4d27b0d7": ("Discovery Island","walk",0,2,15,0,"","Look for otters and the hidden carvings on the Tree of Life."),
 "64a6915f": ("Asia","ride",3,5,3,0,"","Backwards, in the dark, chased by a yeti."),
 "e7976e25": ("Africa","walk",0,3,25,0,"","Gorillas, hippos and a quiet stroll."),
 "91237556": ("Discovery Island","walk",0,0,10,0,"xk",""),
 "d58d9262": ("Asia","ride",1,3,6,0,"w","You will get wet. Maybe soaked."),
 "32e01181": ("Africa","ride",0,5,20,0,"","Real animals, bumpy roads. Mornings are liveliest."),
 "1ab682a3": ("Africa","ride",0,5,25,0,"","The savanna at dusk. Different animals come out."),
 "1a8ea967": ("Asia","walk",0,3,25,0,"","Tigers! Take it slow."),
 "7a5af3b7": ("Pandora","ride",0,3,5,1,"","Glowing river and the Shaman. Gorgeous."),
 "bc997600": ("Oasis","walk",0,1,10,0,"",""),
 "bc1ffa86": ("Discovery Island","walk",0,1,10,0,"x",""),
 "6ef1b126": ("Discovery Island","walk",0,1,20,0,"k",""),
 "4f391f0e": ("Africa","ride",0,1,10,0,"",""),
 "1b15c77b": ("Discovery Island","show",0,3,15,1,"","Zootopia in 4D, air-conditioned."),
 "b81bf8f4": ("Discovery Island","meet",0,2,8,0,"",""),
 "93d3c183": ("Discovery Island","street",0,2,15,0,"",""),
 "52be1d78": ("Asia","street",0,2,15,0,"",""),
 "a08d9f84": ("Asia","street",0,3,15,0,"","A living vine on stilts. Blink and she's gone."),
 "f7830bfd": ("Discovery Island","street",0,2,15,0,"",""),
 "d8214ba6": ("Asia","show",0,3,25,0,"","Birds fly right over your heads."),
 "3a4e0f49": ("Africa","show",0,5,30,1,"","The best show in the park. Covered and cool."),
 "95712b31": ("DinoLand U.S.A.","show",0,4,25,1,"","Big puppets, big songs, big AC."),
 "a8781403": ("Africa","street",0,2,15,0,"",""),
 "dd142c0b": ("Africa","street",0,2,15,0,"",""),
 "13d7c9d1": ("Discovery Island","meet",0,3,8,1,"","Mickey and Minnie in safari gear."),
 "f526f3ab": ("Discovery Island","meet",0,2,8,0,"",""),
 "54bacde1": ("Africa","street",0,3,15,0,"","Holiday animal puppets parade by."),
 "d8497541": ("Africa","street",0,2,15,0,"",""),
 "2a55aee6": ("Discovery Island","spectacular",0,4,10,0,"","The Tree of Life wakes up after dark."),
 "a349429a": ("Discovery Island","street",0,2,15,0,"",""),
 "fdf62904": ("Discovery Island","street",0,1,15,0,"",""),
}

# Plant-based (vegan) friendly spots in the parks, resort hotels ("wdw") and
# Disney Springs: the only places the food log offers. The location comes from the feed's
# restaurant list. Menus change: the page reminds people to look for the
# plant-based leaf icon or ask a cast member.
VEGAN = [
 ("mk","Aloha Isle","Adventureland","Dole Whip (pineapple soft-serve, dairy-free)","snack"),
 ("mk","Cosmic Ray's Starlight Café","Tomorrowland","Plant-based burger","meal"),
 ("mk","Columbia Harbour House","Liberty Square","Plant-based options, upstairs is quiet","meal"),
 ("mk","Pecos Bill Tall Tale Inn and Cafe","Frontierland","Build-your-own plant-based bowl","meal"),
 ("ep","Sunshine Seasons","World Nature","Several plant-based plates","meal"),
 ("ep","Connections Eatery","World Celebration","Plant-based burger","meal"),
 ("ep","Tangierine Café: Flavors of the Medina","World Showcase","Falafel, hummus and tabbouleh","meal"),
 ("ep","Regal Eagle Smokehouse: Craft Drafts & Barbecue","World Showcase","Plant-based BBQ options","meal"),
 ("hs","Ronto Roasters","Star Wars: Galaxy's Edge","Ronto-less Garden Wrap (plant-based)","snack"),
 ("hs","Docking Bay 7 Food and Cargo","Star Wars: Galaxy's Edge","Felucian Garden Spread","meal"),
 ("hs","Milk Stand","Star Wars: Galaxy's Edge","Blue or Green Milk (plant-based)","snack"),
 ("hs","Backlot Express","Echo Lake","Plant-based options","meal"),
 ("ak","Satu'li Canteen","Pandora","Bowl with chili-spiced crispy tofu","meal"),
 ("ak","Yak & Yeti™ Local Food Cafes","Asia","Ask for the plant-based options","meal"),
 ("ak","Flame Tree Barbecue","Discovery Island","Ask for the plant-based options; great lake views","meal"),
 ("wdw","Boma - Flavors of Africa","Animal Kingdom Lodge","Buffet with plant-based dishes marked","meal"),
 ("wdw","Sanaa","Animal Kingdom Lodge, Kidani Village","Plant-based curries and bread service","meal"),
 ("wdw","The Mara","Animal Kingdom Lodge","Plant-based quick-service options","meal"),
 ("wdw","Kona Cafe","Polynesian Village Resort","Plant-based dishes on the menu","meal"),
 ("wdw","Trattoria al Forno","BoardWalk Inn","Plant-based pasta","meal"),
 ("wdw","Centertown Market","Caribbean Beach Resort","Plant-based quick-service options","meal"),
 ("wdw","Landscape of Flavors","Art of Animation Resort","Plant-based quick-service options","meal"),
 ("wdw","Everything POP Shopping & Dining","Pop Century Resort","Plant-based quick-service options","meal"),
 ("wdw","Morimoto Asia","Disney Springs","Plant-based dishes marked on the menu","meal"),
 ("wdw","Jaleo by José Andrés","Disney Springs","Vegetable tapas, vegan ones marked","meal"),
 ("wdw","Erin McKenna's Bakery NYC","Disney Springs","Entirely vegan bakery","snack"),
 ("wdw","Salt & Straw","Disney Springs","Vegan ice cream flavors","snack"),
]

def clean(n):
    n = n.replace("™", "").replace("®", "").replace("’", "'").strip()
    return re.sub(r"\s+", " ", n)

def main(src):
    items = []
    rest = {}
    for f in sorted(glob.glob(os.path.join(src, "children_*.json"))):
        d = json.load(open(f))
        park = PARKS.get(d["id"])
        if not park:
            continue
        for c in d["children"]:
            loc = c.get("location") or {}
            ll = [round(loc["latitude"], 6), round(loc["longitude"], 6)] if loc.get("latitude") else None
            if c["entityType"] == "RESTAURANT":
                rest[(park, clean(c["name"]))] = ll
                continue
            if c["entityType"] not in ("ATTRACTION", "SHOW"):
                continue
            name = clean(c["name"])
            m = M.get(c["id"][:8])
            party = bool(re.search(r"Very Merry Christmas Party|Not-So-Scary|Jollywood Nights|After Hours", name))
            if m:
                land, kind, th, ap, dur, ind, fl, fun = m
            else:
                low = name.lower()
                land, th, ind, fl, fun = "", 0, 0, "", ""
                if c["entityType"] == "ATTRACTION":
                    kind, ap, dur = "ride", 2, 10
                elif "firework" in low:
                    kind, ap, dur = "spectacular", 5, 15
                elif "parade" in low or "cavalcade" in low:
                    kind, ap, dur = "parade", 4, 15
                elif low.startswith("meet ") or "greeting" in low:
                    kind, ap, dur = "meet", 2, 8
                elif re.search(r"celebration|sing-along|live|show|spectacular", low):
                    kind, ap, dur = "show", 3, 20
                else:
                    kind, ap, dur = "street", 1, 15
            if party:
                fl += "p"
            items.append({"id": c["id"], "p": park, "n": name, "k": kind, "l": land, "t": th,
                          "a": ap, "d": dur, "i": ind, "f": fl, "x": fun, "g": ll})
    # Every restaurant the feed knows: in-park ones keyed by park, the rest
    # (resort hotels, Disney Springs) as "wdw". Used for the food log's search.
    dest = os.path.join(src, "dest_children.json")
    if os.path.exists(dest):
        for c in json.load(open(dest))["children"]:
            if c["entityType"] == "RESTAURANT" and c.get("parentId") not in PARKS:
                loc = c.get("location") or {}
                rest[("wdw", clean(c["name"]))] = [round(loc["latitude"], 6), round(loc["longitude"], 6)] if loc.get("latitude") else None
    vegan = []
    for park, rname, land, what, kind in VEGAN:
        g = rest.get((park, clean(rname)))
        if g is None:  # the feed sometimes adds a trademark sign to the name
            g = next((v for (k, n), v in rest.items() if k == park and n.startswith(clean(rname))), None)
        vegan.append({"p": park, "n": clean(rname), "l": land, "w": what, "k": kind, "g": g})
    items.sort(key=lambda x: (x["p"], x["n"]))
    out = ["// Generated by tools/build_data.py from the themeparks.wiki park lists.",
           "// Edit META/VEGAN in that script, then rebuild.",
           "window.CATALOG = " + json.dumps(items, ensure_ascii=False, separators=(",", ":")) + ";",
           "window.VEGAN = " + json.dumps(vegan, ensure_ascii=False, separators=(",", ":")) + ";"]
    missing = [v["n"] for v in vegan if not v["g"]]
    if missing:
        print("no location for: " + ", ".join(missing), file=sys.stderr)
    print("\n".join(out))

if __name__ == "__main__":
    main(sys.argv[1])
