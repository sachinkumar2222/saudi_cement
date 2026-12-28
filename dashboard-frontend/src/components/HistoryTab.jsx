import { useEffect, useState } from 'react';
import { API_BASE } from '../config.js';

const ranges = ['1H', '1D', '1W', '1M', '1Y'];
const materials = [
  ['sand', 'Sand', '#d97706'],
  ['clay', 'Clay', '#8b5cf6'],
  ['iron_ore', 'Iron ore', '#e05269'],
  ['gypsum', 'Gypsum', '#3b82f6'],
];
const zones = [
  ['klin', 'Klin', 'klin_dht'],
  ['cooler', 'Cooler', 'cooler_dht'],
  ['preheater', 'Preheater', 'preheating_tower_dht'],
];
const panel =
  'rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm transition-colors';
const num = (n, d = 1) =>
  n == null ? '—' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d });
const gram = (n) => `${num(n, 2)} g`;
const time = (ts, range) =>
  new Date(ts).toLocaleString(
    undefined,
    range === '1H' || range === '1D'
      ? { hour: 'numeric', minute: '2-digit', ...(range === '1D' ? { day: 'numeric', month: 'short' } : {}) }
      : { day: 'numeric', month: 'short', ...(range === '1Y' ? { year: '2-digit' } : {}) }
  );

function Buttons({ options, value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const [id, label] = Array.isArray(o) ? o : [o, o];
        return (
          <button
            key={id}
            onClick={() => onChange(id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
              value === id
                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function Stat({ label, value, detail, accent = '' }) {
  return (
    <div className={panel}>
      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{label}</div>
      <div className={`text-xl font-extrabold mt-1 tabular-nums ${accent || 'text-slate-900 dark:text-white'}`}>
        {value}
      </div>
      {detail && <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">{detail}</div>}
    </div>
  );
}

function Plot({ points, range, kind, compact = false }) {
  const [hover, setHover] = useState(null);
  const [zoom, setZoom] = useState(100);
  const [pan, setPan] = useState(100);

  const n = Math.max(2, Math.ceil(points.length * zoom / 100));
  const offset = Math.floor(Math.max(0, points.length - n) * pan / 100);
  const data = points.slice(offset, offset + n);

  const w = 1000;
  const h = compact ? 230 : 275;
  const l = 58;
  const r = 942;
  const t = 24;
  const b = h - 36;
  const x = (i) => l + ((r - l) * (i + 0.5)) / Math.max(1, data.length);
  const temp = kind === 'sensor';

  const extent = (key) => {
    const vs = data.map((p) => p[key]).filter((v) => v != null);
    if (!vs.length) return [0, 1];
    const a = Math.min(...vs);
    const z = Math.max(...vs);
    const pad = Math.max((z - a) * 0.14, 0.5);
    return [a - pad, z + pad];
  };

  const [lo, hi] = temp
    ? extent('temperature')
    : [0, Math.max(1, ...data.map((p) => materials.reduce((s, [id]) => s + p[id], 0)))];
  const [rhlo, rhhi] = temp ? extent('humidity') : [0, 1];

  const y = (v, low = lo, high = hi) => b - ((v - low) / (high - low)) * (b - t);
  const series = [
    ['temperature', '#f59e0b', lo, hi],
    ['humidity', '#0891b2', rhlo, rhhi],
  ];

  const buildSegments = (key, low, high) => {
    const segs = [];
    let cur = [];
    data.forEach((p, i) => {
      if (p[key] == null) {
        if (cur.length) {
          segs.push(cur);
          cur = [];
        }
      } else {
        cur.push({ x: x(i), y: y(p[key], low, high) });
      }
    });
    if (cur.length) segs.push(cur);
    return segs;
  };

  const fitToData = () => {
    const activeIdxs = [];
    points.forEach((p, i) => {
      const hasVal = temp
        ? p.temperature != null || p.humidity != null
        : materials.some(([id]) => (p[id] || 0) > 0);
      if (hasVal) activeIdxs.push(i);
    });
    if (!activeIdxs.length || points.length < 4) return;
    const first = Math.max(0, activeIdxs[0] - 1);
    const last = Math.min(points.length - 1, activeIdxs[activeIdxs.length - 1] + 1);
    const span = Math.max(4, last - first + 1);
    const newZoom = Math.min(100, Math.max(15, Math.ceil((span / points.length) * 100)));
    const newN = Math.max(2, Math.ceil((points.length * newZoom) / 100));
    const maxOff = Math.max(1, points.length - newN);
    const newPan = Math.min(100, Math.max(0, Math.round((first / maxOff) * 100)));
    setZoom(newZoom);
    setPan(newPan);
    setHover(null);
  };

  const idx = hover === null ? null : Math.min(hover, data.length - 1);
  const selected = idx === null ? null : data[idx];

  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-2 text-xs mb-3">
        {(temp
          ? [
              ['temperature', 'Temperature', '#f59e0b'],
              ['humidity', 'Humidity', '#0891b2'],
            ]
          : materials
        ).map(([id, label, color]) => (
          <span
            key={id}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold"
          >
            <span style={{ background: color }} className="w-2.5 h-2.5 rounded-full" />
            {label}
          </span>
        ))}
      </div>

      <div className={`relative rounded-xl bg-slate-50/70 dark:bg-slate-950/50 border border-slate-200/70 dark:border-slate-800 p-2 ${compact ? 'max-w-[740px] mx-auto' : ''}`}>
        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="w-full select-none overflow-visible"
          role="img"
          aria-label={temp ? 'Temperature and humidity history' : 'Stacked material dispensing history'}
          onPointerLeave={() => setHover(null)}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const xx = ((e.clientX - rect.left) / rect.width) * w;
            setHover(Math.max(0, Math.min(data.length - 1, Math.floor(((xx - l) / (r - l)) * data.length))));
          }}
        >
          <defs>
            <linearGradient id="tempFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="humFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0891b2" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#0891b2" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {Array.from({ length: 5 }, (_, i) => {
            const v = lo + ((hi - lo) * i) / 4;
            const yy = y(v);
            return (
              <g key={i}>
                <line x1={l} x2={r} y1={yy} y2={yy} stroke="currentColor" opacity=".12" strokeDasharray="4 4" />
                <text x={l - 10} y={yy + 4} textAnchor="end" fontSize="11.5" fontWeight="600" fill={temp ? '#d97706' : 'currentColor'}>
                  {num(v)}
                </text>
                {temp && (
                  <text x={r + 10} y={yy + 4} fontSize="11.5" fontWeight="600" fill="#0891b2">
                    {num(rhlo + ((rhhi - rhlo) * i) / 4)}
                  </text>
                )}
              </g>
            );
          })}

          <text x={l} y={13} fill={temp ? '#d97706' : 'currentColor'} fontSize="11.5" fontWeight="700">
            {temp ? '°C' : 'grams'}
          </text>
          {temp && (
            <text x={r} y={13} textAnchor="end" fill="#0891b2" fontSize="11.5" fontWeight="700">
              %RH
            </text>
          )}

          {temp
            ? series.map(([key, color, low, high]) => {
                const segs = buildSegments(key, low, high);
                const fillId = key === 'temperature' ? 'url(#tempFill)' : 'url(#humFill)';
                return (
                  <g key={key}>
                    {segs.map((seg, si) =>
                      seg.length > 1 ? (
                        <g key={si}>
                          <polygon
                            fill={fillId}
                            points={`${seg[0].x},${b} ${seg.map((p) => `${p.x},${p.y}`).join(' ')} ${seg[seg.length - 1].x},${b}`}
                          />
                          <polyline
                            fill="none"
                            stroke={color}
                            strokeWidth="2.6"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            points={seg.map((p) => `${p.x},${p.y}`).join(' ')}
                          />
                        </g>
                      ) : (
                        <circle key={si} cx={seg[0].x} cy={seg[0].y} r="4" fill={color} stroke="#fff" strokeWidth="1.5" />
                      )
                    )}
                  </g>
                );
              })
            : data.map((p, i) => {
                let base = 0;
                const bw = Math.min(38, ((r - l) / Math.max(1, data.length)) * 0.68);
                return (
                  <g key={p.ts}>
                    {materials.map(([id, , color]) => {
                      const v = p[id];
                      const yy = y(base + v);
                      const hh = y(base) - yy;
                      base += v;
                      return (
                        <rect
                          key={id}
                          x={x(i) - bw / 2}
                          y={yy}
                          width={bw}
                          height={hh}
                          fill={color}
                          rx="2"
                          opacity={idx === null || idx === i ? 1 : 0.45}
                        />
                      );
                    })}
                  </g>
                );
              })}

          {data.map((p, i) =>
            i % Math.max(1, Math.ceil(data.length / 6)) === 0 ? (
              <text key={p.ts} x={x(i)} y={b + 20} textAnchor="middle" fontSize="11" fill="currentColor" opacity=".6">
                {time(p.ts, range)}
              </text>
            ) : null
          )}

          {selected && (
            <g>
              <line x1={x(idx)} x2={x(idx)} y1={t} y2={b} stroke="currentColor" opacity=".35" strokeDasharray="4 4" />
              {temp && selected.temperature != null && (
                <circle cx={x(idx)} cy={y(selected.temperature, lo, hi)} r="5" fill="#f59e0b" stroke="#fff" strokeWidth="2" />
              )}
              {temp && selected.humidity != null && (
                <circle cx={x(idx)} cy={y(selected.humidity, rhlo, rhhi)} r="5" fill="#0891b2" stroke="#fff" strokeWidth="2" />
              )}
            </g>
          )}
        </svg>

        {selected && (
          <div className="absolute top-3 right-12 pointer-events-none rounded-xl shadow-lg bg-slate-900/95 text-white border border-slate-700 px-3 py-2 text-xs space-y-0.5">
            <div className="font-bold text-slate-300">{new Date(selected.ts).toLocaleString()}</div>
            {(temp
              ? [
                  ['temperature', 'Temperature', '#fbbf24'],
                  ['humidity', 'Humidity', '#22d3ee'],
                ]
              : materials
            ).map(([id, label, color]) => (
              <div key={id} className="flex items-center justify-between gap-4">
                <span style={{ color }}>{label}:</span>
                <span className="font-bold tabular-nums">
                  {num(selected[id], 2)} {id === 'temperature' ? '°C' : id === 'humidity' ? '%RH' : 'g'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
        <label className="flex items-center gap-2">
          <span className="font-semibold">Zoom</span>
          <input
            aria-label="Zoom"
            type="range"
            min="15"
            max="100"
            value={zoom}
            onChange={(e) => {
              setZoom(+e.target.value);
              setHover(null);
            }}
            className="w-24 accent-blue-600"
          />
        </label>
        <label className="flex items-center gap-2">
          <span className="font-semibold">Pan</span>
          <input
            aria-label="Pan"
            type="range"
            min="0"
            max="100"
            value={pan}
            disabled={zoom === 100}
            onChange={(e) => {
              setPan(+e.target.value);
              setHover(null);
            }}
            className="w-24 accent-blue-600 disabled:opacity-40"
          />
        </label>
        <button
          type="button"
          onClick={fitToData}
          className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-semibold transition-colors cursor-pointer"
        >
          Fit Data
        </button>
        {zoom < 100 && (
          <button
            type="button"
            onClick={() => {
              setZoom(100);
              setPan(100);
              setHover(null);
            }}
            className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-semibold transition-colors cursor-pointer"
          >
            Reset
          </button>
        )}
        <span className="ml-auto text-[11px]">
          {temp ? 'Bucket averages · gaps = no readings' : 'Completed measured-dose estimates only'}
        </span>
      </div>
    </>
  );
}

function Donut({ totals }) {
  const sum = materials.reduce((s, [id]) => s + totals[id], 0);
  let angle = 0;
  const stops = materials.map(([id, , color]) => {
    const a = angle;
    angle += sum ? (totals[id] / sum) * 360 : 0;
    return `${color} ${a}deg ${angle}deg`;
  });
  return (
    <div className="flex flex-wrap items-center gap-6">
      <div
        className="w-36 h-36 rounded-full grid place-items-center"
        style={{ background: sum ? `conic-gradient(${stops.join(',')})` : '#cbd5e1' }}
      >
        <div className="w-24 h-24 rounded-full bg-white dark:bg-slate-900 grid place-content-center text-center">
          <b>{gram(sum)}</b>
          <span className="text-xs text-slate-500">Total</span>
        </div>
      </div>
      <div className="flex-1 space-y-2">
        {materials.map(([id, label, color]) => (
          <div className="flex items-center gap-2 text-sm" key={id}>
            <span className="w-3 h-3 rounded-full" style={{ background: color }} />
            {label}
            <span className="ml-auto font-semibold">
              {gram(totals[id])} · {num(sum ? (100 * totals[id]) / sum : 0)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function HistoryTab({ items }) {
  const [section, setSection] = useState('thermal');
  const [materialView, setMaterialView] = useState('summary');
  const [zone, setZone] = useState('klin');
  const [range, setRange] = useState('1H');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let stop = false;
    let controller;
    setData(null);
    setError('');
    const fetchData = async () => {
      controller = new AbortController();
      try {
        const route =
          section === 'thermal'
            ? `temperature-humidity?zone=${zone}&range=${range}`
            : `material-dispensing?range=${range}&offset=${offset}`;
        const res = await fetch(`${API_BASE}/api/history/${route}`, { signal: controller.signal });
        if (!res.ok) throw new Error(`History API: ${res.status}`);
        const result = await res.json();
        if (!stop) {
          setData(result);
          setError('');
        }
      } catch (e) {
        if (!stop && e.name !== 'AbortError') setError(e.message);
      }
    };
    fetchData();
    const timer = setInterval(fetchData, 15000);
    return () => {
      stop = true;
      clearInterval(timer);
      controller?.abort();
    };
  }, [section, zone, range, offset]);

  const prefix = zones.find((z) => z[0] === zone)[2];
  const live = (key) => {
    const i = items[`${prefix}_${key}`];
    return i?.ts && Date.now() - i.ts < 15000 ? i.value : null;
  };
  const changeRange = (r) => {
    if (r !== range) setData(null);
    setRange(r);
    setOffset(0);
  };

  return (
    <div className={section === 'materials' ? 'space-y-2.5 pb-2' : 'space-y-3 pb-5'}>
      <div className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-extrabold text-sm text-slate-900 dark:text-white">History &amp; Analytics</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Saudi Cement Plant · Stored locally · Times shown in browser time zone
            </p>
          </div>
          <Buttons
            options={[
              ['thermal', 'Temperature & Humidity'],
              ['materials', 'Material Dispensing'],
            ]}
            value={section}
            onChange={(s) => {
              if (s === section) return;
              setData(null);
              setSection(s);
              setRange(s === 'thermal' ? '1H' : '1D');
              setOffset(0);
            }}
          />
        </div>
      </div>

      {error && (
        <div role="alert" className="text-sm text-red-600 p-3 border border-red-300 rounded-xl bg-red-50 dark:bg-red-950/30">
          {error} — history may be incomplete.
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {section === 'thermal' ? (
          <Buttons
            options={zones}
            value={zone}
            onChange={(z) => {
              if (z !== zone) setData(null);
              setZone(z);
            }}
          />
        ) : (
          <b className="text-sm text-slate-800 dark:text-slate-100">Material dispensing</b>
        )}
        <Buttons options={ranges} value={range} onChange={changeRange} />
      </div>

      {section === 'thermal' ? (
        !data ? (
          <div className={panel}>{error ? 'Waiting for history API…' : 'Loading history…'}</div>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              <Stat label="Live temperature" value={`${num(live('temp'))} °C`} accent="text-amber-600 dark:text-amber-400" />
              <Stat label="Live humidity" value={`${num(live('humidity'))} %RH`} accent="text-cyan-600 dark:text-cyan-400" />
              <Stat
                label="Average temperature"
                value={`${num(data.stats.temperature.avg)} °C`}
                detail={`Min ${num(data.stats.temperature.min)} · Max ${num(data.stats.temperature.max)}`}
              />
              <Stat
                label="Average humidity"
                value={`${num(data.stats.humidity.avg)} %RH`}
                detail={`Min ${num(data.stats.humidity.min)} · Max ${num(data.stats.humidity.max)}`}
              />
            </div>

            <div className={panel}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    {zones.find((z) => z[0] === zone)[1]} — Temperature &amp; Humidity
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {range} · °C / %RH · {data.stats.temperature.count.toLocaleString()} temperature samples
                  </p>
                </div>
              </div>
              {!data.stats.temperature.count && !data.stats.humidity.count && (
                <p className="text-sm mt-3 text-slate-500">No recorded readings yet. History starts after this upgrade.</p>
              )}
              <Plot key={`${zone}-${range}`} kind="sensor" points={data.points} range={range} />
            </div>
          </>
        )
      ) : (
        <div className="flex flex-col md:flex-row gap-2.5 items-start">
          <nav aria-label="Material analytics views" className="flex md:flex-col gap-1.5 shrink-0 md:w-28">
            {[
              ['summary', 'Summary'],
              ['details', 'Details'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={materialView === id}
                onClick={() => setMaterialView(id)}
                className={`px-3 py-2 rounded-xl text-xs font-bold border text-left cursor-pointer transition-all ${
                  materialView === id
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="min-w-0 w-full flex-1 space-y-2.5">
            {!data ? (
              <div className={panel}>{error ? 'Waiting for history API…' : 'Loading history…'}</div>
            ) : materialView === 'summary' ? (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                  {[
                    ['Last 24 hours', 'day'],
                    ['Last 7 days', 'week'],
                    ['Last 30 days', 'month'],
                    ['Recorded grand total', 'lifetime'],
                  ].map(([label, id]) => (
                    <Stat key={id} label={label} value={gram(data.summary[id])} />
                  ))}
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                  {materials.map(([id, label, color]) => (
                    <div key={id} className={panel}>
                      <div className="text-xs flex items-center gap-2 text-slate-500 dark:text-slate-400">
                        <span style={{ background: color }} className="w-2.5 h-2.5 rounded-full" />
                        {label} · {range}
                      </div>
                      <b className="text-xl text-slate-900 dark:text-white">{gram(data.totals[id])}</b>
                    </div>
                  ))}
                </div>
                <div className={panel}>
                  <h3 className="font-bold text-sm mb-4 text-slate-900 dark:text-white">Material share · {range}</h3>
                  <Donut totals={data.totals} />
                </div>
              </>
            ) : (
              <>
                <div className={`${panel} !p-3.5`}>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">Material dispensed over time</h3>
                  <Plot key={range} kind="material" compact points={data.points} range={range} />
                </div>
                <div className={`${panel} !p-3.5`}>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">Dispensing event history</h3>
                  <p className="text-xs text-slate-500 mb-2">
                    Estimated from fresh tray readings; only telemetry-supported completed cycles enter totals.
                  </p>
                  {data.warning && <p className="text-red-600 text-xs">History writer reported an error.</p>}
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left whitespace-nowrap">
                      <thead className="text-xs text-slate-500 border-b dark:border-slate-700">
                        <tr>
                          {['Time', 'Material', 'Requested', 'Estimated actual', 'Status', 'Quality'].map((v) => (
                            <th key={v} className="py-1.5 pr-3">
                              {v}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {data.events.slice(0, 4).map((e) => (
                          <tr key={e.id} className="border-b dark:border-slate-800">
                            <td className="py-1.5 pr-3">{new Date(e.ended || e.started).toLocaleString()}</td>
                            <td>{materials.find((m) => m[0] === e.material)?.[1]}</td>
                            <td>{e.requested == null ? '—' : gram(e.requested)}</td>
                            <td>{e.actual == null ? '—' : gram(e.actual)}</td>
                            <td>{e.status}</td>
                            <td>{e.quality}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!data.events.length && (
                    <p className="text-sm py-4 text-slate-500">No dispensing events recorded for this period.</p>
                  )}
                  <div className="flex items-center justify-between text-xs mt-2">
                    <span>
                      {data.count ? `${offset + 1}–${Math.min(offset + 4, data.count)} of ${data.count} events` : '0 events'}
                    </span>
                    <div className="flex gap-2">
                      <button
                        disabled={!offset}
                        className="border rounded-lg px-3 py-1 disabled:opacity-40 cursor-pointer"
                        onClick={() => setOffset(Math.max(0, offset - 4))}
                      >
                        Previous
                      </button>
                      <button
                        disabled={offset + 4 >= data.count}
                        className="border rounded-lg px-3 py-1 disabled:opacity-40 cursor-pointer"
                        onClick={() => setOffset(offset + 4)}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
