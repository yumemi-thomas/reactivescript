// Browser FileLists and drop targets expose enumerable numeric keys.
export function transformFiles(files) {
  const result = [];
  for (const key of Object.keys(files ?? {})) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0) continue;
    const file = files[index];
    if (!file) continue;
    result.push({ source: URL.createObjectURL(file), name: file.name, size: file.size, file });
  }
  return result;
}
