# Saudi Cement Plant — Cupola camera widgets and DT Events

This add-on extends the original Dubai `widget-frontend` approach for the running Saudi Node.js backend. **It does not need ESP32 firmware changes.** Host: `10.10.10.208` (change if your LAN IP changes). Widget port: **4173**. Backend port: **4000**. All pages require your backend to serve `/api/items`, `/api/item/:id`, and actuator routes.

## 1. Install on your Ubuntu machine

1. Make a backup of the existing widget frontend folder.
2. Copy the included HTML files and `js/ws-client.js` into `~/projects/saudi-cement/saudi-cement/widget-frontend/` (keep the `js/` directory).
3. From that directory, run `node server.js` (the original server.js is already in the project).
4. In another terminal, run `cd ~/projects/saudi-cement/saudi-cement/backend && node server.js` if it is not already running.
5. Check `http://10.10.10.208:4000/api/health`, then `http://10.10.10.208:4173/saudi-overview.html`.
6. For the first actuator control test, disconnect motor power and verify relay outputs only.

Use these commands to copy files after extracting this archive to `~/Downloads/Saudi_Cupola_DT_Widgets` (adjust extraction folder as needed):

```bash
cd ~/projects/saudi-cement/saudi-cement
cp -a widget-frontend "widget-frontend.backup.$(date +%Y%m%d_%H%M%S)"
cp -a ~/Downloads/Saudi_Cupola_DT_Widgets/. widget-frontend/
cd widget-frontend
node server.js
```

Do **not** replace the existing `server.js` or backend files. The package contains only static pages.

## 2. Cupola camera: Embed/Rich Info hotspot URLs

### Monitoring & control panels
- `http://10.10.10.208:4173/saudi-overview.html`
- `http://10.10.10.208:4173/saudi-dt-events.html` (local viewer-side events, not registered Cupola events)
- `http://10.10.10.208:4173/saudi-master.html` (Master ON/OFF for all 13 ESP32-2 relay actuators)
- `http://10.10.10.208:4173/saudi-kiln-monitor.html` (Kiln starting vs after-heater temperature, reset baseline, and Auto-PID resume)
- `http://10.10.10.208:4173/dispense.html` (All 4 material targets + dispense + empty-tray reset; or `?id=gypsum` / `clay` / `iron_ore` / `sand`)
- `http://10.10.10.208:4173/zone.html?zone=kiln` (Glassmorphic zone cards: `kiln`, `preheating`, `cooler`, `materials`, `crusher`, `conveyors`, `feeder`, `grinding`)

### Raw materials (ESP32-1)
- `http://10.10.10.208:4173/widget.html?id=gypsum`
- `http://10.10.10.208:4173/widget.html?id=clay`
- `http://10.10.10.208:4173/widget.html?id=iron_ore`
- `http://10.10.10.208:4173/widget.html?id=sand`

For styled popup cards replace `widget.html` with `richinfo.html`.

### Sensors (ESP32-2)
- `http://10.10.10.208:4173/widget.html?id=klin_dht_temp`
- `http://10.10.10.208:4173/widget.html?id=klin_dht_humidity`
- `http://10.10.10.208:4173/widget.html?id=cooler_dht_temp`
- `http://10.10.10.208:4173/widget.html?id=cooler_dht_humidity`
- `http://10.10.10.208:4173/widget.html?id=preheating_tower_dht_temp`
- `http://10.10.10.208:4173/widget.html?id=preheating_tower_dht_humidity`
- `http://10.10.10.208:4173/widget.html?id=vibration_sensor`

### Individual actuator control (embed widget)
Use `http://10.10.10.208:4173/control.html?id=ITEM_ID`, where ITEM_ID is one of:

`crusher`, `conveyor_1`, `conveyor_2`, `conveyor_3`, `conveyor_4`, `klin`, `klin_heater`, `heat_blower`, `preheating_tower_fan`, `preheating_tower_heater`, `vibration_motor`, `ball_mill_1`, `ball_mill_2`, `lime_stone`.

For Limestone, the controls are OPEN/CLOSE. Other relays use ON/OFF.

**Combined Crusher + Conveyor 2** (both relay commands):
- `http://10.10.10.208:4173/saudi-crusher-conveyor.html`

This new page deliberately sends separate HTTP POST commands, because the existing Saudi frontend group linkage is not built into the original Cupola `control.html`. The two commands are **not atomic**; inspect actual relay feedback.

## 3. DT Events

`saudi-dt-events.html` is a **local event display** using browser-side polling. It reports observed ON/OFF changes for selected relays and the kiln's 35 °C crossing. It logs only while the page stays open, and does not persist events or write to Cupola's separate DT Events API.

`saudi_dt_event_mapping.csv` is a suggested mapping of equipment telemetry and triggers for an eventual Cupola DT Events integration. Thresholds are illustrative or derived from the previously requested 35°C miniature kiln control. An event integration to the actual Cupola platform requires its supported API or admin UI details.

## 4. Safety and access

- `control.html` from the original project supports `?action=on/off` commands that execute **on page load**. Avoid these in auto-loading camera overlays or on platform events that can retry; use the embedded button controls instead.
- The original Node backend accepts local HTTP control requests without end-user authentication. Keep the widget and backend on a trusted isolated LAN or put an authenticated reverse proxy in front. Do not expose port 4000 or 4173 to the public Internet.
- A 0g value is not proof a load cell is healthy. Invalid sensors can also show zero. Health/fault reporting should be added separately; do not use material weight alone for safety decisions.
- Do not use these widgets as the only means of emergency stop or heater overtemperature protection.
- If Cupola itself is HTTPS, HTTP iframe embeds may be blocked as mixed content. Serve through an HTTPS-capable proxy with authenticated access.
