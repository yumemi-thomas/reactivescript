// time of each mode, old and new in turn: perf.mjs <runs> <requests.json> <name=rxc>...
import{spawnSync}from"node:child_process";import{readFileSync}from"node:fs";
const[n,file,...bins]=process.argv.slice(2);const all=JSON.parse(readFileSync(file,"utf8"));const rs=all.requests??all;
for(const mode of["conform","project","lower"]){const input=JSON.stringify(rs.map(r=>({renderer:"@solidjs/web",...r,...(mode==="lower"?{maps:true}:{})})));const t=Object.fromEntries(bins.map(b=>[b,[]]));
for(let i=0;i<=n;i++)for(const b of i%2?bins:[...bins].reverse()){const s=process.hrtime.bigint();const p=spawnSync(b.split("=")[1],[mode],{input,maxBuffer:2**31,stdio:["pipe","pipe","ignore"]});if(p.status)throw b;if(i)t[b].push(Number(process.hrtime.bigint()-s)/1e6);}
console.log(mode.padEnd(8),rs.length,"programs",...bins.map(b=>{const a=t[b].sort((x,y)=>x-y);return `| ${b.split("=")[0]} min ${a[0].toFixed(0)} median ${a[a.length>>1].toFixed(0)} ms`}));}
