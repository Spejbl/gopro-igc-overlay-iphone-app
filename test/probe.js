const fs=require('fs');const G=require('../js/gopro.js'),S=require('../js/sync.js');
(async()=>{for(const f of process.argv.slice(2)){const b=new Blob([fs.readFileSync(f)]);const r=await G.readTelemetry(b);const g=r.gps.find(x=>x.fix>=2);
console.log(f.split('/').pop(),r.camera,'created',r.created&&new Date(r.created).toISOString(),'gps',r.gps.length,'fixed',r.gps.filter(x=>x.fix>=2).length,g&&[g.lat.toFixed(5),g.lon.toFixed(5),g.alt,g.speed,g.dop].join(' '),'start',(s=>s&&new Date(s).toISOString())(S.fromGps(r.gps)))}})()
