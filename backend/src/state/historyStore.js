// Local file-backed history store for Temperature/Humidity & Material Dispensing.
// Stores data in backend/data/history.json (persisted across restarts).

const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "../../data");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");

const MAX_TELEMETRY_SAMPLES = 100000;
const MAX_DISPENSE_EVENTS = 10000;
const SAMPLE_THROTTLE_MS = 2000;

const ZONE_SENSORS = {
  klin: { temp: "klin_dht_temp", hum: "klin_dht_humidity" },
  cooler: { temp: "cooler_dht_temp", hum: "cooler_dht_humidity" },
  preheating: { temp: "preheating_tower_dht_temp", hum: "preheating_tower_dht_humidity" },
};

const RANGE_MS = {
  "1H": 60 * 60 * 1000,
  "1D": 24 * 60 * 60 * 1000,
  "1W": 7 * 24 * 60 * 60 * 1000,
  "1M": 30 * 24 * 60 * 60 * 1000,
  "1Y": 365 * 24 * 60 * 60 * 1000,
};

const BUCKET_COUNT = 48;

let state = {
  telemetry: { klin: [], cooler: [], preheating: [] },
  dispensing: [], // { id, ts, material, requested, actual, status, quality }
};

const lastSampleTs = { klin: 0, cooler: 0, preheating: 0 };
const latestReadings = {
  klin: { temp: null, hum: null },
  cooler: { temp: null, hum: null },
  preheating: { temp: null, hum: null },
};
const activeDispense = new Map(); // material -> { requested, startWeight, startTs, timer }

let saveTimer = null;

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function load() {
  try {
    ensureDir();
    if (fs.existsSync(HISTORY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
      if (parsed && typeof parsed === "object") {
        state = {
          telemetry: {
            klin: Array.isArray(parsed.telemetry?.klin) ? parsed.telemetry.klin : [],
            cooler: Array.isArray(parsed.telemetry?.cooler) ? parsed.telemetry.cooler : [],
            preheating: Array.isArray(parsed.telemetry?.preheating) ? parsed.telemetry.preheating : [],
          },
          dispensing: Array.isArray(parsed.dispensing) ? parsed.dispensing : [],
        };
      }
    }
  } catch (err) {
    console.error("[History] Failed to load history.json:", err.message);
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      ensureDir();
      fs.writeFileSync(HISTORY_FILE, JSON.stringify(state));
    } catch (err) {
      console.error("[History] Failed to save history.json:", err.message);
    }
  }, 3000);
}

function recordSensorValue(itemId, value) {
  if (value === null || value === undefined || isNaN(Number(value))) return;
  const num = Number(value);

  for (const [zone, ids] of Object.entries(ZONE_SENSORS)) {
    if (itemId === ids.temp) latestReadings[zone].temp = num;
    else if (itemId === ids.hum) latestReadings[zone].hum = num;
    else continue;

    const now = Date.now();
    if (now - lastSampleTs[zone] < SAMPLE_THROTTLE_MS) return;
    if (latestReadings[zone].temp === null && latestReadings[zone].hum === null) return;

    lastSampleTs[zone] = now;
    const arr = state.telemetry[zone];
    arr.push({
      ts: now,
      t: latestReadings[zone].temp,
      h: latestReadings[zone].hum,
    });
    if (arr.length > MAX_TELEMETRY_SAMPLES) {
      state.telemetry[zone] = arr.slice(arr.length - MAX_TELEMETRY_SAMPLES);
    }
    scheduleSave();
  }
}

function startDispenseTracking(material, requested, currentWeight) {
  const prev = activeDispense.get(material);
  if (prev?.timer) clearTimeout(prev.timer);

  const startWeight = currentWeight !== null && currentWeight !== undefined && !isNaN(Number(currentWeight))
    ? Math.max(0, Number(currentWeight))
    : 0;

  // Fallback completion timer if firmware doesn't emit explicit "done" status
  const timer = setTimeout(() => {
    completeDispenseTracking(material, null);
  }, 20000);

  activeDispense.set(material, {
    requested: Number(requested) || 0,
    startWeight,
    startTs: Date.now(),
    timer,
  });
}

function completeDispenseTracking(material, currentWeight, status = "done") {
  const pending = activeDispense.get(material);
  if (!pending) return;
  if (pending.timer) clearTimeout(pending.timer);
  activeDispense.delete(material);

  if (status === "stopped" || status === "failed") return;

  const endWeight = currentWeight !== null && currentWeight !== undefined && !isNaN(Number(currentWeight))
    ? Math.max(0, Number(currentWeight))
    : null;

  let actual = pending.requested;
  if (endWeight !== null) {
    const diff = Number((endWeight - pending.startWeight).toFixed(2));
    if (diff > 0.1) actual = diff;
  }

  state.dispensing.unshift({
    id: `${Date.now()}-${material}`,
    ts: Date.now(),
    material,
    requested: pending.requested,
    actual: Number(actual.toFixed(2)),
    status: "done",
    quality: "estimated",
  });

  if (state.dispensing.length > MAX_DISPENSE_EVENTS) {
    state.dispensing = state.dispensing.slice(0, MAX_DISPENSE_EVENTS);
  }
  scheduleSave();
}

function cancelDispenseTracking(material) {
  const pending = activeDispense.get(material);
  if (pending?.timer) clearTimeout(pending.timer);
  activeDispense.delete(material);
}

function getTelemetryHistory(zone = "klin", range = "1H", liveTemp = null, liveHum = null) {
  const z = ZONE_SENSORS[zone] ? zone : "klin";
  const r = RANGE_MS[range] ? range : "1H";
  const now = Date.now();
  const startTs = now - RANGE_MS[r];
  const samples = state.telemetry[z].filter((s) => s.ts >= startTs);

  const temps = samples.map((s) => s.t).filter((v) => v !== null && !isNaN(v));
  const hums = samples.map((s) => s.h).filter((v) => v !== null && !isNaN(v));

  const avg = (arr) => (arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)) : null);

  const bucketSize = (now - startTs) / BUCKET_COUNT;
  const buckets = Array.from({ length: BUCKET_COUNT }, (_, i) => ({
    ts: Math.round(startTs + (i + 0.5) * bucketSize),
    tSum: 0,
    tCnt: 0,
    hSum: 0,
    hCnt: 0,
  }));

  for (const s of samples) {
    const idx = Math.min(BUCKET_COUNT - 1, Math.max(0, Math.floor((s.ts - startTs) / bucketSize)));
    if (s.t !== null && !isNaN(s.t)) {
      buckets[idx].tSum += s.t;
      buckets[idx].tCnt += 1;
    }
    if (s.h !== null && !isNaN(s.h)) {
      buckets[idx].hSum += s.h;
      buckets[idx].hCnt += 1;
    }
  }

  return {
    zone: z,
    range: r,
    liveTemp: liveTemp !== null && liveTemp !== undefined ? Number(liveTemp) : latestReadings[z].temp,
    liveHum: liveHum !== null && liveHum !== undefined ? Number(liveHum) : latestReadings[z].hum,
    avgTemp: avg(temps),
    minTemp: temps.length ? Number(Math.min(...temps).toFixed(1)) : null,
    maxTemp: temps.length ? Number(Math.max(...temps).toFixed(1)) : null,
    avgHum: avg(hums),
    minHum: hums.length ? Number(Math.min(...hums).toFixed(1)) : null,
    maxHum: hums.length ? Number(Math.max(...hums).toFixed(1)) : null,
    sampleCount: temps.length,
    buckets: buckets.map((b) => ({
      ts: b.ts,
      temp: b.tCnt ? Number((b.tSum / b.tCnt).toFixed(2)) : null,
      hum: b.hCnt ? Number((b.hSum / b.hCnt).toFixed(1)) : null,
    })),
  };
}

function getDispensingHistory(range = "1D", page = 1, limit = 8) {
  const r = RANGE_MS[range] ? range : "1D";
  const now = Date.now();
  const startTs = now - RANGE_MS[r];

  const sumByMs = (ms) => {
    const cutoff = now - ms;
    return Number(
      state.dispensing
        .filter((e) => e.ts >= cutoff)
        .reduce((acc, e) => acc + (Number(e.actual) || 0), 0)
        .toFixed(2)
    );
  };

  const grandTotal = Number(
    state.dispensing.reduce((acc, e) => acc + (Number(e.actual) || 0), 0).toFixed(2)
  );

  const inRange = state.dispensing.filter((e) => e.ts >= startTs);
  const byMaterial = { sand: 0, clay: 0, iron_ore: 0, gypsum: 0 };
  for (const e of inRange) {
    if (byMaterial[e.material] !== undefined) {
      byMaterial[e.material] = Number((byMaterial[e.material] + (Number(e.actual) || 0)).toFixed(2));
    }
  }

  const bucketCount = 32;
  const bucketSize = (now - startTs) / bucketCount;
  const buckets = Array.from({ length: bucketCount }, (_, i) => ({
    ts: Math.round(startTs + (i + 0.5) * bucketSize),
    sand: 0,
    clay: 0,
    iron_ore: 0,
    gypsum: 0,
  }));

  for (const e of inRange) {
    const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((e.ts - startTs) / bucketSize)));
    if (buckets[idx][e.material] !== undefined) {
      buckets[idx][e.material] = Number((buckets[idx][e.material] + (Number(e.actual) || 0)).toFixed(2));
    }
  }

  const p = Math.max(1, Number(page) || 1);
  const lim = Math.max(1, Math.min(50, Number(limit) || 8));
  const totalEvents = inRange.length;
  const totalPages = Math.max(1, Math.ceil(totalEvents / lim));
  const offset = (p - 1) * lim;

  return {
    range: r,
    totals: {
      h24: sumByMs(RANGE_MS["1D"]),
      d7: sumByMs(RANGE_MS["1W"]),
      d30: sumByMs(RANGE_MS["1M"]),
      grand: grandTotal,
    },
    byMaterial,
    buckets,
    events: inRange.slice(offset, offset + lim),
    totalEvents,
    page: p,
    limit: lim,
    totalPages,
  };
}

load();

module.exports = {
  recordSensorValue,
  startDispenseTracking,
  completeDispenseTracking,
  cancelDispenseTracking,
  getTelemetryHistory,
  getDispensingHistory,
};
