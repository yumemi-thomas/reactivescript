// TanStack Query: 40 mistakes a Solid developer makes with @tanstack/solid-query 6, each one realistic edit of the
// working app (apps/query/src), and legitimate variants that mirror them. Fields (bench/misuse/README.md, "Cases"):
//   cat     provider | props | callback | async-error | key-stale | identity | init | cleanup | ssr | timing | cross
//   harm    what the mistake does when it runs: crash (an error the user or console sees) | silent (wrong behaviour, no
//           error) | warning (a development warning only) | latent (only under a condition the probe sets up)
//   expect  the RX codes that name this mistake (from guide/diagnostics.md, written before the run). A new diagnostic
//           with another code on the edited line also counts as caught; one elsewhere with another code does not.
//   probe   a drive of its own for a condition the app's drive does not reach (run on the control first: it must pass)
const E = (from, to, file = "main.rx") => [file, from, to];
const open = async (h, ssr = false) => { const base = await h.serve({ ssr }); const page = await h.open(base); await h.until(async () => /3 shown/.test(await h.text(page, ".count"))); return page; };
const t = (h, page, sel) => h.text(page, sel);

export default {
  cases: [
    // ---- providers
    { id: "q01", cat: "provider", harm: "crash", expect: ["CONTEXT_NOT_FOUND"], title: "the sync indicator is moved into the header, above the client's provider",
      edits: [E("  <QueryClientProvider client={client}>\n    <nav>", "  <Busy />\n  <QueryClientProvider client={client}>\n    <nav>"), E("    <Busy />\n    {errored", "    {errored")] },
    { id: "q02", cat: "provider", harm: "silent", expect: [], title: "the add form gets a provider of its own with a fresh client: its invalidation never reaches the list's cache",
      edits: [E("    <AddTodo tag={tag} />", "    <QueryClientProvider client={makeClient()}><AddTodo tag={tag} /></QueryClientProvider>")] },
    { id: "q03", cat: "provider", harm: "crash", expect: ["CONTEXT_NOT_FOUND"], title: "the app root reads the client (to prefetch) before rendering the provider",
      edits: [E("  client = makeClient()\n", "  client = makeClient()\n  root = useQueryClient()\n")] },
    { id: "q04", cat: "props", harm: "crash", expect: [], title: "the provider's prop is spelled `queryClient` (another library's name for it)",
      edits: [E("<QueryClientProvider client={client}>", "<QueryClientProvider queryClient={client}>")] },
    // ---- query keys and stale data
    { id: "q05", cat: "key-stale", harm: "silent", expect: ["KEY_MISSES_INPUT"], title: "the list's key leaves out the tag its function reads: every tag answers the first list",
      edits: [E('queryKey: ["todos", props.tag], queryFn', 'queryKey: ["todos"], queryFn')] },
    { id: "q06", cat: "key-stale", harm: "silent", expect: ["KEY_MISSES_INPUT"], title: "the detail's key leaves out the id: picking another todo shows the first",
      edits: [E('queryKey: ["todo", props.id], queryFn', 'queryKey: ["todo"], queryFn')] },
    { id: "q07", cat: "key-stale", harm: "silent", expect: ["KEY_MISSES_INPUT"], title: "the list's key holds the tag read once (`peek`), its function the live tag",
      edits: [E('queryKey: ["todos", props.tag], queryFn', 'queryKey: ["todos", peek(props.tag)], queryFn')] },
    { id: "q08", cat: "key-stale", harm: "silent", expect: [], title: "after a rename the list is invalidated under a misspelled key",
      edits: [E('      client.invalidateQueries({ queryKey: ["todos"] })\n      message :=', '      client.invalidateQueries({ queryKey: ["todo-list"] })\n      message :=')] },
    { id: "q09", cat: "key-stale", harm: "silent", expect: [], title: "a toggle invalidates the list but not the toggled todo's detail entry",
      edits: [E('      client.invalidateQueries({ queryKey: ["todo", saved.id] })\n', "")] },
    { id: "q10", cat: "key-stale", harm: "silent", expect: [], title: "the add mutation never invalidates the list (staleTime keeps the old one)",
      edits: [E('onSuccess: () => { client.invalidateQueries({ queryKey: ["todos"] }); title := "" },', 'onSuccess: () => { title := "" },')] },
    { id: "q11", cat: "key-stale", harm: "silent", expect: [], title: "the renamed todo is written to the cache under a string id (route-param style), not the number the query uses",
      edits: [E('client.setQueryData(["todo", saved.id], saved)', 'client.setQueryData(["todo", `${saved.id}`], saved)')] },
    { id: "q12", cat: "key-stale", harm: "silent", expect: [], title: "the cache entry is overwritten with the title alone instead of the todo",
      edits: [E('client.setQueryData(["todo", saved.id], saved)', 'client.setQueryData(["todo", saved.id], saved.title)')] },
    { id: "q13", cat: "key-stale", harm: "silent", expect: [], title: "`initialData: []` on the list: with a staleTime it counts as fresh and the list is never fetched",
      edits: [E("queryFn: () => fetchTodos(props.tag) })", "queryFn: () => fetchTodos(props.tag), initialData: [] })")] },
    // ---- identity, drafts, cached objects
    { id: "q14", cat: "identity", harm: "silent", expect: ["MUTATION_IN_PLACE", "DRAFT_ESCAPES"], title: "`select` sorts the cached array in place (other observers of the entry see it reordered)",
      edits: [E("queryFn: () => fetchTodos(props.tag) })", "queryFn: () => fetchTodos(props.tag), select: (ts: Todo[]) => ts.sort((a, b) => a.title < b.title ? -1 : 1) })")] },
    { id: "q15", cat: "identity", harm: "silent", expect: ["MUTATION_IN_PLACE"], title: "an optimistic add pushes into the cached list and returns the same array (no observer is told)",
      edits: [E('onSuccess: () => { client.invalidateQueries({ queryKey: ["todos"] }); title := "" },', 'onMutate: (v: { title: string; tag: "home" | "work" }) => { client.setQueryData(["todos", "all"], (old: Todo[]) => { old.push({ id: -1, title: v.title, done: false, tag: v.tag }); return old }) },\n    onSuccess: () => { client.invalidateQueries({ queryKey: ["todos"] }); title := "" },')],
      probeOn: "qc08", probe: async h => { const page = await open(h); await page.evaluate(() => { globalThis.__backend.addDelay = 800; }); await page.fill(".new", "bread"); await page.click(".add"); h.check("optimistic: the new todo shows while the add is in flight", await h.until(async () => /bread/.test(await t(h, page, ".list")), 10), await t(h, page, ".list")); } },
    { id: "q16", cat: "identity", harm: "silent", expect: [], title: "the detail is rendered once for whatever id is selected (not one instance per id): the last todo's draft and message carry over to the next",
      edits: [E("{ {for id in [selected] { <Detail id={id} /> }} }", "{ <Detail id={selected} /> }")] },
    { id: "q17", cat: "identity", harm: "silent", expect: [], title: "the rename's success writes the cache entry of the currently selected id instead of the saved todo's",
      edits: [E('client.setQueryData(["todo", saved.id], saved)', 'client.setQueryData(["todo", props.id], saved)')],
      probe: async h => { const page = await open(h); await page.evaluate(() => { globalThis.__backend.delay = 400; }); await page.click("li[data-id='2'] .pick"); await h.until(async () => (await t(h, page, ".title")) === "eggs"); await page.fill(".draft", "X"); await page.click(".rename"); await page.click("li[data-id='1'] .pick"); await new Promise(r => setTimeout(r, 900)); h.check("race: the detail of the todo now picked (milk) is not overwritten", (await t(h, page, ".title")) === "milk", await t(h, page, ".detail")); } },
    { id: "q18", cat: "identity", harm: "silent", expect: ["SNAPSHOT_INITIALIZER", "UNGUARDED_SNAPSHOT"], title: "the detail's heading is a source initialized from the query (a copy that never follows a pick or a rename)",
      edits: [E('  source draft := ""\n  source message := ""\n  rename', '  source draft := ""\n  source message := ""\n  source heading := todo.data.title\n  rename'), E('<h2 class="title">{todo.data.title}</h2>', '<h2 class="title">{heading}</h2>')] },
    { id: "q19", cat: "identity", harm: "silent", expect: ["EFFECT_WRITES_OWN_SOURCE", "EFFECT_RELAY_TEAR", "SNAPSHOT_IN_EFFECT"], title: "the list's data is copied into local state by an effect, and the view reads the copy",
      edits: [E("  <ul class=\"list\">\n    {for t in todos.data {", "  source rows: Todo[] := []\n  effect (todos.data) { rows := $0 }\n  <ul class=\"list\">\n    {for t in rows {")] },
    // ---- failures
    { id: "q20", cat: "async-error", harm: "crash", expect: ["UNHANDLED_FAILURE"], title: "the list has no errored boundary (only a loading one)",
      edits: [E('    {errored fallback(e) { <p class="list-err">list failed: {e.message}</p> } {\n      {loading fallback { <p class="list-wait">loading list…</p> } {\n        <TodoList tag={tag} selected={selected} onPick={id => { selected := id }} />\n      }}\n    }}', '    {loading fallback { <p class="list-wait">loading list…</p> } {\n      <TodoList tag={tag} selected={selected} onPick={id => { selected := id }} />\n    }}')],
      probe: async h => { const page = await open(h); await page.evaluate(() => { globalThis.__backend.fail.add("list"); }); await page.click(".home"); const shown = await h.until(async () => /list failed: list unavailable/.test(await t(h, page, "#app"))); h.check("a failing list shows its error and the rest of the page stays", shown && /add/.test(await t(h, page, "#app")), await t(h, page, "#app")); } },
    { id: "q21", cat: "async-error", harm: "crash", expect: ["UNHANDLED_FAILURE"], title: "the detail has no errored boundary: a missing todo's NotFound escapes",
      edits: [E('      {errored fallback(e) { <p class="detail-err">{e.message}</p> } {\n        {loading fallback { <p class="detail-wait">loading todo…</p> } { {for id in [selected] { <Detail id={id} /> }} }}\n      }}', '      {loading fallback { <p class="detail-wait">loading todo…</p> } { {for id in [selected] { <Detail id={id} /> }} }}')] },
    { id: "q22", cat: "async-error", harm: "silent", expect: [], title: "the rename's onError is left out: a refused save leaves the old title and says nothing",
      edits: [E("    onError: (e: Error) => { message := e.message },\n", "")],
      probe: async h => { const page = await open(h); await page.evaluate(() => { globalThis.__backend.fail.add("rename"); }); await page.fill(".draft", "Z"); await page.click(".rename"); h.check("a refused rename is reported", await h.until(async () => /refused/.test(await t(h, page, ".msg"))), await t(h, page, ".detail")); } },
    { id: "q23", cat: "async-error", harm: "crash", expect: ["UNCAUGHT_ACTION_FAILURE"], title: "the add action awaits the mutation with no try/catch (a refusal escapes the handler)",
      edits: [E('    problem := ""\n    try {\n      await add.mutate({ title: title, tag: props.tag == "work" ? "work" : "home" })\n      track("added")\n    } catch (e) {\n      problem := e.message\n    }', '    problem := ""\n    await add.mutate({ title: title, tag: props.tag == "work" ? "work" : "home" })\n    track("added")')] },
    { id: "q24", cat: "async-error", harm: "crash", expect: ["REACTIVE_WRITE_IN_OWNED_SCOPE", "MISSING_AWAIT", "REJECTION_DROPPED"], title: "the detail's query function has a statement body and forgets `return` (the query answers undefined)",
      edits: [E("queryFn: () => fetchTodo(props.id) })", "queryFn: () => { fetchTodo(props.id) } })")] },
    { id: "q25", cat: "async-error", harm: "crash", expect: [], title: "the detail's query function swallows its failure and answers null",
      edits: [E("queryFn: () => fetchTodo(props.id) })", "queryFn: () => fetchTodo(props.id).catch(() => null) })")] },
    { id: "q26", cat: "async-error", harm: "silent", expect: ["REJECTION_DROPPED", "MISSING_AWAIT"], title: "the rename's mutation function starts the request but does not return its promise (success runs before the server saved)",
      edits: [E("mutationFn: (input: { id: number; title: string }) => renameTodo(input),", "mutationFn: (input: { id: number; title: string }) => { renameTodo(input) },")] },
    { id: "q27", cat: "async-error", harm: "crash", expect: [], title: "the rename's onError rethrows after reporting (an unhandled rejection)",
      edits: [E("    onError: (e: Error) => { message := e.message },", "    onError: (e: Error) => { message := e.message; throw e },")],
      probe: async h => { const page = await open(h); await page.evaluate(() => { globalThis.__backend.fail.add("rename"); }); await page.fill(".draft", "Z"); await page.click(".rename"); h.check("a refused rename is reported", await h.until(async () => /refused/.test(await t(h, page, ".msg"))), await t(h, page, ".detail")); await new Promise(r => setTimeout(r, 300)); } },
    // ---- command timing
    { id: "q28", cat: "timing", harm: "crash", expect: ["IO_IN_REACTIVE", "ACTION_CALLED_IN_OWNED_SCOPE"], title: "an autosave written as an equation: the rename runs whenever the draft changes, while the view computes",
      edits: [E('  <h2 class="title">{todo.data.title}</h2>', '  autosave = draft != "" ? rename.mutate({ id: props.id, title: draft }) : null\n  <h2 class="title">{todo.data.title}</h2>')] },
    { id: "q29", cat: "timing", harm: "crash", expect: ["IO_IN_REACTIVE"], title: "the list invalidates itself in its body to be always fresh (a refetch loop)",
      edits: [E("  <ul class=\"list\">", "  fresh = client.invalidateQueries({ queryKey: [\"todos\"] })\n  <ul class=\"list\">")] },
    { id: "q30", cat: "timing", harm: "crash", expect: ["IO_IN_REACTIVE"], title: "the count asks for a refetch while the view computes",
      edits: [E("<p class=\"count\">{todos.data.length} shown</p>", "<p class=\"count\">{todos.data.length} shown{todos.refetch() ? \"\" : \"\"}</p>")] },
    { id: "q31", cat: "timing", harm: "warning", expect: ["INSTANTIATION_NOT_BOUND"], title: "the toggle mutation is created inside the click handler, on every click",
      edits: [E("onClick={() => { toggle.mutate(t.id) }}", "onClick={() => { useMutation({ mutationFn: (id: number) => toggleTodo(id) }).mutate(t.id) }}")] },
    { id: "q32", cat: "timing", harm: "warning", expect: ["INSTANTIATION_NOT_BOUND"], title: "a query created in a handler to load on demand",
      edits: [E('<button class="rename" disabled', '<button class="peek" onClick={() => { useQuery({ queryKey: ["todo", 3], queryFn: () => fetchTodo(3) }) }}>peek</button>\n  <button class="rename" disabled')] },
    { id: "q33", cat: "timing", harm: "crash", expect: ["REACTIVE_WRITE_IN_OWNED_SCOPE"], title: "the detail's query function writes the component's message while the query computes",
      edits: [E("queryFn: () => fetchTodo(props.id) })", 'queryFn: () => { message := "loading"; return fetchTodo(props.id) } })')] },
    { id: "q34", cat: "timing", harm: "crash", expect: ["REACTIVE_WRITE_IN_OWNED_SCOPE"], title: "`select` counts its runs in a source",
      edits: [E("  todos = useQuery({", "  source selects := 0\n  todos = useQuery({"), E("queryFn: () => fetchTodos(props.tag) })", "queryFn: () => fetchTodos(props.tag), select: (ts: Todo[]) => { selects := selects + 1; return ts } })")] },
    // ---- initialization
    { id: "q35", cat: "init", harm: "latent", expect: [], title: "the provider is given a module-level client: on the server every request shares one cache",
      edits: [E('import { makeClient, fetchTodos', 'import { sharedClient, makeClient, fetchTodos'), E("<QueryClientProvider client={client}>", "<QueryClientProvider client={sharedClient}>")],
      probe: async h => { const a = await h.ssr("/"); const db = globalThis.__backend; const was = db.todos[0].title; db.todos[0].title = "oat milk"; const b = await h.ssr("/"); db.todos[0].title = was; h.check("ssr: a second request renders the server's current data, not the first request's cache", /milk/.test(a.text) && /oat milk/.test(b.text), b.text.slice(0, 200)); } },
    { id: "q36", cat: "init", harm: "silent", expect: [], title: "the list is enabled only once a tag is chosen (`enabled: props.tag != \"all\"`): the initial view never loads",
      edits: [E("queryFn: () => fetchTodos(props.tag) })", 'queryFn: () => fetchTodos(props.tag), enabled: props.tag != "all" })')] },
    // ---- server rendering and hydration
    { id: "q37", cat: "ssr", harm: "warning", expect: ["IO_IN_REACTIVE", "CLIENT_NOT_AWAITED"], title: "the indicator branches on whether it runs in the browser (the server and the browser render different text)",
      edits: [E('import { makeClient, fetchTodos', 'import { inBrowser, makeClient, fetchTodos'), E('<small class="busy">{n > 0 ? "syncing" : "idle"}</small>', '<small class="busy">{inBrowser() && n > 0 ? "syncing" : "idle"}</small>')] },
    { id: "q38", cat: "ssr", harm: "warning", expect: ["IO_IN_REACTIVE", "SNAPSHOT_INITIALIZER"], title: "the initial selection depends on the environment (the server renders todo 1, the browser asks for todo 2)",
      edits: [E('import { makeClient, fetchTodos', 'import { inBrowser, makeClient, fetchTodos'), E("  source selected := 1", "  source selected := inBrowser() ? 2 : 1")] },
    // ---- arguments and props of the library's API
    { id: "q39", cat: "props", harm: "silent", expect: [], title: "the rename is called with `name` where the mutation's variables say `title`",
      edits: [E("rename.mutate({ id: props.id, title: draft })", "rename.mutate({ id: props.id, name: draft })")] },
    { id: "q40", cat: "props", harm: "crash", expect: [], title: "the detail's key is a string (an older version's form), not an array",
      edits: [E('queryKey: ["todo", props.id], queryFn', 'queryKey: `todo-${props.id}`, queryFn')] },
  ],
  // legitimate variants: each must keep the control's diagnostics exactly (a new one is a false positive)
  controls: [
    { id: "qc01", mirrors: "q01", title: "the indicator moved inside the provider, below the list", edits: [E("    <Busy />\n    {errored", "    {errored"), E("    <AddTodo tag={tag} />", "    <AddTodo tag={tag} />\n    <Busy />")] },
    { id: "qc02", mirrors: "q05", title: "the key built in an equation of its own, holding the tag", edits: [E("  todos = useQuery({ queryKey: [\"todos\", props.tag], queryFn", "  listKey = [\"todos\", props.tag]\n  todos = useQuery({ queryKey: listKey, queryFn")] },
    { id: "qc03", mirrors: "q28", title: "the rename also runs on Enter, from the input's key handler", edits: [E("<input class=\"draft\" value={draft} onInput={(e) => { draft := e.target.value }} />", "<input class=\"draft\" value={draft} onInput={(e) => { draft := e.target.value }} onKeyDown={(e) => { if (e.key == \"Enter\") { rename.mutate({ id: props.id, title: draft }) } }} />")] },
    { id: "qc04", mirrors: "q29", title: "a refresh button invalidates the list from its click handler", edits: [E("  <p class=\"count\">{todos.data.length} shown</p>", "  <p class=\"count\">{todos.data.length} shown</p>\n  <button class=\"refresh\" onClick={() => { client.invalidateQueries({ queryKey: [\"todos\"] }) }}>refresh</button>")] },
    { id: "qc05", mirrors: "q31", title: "the toggle's mutation made once in a row component of its own", edits: [E("component TodoList(", "component Toggle(props: { id: number; done: boolean }) {\n  client = useQueryClient()\n  toggle = useMutation({ mutationFn: (id: number) => toggleTodo(id), onSuccess: (saved: Todo) => { client.invalidateQueries({ queryKey: [\"todos\"] }); client.invalidateQueries({ queryKey: [\"todo\", saved.id] }) } })\n  <button class=\"done\" onClick={() => { toggle.mutate(props.id) }}>{props.done ? \"done\" : \"open\"}</button>\n}\n\ncomponent TodoList("), E("<button class=\"done\" onClick={() => { toggle.mutate(t.id) }}>{t.done ? \"done\" : \"open\"}</button>", "<Toggle id={t.id} done={t.done} />")] },
    { id: "qc06", mirrors: "q20", title: "the list's boundaries moved into a wrapper component", edits: [E("export default component App() {", "component SafeList(props: { tag: Tag; selected: number; onPick: (id: number) => void }) {\n  errored fallback(e) { <p class=\"list-err\">list failed: {e.message}</p> } {\n    loading fallback { <p class=\"list-wait\">loading list…</p> } { <TodoList tag={props.tag} selected={props.selected} onPick={props.onPick} /> }\n  }\n}\n\nexport default component App() {"), E('    {errored fallback(e) { <p class="list-err">list failed: {e.message}</p> } {\n      {loading fallback { <p class="list-wait">loading list…</p> } {\n        <TodoList tag={tag} selected={selected} onPick={id => { selected := id }} />\n      }}\n    }}', "    <SafeList tag={tag} selected={selected} onPick={id => { selected := id }} />")] },
    { id: "qc07", mirrors: "q33", title: "the mutation function (run later) writes the message before asking the server", edits: [E("mutationFn: (input: { id: number; title: string }) => renameTodo(input),", "mutationFn: (input: { id: number; title: string }) => { message := \"saving\"; return renameTodo(input) },")] },
    { id: "qc08", mirrors: "q15", title: "an optimistic add that returns a new array", edits: [E('onSuccess: () => { client.invalidateQueries({ queryKey: ["todos"] }); title := "" },', 'onMutate: (v: { title: string; tag: "home" | "work" }) => { client.setQueryData(["todos", "all"], (old: Todo[] | undefined) => [...(old ?? []), { id: -1, title: v.title, done: false, tag: v.tag }]) },\n    onSuccess: () => { client.invalidateQueries({ queryKey: ["todos"] }); title := "" },')] },
    { id: "qc09", mirrors: "q18", title: "the draft seeded once from the loaded title, on purpose (`peek`)", edits: [E('  source draft := ""\n  source message := ""\n  rename', '  source draft := peek(todo.data.title)\n  source message := ""\n  rename')] },
    { id: "qc10", mirrors: "q23", title: "the add awaited with a catch on the await (the refusal's message is its answer)", edits: [E('    problem := ""\n    try {\n      await add.mutate({ title: title, tag: props.tag == "work" ? "work" : "home" })\n      track("added")\n    } catch (e) {\n      problem := e.message\n    }', '    problem := ""\n    let made = await add.mutate({ title: title, tag: props.tag == "work" ? "work" : "home" }) catch (e) => e.message\n    if (typeof made == "string") { problem := made } else { track("added") }')] },
    { id: "qc11", mirrors: "q26", title: "the mutation function with a block body that returns the request", edits: [E("mutationFn: (input: { id: number; title: string }) => renameTodo(input),", "mutationFn: (input: { id: number; title: string }) => { return renameTodo(input) },")] },
    { id: "qc13", mirrors: "q16", title: "the detail keyed by a one-row list over a derived id", edits: [E("{ {for id in [selected] { <Detail id={id} /> }} }", "{ {for id in [selected + 0] { <Detail id={id} /> }} }")] },
    { id: "qc12", mirrors: "q36", title: "the detail query enabled only for a positive id", edits: [E("queryFn: () => fetchTodo(props.id) })", "queryFn: () => fetchTodo(props.id), enabled: props.id > 0 })")] },
  ],
};
