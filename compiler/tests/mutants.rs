// ref/mutants/findings.json: each finding of the mutants suite that was fixed, as a program and what the checker says of
// it — the strict parse and the checker as `rxc check` runs them, and the editor's parse on the same line for a parse
// error (ref/mutants F2, F3: `rxc check` read the editor's parse, `rxc app` the strict one). ref/units.ts reads the same
// file (`the_findings_of_the_mutants`).
use reactivescript::{check, modules, parse};

fn line_of(src: &str, at: usize) -> i64 {
    1 + src[..at.min(src.len())].matches('\n').count() as i64
}

#[test]
fn the_findings_of_the_mutants() {
    let file: serde_json::Value = serde_json::from_str(include_str!("../../ref/mutants/findings.json")).unwrap();
    for case in file["cases"].as_array().unwrap() {
        let (id, src) = (case["id"].as_str().unwrap(), case["src"].as_str().unwrap().to_string());
        let want: Vec<(i64, String)> = case["want"].as_array().unwrap().iter().map(|w| (w[0].as_i64().unwrap(), w[1].as_str().unwrap().to_string())).collect();
        let read = |p: &str| if p == "/main.rx" { Some(src.clone()) } else { None };
        let got: Vec<(i64, String)> = match modules::load_modules("/main.rx", &read) {
            Ok(set) => check::check_modules(&set, false).diags.iter().map(|d| (d.line, d.code.clone())).collect(),
            Err(e) => vec![(e.1.map(|at| line_of(&src, at)).unwrap_or(0), e.3.to_string())],
        };
        assert_eq!(got, want, "{id}: {}", case["what"]);
        let (_, errors) = parse::parse_program_recovering(&src);
        let editor: Vec<i64> = errors.iter().map(|e| e.1.map(|at| line_of(&src, at)).unwrap_or(0)).collect();
        match want.first() {
            Some((line, code)) if code == "PARSE" => assert_eq!(editor.first(), Some(line), "{id}: the editor's parse"),
            _ => assert!(editor.is_empty(), "{id}: the editor's parse noted {errors:?}"),
        }
    }
}
