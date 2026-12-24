// Material dispensing routes - Architecture v5, Section 4.3 (Feature B).
//
// POST /api/materials/targets
//   { "gypsum": 50, "clay": 50, "iron_ore": 50, "sand": 50 }
//   Used by the Dashboard's "Material Targets Configuration" panel - one
//   request applies all target values at once.
//
// POST /api/item/:id/target
//   { "target": 50 }
//   Single-item variant, in case any other UI needs to set just one target.

const express = require("express");
const router = express.Router();
const { findItem, dispensableItems } = require("../config/itemRegistry");
const store = require("../state/store");
const historyStore = require("../state/historyStore");
const mqttClient = require("../mqtt/mqttClient");
const hivemqClient = require("../mqtt/hivemqClient");

function publishTargetToAvailableBrokers(item_id, target) {
  const localPublished = mqttClient.publishTarget(item_id, target);
  const cloudPublished = hivemqClient.publishTarget(item_id, target);
  return localPublished || cloudPublished;
}

router.post("/materials/targets", (req, res) => {
  console.log(`[API] POST /api/materials/targets - body: ${JSON.stringify(req.body)}`);
  const accepted = [];
  const rejected = [];

  for (const [item_id, target] of Object.entries(req.body || {})) {
    const item = findItem(item_id);
    if (item && item.dispensable && typeof target === "number") {
      const ok = publishTargetToAvailableBrokers(item_id, target);
      if (ok) {
        historyStore.startDispenseTracking(item_id, target, store.get(item_id)?.value);
        accepted.push(item_id);
      } else {
        rejected.push(item_id);
      }
    } else {
      rejected.push(item_id);
    }
  }

  res.json({ accepted, rejected });
});

router.post("/item/:id/target", (req, res) => {
  console.log(`[API] POST /api/item/${req.params.id}/target - body: ${JSON.stringify(req.body)}`);
  const item = findItem(req.params.id);
  if (!item) return res.status(404).json({ error: "Unknown item_id" });
  if (!item.dispensable) return res.status(400).json({ error: `${item.id} is not dispensable` });

  const { target } = req.body;
  if (typeof target !== "number") {
    return res.status(400).json({ error: "target must be a number" });
  }

  const ok = publishTargetToAvailableBrokers(item.id, target);
  if (!ok) return res.status(500).json({ error: "Failed to publish target to MQTT broker" });
  historyStore.startDispenseTracking(item.id, target, store.get(item.id)?.value);
  res.json({ item_id: item.id, target });
});

// Handy for the dashboard to know which materials support targets at all.
router.get("/materials/dispensable", (req, res) => {
  res.json(dispensableItems().map((i) => i.id));
});

router.post("/item/:id/empty-tray", (req, res) => {
  const item = findItem(req.params.id);

  if (!item || !item.dispensable) {
    return res.status(404).json({
      error: "Unknown dispensable material",
    });
  }

  if (req.body?.empty_confirmed !== true) {
    return res.status(400).json({
      error: "Confirm the collection tray is physically empty",
    });
  }

  const ok = mqttClient.publishEmptyTray(item.id);

  if (!ok) {
    return res.status(503).json({
      error: "Saudi local MQTT broker is not connected",
    });
  }

  console.log(`[API] Empty tray reset sent: ${item.id}`);

  res.json({
    success: true,
    item_id: item.id,
    status: "reset_command_sent",
  });
});

// Reset / Empty tray -> sends empty_tray (with empty_confirmed: true) that ESP32-1 expects
router.post("/item/:id/reset", (req, res) => {
  const item = findItem(req.params.id);
  if (!item) return res.status(404).json({ error: "Unknown item_id" });
  if (!item.dispensable) return res.status(400).json({ error: `${item.id} is not dispensable` });

  const ok = mqttClient.publishEmptyTray(item.id);
  if (!ok) return res.status(503).json({ error: "Local MQTT broker is not connected" });
  res.json({ item_id: item.id, reset: true });
});

router.post("/materials/reset", (req, res) => {
  const material = req.body?.material || "all";
  const targets = material === "all" ? dispensableItems().map((i) => i.id) : [material];
  const results = targets.map((id) => mqttClient.publishEmptyTray(id));
  if (!results.some(Boolean)) {
    return res.status(503).json({ error: "Local MQTT broker is not connected" });
  }
  res.json({ material, reset: true });
});

// Stop dispensing commands
router.post("/item/:id/stop", (req, res) => {
  const item = findItem(req.params.id);
  if (!item) return res.status(404).json({ error: "Unknown item_id" });

  const ok = mqttClient.publishStop(item.id);
  if (!ok) return res.status(503).json({ error: "Local MQTT broker is not connected" });
  res.json({ item_id: item.id, stopped: true });
});

router.post("/materials/stop", (req, res) => {
  const material = req.body?.material || "all";
  const ok = mqttClient.publishStop(material);
  if (!ok) return res.status(503).json({ error: "Local MQTT broker is not connected" });
  res.json({ material, stopped: true });
});

module.exports = router;
