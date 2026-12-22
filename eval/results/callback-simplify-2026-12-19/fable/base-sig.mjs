const root = process.argv[2]; const { loadModules } = await import(root + "/ref/src/modules.ts"); const { checkModules } = await import(root + "/ref/src/check.ts"); const sg = await import(root + "/ref/src/signature.ts");
const src = 'source cb := () => {}\nexport action setCb(h: () => void) { cb := () => h }\nexport action fire() { cb() }\n';
const r = checkModules(loadModules("main.rx", f => f === "main.rx" ? src : undefined), false);
const s = r.sigs?.get?.("main.rx") ?? r.sigs?.["main.rx"]; const pr = sg.printSignature ?? sg.print; const text = typeof s === "string" ? s : pr(s); console.log(text);
try { (sg.readSignature ?? sg.parseSignature ?? sg.read)(text, "main.rx"); console.log("read back: ok"); } catch (e) { console.log("read back: " + e.message); }
