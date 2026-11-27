import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temporary = mkdtempSync(join(tmpdir(), 'gufo-viz-package-'));
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run this check through npm run test:package.');

function run(args, cwd, env = process.env) {
  const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout: 120000 });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr ?? result.stdout);
  return result.stdout;
}

try {
  const packed = JSON.parse(run([npm, 'pack', '--json', '--pack-destination', temporary], root))[0];
  const files = new Set(packed.files.map(file => file.path));
  for (const file of ['dist/cli.js', 'dist/index.d.ts', 'dist/html.js', 'examples/sgml.viz.json', 'THIRD-PARTY-NOTICES.txt']) {
    assert(files.has(file), `Missing package asset: ${file}`);
  }
  writeFileSync(join(temporary, 'package.json'), '{"private":true,"type":"module"}\n');
  run([npm, 'install', '--ignore-scripts', '--no-audit', '--no-fund', join(temporary, packed.filename)], temporary);
  copyFileSync(join(root, 'test', 'fixtures', 'foundational.ttl'), join(temporary, 'model.ttl'));
  const guard = join(temporary, 'offline.mjs');
  writeFileSync(guard, `
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
const blocked = () => { throw new Error('Network access attempted during offline rendering'); };
net.Socket.prototype.connect = blocked;
http.request = blocked; http.get = blocked;
https.request = blocked; https.get = blocked;
globalThis.fetch = blocked;
`);
  const cli = join(temporary, 'node_modules', 'gufo-viz', 'dist', 'cli.js');
  const env = { ...process.env, PATH: '', Path: '' };
  for (const format of ['html', 'svg']) {
    run(['--import', pathToFileURL(guard).href, cli, 'render', 'model.ttl', '--format', format, '-o', `model.${format}`], temporary, env);
    const output = readFileSync(join(temporary, `model.${format}`), 'utf8');
    assert.match(output, format === 'html' ? /<!doctype html>/ : /<svg/);
    assert.match(output, /Document/);
  }
  run(['--import', pathToFileURL(guard).href, cli, 'model.ttl', '-o', 'model.json'], temporary, env);
  assert.equal(JSON.parse(readFileSync(join(temporary, 'model.json'), 'utf8')).type, 'Project');
  console.log('Packed installation passed: HTML, SVG and legacy JSON; no siblings, external executables or network access during rendering.');
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
