import { readFileSync } from "node:fs"
const { inputs } = await import(process.argv[2] + "/scripts/verify.mjs")
const now = inputs(process.argv[2]), saved = JSON.parse(readFileSync(process.argv[2] + "/compiler/target/verify/inputs.json"))
const keys = new Set([...Object.keys(now), ...Object.keys(saved)])
const diff = [...keys].filter(k => now[k] !== saved[k])
console.log(JSON.stringify({ current: Object.keys(now).length, saved: Object.keys(saved).length, differing: diff.length, sample: diff.slice(0, 12) }))
