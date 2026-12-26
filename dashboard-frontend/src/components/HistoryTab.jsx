import { useState, useEffect, useCallback } from "react";
import { API_BASE } from "../config.js";

const RANGES = ["1H", "1D", "1W", "1M", "1Y"];
const ZONES = [
  { id: "klin", label: "Klin" },
  { id: "cooler", label: "Cooler" },
  { id: "preheating", label: "Preheater" },
];

const MAT_META = [
  { id: "sand", label: "Sand", color: "#d97706" },
  { id: "clay", label: "Clay", color: "#8b5cf6" },
  { id: "iron_ore", label: "Iron ore", color: "#ec4899" },
  { id: "gypsum", label: "Gypsum", color: "#3b82f6" },
];

function fmtTime(ts, range) {
  const d = new Date(ts);
  if (range === "1H" || range === "1D") {
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function fmtFullTime(ts) {
  return new Date(ts).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function TempHumChart({ buckets, range }) {
  const [zoom, setZoom] = useState(100);
  const [pan, setPan] = useState(100);
  const [hoverIdx, setHoverIdx] = useState(null);

  const total = buckets.length;
  const visibleCount = Math.max(6, Math.round((total * zoom) / 100));
  const maxStart = Math.max(0, total - visibleCount);
  const startIdx = Math.round((maxStart * pan) / 100);
  const slice = buckets.slice(startIdx, startIdx + visibleCount);

  const W = 820;
  const H = 240;
  const padL = 48;
  const padR = 48;
  const padT = 20;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const temps = slice.map((b) => b.temp).filter((v) => v !== null && v !== undefined);
  const hums = slice.map((b) => b.hum).filter((v) => v !== null && v !== undefined);
  const hasData = temps.length > 0 || hums.length > 0;

  const rawTMin = temps.length ? Math.min(...temps) : 20;
  const rawTMax = temps.length ? Math.max(...temps) : 35;
  const tPad = Math.max(0.5, (rawTMax - rawTMin) * 0.15);
  const tMin = Math.floor((rawTMin - tPad) * 10) / 10;
  const tMax = Math.ceil((rawTMax + tPad) * 10) / 10;
  const tSpan = Math.max(1, tMax - tMin);

  const rawHMin = hums.length ? Math.min(...hums) : 20;
  const rawHMax = hums.length ? Math.max(...hums) : 80;
  const hPad = Math.max(2, (rawHMax - rawHMin) * 0.15);
  const hMin = Math.max(0, Math.floor(rawHMin - hPad));
  const hMax = Math.min(100, Math.ceil(rawHMax + hPad));
  const hSpan = Math.max(5, hMax - hMin);

  const xFor = (i) => padL + (slice.length <= 1 ? plotW / 2 : (i / (slice.length - 1)) * plotW);
  const yTemp = (v) => padT + plotH - ((v - tMin) / tSpan) * plotH;
  const yHum = (v) => padT + plotH - ((v - hMin) / hSpan) * plotH;

  const buildSegments = (key, yFn) => {
    const segments = [];
    let current = [];
    slice.forEach((b, i) => {
      if (b[key] !== null && b[key] !== undefined) {
        current.push({ x: xFor(i), y: yFn(b[key]) });
      } else if (current.length) {
        segments.push(current);
        current = [];
      }
    });
    if (current.length) segments.push(current);
    return segments;
  };

  const tempSegments = buildSegments("temp", yTemp);
  const humSegments = buildSegments("hum", yHum);

  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const xTickIdxs = slice.length > 1
    ? [0, Math.floor((slice.length - 1) * 0.25), Math.floor((slice.length - 1) * 0.5), Math.floor((slice.length - 1) * 0.75), slice.length - 1]
    : [0];

  const hovered = hoverIdx !== null && slice[hoverIdx] ? slice[hoverIdx] : null;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-56 overflow-visible select-none"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          if (!slice.length) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * W - padL;
          const ratio = Math.max(0, Math.min(1, relX / plotW));
          setHoverIdx(Math.round(ratio * (slice.length - 1)));
        }}
      >
        <defs>
          <linearGradient id="tempAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#d97706" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#d97706" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {yTicks.map((r, idx) => {
          const y = padT + plotH * (1 - r);
          const tVal = (tMin + tSpan * r).toFixed(1);
          const hVal = (hMin + hSpan * r).toFixed(1);
          return (
            <g key={idx}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="currentColor" className="text-slate-200 dark:text-slate-700" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-amber-600 dark:fill-amber-400 text-[10px] font-semibold">
                {tVal}
              </text>
              <text x={W - padR + 8} y={y + 4} textAnchor="start" className="fill-cyan-600 dark:fill-cyan-400 text-[10px] font-semibold">
                {hVal}
              </text>
            </g>
          );
        })}

        <text x={padL} y={12} className="fill-amber-600 dark:fill-amber-400 text-[10px] font-bold">°C</text>
        <text x={W - padR} y={12} textAnchor="end" className="fill-cyan-600 dark:fill-cyan-400 text-[10px] font-bold">%RH</text>

        {tempSegments.map((seg, i) =>
          seg.length > 1 ? (
            <polygon
              key={`ta-${i}`}
              fill="url(#tempAreaGrad)"
              points={`${seg[0].x},${padT + plotH} ${seg.map((p) => `${p.x},${p.y}`).join(" ")} ${seg[seg.length - 1].x},${padT + plotH}`}
            />
          ) : null
        )}

        {humSegments.map((seg, i) =>
          seg.length > 1 ? (
            <polyline
              key={`h-${i}`}
              fill="none"
              stroke="#0891b2"
              strokeWidth="2.2"
              strokeLinejoin="round"
              points={seg.map((p) => `${p.x},${p.y}`).join(" ")}
            />
          ) : (
            <circle key={`hc-${i}`} cx={seg[0].x} cy={seg[0].y} r="3.5" fill="#0891b2" />
          )
        )}

        {tempSegments.map((seg, i) =>
          seg.length > 1 ? (
            <polyline
              key={`t-${i}`}
              fill="none"
              stroke="#d97706"
              strokeWidth="2.2"
              strokeLinejoin="round"
              points={seg.map((p) => `${p.x},${p.y}`).join(" ")}
            />
          ) : (
            <circle key={`tc-${i}`} cx={seg[0].x} cy={seg[0].y} r="3.5" fill="#d97706" />
          )
        )}

        {hovered && (
          <g>
            <line
              x1={xFor(hoverIdx)}
              y1={padT}
              x2={xFor(hoverIdx)}
              y2={padT + plotH}
              stroke="currentColor"
              className="text-slate-400 dark:text-slate-500"
              strokeDasharray="2 2"
            />
            {hovered.temp !== null && (
              <circle cx={xFor(hoverIdx)} cy={yTemp(hovered.temp)} r="4.5" fill="#d97706" stroke="#fff" strokeWidth="1.5" />
            )}
            {hovered.hum !== null && (
              <circle cx={xFor(hoverIdx)} cy={yHum(hovered.hum)} r="4.5" fill="#0891b2" stroke="#fff" strokeWidth="1.5" />
            )}
          </g>
        )}

        {!hasData && (
          <text x={W / 2} y={H / 2} textAnchor="middle" className="fill-slate-400 text-xs">
            Waiting for sensor samples in this timeframe…
          </text>
        )}

        {xTickIdxs.map((idx, i) =>
          slice[idx] ? (
            <text key={i} x={xFor(idx)} y={H - 6} textAnchor="middle" className="fill-slate-400 dark:fill-slate-500 text-[10px]">
              {fmtTime(slice[idx].ts, range)}
            </text>
          ) : null
        )}
      </svg>

      {hovered && (
        <div className="mt-1 mb-2 inline-flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] shadow-md">
          <span className="text-slate-300 font-medium">{fmtFullTime(hovered.ts)}</span>
          <span className="text-amber-400 font-bold">
            Temp: {hovered.temp !== null ? `${hovered.temp} °C` : "--"}
          </span>
          <span className="text-cyan-400 font-bold">
            Humidity: {hovered.hum !== null ? `${hovered.hum} %RH` : "--"}
          </span>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-4 text-[11px] text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2">
            <span>Zoom</span>
            <input type="range" min="20" max="100" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-24 accent-blue-600" />
          </label>
          <label className="flex items-center gap-2">
            <span>Pan</span>
            <input type="range" min="0" max="100" value={pan} onChange={(e) => setPan(Number(e.target.value))} className="w-24 accent-blue-600" />
          </label>
        </div>
        <span>Bucket averages · gaps = no readings</span>
      </div>
    </div>
  );
}

function DonutChart({ byMaterial }) {
  const entries = MAT_META.map((m) => ({
    ...m,
    val: Number(byMaterial?.[m.id] || 0),
  }));
  const total = entries.reduce((a, b) => a + b.val, 0);
  const R = 48;
  const C = 2 * Math.PI * R;
  let offset = 0;

  return (
    <div className="flex flex-wrap items-center gap-8">
      <div className="relative w-32 h-32 shrink-0">
        <svg viewBox="0 0 128 128" className="w-32 h-32 -rotate-90">
          <circle cx="64" cy="64" r={R} fill="none" stroke="currentColor" strokeWidth="18" className="text-slate-100 dark:text-slate-800" />
          {total > 0 &&
            entries.map((e) => {
              const dash = (e.val / total) * C;
              const el = (
                <circle
                  key={e.id}
                  cx="64"
                  cy="64"
                  r={R}
                  fill="none"
                  stroke={e.color}
                  strokeWidth="18"
                  strokeDasharray={`${dash} ${C - dash}`}
                  strokeDashoffset={-offset}
                />
              );
              offset += dash;
              return el;
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-sm font-extrabold text-slate-800 dark:text-slate-100">{total.toFixed(2)} g</span>
          <span className="text-[10px] text-slate-400">Total</span>
        </div>
      </div>

      <div className="flex-1 min-w-[200px] space-y-2">
        {entries.map((e) => {
          const pct = total > 0 ? ((e.val / total) * 100).toFixed(1) : "0.0";
          return (
            <div key={e.id} className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: e.color }} />
                <span className="font-medium text-slate-700 dark:text-slate-200">{e.label}</span>
              </div>
              <span className="font-semibold text-slate-600 dark:text-slate-300">
                {e.val.toFixed(2)} g · {pct}%
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function StackedDispenseChart({ buckets, range }) {
  const [zoom, setZoom] = useState(100);
  const [pan, setPan] = useState(100);
  const [hoverIdx, setHoverIdx] = useState(null);

  const total = buckets.length;
  const visibleCount = Math.max(6, Math.round((total * zoom) / 100));
  const maxStart = Math.max(0, total - visibleCount);
  const startIdx = Math.round((maxStart * pan) / 100);
  const slice = buckets.slice(startIdx, startIdx + visibleCount);

  const W = 820;
  const H = 200;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const totals = slice.map((b) => MAT_META.reduce((acc, m) => acc + (Number(b[m.id]) || 0), 0));
  const maxVal = Math.max(10, ...totals);
  const barW = Math.max(6, Math.min(18, plotW / Math.max(1, slice.length) - 4));
  const hovered = hoverIdx !== null && slice[hoverIdx] ? slice[hoverIdx] : null;
  const hoveredTotal = hovered ? MAT_META.reduce((acc, m) => acc + (Number(hovered[m.id]) || 0), 0) : 0;

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-48 overflow-visible select-none" onMouseLeave={() => setHoverIdx(null)}>
        {[0, 0.25, 0.5, 0.75, 1].map((r, i) => {
          const y = padT + plotH * (1 - r);
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="currentColor" className="text-slate-200 dark:text-slate-700" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-slate-400 text-[10px]">
                {(maxVal * r).toFixed(1)}
              </text>
            </g>
          );
        })}
        <text x={padL} y={10} className="fill-slate-400 text-[10px]">grams</text>

        {slice.map((b, i) => {
          const x = padL + ((i + 0.5) / Math.max(1, slice.length)) * plotW - barW / 2;
          let yCursor = padT + plotH;
          return (
            <g key={i} onMouseEnter={() => setHoverIdx(i)} className="cursor-pointer">
              <rect x={x - 3} y={padT} width={barW + 6} height={plotH} fill="transparent" />
              {MAT_META.map((m) => {
                const val = Number(b[m.id]) || 0;
                if (val <= 0) return null;
                const h = (val / maxVal) * plotH;
                yCursor -= h;
                return (
                  <rect
                    key={m.id}
                    x={x}
                    y={yCursor}
                    width={barW}
                    height={h}
                    fill={m.color}
                    opacity={hoverIdx === null || hoverIdx === i ? 1 : 0.45}
                    rx="1.5"
                  />
                );
              })}
            </g>
          );
        })}

        {slice.length > 1 &&
          [0, Math.floor(slice.length * 0.25), Math.floor(slice.length * 0.5), Math.floor(slice.length * 0.75), slice.length - 1].map((idx, i) => (
            <text
              key={i}
              x={padL + ((idx + 0.5) / slice.length) * plotW}
              y={H - 6}
              textAnchor="middle"
              className="fill-slate-400 text-[10px]"
            >
              {fmtTime(slice[idx].ts, range)}
            </text>
          ))}
      </svg>

      {hovered && (
        <div className="mt-1 mb-2 inline-flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] shadow-md">
          <span className="text-slate-300 font-medium">{fmtFullTime(hovered.ts)}</span>
          {MAT_META.map((m) => (
            <span key={m.id} style={{ color: m.color }} className="font-bold">
              {m.label}: {Number(hovered[m.id] || 0).toFixed(2)} g
            </span>
          ))}
          <span className="text-white font-bold">Total: {hoveredTotal.toFixed(2)} g</span>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-4 text-[11px] text-slate-400">
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2">
            <span>Zoom</span>
            <input type="range" min="20" max="100" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-24 accent-blue-600" />
          </label>
          <label className="flex items-center gap-2">
            <span>Pan</span>
            <input type="range" min="0" max="100" value={pan} onChange={(e) => setPan(Number(e.target.value))} className="w-24 accent-blue-600" />
          </label>
        </div>
        <span>Completed measured-dose estimates only</span>
      </div>
    </div>
  );
}

export default function HistoryTab() {
  const [section, setSection] = useState("telemetry"); // "telemetry" | "dispensing"
  const [zone, setZone] = useState("klin");
  const [range, setRange] = useState("1H");
  const [dispenseRange, setDispenseRange] = useState("1D");
  const [dispenseSubTab, setDispenseSubTab] = useState("summary"); // "summary" | "details"
  const [page, setPage] = useState(1);

  const [telemetry, setTelemetry] = useState(null);
  const [dispensing, setDispensing] = useState(null);

  const fetchTelemetry = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/history/telemetry?zone=${zone}&range=${range}`);
      if (res.ok) setTelemetry(await res.json());
    } catch {}
  }, [zone, range]);

  const fetchDispensing = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/history/dispensing?range=${dispenseRange}&page=${page}&limit=8`);
      if (res.ok) setDispensing(await res.json());
    } catch {}
  }, [dispenseRange, page]);

  useEffect(() => {
    if (section === "telemetry") {
      fetchTelemetry();
      const t = setInterval(fetchTelemetry, 5000);
      return () => clearInterval(t);
    } else {
      fetchDispensing();
      const t = setInterval(fetchDispensing, 5000);
      return () => clearInterval(t);
    }
  }, [section, fetchTelemetry, fetchDispensing]);

  const zoneTitle = ZONES.find((z) => z.id === zone)?.label || "Klin";

  return (
    <div className="space-y-4">
      {/* Top Banner */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-extrabold text-slate-800 dark:text-slate-100">History &amp; Analytics</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Saudi Cement Plant · Stored locally in SQLite · Times shown in browser time zone
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setSection("telemetry")}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
              section === "telemetry"
                ? "bg-blue-600 text-white shadow-sm"
                : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
            }`}
          >
            Temperature &amp; Humidity
          </button>
          <button
            onClick={() => setSection("dispensing")}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
              section === "dispensing"
                ? "bg-blue-600 text-white shadow-sm"
                : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
            }`}
          >
            Material Dispensing
          </button>
        </div>
      </div>

      {section === "telemetry" && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {ZONES.map((z) => (
                <button
                  key={z.id}
                  onClick={() => setZone(z.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                    zone === z.id
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                  }`}
                >
                  {z.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              {RANGES.map((r) => (
                <button
                  key={r}
                  onClick={() => setRange(r)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all ${
                    range === r
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Live temperature</p>
              <p className="text-xl font-extrabold text-slate-800 dark:text-slate-100 mt-1">
                {telemetry?.liveTemp !== null && telemetry?.liveTemp !== undefined ? `${telemetry.liveTemp} °C` : "--"}
              </p>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Live humidity</p>
              <p className="text-xl font-extrabold text-slate-800 dark:text-slate-100 mt-1">
                {telemetry?.liveHum !== null && telemetry?.liveHum !== undefined ? `${telemetry.liveHum} %RH` : "--"}
              </p>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Average temperature</p>
              <p className="text-xl font-extrabold text-slate-800 dark:text-slate-100 mt-1">
                {telemetry?.avgTemp !== null && telemetry?.avgTemp !== undefined ? `${telemetry.avgTemp} °C` : "--"}
              </p>
              <p className="text-[10px] text-slate-400 mt-1">
                {telemetry?.minTemp !== null && telemetry?.minTemp !== undefined
                  ? `Min ${telemetry.minTemp} · Max ${telemetry.maxTemp}`
                  : "Awaiting samples"}
              </p>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Average humidity</p>
              <p className="text-xl font-extrabold text-slate-800 dark:text-slate-100 mt-1">
                {telemetry?.avgHum !== null && telemetry?.avgHum !== undefined ? `${telemetry.avgHum} %RH` : "--"}
              </p>
              <p className="text-[10px] text-slate-400 mt-1">
                {telemetry?.minHum !== null && telemetry?.minHum !== undefined
                  ? `Min ${telemetry.minHum} · Max ${telemetry.maxHum}`
                  : "Awaiting samples"}
              </p>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  {zoneTitle} — Temperature &amp; Humidity
                </h3>
                <p className="text-[11px] text-slate-400">
                  {range} · °C / %RH · {telemetry?.sampleCount ?? 0} temperature samples
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-600" /> Temperature
                </span>
                <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-600" /> Humidity
                </span>
              </div>
            </div>

            <TempHumChart buckets={telemetry?.buckets || []} range={range} />
          </div>
        </>
      )}

      {section === "dispensing" && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Material dispensing</h3>
            <div className="flex items-center gap-1">
              {RANGES.map((r) => (
                <button
                  key={r}
                  onClick={() => {
                    setDispenseRange(r);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all ${
                    dispenseRange === r
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[120px_1fr] gap-4 items-start">
            <div className="flex md:flex-col gap-1.5">
              {["summary", "details"].map((tab) => (
                <button
                  key={tab}
                  onClick={() => setDispenseSubTab(tab)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold text-left capitalize transition-all border ${
                    dispenseSubTab === tab
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            {dispenseSubTab === "summary" ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
                    <p className="text-[11px] text-slate-400">Last 24 hours</p>
                    <p className="text-lg font-extrabold text-slate-800 dark:text-slate-100 mt-1">
                      {(dispensing?.totals?.h24 ?? 0).toFixed(2)} g
                    </p>
                  </div>
                  <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
                    <p className="text-[11px] text-slate-400">Last 7 days</p>
                    <p className="text-lg font-extrabold text-slate-800 dark:text-slate-100 mt-1">
                      {(dispensing?.totals?.d7 ?? 0).toFixed(2)} g
                    </p>
                  </div>
                  <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
                    <p className="text-[11px] text-slate-400">Last 30 days</p>
                    <p className="text-lg font-extrabold text-slate-800 dark:text-slate-100 mt-1">
                      {(dispensing?.totals?.d30 ?? 0).toFixed(2)} g
                    </p>
                  </div>
                  <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
                    <p className="text-[11px] text-slate-400">Recorded grand total</p>
                    <p className="text-lg font-extrabold text-slate-800 dark:text-slate-100 mt-1">
                      {(dispensing?.totals?.grand ?? 0).toFixed(2)} g
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {MAT_META.map((m) => (
                    <div key={m.id} className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm">
                      <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full" style={{ background: m.color }} />
                        {m.label} · {dispenseRange}
                      </p>
                      <p className="text-lg font-extrabold text-slate-800 dark:text-slate-100 mt-1">
                        {(dispensing?.byMaterial?.[m.id] ?? 0).toFixed(2)} g
                      </p>
                    </div>
                  ))}
                </div>

                <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm">
                  <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100 mb-4">
                    Material share · {dispenseRange}
                  </h4>
                  <DonutChart byMaterial={dispensing?.byMaterial} />
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">Material dispensed over time</h4>
                    <div className="flex items-center gap-3 text-[11px]">
                      {MAT_META.map((m) => (
                        <span key={m.id} className="flex items-center gap-1 text-slate-600 dark:text-slate-300">
                          <span className="w-2 h-2 rounded-full" style={{ background: m.color }} /> {m.label}
                        </span>
                      ))}
                    </div>
                  </div>
                  <StackedDispenseChart buckets={dispensing?.buckets || []} range={dispenseRange} />
                </div>

                <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm overflow-x-auto">
                  <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">Dispensing event history</h4>
                  <p className="text-[11px] text-slate-400 mb-3">
                    Estimated from fresh tray readings; only telemetry-supported completed cycles enter totals.
                  </p>

                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400">
                        <th className="py-2 pr-3 font-medium">Time</th>
                        <th className="py-2 pr-3 font-medium">Material</th>
                        <th className="py-2 pr-3 font-medium">Requested</th>
                        <th className="py-2 pr-3 font-medium">Estimated actual</th>
                        <th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 font-medium">Quality</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(dispensing?.events || []).length === 0 ? (
                        <tr>
                          <td colSpan="6" className="py-6 text-center text-slate-400">
                            No completed dispensing events recorded in this timeframe yet.
                          </td>
                        </tr>
                      ) : (
                        dispensing.events.map((ev) => (
                          <tr key={ev.id} className="border-b border-slate-100 dark:border-slate-800/60 text-slate-700 dark:text-slate-200">
                            <td className="py-2.5 pr-3 whitespace-nowrap">{new Date(ev.ts).toLocaleString()}</td>
                            <td className="py-2.5 pr-3 capitalize">{ev.material.replace("_", " ")}</td>
                            <td className="py-2.5 pr-3">{ev.requested} g</td>
                            <td className="py-2.5 pr-3 font-semibold">{ev.actual} g</td>
                            <td className="py-2.5 pr-3">{ev.status}</td>
                            <td className="py-2.5">{ev.quality}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>

                  <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      {dispensing?.totalEvents
                        ? `${(page - 1) * (dispensing.limit || 8) + 1}–${Math.min(page * (dispensing.limit || 8), dispensing.totalEvents)} of ${dispensing.totalEvents} events`
                        : "0 events"}
                    </span>
                    <div className="flex gap-2">
                      <button
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                      >
                        Previous
                      </button>
                      <button
                        disabled={!dispensing || page >= dispensing.totalPages}
                        onClick={() => setPage((p) => p + 1)}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
