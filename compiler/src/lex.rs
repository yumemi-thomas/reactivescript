//! The literals .rx reads as JavaScript does (spec/07 §3b): a number, a BigInt and a regular expression, each from the
//! start of a text, with its length or what JavaScript refuses in it and where. `ref/src/parse.ts` has the same.

use crate::ast::Lit;

/// A line terminator as JavaScript has them: `\n`, `\r`, U+2028, U+2029.
fn js_line_end(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// 07 §3b: the number literal at the start of `s`, as an ES module reads it — decimal (`1_000`, `.5`, `5.`, `2.e1`,
/// `1e-3`), `0x`/`0o`/`0b` with separators, and a BigInt (`1n`, `0xffn`) — with its length in bytes; or what JavaScript
/// refuses in a module, with the offset to refuse it at: a legacy octal (`005`, `09`), a separator not between two
/// digits (`1__0`, `0_1`, `1_`), an exponent or a base prefix without digits, and a name or a digit right after the
/// literal (`10._1`, `3in`, `0b12`). `ref/src/parse.ts` `readNumber`.
pub fn read_number(s: &str) -> Result<(usize, Lit), (usize, String)> {
    let b = s.as_bytes();
    let at = |i: usize| b.get(i).copied().unwrap_or(0);
    let digit = |ch: u8, radix: u32| (ch as char).to_digit(radix).is_some();
    // digits of `radix` from `i`, a `_` only between two of them: (the end, how many digits)
    let digits = |mut i: usize, radix: u32| -> Result<(usize, usize), (usize, String)> {
        let mut n = 0;
        loop {
            let ch = at(i);
            if digit(ch, radix) {
                n += 1;
                i += 1;
            } else if ch == b'_' {
                if n == 0 || !digit(at(i + 1), radix) {
                    return Err((i, "a numeric separator `_` stands between two digits (07 §3b)".into()));
                }
                i += 1;
            } else {
                return Ok((i, n));
            }
        }
    };
    let clean = |t: &str| t.replace('_', "");
    let (end, lit) = if at(0) == b'0' && matches!(at(1) | 0x20, b'x' | b'o' | b'b') {
        let radix = match at(1) | 0x20 {
            b'x' => 16,
            b'o' => 8,
            _ => 2,
        };
        let (end, n) = digits(2, radix)?;
        if n == 0 {
            return Err((2, format!("`{}` is followed by its digits (07 §3b)", &s[..2])));
        }
        let text = clean(&s[2..end]);
        if at(end) == b'n' {
            (end + 1, Lit::BigInt(radix_to_decimal(&text, radix)))
        } else {
            (end, Lit::Num(radix_to_decimal(&text, radix).parse::<f64>().unwrap_or(f64::INFINITY)))
        }
    } else {
        if at(0) == b'0' && (at(1).is_ascii_digit() || at(1) == b'_') {
            return Err((
                0,
                if at(1) == b'_' { "a numeric separator `_` does not follow a leading 0 (07 §3b)".into() } else { "a number does not begin with 0 (JavaScript's legacy octal, refused in a module): write it in decimal, or `0o` before octal digits (07 §3b)".into() },
            ));
        }
        let (mut end, int) = digits(0, 10)?;
        let mut whole = int > 0;
        if at(end) == b'.' {
            let (e, frac) = digits(end + 1, 10)?;
            if int == 0 && frac == 0 {
                return Err((0, "a number has a digit before or after its `.` (07 §3b)".into()));
            }
            end = e;
            whole = false;
        }
        if at(end) | 0x20 == b'e' {
            let sign = usize::from(matches!(at(end + 1), b'+' | b'-'));
            let (e, n) = digits(end + 1 + sign, 10)?;
            if n == 0 {
                return Err((end, "an exponent has digits: `1e3`, `1e-3` (07 §3b)".into()));
            }
            end = e;
            whole = false;
        }
        if whole && at(end) == b'n' {
            (end + 1, Lit::BigInt(radix_to_decimal(&clean(&s[..end]), 10)))
        } else {
            (end, Lit::Num(clean(&s[..end]).parse::<f64>().unwrap_or(f64::NAN)))
        }
    };
    let next = s[end..].chars().next().unwrap_or('\0');
    if next.is_alphanumeric() || next == '_' || next == '$' || next == '\\' {
        return Err((end, format!("`{next}` directly after a number: JavaScript refuses a name or a digit there — a space or a parenthesis between them (07 §3b)")));
    }
    Ok((end, lit))
}
/// The digits of a whole number in `radix` (separators taken out), in decimal: a BigInt's value, and a number's exactly
/// before it is rounded to the nearest f64 (once).
fn radix_to_decimal(digits: &str, radix: u32) -> String {
    // little-endian limbs of 10^9
    let mut limbs: Vec<u64> = vec![0];
    for ch in digits.chars() {
        let mut carry = ch.to_digit(radix).unwrap_or(0) as u64;
        for l in limbs.iter_mut() {
            let v = *l * radix as u64 + carry;
            *l = v % 1_000_000_000;
            carry = v / 1_000_000_000;
        }
        while carry > 0 {
            limbs.push(carry % 1_000_000_000);
            carry /= 1_000_000_000;
        }
    }
    let mut out = limbs.last().unwrap().to_string();
    for l in limbs.iter().rev().skip(1) {
        out.push_str(&format!("{l:09}"));
    }
    out
}
/// 07 §3b: the regular expression literal at the start of `s` (a `/`), as JavaScript reads one — up to the `/` that is
/// not escaped and not in a class, on one line, then its flags — and checked as JavaScript checks it before it runs (a
/// pattern or flags it refuses are refused, at the `/`), with its length in bytes. `ref/src/parse.ts` `readRegex`.
pub fn read_regex(s: &str) -> Result<(usize, Lit), (usize, String)> {
    let mut class = false;
    let mut it = s.char_indices().skip(1).peekable();
    let end = loop {
        let Some((i, ch)) = it.next() else { return Err((0, "a regular expression ends with `/` on its line (07 §3b)".into())) };
        if js_line_end(ch) {
            return Err((0, "a regular expression ends with `/` on its line (07 §3b)".into()));
        }
        if ch == '\\' {
            if it.peek().is_some_and(|(_, n)| !js_line_end(*n)) {
                it.next();
            }
        } else if ch == '[' {
            class = true;
        } else if ch == ']' {
            class = false;
        } else if ch == '/' && !class {
            break i;
        }
    };
    let pattern = &s[1..end];
    let flen = s[end + 1..].bytes().take_while(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'$').count();
    let flags = &s[end + 1..end + 1 + flen];
    let alloc = oxc_allocator::Allocator::default();
    if oxc_regular_expression::LiteralParser::new(&alloc, pattern, Some(flags), oxc_regular_expression::Options::default()).parse().is_err() {
        return Err((0, "JavaScript refuses this regular expression: its pattern or its flags (07 §3b)".into()));
    }
    Ok((end + 1 + flen, Lit::Regex(pattern.to_string(), flags.to_string())))
}
