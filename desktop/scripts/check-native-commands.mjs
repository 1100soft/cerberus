// Tauri runs a synchronous command on the UI thread. Keep blocking work out of it:
// use an async command and move owned inputs into spawn_blocking.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// These only set an in-memory flag, send to a channel or return a constant.
// Add a name here only when the whole call path has that property.
const immediate = new Set([
  'local_activity_presence', 'cancel_draft', 'script_runtime_platform', 'cancel_provider_install',
]);
const command = /#\[(?:tauri::)?command(?:\([^)]*\))?\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(async\s+)?fn\s+(\w+)/g;

export function commandViolations(source, seen = new Set()) {
  const violations = [];
  const matches = [...source.matchAll(command)];
  matches.forEach((match, index) => {
    const [, asynchronous, name] = match;
    const line = source.slice(0, match.index).split('\n').length;
    seen.add(name);
    if (!asynchronous) {
      if (!immediate.has(name)) violations.push({ name, line, reason: 'runs on the UI thread' });
      return;
    }
    const body = source.slice(match.index, matches[index + 1]?.index);
    if (!/\.await\b/.test(body)) violations.push({ name, line, reason: 'never awaits a worker or async I/O' });
  });
  return violations;
}

async function rustFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? rustFiles(path) : path.endsWith('.rs') ? [path] : [];
  }))).flat();
}

const sample = kind => `#[tauri::command]\npub ${kind} read_notes(path: String) -> String { BODY }`;
const rejected = source => commandViolations(source).length === 1;
if (!rejected(sample('fn')) || !rejected(sample('async fn')) ||
    commandViolations(sample('async fn').replace('BODY', 'spawn_blocking(read).await')).length) {
  throw Error('The native command check no longer recognizes blocking commands.');
}

const root = fileURLToPath(new URL('../src-tauri/src/', import.meta.url));
const seen = new Set();
const failures = [];
for (const path of await rustFiles(root)) {
  for (const item of commandViolations(await readFile(path, 'utf8'), seen)) {
    failures.push(`${relative(root, path)}:${item.line} ${item.name} ${item.reason}`);
  }
}
for (const name of immediate) if (!seen.has(name)) failures.push(`${name} is listed as immediate but no longer exists`);
if (failures.length) {
  console.error('Native commands must keep the UI thread responsive. Make them async and use spawn_blocking for blocking work:\n' + failures.join('\n'));
  process.exitCode = 1;
}
