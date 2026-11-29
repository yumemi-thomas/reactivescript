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
    let l = lower_view(module, name, Target::Dom, "@solidjs/web", Some(("main.rx", src)), &out.lines[name]).expect("lowers");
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
    assert_eq!(at("v$fmt(__rt.snapshot"), rx("fmt(n)"), "a call in it, at its column");
    assert_eq!(at("v$n(),"), rx("n,\n"), "a record's later line, at the name");
    assert_eq!(at("v$log().length"), rx("log.length"), "the next line, at the name");
    assert_eq!(at("v$v + 1"), rx("v + 1"), "an operand");
    assert_eq!(at("const v$fmt = w$fmt").0, 1, "the import's binding, on the import's line");
}
