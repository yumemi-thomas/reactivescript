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
    let want = parse_program(src).unwrap().to_json();
    for (name, text) in [("a byte-order mark", format!("\u{feff}{src}")), ("CRLF", src.replace('\n', "\r\n")), ("a mark and CRLF", format!("\u{feff}{}", src.replace('\n', "\r\n"))), ("lone \\r", src.replace('\n', "\r"))] {
        let p = parse_program(&text).unwrap_or_else(|e| panic!("{name}: {}", e.0));
        assert_eq!(p.to_json(), want, "{name}");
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
