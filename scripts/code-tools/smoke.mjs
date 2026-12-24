// Run explicitly after building the image. Every sample uses the same Docker
// launcher and time limits as the editor, without exposing an HTTP port.
import assert from 'node:assert/strict';
import { container } from './bridge.mjs';

async function check(language, pairs, action = 'run', position = 0) {
  const files = pairs.map(([name, source]) => ({ name, source }));
  const job = Buffer.from(JSON.stringify({ action, language, files, position }));
  const result = await container(job, AbortSignal.timeout(action === 'run' ? 30000 : 45000));
  assert.equal(result.status, 'done', language + ' ' + action + ' ' + JSON.stringify(result).slice(0, 1024));
  return result;
}

const programs = {
  c: [['src/main.c', '#include <stdio.h>\n#include "sum.h"\nint main(void){printf("%d\\n",sum(40,2));}'],
    ['src/sum.h', 'int sum(int,int);'], ['src/sum.c', 'int sum(int a,int b){return a+b;}']],
  cpp: [['main.cpp', '#include <iostream>\n#include "sum.hpp"\nint main(){std::cout << sum(40,2) << std::endl;}'],
    ['sum.hpp', 'inline int sum(int x,int y){return x+y;}']],
  rust: [['main.rs', 'mod calc; fn main(){println!("{}",calc::answer());}'], ['calc.rs', 'pub fn answer() -> i32 {42}']],
  julia: [['test.jl', 'include("lib.jl")\nprintln(answer())'], ['lib.jl', 'answer() = 42']],
};
for (const [language, files] of Object.entries(programs)) {
  assert.equal((await check(language, files)).output, '42\n');
  console.log(language, 'multi-file run OK');
}

for (const [language, name, source] of [
  ['cpp', 'main.cpp', 'struct Data { int total; };\nint main(){Data data;return data.to;}'],
  ['rust', 'main.rs', 'struct Data { total: i32 }\nfn main(){ let data = Data { total: 42 }; data.to }'],
  ['typescript', 'main.ts', 'const data = { total: 42 };\ndata.to'],
  ['javascript', 'main.js', 'const data = { total: 42 };\ndata.to'],
]) {
  const result = await check(language, [[name, source]], 'complete', source.indexOf('data.to') + 7);
  assert.ok(result.items.some(item => item.insert === 'total'), language);
  console.log(language, 'completion OK');
}
const c = 'int answer(void){return 42;}\nint main(){return answer();}';
const info = await check('c', [['main.c', c]], 'inspect', c.indexOf('answer();') + 1);
assert.ok(info.hover.includes('answer') && info.definitions.length);
console.log('c symbol lookup OK');
