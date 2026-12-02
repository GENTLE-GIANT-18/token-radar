// Token Radar — a token launch radar for make.fun (Node 22, standard library only).
//
// The program reads the sealed DefiLlama snapshot, ranks every pre-token protocol
// by the implied value the model in lib/model.ts puts on its launch, and writes the
// entry the grader reads: the ranked board, the dashboard's data, the dashboard and
// its screenshots copied in, and the dossier the judge reads, built by the vendored
// make.fun library. Nothing is fetched and nothing is random: the same snapshot
// always writes the same bytes.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input kit/input/snapshot.json
//
// In the grader's container the snapshot is at /input/snapshot.json and the entry
// goes to /output; MAKEFUN_OUTPUT_DIR stands in for /output when run anywhere else.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the dossier's
 *  bytes, the rest only refuse. Screenshots are 3 to 4 images, each at most 512 KiB. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_MAX = 4;
const SCREENSHOT_MAX_BYTES = 524_288;
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** One --name <value> out of the arguments, or the fallback when it is absent. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** Where the snapshot lives: a file, or a directory holding snapshot.json. */
function snapshotPath(): string {
  const input = arg('input', '/input');
  return input.endsWith('.json') ? input : join(input, 'snapshot.json');
}

/** Where the entry goes: /output in the grader, MAKEFUN_OUTPUT_DIR anywhere else. */
function outputDir(): string {
  return process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
}

/** Copy a directory tree into place, entries in sorted order so the copy is
 *  deterministic, refusing a name the dossier would refuse. */
function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const src = join(from, entry.name);
    const dst = join(to, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.')) throw new Error(`token radar: ${src}: a directory starting with . is not copied`);
      copyTree(src, dst);
    } else if (entry.isFile()) {
      if (!IMAGE_NAME.test(entry.name) && !/\.(?:html|css|js|json|mjs|svg|md|txt)$/.test(entry.name)) {
        throw new Error(`token radar: ${src}: a name the dossier refuses is not copied`);
      }
      copyFileSync(src, dst);
    }
  }
}

/** A JSON object written the same way every run: two-space indent, one last newline. */
function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf-8');
}

// ---------------------------------------------------------------- the run

const inputFile = snapshotPath();
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory>\n`);
  process.exit(1);
}

const outDir = outputDir();
mkdirSync(outDir, { recursive: true });
mkdirSync(join(outDir, 'dashboard'), { recursive: true });
mkdirSync(join(outDir, 'screenshots'), { recursive: true });

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf-8'));
const { board, radar } = buildRadar(snapshot);

const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the board is not one the gate accepts: ${issue}\n`);
  process.exit(1);
}
if (board.length < 100) {
  process.stderr.write(`token radar: the board holds ${board.length} rows, the gate wants at least 100\n`);
  process.exit(1);
}

// The board the scorer reads: one object, its rows in rank order, each row with
// the slug, the name, the rank, the implied value and the farm plan the gate checks.
writeJson(join(outDir, 'board.json'), { rows: board });

// The dashboard's whole dataset as one script, read by dashboard/index.html as
// ../data.js; the page never fetches, so the board it shows is the board scored.
writeFileSync(join(outDir, 'data.js'), dataScript(radar), 'utf-8');

// The page and its screenshots, copied whole into the entry: the judge opens the
// page from these files, and the dossier is built from them, so the three agree.
copyTree(join(here, 'dashboard'), join(outDir, 'dashboard'));
copyTree(join(here, 'screenshots'), join(outDir, 'screenshots'));

// The dossier the judge reads: the screenshots, then the dashboard's source as
// text, capped at TEXT_MAX_BYTES. The caps only refuse — only text_max_bytes
// shapes the bytes — so this is byte for byte what the scorer rebuilds.
const dossier = buildDossier(outDir, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: { max: SCREENSHOT_MAX, max_bytes: SCREENSHOT_MAX_BYTES },
});
writeFileSync(join(outDir, 'dossier.json'), dossier);

const shotCount = readdirSync(join(outDir, 'screenshots')).filter((n) => !n.startsWith('.')).length;
process.stdout.write(
  `token radar: ${board.length} rows, ${radar.live.length} live, ${shotCount} screenshots, ` +
    `dossier ${dossier.length} bytes -> ${outDir}\n`,
);
