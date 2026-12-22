type Host = Window & {
  chrome?: unknown; opera?: unknown; opr?: { addons?: unknown };
  document: { documentMode?: number };
  navigator: { brave?: { isBrave?: Function } };
};
export function environment(): Host | undefined;
export function matches(text: string, pattern: string, insensitive?: boolean): boolean;
