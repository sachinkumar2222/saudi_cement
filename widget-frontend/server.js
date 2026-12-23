const express = require("express");
const cors = require("cors");
const path = require("path");
const fs = require("fs");

const app = express();
const port = Number(process.env.PORT || 4173);

// Cupola runs on a different origin and fetches control.html / widget URLs.
app.use(cors());
app.use(express.json());

// In-memory sync for dispense events across iframes & widgets
const lastDispenseEvents = {};

app.post(["/api/dispense-sync", "/dispense-sync"], (req, res) => {
  const { item_id, target } = req.body || {};
  if (item_id) {
    const n = Number(target);
    lastDispenseEvents[item_id] = {
      target: isNaN(n) ? 0 : n,
      time: Date.now(),
    };
    console.log(`[Sync] Dispense event recorded for ${item_id}: ${lastDispenseEvents[item_id].target}g`);
  }
  res.json({ ok: true, event: lastDispenseEvents[item_id] });
});

app.get(["/api/dispense-sync/:id", "/dispense-sync/:id"], (req, res) => {
  res.json(lastDispenseEvents[req.params.id] || { target: null, time: 0 });
});

// Route 1: Gypsum Only (Single Hopper Card)
app.get(["/gypsum", "/widgets/gypsum"], (req, res) => {
  res.sendFile(path.join(__dirname, "gypsum.html"));
});

// Route 1 Copy: Gypsum Copy (Updates after 2 sec to dispensed value)
app.get(["/gypsum-copy", "/widgets/gypsum-copy", "/gypsum-copy.html"], (req, res) => {
  res.sendFile(path.join(__dirname, "gypsum-copy.html"));
});

// Route 2: The Other Three Materials (Clay, Iron Ore, Sand)
app.get([
  "/other-three",
  "/other",
  "/materials",
  "/raw-materials",
  "/clay-ironore-sand",
  "/sand-clay-ironore",
  "/widgets/other-three",
  "/widgets/materials",
], (req, res) => {
  res.sendFile(path.join(__dirname, "other-three.html"));
});

// Copy Route: Starts at 0 and smoothly animates to entered target upon dispense
app.get([
  "/other-three-copy",
  "/materials-copy",
  "/materials-sim",
  "/copy",
  "/widgets/other-three-copy",
  "/widgets/materials-copy",
], (req, res) => {
  res.sendFile(path.join(__dirname, "other-three-copy.html"));
});

// Manual Controller Page to update widget-copy values
app.get(["/update", "/update.html"], (req, res) => {
  res.sendFile(path.join(__dirname, "update.html"));
});

// Part 1: Separate Reading / Value Card (e.g. /sand/value or /reading?id=sand)
app.get([
  "/hopper-reading",
  "/hopper-reading.html",
  "/reading",
  "/value",
  "/sand/value",
  "/sand/reading",
  "/clay/value",
  "/clay/reading",
  "/iron_ore/value",
  "/iron_ore/reading",
  "/iron-ore/value",
  "/iron-ore/reading",
  "/gypsum/value",
  "/gypsum/reading",
], (req, res) => {
  res.sendFile(path.join(__dirname, "hopper-reading.html"));
});

// Part 2: Separate Dispense Control Card (e.g. /sand/dispense or /dispense?id=sand)
app.get([
  "/hopper-control",
  "/hopper-control.html",
  "/dispense",
  "/control",
  "/sand/control",
  "/sand/dispense",
  "/clay/control",
  "/clay/dispense",
  "/iron_ore/control",
  "/iron_ore/dispense",
  "/iron-ore/control",
  "/iron-ore/dispense",
  "/gypsum/control",
  "/gypsum/dispense",
], (req, res) => {
  res.sendFile(path.join(__dirname, "hopper-control.html"));
});

// Single Item Widget Copy (No Underweight Alarm, Dispense + Slow Counting Animation)
app.get(["/widget-copy", "/widget-copy.html", "/widgets/widget-copy"], (req, res) => {
  res.sendFile(path.join(__dirname, "widget-copy.html"));
});

// Dual routes (Gypsum & Iron Ore / Sand & Clay)
app.get(["/gypsum-ironore", "/gypsum-iron-ore", "/widgets/gypsum-ironore"], (req, res) => {
  res.sendFile(path.join(__dirname, "gypsum-ironore.html"));
});

app.get(["/sand-clay", "/sand-and-clay", "/widgets/sand-clay"], (req, res) => {
  res.sendFile(path.join(__dirname, "sand-clay.html"));
});

// Card 1: Preheating Tower Card (Heater, Fan, Temp & Humidity)
app.get([
  "/preheating-tower",
  "/preheating",
  "/preheat",
  "/widgets/preheating-tower",
  "/widgets/preheating",
  "/preheating-tower.html"
], (req, res) => {
  res.sendFile(path.join(__dirname, "preheating-tower.html"));
});

// Card 2: Kiln (Cline) Card (Motor, Heater, Blower, Temp & Humidity)
app.get([
  "/kiln",
  "/cline",
  "/klin",
  "/widgets/kiln",
  "/widgets/cline",
  "/kiln.html"
], (req, res) => {
  res.sendFile(path.join(__dirname, "kiln.html"));
});

// Card 3: Cooler Zone Card (Temp & Humidity)
app.get([
  "/cooler",
  "/widgets/cooler",
  "/cooler.html"
], (req, res) => {
  res.sendFile(path.join(__dirname, "cooler.html"));
});

// Separate individual Equipment Cards (no repetition, matching Kiln Zone sizing)
app.get([
  "/crusher", "/crusher.html",
  "/conveyor-1", "/conveyor-1.html",
  "/conveyor-2", "/conveyor-2.html",
  "/conveyor-3", "/conveyor-3.html",
  "/conveyor-4", "/conveyor-4.html",
  "/vibration-sensor", "/vibration-sensor.html",
  "/vibration-motor", "/vibration-motor.html",
  "/ball-mill-1", "/ball-mill-1.html",
  "/ball-mill-2", "/ball-mill-2.html",
  "/limestone", "/limestone.html"
], (req, res) => {
  res.sendFile(path.join(__dirname, "equipment-card.html"));
});

// All Widgets Display Gallery
app.get(["/display", "/display.html"], (req, res) => {
  res.sendFile(path.join(__dirname, "display.html"));
});

// Card Visual Styler / Editor Route (standalone or /:card/editor e.g. /cooler/editor)
app.get([
  "/editor",
  "/editor.html",
  "/styler",
  "/styler.html",
  "/widgets/editor",
  "/:card/editor",
  "/:card/editor.html",
  "/:card/styler"
], (req, res) => {
  res.sendFile(path.join(__dirname, "editor.html"));
});

// Helper to compile styles JSON to CSS
function generateCssFromStyles(styles) {
  let css = `/* ==========================================================================\n   Cement Plant Cards — Custom Dynamic Styles\n   Generated by Widget Visual Editor\n   ========================================================================== */\n\n`;

  const standardCards = [
    { key: "preheating", selector: 'body[data-card="preheating"]' },
    { key: "kiln", selector: 'body[data-card="kiln"]' },
    { key: "cooler", selector: 'body[data-card="cooler"]' }
  ];

  standardCards.forEach(({ key, selector }) => {
    const s = styles[key];
    if (!s) return;
    css += `/* ${key.toUpperCase()} */\n`;
    css += `${selector} .card, html ${selector} .card {\n`;
    if (s.cardWidth) css += `  width: ${s.cardWidth}px !important;\n`;
    if (s.cardPaddingY || s.cardPaddingX) css += `  padding: ${s.cardPaddingY || 13}px ${s.cardPaddingX || 15}px !important;\n`;
    if (s.cardRadius) css += `  border-radius: ${s.cardRadius}px !important;\n`;
    if (s.cardGap) css += `  gap: ${s.cardGap}px !important;\n`;
    css += `}\n`;

    if (s.headerPaddingBottom) {
      css += `${selector} .card-header {\n  padding-bottom: ${s.headerPaddingBottom}px !important;\n}\n`;
    }
    if (s.titleFontSize) {
      css += `${selector} .card-title, ${selector} #title, html ${selector} .card-title {\n  font-size: ${s.titleFontSize}px !important;\n}\n`;
    }
    if (s.iconFontSize) {
      css += `${selector} .card-icon {\n  font-size: ${s.iconFontSize}px !important;\n}\n`;
    }
    if (s.sensorBoxPaddingY || s.sensorBoxPaddingX || s.sensorBoxRadius) {
      css += `${selector} .sensor-box {\n`;
      if (s.sensorBoxPaddingY || s.sensorBoxPaddingX) css += `  padding: ${s.sensorBoxPaddingY || 8}px ${s.sensorBoxPaddingX || 10}px !important;\n`;
      if (s.sensorBoxRadius) css += `  border-radius: ${s.sensorBoxRadius}px !important;\n`;
      css += `}\n`;
    }
    if (s.sensorLabelFontSize) {
      css += `${selector} .sensor-label {\n  font-size: ${s.sensorLabelFontSize}px !important;\n}\n`;
    }
    if (s.sensorValueFontSize) {
      css += `${selector} .sensor-value {\n  font-size: ${s.sensorValueFontSize}px !important;\n}\n`;
    }
    if (s.sensorUnitFontSize) {
      css += `${selector} .sensor-unit {\n  font-size: ${s.sensorUnitFontSize}px !important;\n}\n`;
    }
    if (s.controlPaddingY || s.controlPaddingX || s.controlGap || s.controlRadius) {
      css += `${selector} .control-row {\n`;
      if (s.controlPaddingY || s.controlPaddingX) css += `  padding: ${s.controlPaddingY || 8}px ${s.controlPaddingX || 12}px !important;\n`;
      if (s.controlGap) css += `  gap: ${s.controlGap}px !important;\n`;
      if (s.controlRadius) css += `  border-radius: ${s.controlRadius}px !important;\n`;
      css += `}\n`;
    }
    if (s.controlNameFontSize) {
      css += `${selector} .control-name {\n  font-size: ${s.controlNameFontSize}px !important;\n}\n`;
    }
    if (s.btnFontSize || s.btnPaddingY || s.btnPaddingX || s.btnRadius) {
      css += `${selector} .state-btn {\n`;
      if (s.btnFontSize) css += `  font-size: ${s.btnFontSize}px !important;\n`;
      if (s.btnPaddingY || s.btnPaddingX) css += `  padding: ${s.btnPaddingY || 5}px ${s.btnPaddingX || 13}px !important;\n`;
      if (s.btnRadius) css += `  border-radius: ${s.btnRadius}px !important;\n`;
      css += `}\n`;
    }
    css += `\n`;
  });

  // Hoppers
  const hopperCards = [
    { key: "hopper_gypsum", classSel: ".card-gypsum" },
    { key: "hopper_clay", classSel: ".card-clay" },
    { key: "hopper_sand", classSel: ".card-sand" },
    { key: "hopper_iron_ore", classSel: ".card-iron_ore" }
  ];

  hopperCards.forEach(({ key, classSel }) => {
    const s = styles[key] || styles.hopper;
    if (!s) return;
    css += `body[data-card="hopper"] ${classSel}, html body[data-card="hopper"] ${classSel} {\n`;
    if (s.cardWidth) css += `  width: ${s.cardWidth}px !important;\n`;
    if (s.cardPaddingY || s.cardPaddingX) css += `  padding: ${s.cardPaddingY || 16}px ${s.cardPaddingX || 16}px !important;\n`;
    if (s.cardRadius) css += `  border-radius: ${s.cardRadius}px !important;\n`;
    css += `}\n`;
    if (s.titleFontSize) {
      css += `body[data-card="hopper"] ${classSel} .card-title, body[data-card="hopper"] ${classSel} #title, html body[data-card="hopper"] ${classSel} .card-title {\n  font-size: ${s.titleFontSize}px !important;\n}\n`;
    }
    if (s.sensorValueFontSize) {
      css += `body[data-card="hopper"] ${classSel} .card-value, body[data-card="hopper"] ${classSel} #val {\n  font-size: ${s.sensorValueFontSize}px !important;\n}\n`;
    }
    if (s.sensorUnitFontSize) {
      css += `body[data-card="hopper"] ${classSel} .card-unit {\n  font-size: ${s.sensorUnitFontSize}px !important;\n}\n`;
    }
  });

  const h = styles.hopper || styles.hopper_gypsum;
  if (h) {
    css += `body[data-card="hopper"] .card, html body[data-card="hopper"] .card {\n`;
    if (h.cardWidth) css += `  width: ${h.cardWidth}px !important;\n`;
    if (h.cardPaddingY || h.cardPaddingX) css += `  padding: ${h.cardPaddingY || 16}px ${h.cardPaddingX || 16}px !important;\n`;
    if (h.cardRadius) css += `  border-radius: ${h.cardRadius}px !important;\n`;
    css += `}\n`;
    if (h.titleFontSize) {
      css += `body[data-card="hopper"] .card-title, body[data-card="hopper"] #title, html body[data-card="hopper"] .card-title {\n  font-size: ${h.titleFontSize}px !important;\n}\n`;
    }
    if (h.sensorValueFontSize) {
      css += `body[data-card="hopper"] .card-value, body[data-card="hopper"] #val {\n  font-size: ${h.sensorValueFontSize}px !important;\n}\n`;
    }
    if (h.sensorUnitFontSize) {
      css += `body[data-card="hopper"] .card-unit {\n  font-size: ${h.sensorUnitFontSize}px !important;\n}\n`;
    }
  }

  // Telemetry Cards (widget.html)
  const telemetryKeys = Object.keys(styles).filter(k => k.startsWith("telemetry_") || k === "telemetry");
  if (telemetryKeys.length > 0) {
    const t = styles.telemetry_iron_ore || styles.telemetry || styles[telemetryKeys[0]];
    if (t) {
      css += `/* TELEMETRY WIDGETS */\n`;
      css += `body[data-card="telemetry"] .load-card, html body[data-card="telemetry"] .load-card {\n`;
      if (t.cardWidth) css += `  width: ${t.cardWidth}px !important;\n`;
      if (t.cardPaddingY || t.cardPaddingX) css += `  padding: ${t.cardPaddingY || 16}px ${t.cardPaddingX || 18}px !important;\n`;
      if (t.cardRadius) css += `  border-radius: ${t.cardRadius}px !important;\n`;
      if (t.cardGap) css += `  gap: ${t.cardGap}px !important;\n`;
      css += `}\n`;
      if (t.titleFontSize) {
        css += `body[data-card="telemetry"] .material-title, html body[data-card="telemetry"] .material-title {\n  font-size: ${t.titleFontSize}px !important;\n}\n`;
      }
      if (t.iconFontSize) {
        css += `body[data-card="telemetry"] .material-icon, html body[data-card="telemetry"] .material-icon {\n  font-size: ${t.iconFontSize}px !important;\n}\n`;
      }
      if (t.sensorValueFontSize) {
        css += `body[data-card="telemetry"] .telemetry-val, html body[data-card="telemetry"] .telemetry-val {\n  font-size: ${t.sensorValueFontSize}px !important;\n}\n`;
      }
      if (t.sensorUnitFontSize) {
        css += `body[data-card="telemetry"] .telemetry-unit, html body[data-card="telemetry"] .telemetry-unit {\n  font-size: ${t.sensorUnitFontSize}px !important;\n}\n`;
      }
      if (t.btnFontSize || t.btnPaddingY || t.btnPaddingX) {
        css += `body[data-card="telemetry"] .load-status-badge, html body[data-card="telemetry"] .load-status-badge {\n`;
        if (t.btnFontSize) css += `  font-size: ${t.btnFontSize}px !important;\n`;
        if (t.btnPaddingY || t.btnPaddingX) css += `  padding: ${t.btnPaddingY || 5}px ${t.btnPaddingX || 12}px !important;\n`;
        css += `}\n`;
      }
      css += `\n`;
    }
  }

  // Hopper Dispenser Controllers (hopper-control.html & multi-cards)
  const dispenseMats = [
    { key: "ctrl_dispense_iron_ore", classSel: ".card-iron_ore" },
    { key: "ctrl_dispense_gypsum", classSel: ".card-gypsum" },
    { key: "ctrl_dispense_clay", classSel: ".card-clay" },
    { key: "ctrl_dispense_sand", classSel: ".card-sand" }
  ];

  const hasDispenseStyles = dispenseMats.some(({ key }) => styles[key]) || styles.dispenser;
  if (hasDispenseStyles) {
    css += `/* DISPENSE CONTROLS */\n`;
    dispenseMats.forEach(({ key, classSel }) => {
      const d = styles[key] || styles.ctrl_dispense_iron_ore || styles.ctrl_dispense_sand || styles.dispenser;
      if (!d) return;
      const rowSize = d.controlNameFontSize || d.titleFontSize || 20;
      const inputSize = d.sensorValueFontSize || d.titleFontSize || 20;
      const unitSize = d.sensorUnitFontSize || d.sensorValueFontSize || d.titleFontSize || 20;
      const btnSize = d.btnFontSize || d.titleFontSize || 20;
      const inputWrapWidth = (inputSize >= 18 || rowSize >= 18) ? 108 : 90;

      css += `body[data-card="dispenser"] ${classSel}, html body[data-card="dispenser"] ${classSel} {\n`;
      if (d.cardWidth) css += `  width: ${d.cardWidth}px !important;\n`;
      if (d.cardPaddingY || d.cardPaddingX) css += `  padding: ${d.cardPaddingY || 16}px ${d.cardPaddingX || 16}px !important;\n`;
      if (d.cardRadius) css += `  border-radius: ${d.cardRadius}px !important;\n`;
      if (d.cardGap) css += `  gap: ${d.cardGap}px !important;\n`;
      css += `}\n`;
      css += `body[data-card="dispenser"] ${classSel} .target-row, html body[data-card="dispenser"] ${classSel} .target-row {\n  font-size: ${rowSize}px !important;\n}\n`;
      css += `body[data-card="dispenser"] ${classSel} .target-input-wrap, html body[data-card="dispenser"] ${classSel} .target-input-wrap {\n  width: ${inputWrapWidth}px !important;\n}\n`;
      css += `body[data-card="dispenser"] ${classSel} .target-input, html body[data-card="dispenser"] ${classSel} .target-input {\n  font-size: ${inputSize}px !important;\n}\n`;
      css += `body[data-card="dispenser"] ${classSel} .target-unit, html body[data-card="dispenser"] ${classSel} .target-unit {\n  font-size: ${unitSize}px !important;\n}\n`;
      css += `body[data-card="dispenser"] ${classSel} .dispense-btn, html body[data-card="dispenser"] ${classSel} .dispense-btn {\n`;
      css += `  font-size: ${btnSize}px !important;\n`;
      css += `  padding: ${d.btnPaddingY || 12}px ${d.btnPaddingX || 14}px !important;\n`;
      if (d.btnRadius) css += `  border-radius: ${d.btnRadius}px !important;\n`;
      css += `}\n`;
    });

    // Global fallback for dispenser cards
    const genD = styles.ctrl_dispense_iron_ore || styles.ctrl_dispense_sand || styles.dispenser || {};
    const genRow = genD.controlNameFontSize || genD.titleFontSize || 20;
    const genInput = genD.sensorValueFontSize || genD.titleFontSize || 20;
    const genUnit = genD.sensorUnitFontSize || genD.sensorValueFontSize || genD.titleFontSize || 20;
    const genBtn = genD.btnFontSize || genD.titleFontSize || 20;
    const genWrap = (genInput >= 18 || genRow >= 18) ? 108 : 90;

    css += `body[data-card="dispenser"] .card, html body[data-card="dispenser"] .card {\n`;
    if (genD.cardWidth) css += `  width: ${genD.cardWidth}px !important;\n`;
    if (genD.cardPaddingY || genD.cardPaddingX) css += `  padding: ${genD.cardPaddingY || 16}px ${genD.cardPaddingX || 16}px !important;\n`;
    if (genD.cardRadius) css += `  border-radius: ${genD.cardRadius}px !important;\n`;
    if (genD.cardGap) css += `  gap: ${genD.cardGap}px !important;\n`;
    css += `}\n`;
    css += `body[data-card="dispenser"] .target-row, html body[data-card="dispenser"] .target-row {\n  font-size: ${genRow}px !important;\n}\n`;
    css += `body[data-card="dispenser"] .target-input-wrap, html body[data-card="dispenser"] .target-input-wrap {\n  width: ${genWrap}px !important;\n}\n`;
    css += `body[data-card="dispenser"] .target-input, html body[data-card="dispenser"] .target-input {\n  font-size: ${genInput}px !important;\n}\n`;
    css += `body[data-card="dispenser"] .target-unit, html body[data-card="dispenser"] .target-unit {\n  font-size: ${genUnit}px !important;\n}\n`;
    css += `body[data-card="dispenser"] .dispense-btn, html body[data-card="dispenser"] .dispense-btn {\n`;
    css += `  font-size: ${genBtn}px !important;\n`;
    css += `  padding: ${genD.btnPaddingY || 12}px ${genD.btnPaddingX || 14}px !important;\n`;
    if (genD.btnRadius) css += `  border-radius: ${genD.btnRadius}px !important;\n`;
    css += `}\n\n`;
  }

  // Actuator Power Controllers (control.html)
  const ctrlKeys = Object.keys(styles).filter(k => (k.startsWith("ctrl_") && !k.startsWith("ctrl_dispense_")) || k === "control");
  if (ctrlKeys.length > 0) {
    const c = styles.ctrl_crusher || styles.control || styles[ctrlKeys[0]];
    if (c) {
      css += `/* ACTUATOR CONTROLS */\n`;
      if (c.controlGap) {
        css += `body[data-card="control"] #buttons, html body[data-card="control"] #buttons {\n  gap: ${c.controlGap}px !important;\n}\n`;
      }
      if (c.cardWidth) {
        const btnDim = Math.min(Math.max(c.cardWidth, 36), 84);
        css += `body[data-card="control"] .power-btn, html body[data-card="control"] .power-btn {\n  width: ${btnDim}px !important;\n  height: ${btnDim}px !important;\n`;
        if (c.btnRadius !== undefined) css += `  border-radius: ${c.btnRadius}% !important;\n`;
        css += `}\n`;
      }
      if (c.iconFontSize) {
        css += `body[data-card="control"] .power-btn svg, html body[data-card="control"] .power-btn svg {\n  width: ${c.iconFontSize}px !important;\n  height: ${c.iconFontSize}px !important;\n}\n`;
      }
      if (c.titleFontSize) {
        css += `body[data-card="control"] #label, html body[data-card="control"] #label {\n  font-size: ${c.titleFontSize}px !important;\n}\n`;
      }
      css += `\n`;
    }
  }

  return css;
}

// REST API to fetch custom styles
app.get(["/api/card-styles", "/api/styles"], (req, res) => {
  const jsonPath = path.join(__dirname, "custom-styles.json");
  if (fs.existsSync(jsonPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(jsonPath, "utf-8"));
      return res.json({ ok: true, styles: data });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }
  res.json({ ok: true, styles: {} });
});

// REST API to update and persist custom styles to disk
app.post(["/api/card-styles", "/api/styles"], (req, res) => {
  try {
    const styles = req.body || {};
    const jsonPath = path.join(__dirname, "custom-styles.json");
    const cssPath = path.join(__dirname, "css", "custom-cards.css");

    // Save JSON
    fs.writeFileSync(jsonPath, JSON.stringify(styles, null, 2), "utf-8");

    // Generate & Save CSS
    const compiledCss = generateCssFromStyles(styles);
    if (!fs.existsSync(path.join(__dirname, "css"))) {
      fs.mkdirSync(path.join(__dirname, "css"), { recursive: true });
    }
    fs.writeFileSync(cssPath, compiledCss, "utf-8");

    console.log(`[Editor] Successfully saved custom card styles and compiled css/custom-cards.css`);
    res.json({ ok: true, message: "Styles saved successfully!" });
  } catch (err) {
    console.error("[Editor] Error saving card styles:", err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Serve static directory
app.use(express.static(__dirname));

app.listen(port, "0.0.0.0", () => {
  console.log(`[Widget] Listening on http://0.0.0.0:${port}`);
  console.log(`[Widget] Visual Editor: http://0.0.0.0:${port}/editor`);
  console.log(`[Widget] Route 1 (Gypsum): http://0.0.0.0:${port}/gypsum`);
  console.log(`[Widget] Route 2 (Clay, Iron Ore, Sand): http://0.0.0.0:${port}/other-three`);
  console.log(`[Widget] Route 3 (Preheating Tower): http://0.0.0.0:${port}/preheating-tower`);
  console.log(`[Widget] Route 4 (Kiln/Cline): http://0.0.0.0:${port}/kiln`);
  console.log(`[Widget] Route 5 (Cooler): http://0.0.0.0:${port}/cooler`);
});
