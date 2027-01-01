// Un cookie sans date, reçu dans une vraie fenêtre de Chromium, se relit-il une fois la fenêtre fermée ? Chromium et un faux site, rien d'autre.
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const executer = promisify(execFile), pause = ms => new Promise(ok => setTimeout(ok, ms));
const site = createServer((req, res) => { if (req.url === '/') demandes++; res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': ['sans-date=ami; Path=/', 'avec-date=ami; Path=/; Max-Age=86400'] }).end('<title>Faux site</title><h1>Faux site</h1>'); });
let demandes = 0;
await new Promise(ok => site.listen(0, '127.0.0.1', ok));
const adresse = `http://127.0.0.1:${site.address().port}/`;
if (process.platform === 'win32') await executer('icacls', [dirname(chromium.executablePath()), '/grant', '*S-1-15-2-1:(OI)(CI)(RX)', '*S-1-15-2-2:(OI)(CI)(RX)', '/T', '/C', '/Q']);
const lirePreference = profil => { for (const f of ['Preferences', 'Secure Preferences']) { const c = join(profil, 'Default', f); if (existsSync(c)) console.log(`   ${f} :`, JSON.stringify(JSON.parse(readFileSync(c, 'utf8')).session ?? null)); } };
const preferer = profil => {
  const c = join(profil, 'Default', 'Preferences'); mkdirSync(dirname(c), { recursive: true });
  const p = existsSync(c) ? JSON.parse(readFileSync(c, 'utf8')) : {};
  writeFileSync(c, JSON.stringify({ ...p, session: { ...p.session, restore_on_startup: 1 } }));
};
for (const [nom, { preference, option }] of Object.entries({ 'le réglage': { preference: true }, 'l’option': { option: true }, 'les deux': { preference: true, option: true } })) {
  const profil = resolve('profils', String(Math.random()).slice(2)), plus = option ? ['--restore-last-session'] : [];
  if (preference) preferer(profil);
  const avant = demandes;
  const p = spawn(chromium.executablePath(), [`--user-data-dir=${profil}`, '--no-first-run', '--no-default-browser-check', '--password-store=basic', '--use-mock-keychain', '--disable-infobars', ...plus, '--new-window', adresse], { stdio: 'ignore' });
  const fini = new Promise(ok => p.once('close', ok));
  for (let i = 0; demandes === avant && i < 300; i++) await pause(100);
  await pause(2500);
  if (process.platform === 'win32') await executer('powershell.exe', ['-NoProfile', '-Command', `$null=(Get-Process -Id ${p.pid}).CloseMainWindow()`]); else p.kill('SIGTERM');
  await Promise.race([fini, pause(20_000)]);
  console.log(`\n== ${nom} : fenêtre fermée (${p.exitCode})`); lirePreference(profil);
  if (preference) preferer(profil);
  rmSync(join(profil, 'Default', 'Sessions'), { recursive: true, force: true });
  const contexte = await chromium.launchPersistentContext(profil, { headless: true, channel: 'chromium', args: plus });
  await contexte.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '' }));
  await (await contexte.newPage()).goto(adresse);
  console.log('   relus :', (await contexte.storageState()).cookies.map(c => c.name).join(', ') || 'rien', '· pages', contexte.pages().length);
  await contexte.close();
}
site.close(); process.exit(0);
