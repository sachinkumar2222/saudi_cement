// SQLite-backed history store for Temperature/Humidity & Material Dispensing.
// Uses Node's built-in node:sqlite (DatabaseSync) stored in backend/data/cement_history.db.

const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const DATA_DIR = path.join(__dirname, "../../data");
const DB_FILE = path.join(DATA_DIR, "cement_history.db");
const LEGACY_JSON_FILE = path.join(DATA_DIR, "history.json");

const SAMPLE_THROTTLE_MS = 2000;
const STALE_READING_MS = 30000;
const BUCKET_COUNT = 48;
const DISPENSE_BUCKET_COUNT = 32;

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

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const db = new DatabaseSync(DB_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;

  CREATE TABLE IF NOT EXISTS telemetry_samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    zone TEXT NOT NULL,
    ts INTEGER NOT NULL,
    temp REAL,
    hum REAL
  );
  CREATE INDEX IF NOT EXISTS idx_telemetry_zone_ts ON telemetry_samples(zone, ts);

  CREATE TABLE IF NOT EXISTS dispense_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    material TEXT NOT NULL,
    requested REAL NOT NULL,
    actual REAL NOT NULL,
    status TEXT NOT NULL,
    quality TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_dispense_ts ON dispense_events(ts);
`);

console.log(`[SQLITE] History database ready: ${DB_FILE}`);

// Migrate legacy history.json if present and DB is empty
function migrateLegacyJson() {
  try {
    if (!fs.existsSync(LEGACY_JSON_FILE)) return;
    const tCount = db.prepare("SELECT COUNT(*) AS c FROM telemetry_samples").get().c;
    const dCount = db.prepare("SELECT COUNT(*) AS c FROM dispense_events").get().c;
    if (tCount > 0 || dCount > 0) return;

    const parsed = JSON.parse(fs.readFileSync(LEGACY_JSON_FILE, "utf8"));
    const insertT = db.prepare("INSERT INTO telemetry_samples (zone, ts, temp, hum) VALUES (?, ?, ?, ?)");
    const insertD = db.prepare("INSERT INTO dispense_events (ts, material, requested, actual, status, quality) VALUES (?, ?, ?, ?, ?, ?)");

    db.exec("BEGIN");
    for (const zone of ["klin", "cooler", "preheating"]) {
      const arr = parsed?.telemetry?.[zone] || [];
      for (const s of arr) {
        if (s && s.ts) insertT.run(zone, Number(s.ts), s.t ?? null, s.h ?? null);
      }
    }
    for (const ev of parsed?.dispensing || []) {
      if (ev && ev.ts && ev.material) {
        insertD.run(Number(ev.ts), ev.material, Number(ev.requested) || 0, Number(ev.actual) || 0, ev.status || "done", ev.quality || "estimated");
      }
    }
    db.exec("COMMIT");
    console.log("[SQLITE] Migrated legacy history.json into SQLite.");
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    console.error("[SQLITE] Legacy migration skipped:", err.message);
  }
}
migrateLegacyJson();

const insertTelemetryStmt = db.prepare("INSERT INTO telemetry_samples (zone, ts, temp, hum) VALUES (?, ?, ?, ?)");
const insertDispenseStmt = db.prepare("INSERT INTO dispense_events (ts, material, requested, actual, status, quality) VALUES (?, ?, ?, ?, ?, ?)");

const lastSampleTs = { klin: 0, cooler: 0, preheating: 0 };
const latestReadings = {
  klin: { temp: null, tempTs: 0, hum: null, humTs: 0 },
  cooler: { temp: null, tempTs: 0, hum: null, humTs: 0 },
  preheating: { temp: null, tempTs: 0, hum: null, humTs: 0 },
};
const activeDispense = new Map(); // material -> { requested, startWeight, startTs, timer }

function recordSensorValue(itemId, value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return;
  const num = Number(value);
  const now = Date.now();

  for (const [zone, ids] of Object.entries(ZONE_SENSORS)) {
    if (itemId === ids.temp) {
      if (num < -20 || num > 120) return;
      latestReadings[zone].temp = Number(num.toFixed(2));
      latestReadings[zone].tempTs = now;
    } else if (itemId === ids.hum) {
      if (num < 0 || num > 100) return;
      latestReadings[zone].hum = Number(num.toFixed(1));
      latestReadings[zone].humTs = now;
    } else {
      continue;
    }

    if (now - lastSampleTs[zone] < SAMPLE_THROTTLE_MS) return;

    const tVal = (now - latestReadings[zone].tempTs <= STALE_READING_MS) ? latestReadings[zone].temp : null;
    const hVal = (now - latestReadings[zone].humTs <= STALE_READING_MS) ? latestReadings[zone].hum : null;
    if (tVal === null && hVal === null) return;

    lastSampleTs[zone] = now;
    insertTelemetryStmt.run(zone, now, tVal, hVal);
  }
}

function startDispenseTracking(material, requested, currentWeight) {
  const prev = activeDispense.get(material);
  if (prev?.timer) clearTimeout(prev.timer);

  const startWeight = currentWeight !== null && currentWeight !== undefined && Number.isFinite(Number(currentWeight))
    ? Math.max(0, Number(currentWeight))
    : 0;

  const timer = setTimeout(() => {
    completeDispenseTracking(material, null, "done");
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

  const endWeight = currentWeight !== null && currentWeight !== undefined && Number.isFinite(Number(currentWeight))
    ? Math.max(0, Number(currentWeight))
    : null;

  let actual = pending.requested;
  let quality = "estimated";
  if (endWeight !== null) {
    const diff = Number((endWeight - pending.startWeight).toFixed(2));
    if (diff > 0.1) {
      actual = diff;
      quality = "measured";
    }
  }

  insertDispenseStmt.run(Date.now(), material, pending.requested, Number(actual.toFixed(2)), "done", quality);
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
  const bucketSize = (now - startTs) / BUCKET_COUNT;

  const stats = db.prepare(`
    SELECT
      AVG(temp) AS avgTemp,
      MIN(temp) AS minTemp,
      MAX(temp) AS maxTemp,
      COUNT(temp) AS sampleCount,
      AVG(hum) AS avgHum,
      MIN(hum) AS minHum,
      MAX(hum) AS maxHum
    FROM telemetry_samples
    WHERE zone = ? AND ts >= ?
  `).get(z, startTs);

  const rows = db.prepare(`
    SELECT
      CAST((ts - ?) / ? AS INTEGER) AS bIdx,
      AVG(temp) AS avgT,
      AVG(hum) AS avgH
    FROM telemetry_samples
    WHERE zone = ? AND ts >= ?
    GROUP BY bIdx
    ORDER BY bIdx ASC
  `).all(startTs, bucketSize, z, startTs);

  const rowMap = new Map();
  for (const row of rows) {
    const idx = Math.min(BUCKET_COUNT - 1, Math.max(0, Number(row.bIdx)));
    rowMap.set(idx, row);
  }

  const buckets = Array.from({ length: BUCKET_COUNT }, (_, i) => {
    const row = rowMap.get(i);
    return {
      ts: Math.round(startTs + (i + 0.5) * bucketSize),
      temp: row && row.avgT !== null ? Number(Number(row.avgT).toFixed(2)) : null,
      hum: row && row.avgH !== null ? Number(Number(row.avgH).toFixed(1)) : null,
    };
  });

  const round1 = (v) => (v !== null && v !== undefined ? Number(Number(v).toFixed(1)) : null);

  return {
    zone: z,
    range: r,
    liveTemp: liveTemp !== null && liveTemp !== undefined ? Number(liveTemp) : latestReadings[z].temp,
    liveHum: liveHum !== null && liveHum !== undefined ? Number(liveHum) : latestReadings[z].hum,
    avgTemp: round1(stats?.avgTemp),
    minTemp: round1(stats?.minTemp),
    maxTemp: round1(stats?.maxTemp),
    avgHum: round1(stats?.avgHum),
    minHum: round1(stats?.minHum),
    maxHum: round1(stats?.maxHum),
    sampleCount: Number(stats?.sampleCount || 0),
    buckets,
  };
}

function getDispensingHistory(range = "1D", page = 1, limit = 8) {
  const r = RANGE_MS[range] ? range : "1D";
  const now = Date.now();
  const startTs = now - RANGE_MS[r];
  const bucketSize = (now - startTs) / DISPENSE_BUCKET_COUNT;

  const sumStmt = db.prepare("SELECT COALESCE(SUM(actual), 0) AS total FROM dispense_events WHERE status = 'done' AND ts >= ?");
  const h24 = Number(sumStmt.get(now - RANGE_MS["1D"]).total.toFixed(2));
  const d7 = Number(sumStmt.get(now - RANGE_MS["1W"]).total.toFixed(2));
  const d30 = Number(sumStmt.get(now - RANGE_MS["1M"]).total.toFixed(2));
  const grand = Number(db.prepare("SELECT COALESCE(SUM(actual), 0) AS total FROM dispense_events WHERE status = 'done'").get().total.toFixed(2));

  const matRows = db.prepare(`
    SELECT material, COALESCE(SUM(actual), 0) AS total
    FROM dispense_events
    WHERE status = 'done' AND ts >= ?
    GROUP BY material
  `).all(startTs);

  const byMaterial = { sand: 0, clay: 0, iron_ore: 0, gypsum: 0 };
  for (const row of matRows) {
    if (byMaterial[row.material] !== undefined) {
      byMaterial[row.material] = Number(Number(row.total).toFixed(2));
    }
  }

  const bucketRows = db.prepare(`
    SELECT
      CAST((ts - ?) / ? AS INTEGER) AS bIdx,
      material,
      COALESCE(SUM(actual), 0) AS total
    FROM dispense_events
    WHERE status = 'done' AND ts >= ?
    GROUP BY bIdx, material
  `).all(startTs, bucketSize, startTs);

  const buckets = Array.from({ length: DISPENSE_BUCKET_COUNT }, (_, i) => ({
    ts: Math.round(startTs + (i + 0.5) * bucketSize),
    sand: 0,
    clay: 0,
    iron_ore: 0,
    gypsum: 0,
  }));

  for (const row of bucketRows) {
    const idx = Math.min(DISPENSE_BUCKET_COUNT - 1, Math.max(0, Number(row.bIdx)));
    if (buckets[idx][row.material] !== undefined) {
      buckets[idx][row.material] = Number(Number(row.total).toFixed(2));
    }
  }

  const totalEvents = Number(
    db.prepare("SELECT COUNT(*) AS c FROM dispense_events WHERE status = 'done' AND ts >= ?").get(startTs).c
  );
  const p = Math.max(1, Number(page) || 1);
  const lim = Math.max(1, Math.min(50, Number(limit) || 8));
  const totalPages = Math.max(1, Math.ceil(totalEvents / lim));
  const offset = (p - 1) * lim;

  const events = db.prepare(`
    SELECT id, ts, material, requested, actual, status, quality
    FROM dispense_events
    WHERE status = 'done' AND ts >= ?
    ORDER BY ts DESC
    LIMIT ? OFFSET ?
  `).all(startTs, lim, offset);

  return {
    range: r,
    totals: { h24, d7, d30, grand },
    byMaterial,
    buckets,
    events,
    totalEvents,
    page: p,
    limit: lim,
    totalPages,
  };
}

module.exports = {
  recordSensorValue,
  startDispenseTracking,
  completeDispenseTracking,
  cancelDispenseTracking,
  getTelemetryHistory,
  getDispensingHistory,
};
