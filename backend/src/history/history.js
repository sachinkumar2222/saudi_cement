// Read-only observer of local MQTT traffic. Never sends equipment commands.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const materials = ['sand','clay','iron_ore','gypsum'];
const zones = {klin:'klin_dht',cooler:'cooler_dht',preheater:'preheating_tower_dht'};
const ranges = {'1H':[3600000,60000],'1D':[86400000,900000],'1W':[604800000,3600000],'1M':[2592000000,86400000],'1Y':[31536000000,604800000]};
let db, lastError=null;
const samples = new Map(), requested = new Map(), active = new Map();
function open(){
 if(db)return db;
 const file=process.env.HISTORY_DB || path.join(__dirname,'../../data/history.sqlite');
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const d=new DatabaseSync(file); d.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS sensor (zone TEXT, metric TEXT, minute INTEGER, n INTEGER, total REAL, lo REAL, hi REAL, PRIMARY KEY(zone,metric,minute));
 CREATE TABLE IF NOT EXISTS dispense (id INTEGER PRIMARY KEY, material TEXT NOT NULL, started INTEGER NOT NULL, ended INTEGER, requested REAL, baseline REAL, actual REAL, status TEXT NOT NULL, quality TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS dispense_ended ON dispense(ended);
 UPDATE dispense SET ended=CAST(strftime('%s','now') AS INTEGER)*1000,status='interrupted',quality='unverified' WHERE ended IS NULL;`); db=d; return d;
}
function safe(fn){try{fn();}catch(e){lastError=e.message;console.error('[HISTORY]',e.message);}}
const validWeight=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=5000;
function command(id,target,now=Date.now()){safe(()=>{requested.set(id,{target,at:now});});}
function finish(id,status,actual=null,now=Date.now()){
 const s=active.get(id); if(!s)return;
 open().prepare('UPDATE dispense SET ended=?,actual=?,status=?,quality=? WHERE id=?').run(now,actual,status,actual===null?'unverified':'estimated',s.row);
 active.delete(id);
}
function expire(now){for(const [id,s] of active){if(now-s.started>45000 || (s.terminal && now-s.terminal.at>5000))finish(id,s.terminal?.status||'interrupted',null,now);}}
function disconnect(){safe(()=>{for(const id of active.keys())finish(id,'interrupted');samples.clear();requested.clear();});}
function observe(topic,p,now=Date.now()){safe(()=>{
 expire(now);
 if(topic==='plant/cement-saudi/esp2/values'){
  const values=p.type==='sensors'?p.values:{[p.sensor||p.item_id]:p.value};
  if(!values)return;
  for(const [zone,prefix] of Object.entries(zones))for(const [metric,suffix,min,max] of [['temperature','temp',-40,80],['humidity','humidity',0,100]]){
   const v=values[`${prefix}_${suffix}`]; if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)continue;
   open().prepare(`INSERT INTO sensor VALUES(?,?,?,1,?,?,?) ON CONFLICT(zone,metric,minute) DO UPDATE SET n=n+1,total=total+excluded.total,lo=min(lo,excluded.lo),hi=max(hi,excluded.hi)`).run(zone,metric,Math.floor(now/60000)*60000,v,v,v);
  }
 }
 if(topic==='plant/cement-saudi/esp1/connection' && p.value==='offline'){disconnect();return;}
 if(topic==='plant/cement-saudi/esp1/values' && p.type==='materials' && p.values){
  for(const id of materials){const v=p.values[id];if(!validWeight(v)){samples.delete(id);continue;} samples.set(id,{v,at:now});
   const s=active.get(id);if(s?.terminal){const delta=v-s.baseline; const plausible=s.baseline!==null&&delta>=0&&delta<=5000 && (s.terminal.status!=='done'||v>=s.absoluteTarget-0.1);
    finish(id,s.terminal.status,plausible?Math.round(delta*100)/100:null,now);}
  }
 }
 if(topic!=='plant/cement-saudi/esp1/status')return;
 if(p.value==='offline'){disconnect();return;}
 const id=p.material;if(!materials.includes(id))return;
 if(p.status==='dispensing'){
  if(active.has(id))return;
  const req=requested.get(id), sample=samples.get(id); requested.delete(id);
  const matched=req&&now-req.at<=5000&&validWeight(p.target)&&sample&&now-sample.at<=2000&&Math.abs((p.target-req.target)-sample.v)<=Math.max(1,req.target*0.1);
  const baseline=matched&&validWeight(p.target-req.target)?p.target-req.target:null;
  const result=open().prepare('INSERT INTO dispense(material,started,requested,baseline,status,quality) VALUES(?,?,?,?,?,?)').run(id,now,matched?req.target:null,baseline,'dispensing','unverified');
  active.set(id,{row:result.lastInsertRowid,started:now,baseline,absoluteTarget:p.target});
 }else if(['done','stopped','timeout','sensor_unavailable','network_lost','ota_stop'].includes(p.status)){
  const s=active.get(id);if(!s||s.terminal)return;
  if(s.baseline===null||['sensor_unavailable','network_lost','ota_stop'].includes(p.status)){finish(id,p.status,null,now);return;}
  s.terminal={status:p.status,at:now};
 }
});}
function bounds(range,now){if(!ranges[range])throw new Error('Invalid range');const [duration,step]=ranges[range];return {from:now-duration,to:now,step};}
function sensorHistory(zone,range,now=Date.now()){
 if(!zones[zone])throw new Error('Invalid zone');const {from,to,step}=bounds(range,now);const start=Math.floor(from/step)*step;
 const rows=open().prepare('SELECT metric,CAST(minute/? AS INTEGER)*? AS bucket,sum(total)/sum(n) AS avg,min(lo) AS min,max(hi) AS max,sum(n) AS count FROM sensor WHERE zone=? AND minute>=? AND minute<=? GROUP BY metric,bucket').all(step,step,zone,Math.ceil(from/60000)*60000,to);
 const points=[];const lookup=new Map(rows.map(r=>[`${r.metric}:${r.bucket}`,r]));
 for(let ts=start;ts<=to;ts+=step){points.push({ts,temperature:lookup.get(`temperature:${ts}`)?.avg??null,humidity:lookup.get(`humidity:${ts}`)?.avg??null});}
 const stats={};for(const metric of ['temperature','humidity']){const r=rows.filter(x=>x.metric===metric);const count=r.reduce((a,x)=>a+x.count,0);stats[metric]={count,avg:count?r.reduce((a,x)=>a+x.avg*x.count,0)/count:null,min:count?Math.min(...r.map(x=>x.min)):null,max:count?Math.max(...r.map(x=>x.max)):null};}
 return {from,to,step,zone,points,stats};
}
function totals(from,to){const out=Object.fromEntries(materials.map(x=>[x,0]));for(const r of open().prepare("SELECT material,sum(actual) AS total FROM dispense WHERE status='done' AND actual IS NOT NULL AND ended>=? AND ended<=? GROUP BY material").all(from,to))out[r.material]=r.total;return out;}
function materialHistory(range,now=Date.now(),offset=0){expire(now);const {from,to,step}=bounds(range,now);const start=Math.floor(from/step)*step;
 const rows=open().prepare("SELECT material,CAST(ended/? AS INTEGER)*? AS bucket,sum(actual) AS grams FROM dispense WHERE status='done' AND actual IS NOT NULL AND ended>=? AND ended<=? GROUP BY material,bucket").all(step,step,from,to);
 const map=new Map(rows.map(r=>[`${r.bucket}:${r.material}`,r.grams]));const points=[];for(let ts=start;ts<=to;ts+=step)points.push({ts,...Object.fromEntries(materials.map(m=>[m,map.get(`${ts}:${m}`)||0]))});
 const events=open().prepare('SELECT * FROM dispense WHERE COALESCE(ended,started)>=? AND COALESCE(ended,started)<=? ORDER BY id DESC LIMIT 50 OFFSET ?').all(from,to,offset);
 const count=open().prepare('SELECT count(*) AS n FROM dispense WHERE COALESCE(ended,started)>=? AND COALESCE(ended,started)<=?').get(from,to).n;
 const sum=o=>Object.values(o).reduce((a,b)=>a+b,0);
 return {from,to,step,points,totals:totals(from,to),summary:{day:sum(totals(now-86400000,now)),week:sum(totals(now-604800000,now)),month:sum(totals(now-2592000000,now)),lifetime:sum(totals(0,now))},events,count,offset,warning:lastError};
}
module.exports={observe,command,disconnect,sensorHistory,materialHistory,ranges,zones};
