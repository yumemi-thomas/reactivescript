// Solid inserts this prefix into unquoted _hk attributes and fragment markers.
export function renderPrefix(id?: string): string | undefined {
  if (id !== undefined && (typeof id !== "string" || /[^a-zA-Z0-9_-]/.test(id))) {
    throw new TypeError("renderId may contain only ASCII letters, digits, underscores and hyphens");
  }
  return id;
}
