// node tools/stamp.mjs            run it after changing anything in js/, css/ or vendor/, before publishing
// node tools/stamp.mjs --check    says whether index.html is up to date (exit code 1 if not)
//
// Browsers keep files for ten minutes. Without this, somebody who comes back just after an update can get a new main.js with an old
// lab.js, and then the page does not start. So every script and style sheet goes by an address that changes with its contents: the import map
// in index.html says which. (Import maps do not reach into workers; js/worker.js and what it imports keep their plain addresses there.)
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), at = (p) => join(root, p), text = (p) => readFileSync(at(p), 'utf8');
const tag = (p) => `${p}?v=${createHash('sha256').update(readFileSync(at(p))).digest('hex').slice(0, 8)}`;
// what main.js pulls in, directly or not
const seen = new Set(), visit = (p) => { if (seen.has(p)) return; seen.add(p); for (const m of text(p).matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) visit(relative(root, resolve(dirname(at(p)), m[1]))); };
visit('js/main.js'); seen.delete('js/main.js'); visit('vendor/OrbitControls.js');
const map = { three: './' + tag('vendor/three.module.min.js') }; for (const p of [...seen].sort()) if (p !== 'vendor/three.module.min.js') map['./' + p] = './' + tag(p);

const was = text('index.html'); let now = was; const put = (re, by) => { if (!re.test(now)) throw new Error('index.html has no ' + re); now = now.replace(re, by); };
put(/<script type="importmap">[^]*?<\/script>/, `<script type="importmap">\n{ "imports": {\n${Object.entries(map).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n} }\n</script>`);
put(/<script type="module" src="[^"]*"><\/script>/, `<script type="module" src="${tag('js/main.js')}"></script>`);
for (const p of readdirSync(at('css')).filter(f => f.endsWith('.css'))) put(new RegExp(`href="css/${p.replace('.', '\\.')}[^"]*"`), `href="${tag('css/' + p)}"`);
if (process.argv.includes('--check')) { console.log(now === was ? 'index.html is up to date' : 'index.html is out of date: run node tools/stamp.mjs'); process.exit(now === was ? 0 : 1); }
writeFileSync(at('index.html'), now); console.log(now === was ? 'nothing had changed' : `stamped ${Object.keys(map).length + 1} scripts and ${readdirSync(at('css')).length} style sheets`);
