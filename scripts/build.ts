// `bun run build`: the server as one executable, dist/callgeist (Bun's ahead-of-time compiler:
// machine code, no JIT warm-up, less memory). Run it where it will run (Railway builds on Linux):
// bun compile doesn't cross-compile.
//   1. Callgeist's MCP App pages, bundled now (the executable can't bundle at runtime).
//   2. The executable, with the files the server reads from disk embedded next to the code.
import { appPageNames, buildAppPage } from '../server/mcp/app-pages.ts'

for (const name of appPageNames) await Bun.write(`dist/app-pages/${name}.html`, await buildAppPage(name))

await Bun.$`bun compile index.ts --outfile dist/callgeist --asset assets --asset docs --asset dist/app-pages`
console.log('Built dist/callgeist')
