# S-app-factories — A user directory composed from six factories

## Program

file: ../examples/factories/main.rx

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `Search (0)Previous1NextReload` |
| 1 | resolve "fetchUsers:1," [{ id: 1, name: "Ann", email: "a@x" }] | `Search (0)Previous1NextReloadAnn` |
| 2 | handler `details("Ann")` | `Search (0)Previous1NextReloadAnnAnnClose` |
| 3 | handler `dialog.close()` | `Search (0)Previous1NextReloadAnn` |
| 4 | handler `pages.next()` | `Search (0)Previous1NextReloadAnn` |
| 5 | resolve "fetchUsers:2," [{ id: 2, name: "Bob", email: "b@x" }] | `Search (0)Previous2NextReloadBob` |
| 6 | handler `form.edit("c")` | `Search (0)Previous2NextReloadBob` |
| 7 | handler `search()` | `Search (0)Previous2NextReloadBob` |
| 8 | resolve "fetchUsers:1,c" [{ id: 3, name: "Cy", email: "c@x" }] | `Search (1)Previous1NextReloadCy` |
