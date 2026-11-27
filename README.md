# IV Monitor 3D

A 3D multi-floor hospital dashboard that shows live IV bag levels. Every bed has an IV pole with a hanging bag. A load cell weighs each bag, the weight is converted to volume, and nurses get alerts before a bag runs dry.

Built with plain JavaScript and [Three.js](https://threejs.org). There's no build step and no backend, so it runs as-is on GitHub Pages.

## Features
- **Building view:** an isometric cut-away of all floors. Each floor has a notification badge at its top-right corner showing its alert count; the badge is red and pulsing when a bag is critical.
- **Floor view:** click a floor or its badge to get a top-down view of every room. The floors above fade away. Rooms are tinted by their worst bed, each bed shows a % label, and an alert stack slides in at the top right.
- **Room view:** click a room to zoom in on the beds. A side panel shows volume, load cell weight, drip rate and time to empty for each bed, with **Acknowledge** and **Replace bag** buttons.
- **Floor plan mode:** use the **3D / Floor plan** switch in the header (or press `V`) for a simple top-down plan of every floor with every bag shown live: fill level, %, mL and time left. You can view all floors at once or one at a time, and click any room or bed to open the panel with **Acknowledge** and **Replace bag**.
- **Explode floors**, **Hide other floors**, and an **Auto fly-through** that tours every floor
- Hover tooltips, toast alerts, keyboard shortcuts, and a mobile layout

## Status logic
| Status | % remaining | Visual |
|---|---|---|
| Normal | ≥ 20% | teal |
| Low | 10–20% | amber |
| Critical | 2–10% | red + `!` marker + toast |
| Alarm | < 2% | flashing red, pulsing halo around the bed + toast |

```
volume_mL = (weight_g − empty_bag_g) / saline_density
pct       = volume_mL / 500
```
Thresholds, bag size, tare weight, density, number of floors, rooms and beds are all in `js/config.js`.

## Run locally
ES modules need a local server, so double-clicking `index.html` won't work:
```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy on GitHub Pages
1. In the repo, go to **Settings → Pages**.
2. Under **Source**, pick **Deploy from a branch**, then branch **main**, folder **/ (root)**, and click **Save**.
3. After about a minute the site is live at `https://<username>.github.io/<repo-name>/`.

## Connect real sensors (ESP32 + HX711)
Set `USE_SIMULATION: false` and `WEBSOCKET_URL: 'ws://<esp32-ip>:81'` in `js/config.js`. Each sensor sends:
```json
{ "bedId": "302-A", "weight_g": 212.4 }
```
(or an array of them). The dashboard estimates the drip rate from the weight trend. You can also test from the browser console:
```js
iv.updateBagReading('302-A', 35)   // nearly empty → Alarm
```

## Controls
| Key | Action |
|---|---|
| `1`–`4` | Jump to a floor |
| `Esc` | Go back one level |
| `B` | Building overview |
| `E` | Explode floors |
| `H` | Hide other floors |
| `T` | Fly-through |
| `V` | Switch between 3D and the floor plan |
| `0` / `A` | All floors (floor plan) |

## Project layout
```
index.html          markup + import map
css/style.css       UI styling
js/config.js        all tunable constants
js/data.js          bed registry, weight→volume, alerts, simulation, WebSocket hook
js/building.js      3D scene: floors, rooms, beds, poles, bags
js/ui.js            header, sidebar, alerts, room panel, tooltips, toasts
js/plan.js          2D live floor plan view
js/main.js          renderer, camera controller, picking, mode switch, main loop
lib/                vendored three.js r187 (MIT)
```
