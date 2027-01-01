// Un cookie sans date, donné UNE fois dans une vraie fenêtre de Chromium, se relit-il une fois la fenêtre fermée ? Chromium et un faux site.
import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const executer = promisify(execFile), pause = ms => new Promise(ok => setTimeout(ok, ms)), windows = process.platform === 'win32';
let visites = [], donner = false;
const site = createServer((req, res) => {
  if (req.url === '/') visites.push(`${/Headless/.test(req.headers['user-agent']) ? 'sans fenêtre' : 'fenêtre'} « ${req.headers.cookie ?? ''} »`);
  res.writeHead(200, { 'Content-Type': 'text/html', ...(donner && req.url === '/' ? { 'Set-Cookie': ['sans-date=ami; Path=/', 'avec-date=ami; Path=/; Max-Age=86400'] } : {}) }).end('<title>Faux site</title><h1>Faux site</h1>');
  if (req.url === '/') donner = false;
});
await new Promise(ok => site.listen(0, '127.0.0.1', ok));
const adresse = `http://127.0.0.1:${site.address().port}/`;
if (windows) await executer('icacls', [dirname(chromium.executablePath()), '/grant', '*S-1-15-2-1:(OI)(CI)(RX)', '*S-1-15-2-2:(OI)(CI)(RX)', '/T', '/C', '/Q']);
const lire = profil => ['Preferences', 'Secure Preferences'].map(f => { const c = join(profil, 'Default', f); return existsSync(c) ? `${f} ${JSON.stringify(JSON.parse(readFileSync(c, 'utf8')).session ?? null)}` : `${f} absent`; }).join(' · ');
const onglets = profil => readdirSync(profil, { recursive: true }).map(String).filter(n => /session|tabs_/i.test(n) && !/component|safe/i.test(n)).join(', ') || 'rien';
const oublier = profil => { for (const nom of ['Sessions', 'Sessions_Encrypted', 'Current Session', 'Current Tabs', 'Last Session', 'Last Tabs']) rmSync(join(profil, 'Default', nom), { recursive: true, force: true }); };
const ouvrir = (profil, plus) => chromium.launchPersistentContext(profil, { headless: true, channel: 'chromium', args: plus });
const preparer = {
  'réglage écrit par Chromium': async profil => {
    const contexte = await ouvrir(profil, []), page = await contexte.newPage();
    await page.goto('chrome://settings/onStartup');
    console.log('   posé :', JSON.stringify(await page.evaluate(() => chrome.settingsPrivate.setPref('session.restore_on_startup', 1).then(() => chrome.settingsPrivate.getPref('session.restore_on_startup')))));
    await contexte.close();
  },
};
preparer['réglage écrit par Chromium, une seconde fois'] = preparer['réglage écrit par Chromium'];
for (const [nom, prepare] of Object.entries(preparer)) {
  console.log(`\n== ${nom}`);
  try {
    const profil = resolve('profils', String(Math.random()).slice(2)), plus = nom.startsWith('option') ? ['--restore-last-session'] : [];
    const debut = Date.now(); await prepare(profil); console.log('   préparé en', Date.now() - debut, 'ms ·', lire(profil));
    console.log('   onglets rangés :', onglets(profil)); oublier(profil); console.log('   après oubli :', onglets(profil));
    visites = []; donner = true;
    const p = spawn(chromium.executablePath(), [`--user-data-dir=${profil}`, '--no-first-run', '--no-default-browser-check', '--password-store=basic', '--use-mock-keychain', '--disable-infobars', ...plus, ...(windows ? [] : ['--no-sandbox']), '--new-window', adresse], { stdio: 'ignore' });
    const fini = new Promise(ok => p.once('close', ok));
    for (let i = 0; !visites.length && i < 300; i++) await pause(100);
    await pause(2500);
    if (windows) await executer('powershell.exe', ['-NoProfile', '-Command', `$null=(Get-Process -Id ${p.pid}).CloseMainWindow()`]); else p.kill('SIGTERM');
    await Promise.race([fini, pause(20_000)]);
    console.log('   fenêtre fermée :', p.exitCode, '·', lire(profil));
    if (nom.startsWith('fichier')) await prepare(profil);
    console.log('   onglets rangés :', onglets(profil)); oublier(profil);
    const contexte = await chromium.launchPersistentContext(profil, { headless: true, channel: 'chromium', args: plus, proxy: { server: 'http://127.0.0.1:9' } });
    await contexte.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '' }));
    await (await contexte.newPage()).goto(adresse);
    console.log('   relus :', (await contexte.storageState()).cookies.filter(c => c.name.endsWith('-date')).map(c => c.name).join(', ') || 'rien', '· pages', contexte.pages().map(x => x.url()).join(' '), '· visites', visites.join(' ; '));
    await contexte.close();
  } catch (erreur) { console.log('   RATÉ :', erreur.message); }
}
process.exit(0);
