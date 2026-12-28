# Live buses and trains

Two maps: buses and trains in Dundee, Fife and Angus (`/`), and every train in Great Britain (`/uk`). Both move along their routes. No API key and nothing to install beyond Node 22 or newer.

    node server.mjs

Then open http://localhost:4174. `npm test` checks the movement and page reading code.
To open it from other devices on your network, set the environment variable `HOST` to `0.0.0.0` first.

- **Xplore Dundee positions** come from the feed behind the maps on xploredundee.com, checked every 10 seconds while the page is open.
- **Everyone else's positions** (Stagecoach, Ember, FlixBus and others) come from [bustimes.org](https://bustimes.org), a volunteer-run site, at most every 15 seconds. They include how early or late a bus is.
- **Movement** between two reports is drawn along the published route. A bus therefore appears slightly behind its real position.
- **Bus stops:** zoom in and click any stop for its board. Xplore's live times come from its own site, with the stops each bus calls at next. Other companies' come from bustimes.org, which also lists Xplore's buses, so those are matched by number and time and shown once. Stops are from NaPTAN: `tools/build-stops.mjs` rebuilds the list, `public/stops.json`.
- **Service updates** for Xplore are read from its site.
- Xplore's feed doesn't say whether a bus is early or late, so the map doesn't either.
- Not every bus sends its position, so a missing bus may still be running.
- Trains have no public GPS positions, so theirs are estimates (see below). Trains added at short notice are not shown. Rail replacement buses are on the station boards only. Freight and empty trains are on the national map only, and hidden until you tick them.

This is unofficial. The feed is undocumented, so a change to xploredundee.com can break it: `parse.mjs` is the place to fix that.

## Putting it online

It needs a host that runs Node, because browsers can't read the bus feed directly (so GitHub Pages won't do).
On [Render](https://render.com), choose New, then Blueprint, and pick this repository: `render.yaml` has the settings.
Elsewhere, start it with `node server.mjs` and set `HOST` to `0.0.0.0`. It uses the host's `PORT`, and `/healthz` answers health checks.

xploredundee.com may refuse requests from hosting companies: Render gets a 403. A home connection worked, using Docker and Tailscale Funnel:

    docker compose up -d --build
    tailscale funnel --bg --https=8443 http://127.0.0.1:4174

All visitors share one copy of the data, so the bus site is asked for positions at most every 8 seconds, and each site for at most 60 stop pages a minute.

Base map: OpenFreeMap, © OpenMapTiles, data from OpenStreetMap.

Area outlines (`areas.json`): Office for National Statistics, licensed under the Open Government Licence v3.0. Contains OS data © Crown copyright and database right 2024.

## Trains

Trains are optional. They need a free [Network Rail data feeds](https://publicdatafeeds.networkrail.co.uk/ntrod/create-account) account.

1. Save its email and password on two lines in a file that only you can read, outside this folder. Use a password you use nowhere else: the feed's connection is not encrypted.
2. Point `NR_LOGIN` at the file. With Docker Compose, put `NR_LOGIN_FILE=/path/to/the/file` in `.env` instead. The container runs as user 1000, which must be able to read it.

The feed reports when a train passes certain points and how late it is. The day's national timetable says where it goes next. The map moves the train along the track between the two, and holds it if the next report is overdue. A second feed says when a train passes each signal, but not where the signal is. Network Rail's reference file ties about half of these moves to a station. The map learns the rest by timing trains between two such points, and keeps what it learns in the file named by `SIGNALS` (a Docker volume with Compose). After a restart, each train appears once it next reports. Northern Ireland and most of the London Underground are not in the feed.

Click a station for its departures and arrivals. Times and platforms are from the timetable, with live lateness and cancellations added. The dot-matrix lettering is drawn by `tools/build-font.mjs`.

Unlike the bus feeds, the train feed stays connected when nobody is watching, because it only sends changes.

Contains Network Rail data: contains public sector information licensed under the Open Government Licence v3.0. This project is not official and is not endorsed by Network Rail. The track (`railway.json`, `public/outline.json` and `public/railway-lines.json`) is © OpenStreetMap contributors, under the Open Database Licence. Station and bus stop positions are from NaPTAN (Open Government Licence). To rebuild the national files, run `node tools/download-railway.mjs FOLDER`, then `node tools/build-railway.mjs FOLDER`.
