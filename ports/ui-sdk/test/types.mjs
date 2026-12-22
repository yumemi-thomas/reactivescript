import { checkConsumer } from "../../../ref/type-program.mjs"

export function typecheck(files) {
  checkConsumer(files, { target: "esnext", jsx: "preserve", jsxImportSource: "@solidjs/web",
    strict: true, skipLibCheck: false })
  console.log(`✓ ${files.length} strict TypeScript consumer suite(s)`)
}
