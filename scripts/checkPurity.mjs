#!/usr/bin/env node
/**
 * Cross-platform BlindSpot TypeScript & Physics Purity Checker.
 *
 * Enforces non-negotiable AGENTS.md rules identically on Windows & Linux CI:
 *  1. Zero explicit `any` type annotations (`: any`, `as any`, `<any>`) anywhere under `src/`.
 *  2. Zero `maplibre-gl` imports or DOM globals (`window`, `document`, `HTMLElement`,
 *     `HTMLCanvasElement`) anywhere under `src/physics/`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const PHYSICS_DIR = path.join(SRC_DIR, 'physics');

/**
 * Strips single-line (`// ...`) and block (`/* ... *\/`) comments while preserving
 * line numbers and string literals so prose comments never cause false positives.
 */
function stripCommentsPreservingLines(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    if (inSingle) {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }

    if (inDouble) {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }

    if (inTemplate) {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '`') inTemplate = false;
      i += 1;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      out += ch;
      i += 1;
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      while (i < n && source[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function collectTsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      results.push(full);
    }
  }
  return results;
}

const EXPLICIT_ANY_RE = /:\s*any\b|\bas\s+any\b|<any(?:\s*,|\s*>)/;
const PHYSICS_FORBIDDEN_RE =
  /from\s+['"]maplibre-gl['"]|require\(\s*['"]maplibre-gl['"]\s*\)|\b(?:window|document|HTMLElement|HTMLCanvasElement)\b/;

const violations = [];
const allSrcFiles = collectTsFiles(SRC_DIR);
const physicsFiles = collectTsFiles(PHYSICS_DIR);

for (const filePath of allSrcFiles) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const stripped = stripCommentsPreservingLines(raw);
  const lines = stripped.split(/\r?\n/);
  const rel = path.relative(ROOT, filePath).replaceAll('\\', '/');

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (EXPLICIT_ANY_RE.test(line)) {
      violations.push({
        rule: 'no-explicit-any',
        file: rel,
        line: idx + 1,
        snippet: line.trim(),
      });
    }
  }
}

for (const filePath of physicsFiles) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const stripped = stripCommentsPreservingLines(raw);
  const lines = stripped.split(/\r?\n/);
  const rel = path.relative(ROOT, filePath).replaceAll('\\', '/');

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (PHYSICS_FORBIDDEN_RE.test(line)) {
      violations.push({
        rule: 'pure-physics-no-dom-or-maplibre',
        file: rel,
        line: idx + 1,
        snippet: line.trim(),
      });
    }
  }
}

if (violations.length > 0) {
  console.error(`\n[check:purity] FAILED with ${violations.length} violation(s):\n`);
  for (const v of violations) {
    console.error(`  - [${v.rule}] ${v.file}:${v.line} -> ${v.snippet}`);
  }
  console.error('');
  process.exit(1);
}

console.log(
  `[check:purity] PASS (${allSrcFiles.length} TS files checked, ${physicsFiles.length} pure physics modules verified, 0 violations)`,
);
