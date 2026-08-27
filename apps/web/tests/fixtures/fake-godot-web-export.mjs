#!/usr/bin/env node

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const output = process.argv.at(-1)
if (output === undefined || !output.endsWith('.html')) {
  process.stderr.write('fake Godot exporter needs an .html output path\n')
  process.exit(2)
}

const root = process.cwd()
const counterPath = join(root, '.fake-godot-web-build-count')
let generation = 1
try {
  generation = Number(await readFile(counterPath, 'utf8')) + 1
} catch (error) {
  if (error?.code !== 'ENOENT') throw error
}
await writeFile(counterPath, String(generation))
await new Promise(resolve => setTimeout(resolve, 150))
await mkdir(dirname(output), { recursive: true })
const base = output.slice(0, -'.html'.length)
await writeFile(output, `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Godot Web fixture ${generation}</title></head>
<body style="margin:0;background:#09111f;color:#d9f6ff;font-family:monospace;display:grid;place-content:center;min-height:100vh">
  <main><h1>GODOT WEB BUILD ${generation}</h1><button id="tick">Advance deterministic tick</button> <output id="value">Tick 0</output></main>
  <script>
    let tick=0,sequence=0;
    const emit=(kind,fields)=>parent.postMessage({protocol:'dsh-game-preview',version:1,sequence:sequence++,kind,...fields},'*');
    const state=()=>emit('state',{tick,stateHash:'tick:'+tick,snapshot:{tick,generation:${generation}}});
    emit('log',{level:'info',message:'fixture build ${generation} started'});
    emit('performance',{fps:60,frameTimeMs:16.67});
    state();
    document.querySelector('#tick').addEventListener('click',()=>{
      document.querySelector('#value').value='Tick '+(++tick);
      emit('log',{level:'info',message:'advanced to tick '+tick});
      state();
    });
  </script>
</body>
</html>`)
await writeFile(`${base}.js`, `globalThis.__godotFixtureBuild = ${generation}\n`)
await writeFile(`${base}.wasm`, 'fixture-wasm')
await writeFile(`${base}.pck`, 'fixture-pack')
process.stdout.write(`fake-godot-web-export: build ${generation}\n`)
