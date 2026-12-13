// a stand-in for micromark: headings and bold, as HTML
export const render = (text) => text.split("\n").map(l => l.startsWith("# ") ? `<h1>${l.slice(2)}</h1>` : l.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")).join("\n")
