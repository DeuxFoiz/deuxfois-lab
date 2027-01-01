// Un programme qui a ouvert puis fermé un terminal finit-il tout seul sous Windows ? Une façon de fermer par essai.
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const FACONS = ['taskkill', 'taskkill-kill-a-la-fin', 'exit-tape', 'exit-tape-kill-a-la-fin'];
const pause = ms => new Promise(ok => setTimeout(ok, ms));
const facon = process.argv[2];

if (facon) {
  const pty = createRequire(import.meta.url)('@lydell/node-pty').spawn(process.env.ComSpec, [], { name: 'xterm-256color', cols: 80, rows: 24, cwd: process.cwd(), env: process.env });
  pty.onData(() => undefined);
  if (facon.endsWith('kill-a-la-fin')) pty.onExit(() => pty.kill());
  const fini = new Promise(ok => pty.onExit(ok));
  await pause(2000);
  pty.write(facon.startsWith('exit') ? 'exit\r' : 'ping -n 60 127.0.0.1\r');
  await pause(1500);
  if (facon.startsWith('taskkill')) execFileSync('taskkill', ['/PID', String(pty.pid), '/T', '/F']);
  const vu = await Promise.race([fini.then(() => 'oui'), pause(3000).then(() => 'non')]);
  console.log(`FERME ${Date.now()} fin annoncée : ${vu}`);
} else {
  const essais = await Promise.all(FACONS.map(nom => new Promise(ok => {
    const enfant = spawn(process.execPath, [fileURLToPath(import.meta.url), nom]);
    let sortie = '', ferme;
    const lire = bout => { sortie += bout; const lu = /FERME (\d+)/.exec(sortie); if (lu) ferme ??= Number(lu[1]); };
    enfant.stdout.on('data', lire); enfant.stderr.on('data', lire);
    const limite = setTimeout(() => { enfant.kill('SIGKILL'); ok({ nom, fini: 'JAMAIS (30 s)', sortie: sortie.trim() }); }, 30_000);
    enfant.on('exit', code => { clearTimeout(limite); ok({ nom, fini: ferme ? `${Date.now() - ferme} ms après` : 'avant la fin', code, sortie: sortie.trim() }); });
  })));
  console.log(JSON.stringify(essais, null, 2));
  process.exit(0);
}
