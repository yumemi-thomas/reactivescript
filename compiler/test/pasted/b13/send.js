// a stand-in for the server: reports progress in 4 steps, then answers the file's name
export const fakeSend = (file, onProgress, signal) => new Promise((res, rej) => {
  let i = 0
  const t = setInterval(() => { i++; onProgress({ loaded: i * 25, total: 100, percentage: i * 25 }); if (i === 4) { clearInterval(t); res({ name: file.name }) } }, 30)
  signal.addEventListener("abort", () => { clearInterval(t); rej(new DOMException("aborted", "AbortError")) })
})
// what a test drops on the zone: a DataTransfer with two files
export const dropTwo = (el) => { const dt = new DataTransfer(); dt.items.add(new File(["hello"], "a.txt")); dt.items.add(new File(["hello world"], "b.txt")); for (const t of ["dragenter", "dragover", "drop"]) el.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true })) }
