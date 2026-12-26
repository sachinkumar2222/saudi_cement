const router=require('express').Router();
const history=require('../history/history');
router.get('/history/temperature-humidity',(req,res)=>{const {zone='klin',range='1H'}=req.query;if(!Object.hasOwn(history.zones,zone)||!Object.hasOwn(history.ranges,range))return res.status(400).json({error:'Invalid zone or range'});try{res.json(history.sensorHistory(zone,range));}catch(e){console.error('[HISTORY]',e.message);res.status(503).json({error:'History unavailable'});}});
router.get('/history/material-dispensing',(req,res)=>{const {range='1D'}=req.query;const offset=Number(req.query.offset||0);if(!Object.hasOwn(history.ranges,range)||!Number.isSafeInteger(offset)||offset<0)return res.status(400).json({error:'Invalid range or offset'});try{res.json(history.materialHistory(range,Date.now(),offset));}catch(e){console.error('[HISTORY]',e.message);res.status(503).json({error:'History unavailable'});}});
module.exports=router;
