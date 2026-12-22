// What the pages need from plain JavaScript: a clock that orders questions and answers, and which page visits are still
// open.
let now = 0;
let visits = 0;
const open = new Set();

/** a number larger than every one given before */
export const tick = () => ++now;
export const openVisit = () => { open.add(++visits); return visits; };
export const closeVisit = visit => { open.delete(visit); };
export const isOpen = visit => open.has(visit);
