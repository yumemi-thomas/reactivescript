const files = { "api.js": "", "api.d.rx": "export pure fn load(n: number): Promise<{ id: number, name: string }>\nexport pure fn raw(n: number): Promise<any>\n" };
const K = "KEY_NOT_SCALAR";
const app = (decls, key, u = "\"x\"", extra = "") => `import { load, raw } from "./api.js"
type U = { id: number; name: string }
component Page(props: { u: string }) { <p>{props.u}</p> }
component Wrap(props: { user: U; ids: number[]; id: number; maybe: U | null; tag: string | null }) { <div>${extra || "<b />"}</div> }
export default component App() {
${decls}
  <div><Page key={${key}} u={${u}} /></div>
}`;
export default [
 ["typed record source", K, app("  source user: U := { id: 1, name: \"a\" }", "user"), files],
 ["untyped record source", K, app("  source user := { id: 1, name: \"a\" }", "user"), files],
 ["a row by index", K, app("  source rows := [{ id: 1 }]", "rows[0]"), files],
 ["a row found", K, app("  source rows := [{ id: 1 }]\n  source at := 1\n  one = rows.find(r => r.id == at)", "one"), files],
 ["an answer", K, app("  data = await load(1) catch (e) => null", "data"), files],
 ["a nullable selection", K, app("  source sel: U | null := null", "sel"), files],
 ["a list literal", K, app("  source a := 1\n  source b := 2", "[a, b]"), files],
 ["a record literal", K, app("  source a := 1", "{ a }"), files],
 ["a list source", K, app("  source tags := [\"x\"]", "tags"), files],
 ["a nested record", K, app("  source user := { id: 1, team: { id: 2 } }", "user.team"), files],
 ["a prop that is a record", K, app("", "1", "\"x\"", "<Page key={props.user} u=\"x\" />"), files],
 ["a prop that is a nullable record", K, app("", "1", "\"x\"", "<Page key={props.maybe} u=\"x\" />"), files],
 ["a row of a list", K, app("  source rows := [{ id: 1 }]", "1", "\"x\"").replace("<div><Page", "<div>{for r in rows { <Page key={r} u=\"y\" /> }}<Page"), files],
 // scalars
 ["number source", "", app("  source id := 1", "id"), files],
 ["nullable id", "", app("  source id: number | null := null", "id"), files],
 ["id of a record", "", app("  source user := { id: 1, name: \"a\" }", "user.id"), files],
 ["id of a chosen row", "", app("  source rows := [{ id: 1 }]\n  source at := 1", "rows.find(r => r.id == at)?.id"), files],
 ["guarded id", "", app("  source sel: U | null := null", "sel && sel.id"), files],
 ["template", "", app("  source a := 1\n  source b := 2", "`${a}-${b}`"), files],
 ["joined list", "", app("  source tags := [\"x\"]", "tags.join()"), files],
 ["length", "", app("  source tags := [\"x\"]", "tags.length"), files],
 ["condition", "", app("  source on := true", "on ? \"a\" : \"b\""), files],
 ["a prop id", "", app("", "1", "\"x\"", "<Page key={props.id} u=\"x\" />"), files],
 ["a nullable string prop", "", app("", "1", "\"x\"", "<Page key={props.tag} u=\"x\" />"), files],
 ["unknown type: said at run time", "", app("  data = await raw(1) catch (e) => null", "data"), files],
 ["latest", "", app("  source id := 1", "latest id"), files],
];
