//! The projection as a TypeScript content mapper serves it (spec/11 CP-8g): a checker that takes content mappers (tsrs,
//! TypeScript 7.1) reads a `.rx` file as the TSX the crate projects it to, and places what it reports through the
//! mapper's segments. Two parts: the **store** (`rxc project --store`), every module's projection with its segments,
//! written once, and the **mapper** (`rxc mapper`), the process the checker starts, which answers `transform` from the
//! store. A cross-check of rx-tsc, which stays the checker of record (bench/mapper.mjs).
//!
//! A segment is `[virtualStart, virtualLength, originalStart, originalLength, kind]` in UTF-8 bytes: kind 0 a mapping
//! (CP-8c: the same text on both sides), kind 1 a range (what the projection wrote for a piece of the `.rx`, an atom: a
//! position in it is the whole of its original). Segments may not nest, and the crate's do (a name inside the expression
//! a range covers), so they are flattened: a mapping inside a longer one is left out (the same text, mapped by the outer),
//! and a range keeps only the gaps that no finer segment covers, each gap mapped to the range's whole original. Ranges
//! are taken innermost first.
use crate::project::Projected;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::{BufRead, Write};

pub const KIND_VERBATIM: u32 = 0;
pub const KIND_ATOM: u32 = 1;

/// What flattening left out, for the record: counts, never silent.
#[derive(Default, Debug, Clone, Copy)]
pub struct Flattened {
    pub mappings: usize,
    pub mappings_nested: usize,
    pub mappings_not_text: usize,
    pub ranges: usize,
    pub ranges_empty: usize,
    pub range_pieces: usize,
}

/// A projected module's segments, flattened, sorted by virtual start, none overlapping another.
pub fn segments(p: &Projected, src: &str) -> (Vec<[u32; 5]>, Flattened) {
    let mut f = Flattened { mappings: p.mappings.len(), ranges: p.ranges.len(), ..Default::default() };
    let mut verb: Vec<[u32; 5]> = vec![];
    for m in &p.mappings {
        let (g, s, n) = (m.gen as usize, m.src as usize, m.len as usize);
        if p.code.get(g..g + n) != src.get(s..s + n) {
            f.mappings_not_text += 1;
            continue;
        }
        verb.push([m.gen, m.len, m.src, m.len, KIND_VERBATIM]);
    }
    verb.sort_by(|a, b| a[0].cmp(&b[0]).then(b[1].cmp(&a[1])));
    let mut kept: Vec<[u32; 5]> = vec![];
    for v in verb {
        if let Some(last) = kept.last() {
            if v[0] < last[0] + last[1] {
                f.mappings_nested += 1;
                continue;
            }
        }
        kept.push(v);
    }
    let mut covered: Vec<(u32, u32)> = kept.iter().map(|k| (k[0], k[0] + k[1])).collect();
    let mut atoms: Vec<[u32; 4]> = p.ranges.iter().map(|r| [r.gen, r.glen, r.src, r.len]).collect();
    atoms.sort_by(|a, b| a[1].cmp(&b[1]).then(a[0].cmp(&b[0])));
    for [g, gn, s, n] in atoms {
        if gn == 0 || n == 0 {
            f.ranges_empty += 1;
            continue;
        }
        let end = g + gn;
        let mut inside: Vec<(u32, u32)> = covered.iter().copied().filter(|&(a0, a1)| a0 < end && a1 > g).collect();
        inside.sort();
        let mut at = g;
        let mut pieces = vec![];
        for (a0, a1) in inside {
            if a0 > at {
                pieces.push((at, a0));
            }
            at = at.max(a1);
        }
        if at < end {
            pieces.push((at, end));
        }
        for (p0, p1) in pieces {
            kept.push([p0, p1 - p0, s, n, KIND_ATOM]);
            covered.push((p0, p1));
            f.range_pieces += 1;
        }
    }
    kept.sort_by_key(|k| k[0]);
    debug_assert!(kept.windows(2).all(|w| w[1][0] >= w[0][0] + w[0][1]), "segments overlap");
    (kept, f)
}

/// The store for `files` (each `.rx` loaded as an editor loads it, recovering, and projected as rx-tsc asks of it: the
/// module's own projection within what it imports, `serve::analyze`'s): `{files: {path: {source, text, extension,
/// mappings}}, flattened: {…}}`. A module that does not parse is an empty projection, as rx-tsc reads it.
pub fn store(files: &[String], read: &dyn Fn(&str) -> Option<String>, prelude: Option<&str>) -> Value {
    let mut out = Map::new();
    let mut total = Flattened::default();
    for file in files {
        let Some(source) = read(file) else {
            out.insert(file.clone(), json!({ "error": format!("cannot read {file}") }));
            continue;
        };
        let projected = crate::modules::load_modules_recovering(file, read).ok().and_then(|set| crate::project::project_modules_with(&set, prelude).into_iter().find(|p| &p.rx == file));
        let (text, segs) = match &projected {
            Some(p) => {
                let (s, f) = segments(p, &source);
                for (t, x) in [(&mut total.mappings, f.mappings), (&mut total.mappings_nested, f.mappings_nested), (&mut total.mappings_not_text, f.mappings_not_text), (&mut total.ranges, f.ranges), (&mut total.ranges_empty, f.ranges_empty), (&mut total.range_pieces, f.range_pieces)] {
                    *t += x;
                }
                (p.code.clone(), s)
            }
            None => (String::new(), vec![]),
        };
        // (`generated`: the helper text the projection writes by design, which no segment maps — not the protocol's, read
        // by ref/srcmap)
        let generated: Vec<[u32; 2]> = projected.as_ref().map(|p| p.generated.iter().map(|&(g, n)| [g, n]).collect()).unwrap_or_default();
        out.insert(file.clone(), json!({ "source": source, "text": text, "extension": ".tsx", "mappings": segs, "generated": generated }));
    }
    let t = total;
    json!({ "files": out, "flattened": { "mappings": t.mappings, "mappingsNested": t.mappings_nested, "mappingsNotText": t.mappings_not_text, "ranges": t.ranges, "rangesEmpty": t.ranges_empty, "rangePieces": t.range_pieces } })
}

/// `rxc mapper`: the content mapper a checker starts (`package.json`'s `typescript.contentMapper.exec`), JSON-RPC 2.0
/// over stdio with `Content-Length` headers. `initialize` (UTF-8 positions), `openProject` (its options name the store:
/// `{projections: <store.json>}`), `transform` (`{projectHandle, fileName, content}` → the store's file, refused where its
/// source is not `content`), `closeProject`, `shutdown`; `exit` or the end of input ends it.
pub fn serve(input: &mut dyn BufRead, output: &mut dyn Write) {
    let mut projects: HashMap<String, Value> = HashMap::new();
    let mut stores: HashMap<String, Value> = HashMap::new();
    loop {
        let mut len = None;
        loop {
            let mut line = String::new();
            match input.read_line(&mut line) {
                Ok(0) | Err(_) => return,
                Ok(_) => {}
            }
            let line = line.trim_end();
            if line.is_empty() {
                break;
            }
            if let Some((k, v)) = line.split_once(':') {
                if k.trim().eq_ignore_ascii_case("content-length") {
                    len = v.trim().parse::<usize>().ok();
                }
            }
        }
        let Some(len) = len else { continue };
        let mut body = vec![0u8; len];
        if input.read_exact(&mut body).is_err() {
            return;
        }
        let Ok(msg) = serde_json::from_slice::<Value>(&body) else { continue };
        let method = msg["method"].as_str().unwrap_or_default();
        let params = &msg["params"];
        let key = |v: &Value| match v {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        };
        let answer: Result<Value, String> = match method {
            "initialize" => Ok(json!({ "positionEncoding": "utf-8", "diagnosticSource": "rx-projection" })),
            "openProject" => {
                projects.insert(key(&params["projectHandle"]), params["options"].clone());
                Ok(json!({ "configIdentity": "" }))
            }
            "closeProject" => {
                projects.remove(&key(&params["projectHandle"]));
                Ok(Value::Null)
            }
            "shutdown" => Ok(Value::Null),
            "exit" => return,
            "transform" => transform(&projects, &mut stores, params),
            _ => Err(format!("unknown method {method}")),
        };
        let Some(id) = msg.get("id").filter(|id| !id.is_null()) else { continue };
        let reply = match answer {
            Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
            Err(message) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32603, "message": message } }),
        };
        let text = reply.to_string();
        if write!(output, "Content-Length: {}\r\n\r\n{}", text.len(), text).and_then(|_| output.flush()).is_err() {
            return;
        }
    }
}

fn transform(projects: &HashMap<String, Value>, stores: &mut HashMap<String, Value>, params: &Value) -> Result<Value, String> {
    let file = params["fileName"].as_str().unwrap_or_default();
    let handle = match &params["projectHandle"] {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    let at = projects.get(&handle).and_then(|o| o["projections"].as_str()).ok_or_else(|| format!("{file}: no store (the project's options name none: contentMappers[].options.projections)"))?;
    if !stores.contains_key(at) {
        let text = std::fs::read_to_string(at).map_err(|e| format!("{file}: cannot read the store {at}: {e}"))?;
        stores.insert(at.to_string(), serde_json::from_str(&text).map_err(|e| format!("{file}: the store {at} is not JSON: {e}"))?);
    }
    let p = &stores[at]["files"][file];
    if p.is_null() {
        return Err(format!("{file}: not in the store"));
    }
    if let Some(e) = p["error"].as_str() {
        return Err(format!("{file}: {e}"));
    }
    if p["source"].as_str() != params["content"].as_str() {
        return Err(format!("{file}: the store's source is not the file the checker read"));
    }
    Ok(json!({ "extension": p["extension"], "text": p["text"], "mappings": p["mappings"] }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_range_keeps_only_the_gaps_its_mappings_leave() {
        // `(a + b)` written for `a + b`: the two names mapped, the parentheses and the operator the range's
        let src = "x := a + b";
        let p = Projected {
            path: "m.rx.tsx".into(),
            code: "const x = (a + b);".into(),
            lines: vec![],
            rx: "m.rx".into(),
            mappings: vec![crate::project::Mapping { gen: 11, src: 5, len: 1 }, crate::project::Mapping { gen: 15, src: 9, len: 1 }, crate::project::Mapping { gen: 11, src: 5, len: 1 }],
            of: vec![],
            ranges: vec![crate::project::Range { gen: 10, glen: 7, src: 5, len: 5 }],
            drift: 0,
            generated: vec![],
        };
        let (s, f) = segments(&p, src);
        assert_eq!(s, vec![[10, 1, 5, 5, 1], [11, 1, 5, 1, 0], [12, 3, 5, 5, 1], [15, 1, 9, 1, 0], [16, 1, 5, 5, 1]]);
        assert_eq!((f.mappings_nested, f.range_pieces), (1, 3));
    }

    #[test]
    fn transform_answers_from_the_store_and_refuses_another_source() {
        let dir = std::env::temp_dir().join(format!("rx-mapper-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let at = dir.join("store.json");
        std::fs::write(&at, json!({ "files": { "/p/m.rx": { "source": "a", "text": "a;", "extension": ".tsx", "mappings": [[0, 1, 0, 1, 0]] } } }).to_string()).unwrap();
        let frame = |v: Value| format!("Content-Length: {}\r\n\r\n{}", v.to_string().len(), v);
        let input = [
            frame(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} })),
            frame(json!({ "jsonrpc": "2.0", "id": 2, "method": "openProject", "params": { "projectHandle": 7, "options": { "projections": at.to_str().unwrap() } } })),
            frame(json!({ "jsonrpc": "2.0", "id": 3, "method": "transform", "params": { "projectHandle": 7, "fileName": "/p/m.rx", "content": "a" } })),
            frame(json!({ "jsonrpc": "2.0", "id": 4, "method": "transform", "params": { "projectHandle": 7, "fileName": "/p/m.rx", "content": "b" } })),
        ]
        .concat();
        let mut out = vec![];
        serve(&mut std::io::Cursor::new(input.into_bytes()), &mut out);
        let out = String::from_utf8(out).unwrap();
        let replies: Vec<Value> = out.split("Content-Length: ").filter(|s| !s.is_empty()).map(|s| serde_json::from_str(s.split_once("\r\n\r\n").unwrap().1).unwrap()).collect();
        assert_eq!(replies[0]["result"]["positionEncoding"], "utf-8");
        assert_eq!(replies[2]["result"]["text"], "a;");
        assert_eq!(replies[2]["result"]["mappings"], json!([[0, 1, 0, 1, 0]]));
        assert!(replies[3]["error"]["message"].as_str().unwrap().contains("not the file the checker read"));
        std::fs::remove_dir_all(&dir).ok();
    }
}
