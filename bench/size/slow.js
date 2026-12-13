// what the feature programs ask of JavaScript: an answer after `ms`, or a failure; a sum of a list it reads
export const echo = (v, ms) => new Promise((res, rej) => setTimeout(() => v === "fail" ? rej(new Error("failed")) : res(v), ms));
export const bump = (n) => new Promise(res => setTimeout(() => res(n), 40));
export const total = (xs) => xs.reduce((a, b) => a + b, 0);
