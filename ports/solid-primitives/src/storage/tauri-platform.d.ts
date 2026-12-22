export function fileStorage(name: string): {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  key(index: number): Promise<string | undefined>;
  clear(): Promise<void>;
  getLength(): Promise<number>;
  readonly length: Promise<number>;
};
