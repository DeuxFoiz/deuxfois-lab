// Une vraie fenêtre de Chromium sous Windows : quelle façon de l'ouvrir charge la page ? Rien d'autre que Chromium et un faux site.
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const executer = promisify(execFile), pause = ms => new Promise(ok => setTimeout(ok, ms));
const powershell = async c => (await executer('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', c])).stdout.trim();
const captures = resolve('captures'); mkdirSync(captures, { recursive: true });
const ecran = nom => powershell(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $e=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $e.Width,$e.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($e.Location,[System.Drawing.Point]::Empty,$e.Size); $i.Save('${join(captures, nom)}.png')`);
const demandes = [];
const site = createServer((req, res) => { demandes.push(req.url); res.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Faux site</title><h1>Faux site</h1>'); });
await new Promise(ok => site.listen(0, '127.0.0.1', ok));
const base = ['--no-first-run', '--no-default-browser-check', '--password-store=basic', '--use-mock-keychain', '--new-window'];
const facons = {
  'telle quelle': {}, 'sans preferences': { nu: true }, 'sans trousseau': { args: ['--no-first-run', '--no-default-browser-check', '--new-window'] },
  'sans carte': { plus: ['--disable-gpu'] }, 'sans bac': { plus: ['--no-sandbox'] }, 'mode essai': { plus: ['--test-type'] }, 'sans tuyau': { stdio: 'ignore' },
};
for (const [nom, { nu, args = base, plus = [], stdio = ['ignore', 'ignore', 'pipe'] }] of Object.entries(facons)) {
  const profil = resolve('profils', nom.replaceAll(' ', '-')); mkdirSync(join(profil, 'Default'), { recursive: true });
  if (!nu) writeFileSync(join(profil, 'Default', 'Preferences'), JSON.stringify({ session: { restore_on_startup: 1 } }));
  const debut = Date.now(), chemin = `/${nom.replaceAll(' ', '-')}`;
  const p = spawn(chromium.executablePath(), [`--user-data-dir=${profil}`, ...args, ...plus, '--enable-logging=stderr', `http://127.0.0.1:${site.address().port}${chemin}`], { stdio });
  let dit = ''; p.stderr?.on('data', m => { dit += m; });
  while (!demandes.includes(chemin) && Date.now() - debut < 40_000) await pause(100);
  const ms = Date.now() - debut; await pause(1500); await ecran(chemin.slice(1));
  console.log(`\n== ${nom} : ${demandes.includes(chemin) ? `page demandée en ${ms} ms` : 'JAMAIS demandée'}\n${dit.slice(0, 1800)}`);
  await executer('taskkill', ['/PID', String(p.pid), '/T', '/F']).catch(() => undefined); await pause(500);
}
process.exit(0);
