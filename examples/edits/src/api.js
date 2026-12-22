// A server in the page. It answers late, sometimes out of order, and refuses a title with "no" in it.
let issues = ["Login fails on Safari", "Dark mode", "Export to CSV"].map((title, i) => ({ id: `i${i + 1}`, title, open: i !== 1 }));
const wait = ms => new Promise(ok => setTimeout(ok, ms));

export const fetchIssues = async filter => {
  await wait(300 + Math.random() * 700);
  return issues.filter(i => filter === "all" || i.open === (filter === "open"));
};
export const sendChange = async change => {
  await wait(400 + Math.random() * 1600);
  const title = change.kind === "add" ? change.issue.title : change.title;
  if (title?.includes("no")) throw new Error("the server refused this title");
  if (change.kind === "add") issues = [...issues, change.issue];
  else if (change.kind === "remove") issues = issues.filter(i => i.id !== change.id);
  else issues = issues.map(i => i.id !== change.id ? i : change.kind === "rename" ? { ...i, title } : { ...i, open: change.open });
};
// The client names a new issue, so the row shown before the answer is the row the server keeps.
export const newId = () => crypto.randomUUID();
