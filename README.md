# Saudi Cement Plant IoT Model

## Components

- **Firmware (`firmware/`)**:
  - `ESP32-1`: Materials dispensing, HX711 load cells, and servo control
  - `ESP32-2`: Relay equipment control, sensors, and kiln operation
- **Backend (`backend/`)**: Node.js + Express + WebSocket + MQTT bridge (port `4000`)
- **Dashboard (`dashboard-frontend/`)**: React + Vite control dashboard (port `5174` in Docker)
- **Cupola Widgets (`widget-frontend/`)**: Glassmorphic 360 camera HUD widgets & gallery (port `4173`)

## Configuration

1. Copy each `.h.example` file in `firmware/` to the corresponding `.h` filename and enter your local Wi-Fi and MQTT credentials. Never commit private configuration headers.
2. Optional environment variables for `docker-compose.yml` (defaults shown):
   - `BACKEND_PORT=4000`
   - `DASHBOARD_PORT=5174`
   - `WIDGET_PORT=4173`
   - `MQTT_HOST=localhost`
   - `MQTT_PORT=1883`

## Docker Setup & Commands

### Build & Run All Services (Backend + Dashboard + Widgets)

```bash
docker compose up -d --build
```

### Run Only the Widget Service (if Backend is already running on port 4000)

```bash
docker compose up -d --build widget
```

### Check Status & Logs

```bash
docker compose ps
docker compose logs -f
docker compose logs -f widget
```

### Stop / Bring Down Containers

```bash
# Stop and remove containers & network
docker compose down

# Stop only the widget container
docker compose stop widget
```

### Rebuild After Code Changes

```bash
docker compose up -d --build widget
```

## Local Run (Without Docker)

```bash
# Terminal 1 - Backend (port 4000)
cd backend
npm install
npm start

# Terminal 2 - Widget Frontend (port 4173)
cd widget-frontend
npm install
npm start

# Terminal 3 - Dashboard Frontend (dev server)
cd dashboard-frontend
npm install
npm run dev
```

## Widget & Dashboard URLs

Replace `localhost` with your machine's LAN IP when accessing from another device or Cupola360.

- **All Widgets Display Gallery:** `http://localhost:4173/display`
- **Live Overview:** `http://localhost:4173/saudi-overview.html`
- **Visual Style Editor:** `http://localhost:4173/editor`
- **Master Switch (13 Relays):** `http://localhost:4173/saudi-master.html`
- **Kiln Temp Monitor & PID:** `http://localhost:4173/saudi-kiln-monitor.html`
- **DT Event Monitor:** `http://localhost:4173/saudi-dt-events.html`
- **Zone Cards:** `/kiln`, `/preheating-tower`, `/cooler`
- **Equipment Toggle Cards:** `/crusher`, `/conveyor-1`, `/conveyor-2`, `/conveyor-3`, `/conveyor-4`, `/vibration-motor`, `/ball-mill-1`, `/ball-mill-2`, `/limestone`
- **Vibration Sensor Reading:** `/vibration-sensor`
- **Material Readings & Dispense:** `/gypsum/reading`, `/gypsum/dispense`, `/clay/reading`, `/clay/dispense`, `/iron_ore/reading`, `/iron_ore/dispense`, `/sand/reading`, `/sand/dispense`
