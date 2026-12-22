// The apps of the benchmark: apps/<id>/app.mjs (how it is staged, checked and driven) and apps/<id>/cases.mjs (its
// mistakes and legitimate controls).
import { pathToFileURL } from "node:url";
import path from "node:path";
import { here } from "./harness.mjs";
export const APPS = ["query", "router", "formisch", "kobalte", "primitives", "tracker"];
export async function loadApp(id) {
  const app = (await import(pathToFileURL(path.join(here, "apps", id, "app.mjs")).href)).default;
  return { id, entries: ["main.rx"], ...app };
}
export async function loadCases(id) {
  return (await import(pathToFileURL(path.join(here, "apps", id, "cases.mjs")).href)).default;
}
