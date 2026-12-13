// 11 CP-8h: positions — where lines end, what a column counts, and a program saved with a byte-order mark, CRLF or lone
// `\r` line ends read as the program saved with `\n`.
use reactivescript::ast::*;
use reactivescript::parse::{line_ends, parse_declarations, parse_program};
use reactivescript::spans::{check_spans, Lines};

/// 11 CP-8h: lines end at `\n`, `\r\n` and a lone `\r`; a column is UTF-16 units, past a leading byte-order mark and
/// short of a line's end; and a program saved with a mark, CRLF or lone `\r` is the program saved with `\n`.
#[test]
fn line_ends_and_a_byte_order_mark() {
    let t = "a\r\nb\rc\nd\u{2028}e";
    let l = Lines::new(t);
    assert_eq!([0, 1, 2, 3, 4, 5, 6, 7, 8].map(|i| l.line(i)), [1, 1, 1, 2, 2, 3, 3, 4, 4]);
    assert_eq!(l.line(t.len()), 4, "U+2028 is no line end to LSP");
    assert_eq!(Span::new(5, 5).line(t), 3);
    assert_eq!(l.line_col(1), (1, 1));
    assert_eq!(l.line_col(2), (1, 1), "the \\n of \\r\\n is not a column past the \\r");
    assert_eq!(l.rest(2), (2, 2));
    let bom = "\u{feff}ab\ncd";
    let l = Lines::new(bom);
    assert_eq!([0, 3, 4, 6].map(|i| l.line_col(i)), [(1, 0), (1, 0), (1, 1), (2, 0)]);

    let src = "// a module\nsource count := 0\ndoubled = count * 2\naction inc() {\n  count := count + 1\n}\nexport default component App() {\n  <p onClick={inc}>{doubled}</p>\n}\n";
    let want = reactivescript::json::program(&parse_program(src).unwrap());
    for (name, text) in [("a byte-order mark", format!("\u{feff}{src}")), ("CRLF", src.replace('\n', "\r\n")), ("a mark and CRLF", format!("\u{feff}{}", src.replace('\n', "\r\n"))), ("lone \\r", src.replace('\n', "\r"))] {
        let p = parse_program(&text).unwrap_or_else(|e| panic!("{name}: {}", e.0));
        assert_eq!(reactivescript::json::program(&p), want, "{name}");
        assert_eq!(check_spans(&line_ends(&text), &p), Vec::<String>::new(), "{name}");
        let Decl::Source { span, .. } = &p.decls[0] else { panic!() };
        assert_eq!(span.text(&text).trim_end(), "source count := 0", "{name}: a span is an offset into the text as given"); // (in CRLF it ends past the `\r`, as it always did)
    }
    // a line comment ends at a lone `\r`: the module after it is read, and so are a declaration file's rows
    assert_eq!(parse_program(&src.replace('\n', "\r")).unwrap().decls.len(), 4);
    let rows = "// declared by hand\rexport pure fn twice(n: number): number\rexport pure fn thrice(n: number): number\r";
    assert_eq!(parse_declarations(rows).unwrap().len(), 2);
    assert_eq!(parse_declarations(&format!("\u{feff}{}", rows.replace('\r', "\r\n"))).unwrap().len(), 2);
    // U+2028 ends a line comment, as JavaScript's line ends do (and is no line to a position)
    assert!(parse_program("source a := 1 // a\u{2028} b\n").is_err());
}

/// CP-8a, CP-8c: a name is mapped from the leaf the parser read it as — a write's target named `guess` is the name after
/// the word `guess`, not the word (it was, found by its text, 2026-11-28 to 2026-11-29)
#[test]
fn a_target_maps_to_its_name_and_not_to_the_word_before_it() {
    let src = "export default component App() {\n  source n := 0\n  source guess = n\n  action save() {\n    guess guess := value => value + 1\n  }\n  <p onClick={save}>{guess}</p>\n}\n";
    let set = reactivescript::modules::load_modules("main.rx", &|p: &str| (p == "main.rx").then(|| src.to_string())).expect("loads");
    let main = reactivescript::project::project_modules(&set).into_iter().find(|p| p.rx == "main.rx").unwrap();
    let target = src.find("guess guess").unwrap() + "guess ".len();
    assert!(main.mappings.iter().any(|m| m.src as usize == target && m.len == 5), "the target is mapped");
    assert!(!main.mappings.iter().any(|m| m.src as usize == target - 6), "the word is not");
    assert!(reactivescript::project::names_misplaced(&main, &set.programs["main.rx"], src).misplaced.is_empty());
}

/// CP-1c (2026-11-29, rsvelte P4): the lowered module's map places what is written where it is written — each statement
/// of a body on its own line (an action's second write is not on the action's line, srcmap F2), a later line of a
/// multi-line record on its line (F1), at the column the name starts (F0), and an import on the import's line (F3).
#[test]
fn a_lowered_module_maps_each_statement_and_name_to_its_line_and_column() {
    use reactivescript::emit::{compile_linked, lower_view, Target};
    let src = "import { fmt } from \"./fmt.js\"\nsource n := 0\nsource log: string[] := []\naction add() {\n  n := v => v + 1\n  log := xs => [...xs, fmt(n)]\n}\nexport default component App() {\n  total = {\n    count: n,\n    size: log.length,\n  }\n  <button onClick={() => { add() }}>{total.count}</button>\n}\n";
    let decl = "export pure fn fmt(n: number): string\n";
    let read = |p: &str| match p {
        "main.rx" => Some(src.to_string()),
        "fmt.d.rx" => Some(decl.to_string()),
        _ => None,
    };
    let set = reactivescript::modules::load_modules("main.rx", &read).expect("loads");
    let out = compile_linked(&set, &[], true).expect("compiles");
    let (name, module) = out.files.iter().find(|(n, _)| out.paths[*n] == "main.rx").unwrap();
    let l = lower_view(module, name, Target::Dom, true, "@solidjs/web", Some(("main.rx", src)), &out.lines[name]).expect("lowers");
    let json = l.map.clone().expect("a map");
    let map = oxc_sourcemap::SourceMap::from_json_string(&json).expect("a map's JSON");
    let code: Vec<&str> = l.code.lines().collect();
    // the .rx (line, column), 1-based line, 0-based column, of what is mapped at or before `needle` on the output line holding it
    let at = |needle: &str| -> (u32, u32) {
        let (gl, line) = code.iter().enumerate().find(|(_, x)| x.contains(needle)).unwrap_or_else(|| panic!("{needle} in\n{}", l.code));
        let gc = line.find(needle).unwrap() as u32;
        let t = map.get_tokens().filter(|t| t.get_dst_line() == gl as u32 && t.get_dst_col() <= gc).last().unwrap_or_else(|| panic!("no mapping before {needle}"));
        (t.get_src_line() + 1, t.get_src_col())
    };
    // where `needle` is written in the .rx: (1-based line, 0-based column)
    let rx = |needle: &str| -> (u32, u32) {
        let i = src.find(needle).unwrap();
        let line = src[..i].matches('\n').count() as u32 + 1;
        (line, (i - src[..i].rfind('\n').map_or(0, |j| j + 1)) as u32)
    };
    assert_eq!(at("w$n.set("), rx("n := v"), "the action's first write");
    assert_eq!(at("w$log.set("), rx("log := xs"), "its second write, on its own line");
    assert_eq!(at("rt$lent(v$fmt"), rx("fmt(n)"), "a call in it, at its column"); // MO-10i: a source given to JS is lent (the call is the runtime's)
    assert_eq!(at("v$n(),"), rx("n,\n"), "a record's later line, at the name");
    assert_eq!(at("v$log().length"), rx("log.length"), "the next line, at the name");
    assert_eq!(at("v$v + 1"), rx("v + 1"), "an operand");
    assert_eq!(at("const v$fmt = rt$word(__app, w$fmt").0, 1, "the import's binding, on the import's line (MO-15a: its row says `pure`, so it is bound through `rt$word`)");
}

/// spec/99 *Where a diagnostic is*: every code the scenarios give, on one program each (`ref/anchors/cases.json`, which
/// `ref/anchors/run.ts` holds ref/ to), is placed where the file says — its line, and its anchor: the column it starts at,
/// where it ends, and the text it covers (every code has one since 2026-11-29's run findings, signatures and R-8).
#[test]
fn every_code_is_placed_on_its_anchor() {
    use reactivescript::check::check_modules_hosts;
    use reactivescript::modules::{hosts_as_keys, join_path, load_conformance, load_modules};
    let cases: serde_json::Value = serde_json::from_str(include_str!("../../ref/anchors/cases.json")).unwrap();
    let cases = cases.as_array().unwrap();
    let mut bad = vec![];
    for c in cases {
        let (code, entry, file) = (c["code"].as_str().unwrap(), c["entry"].as_str().unwrap(), c["file"].as_str().unwrap());
        let files: std::collections::HashMap<String, String> = c["files"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
        let read = |p: &str| files.get(p).cloned();
        let set = if c["conformance"].as_bool() == Some(true) { load_conformance(entry, &read) } else { load_modules(entry, &read) }.unwrap_or_else(|e| panic!("{code}: {}", e.0));
        let hosts: Vec<String> = c["hosts"].as_array().map(|a| a.iter().map(|h| join_path(entry, h.as_str().unwrap())).collect()).unwrap_or_default();
        let checked = check_modules_hosts(&set, c["spa"].as_bool().unwrap_or(false), c["whole"].as_bool().unwrap_or(false), &hosts_as_keys(&set, &hosts));
        let ds = if c["advice"].as_bool() == Some(true) { &checked.advice } else { &checked.diags };
        let Some(d) = ds.iter().find(|d| d.code == code && d.file.as_deref().unwrap_or(entry) == file) else {
            bad.push(format!("{code}: no such diagnostic in {file}"));
            continue;
        };
        let src = &files[file];
        let have = (d.line, d.at.map(|a| (a.col as i64, a.end_line, a.end_col as i64)), d.at.map(|a| a.span.text(src).replace("\r\n", "\n").replace('\r', "\n")));
        let want = (c["line"].as_i64().unwrap(), c["col"].as_i64().map(|col| (col, c["end"][0].as_i64().unwrap(), c["end"][1].as_i64().unwrap())), c["text"].as_str().map(String::from));
        if have != want {
            bad.push(format!("{code} ({}): want {want:?}, have {have:?}", c["from"]));
        }
    }
    assert!(bad.is_empty(), "{} of {} codes placed elsewhere than ref/anchors/cases.json says:\n{}", bad.len(), cases.len(), bad.join("\n"));
    assert!(cases.len() >= 86 && cases.iter().all(|c| !c["col"].is_null()), "the file holds every code, each on an anchor");
}

/// rsvelte P4's other half: "no position" is no position — `Span::NONE` is not an empty span at offset 0, which is a place
/// (the start of a module), and a node that has none gives a diagnostic no anchor; and a column the checker prints
/// (`LineIndex::line_col`, 1-based) is the column the editor's ranges count (`spans::Lines::line_col`, 0-based), on every
/// offset of a text with characters of two, three and four bytes, a byte-order mark, CRLF and a lone `\r`.
#[test]
fn no_position_is_not_offset_zero_and_a_column_is_the_editors() {
    assert_ne!(Span::NONE, Span::new(0, 0));
    assert!(Span::NONE.is_none() && !Span::new(0, 0).is_none() && Span::default().is_none());
    let t = "\u{feff}é 漢\r\n😀 a\rb\nc";
    let (ix, ed) = (LineIndex::new(t), Lines::new(t));
    assert_eq!(At::of(&ix, Span::NONE), None, "no place, no anchor");
    assert_eq!(At::of(&ix, Span::new(0, 0)).map(|a| a.col), Some(1), "offset 0 is a place: line 1, column 1 (the mark is no column)");
    for i in (0..=t.len()).filter(|&i| t.is_char_boundary(i)) {
        let (l, c) = ix.line_col(i as u32);
        assert_eq!((l, c as usize - 1), ed.line_col(i), "offset {i}");
    }
    assert_eq!(ix.line_col(t.find('a').unwrap() as u32), (2, 4), "😀 is two UTF-16 units");
}

/// CP-8c: a projection printed by the crate's printer (tsx.rs) keeps every promise of its mappings over a program that
/// writes most kinds of node — each the same text on both sides, each name the occurrence the tree says, every range and
/// helper extent a node oxc's parser reads in the print (or the parentheses around one) — and a range covers what the
/// printer puts around an expression, its parentheses included, from where the error would be.
#[test]
fn a_projection_maps_each_piece_it_copies_and_ranges_what_it_wraps() {
    let src = "type Row = { id: number; title: string }\nerror Gone(id: number) => `gone ${id}`\nfn total(rs: Row[], by: number): number => rs.length * by + 1\nexport default component App() {\n  source rows: Row[] := []\n  source picked: number | null := null\n  count = total(rows, 2)\n  label = picked == null ? \"none\" : `#${picked}`\n  action add(t: string) {\n    try { rows := [...rows, { id: count, title: t }] } catch (e: Gone) { picked := e.id }\n  }\n  <ul>{for r in rows { <li onClick={() => { picked := r.id }}>{r.title}</li> }}</ul>\n  <p>{label} {(count + 1) * 2}</p>\n  <button onClick={() => add(\"x\")}>add</button>\n}\n";
    let set = reactivescript::modules::load_modules("main.rx", &|p: &str| (p == "main.rx").then(|| src.to_string())).expect("loads");
    let main = reactivescript::project::project_modules(&set).into_iter().find(|p| p.rx == "main.rx").unwrap();
    assert_eq!(off_node(&main), Vec::<String>::new(), "{}", main.code);
    assert!(main.ranges.len() >= 40 && !main.generated.is_empty(), "{} ranges", main.ranges.len());
    assert_eq!(reactivescript::project::unverified(&main, src), vec![], "{}", main.code);
    assert!(reactivescript::project::names_misplaced(&main, &set.programs["main.rx"], src).misplaced.is_empty());
    assert!(main.mappings.len() >= 40, "{} mappings", main.mappings.len());
    // a member's mapping holds its dot, so a position just after it is mapped
    let dot = main.code.find(".title").unwrap() as u32;
    assert!(main.mappings.iter().any(|m| m.gen == dot && m.len == 6), "{}", main.code);
    // the caught error's class is the import's text
    let cls = main.code.find("as Gone").unwrap() as u32 + 3;
    assert!(main.mappings.iter().any(|m| m.gen == cls && &src[m.src as usize..(m.src + m.len) as usize] == "Gone"));
    // `(count + 1) * 2`: the printer's parentheses are in a range onto `count + 1`, from the parenthesis
    let open = main.code.find("(count + 1)").unwrap() as u32;
    let inner = src.find("count + 1").unwrap() as u32;
    assert!(main.ranges.iter().any(|r| r.gen == open && r.glen == 11 && r.src == inner && r.len == 9), "{:?}", main.ranges.iter().filter(|r| r.src == inner).collect::<Vec<_>>());
}

/// The ranges and helper extents of a projection that are no node of oxc's parse of its text.
fn off_node(p: &reactivescript::project::Projected) -> Vec<String> {
    use oxc_ast_visit::Visit;
    struct Nodes(std::collections::HashSet<(u32, u32)>);
    impl<'a> Visit<'a> for Nodes {
        fn enter_node(&mut self, kind: oxc_ast::AstKind<'a>) {
            use oxc_span::GetSpan;
            let s = kind.span();
            self.0.insert((s.start, s.end));
        }
    }
    let alloc = oxc_allocator::Allocator::default();
    let opts = oxc_parser::ParseOptions { preserve_parens: true, ..Default::default() };
    let parsed = oxc_parser::Parser::new(&alloc, &p.code, oxc_span::SourceType::tsx()).with_options(opts).parse();
    assert!(parsed.diagnostics.is_empty() && !parsed.panicked, "{:?}", parsed.diagnostics);
    let mut v = Nodes(Default::default());
    v.visit_program(&parsed.program);
    let extents = p.ranges.iter().map(|r| (r.gen, r.glen)).chain(p.generated.iter().copied());
    extents.filter(|&(g, l)| !v.0.contains(&(g, g + l))).map(|(g, l)| format!("{g}+{l} {:?}", &p.code[g as usize..(g + l) as usize])).collect()
}
