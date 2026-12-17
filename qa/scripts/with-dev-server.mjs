// Starts the app's Vite dev server with a FAKE Supabase URL (so the real database is never reached),
// waits for it, runs the given command, then stops the server (only the one it started).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const PORT = process.env.QA_PORT || '5199';
export const STUB_SUPABASE_URL = 'http://127.0.0.1:54321';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export async function withDevServer(fn) {
  const vite = spawn(path.join(root, 'node_modules/.bin/vite'), ['--port', PORT, '--host', '127.0.0.1', '--strictPort'], {
    cwd: root,
    env: { ...process.env, VITE_SUPABASE_URL: STUB_SUPABASE_URL, VITE_SUPABASE_ANON_KEY: 'stub-anon-key', VITE_FACE_SERVICE_URL: '' },
    stdio: 'ignore',
    detached: true,
  });
  try {
    for (let i = 0; i < 90; i += 1) {
      try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 1000));
    }
    return await fn(`http://127.0.0.1:${PORT}`);
  } finally {
    try { process.kill(-vite.pid, 'SIGTERM'); } catch { vite.kill('SIGTERM'); }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...args] = process.argv.slice(2);
  const code = await withDevServer((baseUrl) => new Promise((res) => {
    const p = spawn(cmd, args, { stdio: 'inherit', env: { ...process.env, QA_BASE_URL: baseUrl } });
    p.on('exit', (c) => res(c ?? 1));
  }));
  process.exit(code);
}
