/**
 * Prints the CHANGELOG.md section of one version, for the GitHub release.
 *
 * Usage: node scripts/release-notes.mjs <version>
 *
 * The section starts at `## <version>` and ends before the next `## `
 * heading. Exits with an error when the version has no section.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const version = process.argv[2];
if (!version) {
  process.stderr.write('Usage: node scripts/release-notes.mjs <version>\n');
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lines = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').split('\n');
const start = lines.findIndex((line) => line.trim() === `## ${version}`);
if (start === -1) {
  process.stderr.write(`CHANGELOG.md has no section for ${version}\n`);
  process.exit(1);
}
const end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
const body = lines.slice(start + 1, end === -1 ? undefined : end);

process.stdout.write(`${body.join('\n').trim()}\n`);
