// Run explicitly in the ref job once its npm packages are installed.
#[test]
#[ignore = "requires npm install in ref/"]
fn installed_declaration_types() {
    let output = std::process::Command::new("node")
        .arg("../ref/installed-types.mjs")
        .output().unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    let types: Vec<(String, String)> = serde_json::from_slice(&output.stdout).unwrap();
    assert!(types.len() > 1000, "only {} distinct annotations", types.len());
    let mut failures = 0;
    for (text, origin) in &types {
        if reactivescript::ty::parse(text).is_none() {
            failures += 1;
            if failures <= 20 { eprintln!("{origin}: {}", text.chars().take(200).collect::<String>()); }
        }
    }
    assert_eq!(failures, 0, "unreadable types out of {} annotations", types.len());
    println!("{} distinct installed annotations parsed", types.len());
}
