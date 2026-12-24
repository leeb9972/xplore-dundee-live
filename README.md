# Live buses in Dundee, Fife and Angus

Buses on a map, moving along their routes. No API key and nothing to install beyond Node 22 or newer.

    node server.mjs

Then open http://localhost:4174. `npm test` checks the movement and page reading code.
To open it from other devices on your network, set the environment variable `HOST` to `0.0.0.0` first.

- **Xplore Dundee positions** come from the feed behind the maps on xploredundee.com, checked every 10 seconds while the page is open.
- **Everyone else's positions** (Stagecoach, Ember, FlixBus and others) come from [bustimes.org](https://bustimes.org), a volunteer-run site, at most every 15 seconds. They include how early or late a bus is.
- **Movement** between two reports is drawn along the published route. A bus therefore appears slightly behind its real position.
- **Departures** (zoom in and click a stop) and **service updates** for Xplore are read from its site. Other stops use bustimes.org.
- Xplore's feed doesn't say whether a bus is early or late, so the map doesn't either.
- Not every bus sends its position, so a missing bus may still be running.

This is unofficial. The feed is undocumented, so a change to xploredundee.com can break it: `parse.mjs` is the place to fix that.

## Putting it online

It needs a host that runs Node, because browsers can't read the bus feed directly (so GitHub Pages won't do).
On [Render](https://render.com), choose New, then Blueprint, and pick this repository: `render.yaml` has the settings.
Elsewhere, start it with `node server.mjs` and set `HOST` to `0.0.0.0`. It uses the host's `PORT`, and `/healthz` answers health checks.

xploredundee.com may refuse requests from hosting companies: Render gets a 403. A home connection worked, using Docker and Tailscale Funnel:

    docker compose up -d --build
    tailscale funnel --bg --https=8443 http://127.0.0.1:4174

All visitors share one copy of the data, so the bus site is asked for positions at most every 8 seconds, and for at most 60 stop pages a minute.

Base map: OpenFreeMap, © OpenMapTiles, data from OpenStreetMap.

Area outlines (`areas.json`): Office for National Statistics, licensed under the Open Government Licence v3.0. Contains OS data © Crown copyright and database right 2024.
