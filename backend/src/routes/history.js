const express = require("express");
const router = express.Router();
const store = require("../state/store");
const historyStore = require("../state/historyStore");

router.get("/history/telemetry", (req, res) => {
  const zone = req.query.zone || "klin";
  const range = req.query.range || "1H";

  const sensorMap = {
    klin: ["klin_dht_temp", "klin_dht_humidity"],
    cooler: ["cooler_dht_temp", "cooler_dht_humidity"],
    preheating: ["preheating_tower_dht_temp", "preheating_tower_dht_humidity"],
  };
  const ids = sensorMap[zone] || sensorMap.klin;
  const liveTemp = store.get(ids[0])?.value ?? null;
  const liveHum = store.get(ids[1])?.value ?? null;

  res.json(historyStore.getTelemetryHistory(zone, range, liveTemp, liveHum));
});

router.get("/history/dispensing", (req, res) => {
  const range = req.query.range || "1D";
  const page = req.query.page || 1;
  const limit = req.query.limit || 8;
  res.json(historyStore.getDispensingHistory(range, page, limit));
});

module.exports = router;
