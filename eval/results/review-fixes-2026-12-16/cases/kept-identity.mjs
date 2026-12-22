const files = { "api.js": "", "api.d.rx": "export fn send(n: any): Promise<number>\nexport fn load(n: any): Promise<{ id: number; name: string }>\n" };
const app = (body, view = "", decls = "") => `import { send, load } from "./api.js"
type Row = { id: number; name: string }
${decls}
export default component App() {
  source rows: Row[] := [{ id: 1, name: "a" }]
  source bare := [{ id: 1, name: "a" }]
  source sel: Row | null := null
  source many: Row[] := []
  source ids: number[] := []
  source n := 0
  ${body}
  <ul>{for row in rows { <li onClick={() => { go(row) }}>{row.name}${view}</li> }}{for row in bare { <li>{row.name}</li> }}</ul>
}`;
const K = "KEPT_IDENTITY";
export default [
 ["filter != after await", K, app("action go(row: Row) { await send(row.id) catch (e) => 0; rows := rs => rs.filter(r => r != row) }"), files],
 ["untyped param, from a call", K, app("action go(row) { await send(1) catch (e) => 0; rows := rs => rs.filter(r => r != row) }"), files],
 ["untyped param, a field read", K, app("action go(row: any) { await send(row.id) catch (e) => 0; rows := rs => rs.filter(r => r != row) }"), files],
 ["indexOf before the await", K, app("action go(row: Row) { let i = rows.indexOf(row); await send(i) catch (e) => 0; rows := rs => rs.toSpliced(i, 1); n := row.id }"), files],
 ["includes", K, app("action go(row: Row) { await send(1) catch (e) => 0; if (rows.includes(row)) { n := 1 } }"), files],
 ["lastIndexOf", K, app("action go(row: Row) { await send(1) catch (e) => 0; n := rows.lastIndexOf(row) }"), files],
 ["== with a source's record", K, app("action go(row: Row) { await send(1) catch (e) => 0; if (sel == row) { sel := null } }"), files],
 ["a let from an index", K, app("action go(id: any) { let row = rows[0]; await send(id) catch (e) => 0; rows := rs => rs.filter(r => r != row) }"), files],
 ["a let from find, unnamed type", K, app("action go(id: any) { let row = bare.find(r => r.id == 1); await send(id) catch (e) => 0; bare := rs => rs.filter(r => r != row) }"), files],
 ["loop variable", K, app("action go(id: any) { for (const row of rows) { await send(row.id) catch (e) => 0; if (sel == row) { n := 1 } } }"), files],
 ["a later closure, no await", K, app("action go(row: Row) { onFlush(() => { if (sel == row) { n := 1 } }) }"), files],
 ["a kept list", K, app("action go(id: any) { let list = rows; await send(id) catch (e) => 0; if (sel) { n := list.indexOf(sel) } }"), files],
 ["arrow handler", K, app("action go(x: any) { n := 1 }", "<button onKeyDown={() => {\n    let one = row\n    await send(1) catch (e) => 0; rows := rs => rs.filter(r => r != one) }}>x</button>"), files],
 ["stored after an await, read in the view", K, app("action go(row: Row) { await send(1) catch (e) => 0; sel := row }", "{row == sel ? \"*\" : \"\"}"), files],
 ["stored in a list, includes in the view", K, app("action go(row: Row) { await send(1) catch (e) => 0; many := s => [...s, row] }", "{many.includes(row) ? \"*\" : \"\"}"), files],
 // legitimate
 ["by id", "", app("action go(row: Row) { await send(1) catch (e) => 0; rows := rs => rs.filter(r => r.id != row.id) }"), files],
 ["null", "", app("action go(row: any) { await send(1) catch (e) => 0; if (row == null) { n := 1 } else { n := row.id } }"), files],
 ["undefined", "", app("action go(id: any) { let row = rows.find(r => r.id == id); await send(1) catch (e) => 0; if (row != undefined) { n := row.id } }"), files],
 ["a kept scalar", "", app("action go(row: Row) { let id = row.id; await send(1) catch (e) => 0; rows := rs => rs.filter(r => r.id != id) }"), files],
 ["a kept scalar in a list of ids", "", app("action go(row: Row) { let id = row.id; await send(1) catch (e) => 0; if (ids.includes(id)) { n := ids.indexOf(id) } }"), files],
 ["ids.includes(row.id)", "", app("action go(row: Row) { await send(1) catch (e) => 0; if (ids.includes(row.id)) { n := 1 } }"), files],
 ["a string's own", "", app("action go(row: Row) { await send(1) catch (e) => 0; if (row.name.includes(\"a\") && row.name.indexOf(row.name) == 0) { n := 1 } }"), files],
 ["before any await, not kept (another advice: the write waits)", "WRITE_BEFORE_AWAIT", app("action go(row: Row) { rows := rs => rs.filter(r => r != row); await send(1) catch (e) => 0 }"), files],
 ["no await", "", app("action go(row: Row) { rows := rs => rs.filter(r => r != row); if (sel == row) { sel := null } }", "{row == sel ? \"*\" : \"\"}"), files],
 ["the answer itself", "", app("action go(id: any) { let made = await load(id) catch (e) => { id: 0, name: \"\" }; await send(1) catch (e) => 0; rows := rs => rs.filter(r => r != made) }"), files],
 ["both from the kept list", "", app("action go(id: any) { let list = rows; let one = list[0]; await send(id) catch (e) => 0; n := list.indexOf(one); n := list.filter(r => r != one).length }"), files],
 ["compared with a record, the other of unknown type", "KEPT_IDENTITY", app("action go(x: any) { await send(1) catch (e) => 0; if (sel == x) { n := 1 } }").replace("go(row)", "go(row.id)"), files],
 ["stored before an await", "", app("action go(row: Row) { sel := row }", "{row == sel ? \"*\" : \"\"}"), files],
 ["stored, compared by id", "", app("action go(row: Row) { await send(1) catch (e) => 0; sel := row }", "{row.id == sel?.id ? \"*\" : \"\"}"), files],
 ["a field that is a string", "", app("action go(row: Row) { await send(1) catch (e) => 0; rows := rs => rs.filter(r => r.name != row.name) }"), files],
];
