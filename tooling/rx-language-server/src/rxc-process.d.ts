export function runCompiler(binary: string, args: string[], options: {
  input: string;
  timeout?: number;
  maxBuffer?: number;
  env?: NodeJS.ProcessEnv;
}): string;
