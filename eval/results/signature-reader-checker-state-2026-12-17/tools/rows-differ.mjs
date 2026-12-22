import {readdirSync,readFileSync} from "node:fs"; import {execFileSync} from "node:child_process";
const dir="/Users/thomas/dev/rx-refactor.noindex/corpus/"; const m=new Map();
for (const f of readdirSync(dir)) for (const r of JSON.parse(readFileSync(dir+f,"utf8"))) for (const [p,t] of Object.entries(r.files)) if (p.endsWith(".d.rx")) m.set(t,[p,r.id]);
const all=[...m]; const input=all.map(([text,[file]],i)=>JSON.stringify({id:i,method:"rows",params:{file,text}})).join("\n");
const run=b=>execFileSync(b,["serve"],{input,maxBuffer:1<<30}).toString().trim().split("\n").map(l=>JSON.parse(l).result);
const [a,b]=[run("bin/base"),run("bin/final")];
all.forEach(([t,[p,id]],i)=>{ if (!!a[i].signature!==!!b[i].signature) console.log("=== "+id+" "+p+"\n"+t.slice(0,600)); });
