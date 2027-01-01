/**
 * Essai de Deuxfois lab sur un vrai Windows : installer, discuter, ouvrir un terminal, fermer, comme quelqu'un qui le télécharge.
 * Un faux modèle répond sur la machine ; aucune clé, aucune donnée personnelle. Chaque situation est jugée à part : une panne n'arrête pas les autres.
 *
 *   node essai-windows.mjs --app <programme installé> --dans <dossier vide> [--situation <1 à 5>]
 *
 * `--situation` : celle-là seulement, après la première configuration ; cinq machines les jouent alors en même temps.
 */
import { execFile, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as ecoute } from 'node:net';
import { delimiter, join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';

const option = nom => { const i = process.argv.indexOf(nom); if (i < 0 || !process.argv[i + 1]) throw new Error(`Option requise : ${nom}`); return resolve(process.argv[i + 1]); };
const app = option('--app'), base = option('--dans');
const dossiers = Object.fromEntries(['profil', 'maison', 'notes', 'captures'].map(nom => [nom, join(base, nom)]));
for (const dossier of Object.values(dossiers)) mkdirSync(dossier, { recursive: true });
const OUVRIR_MS = 60_000, FERMER_MS = 30_000, FICHIER_TENU_MS = 1_200;
const resultats = [];
const seule = process.argv.includes('--situation') ? process.argv[process.argv.indexOf('--situation') + 1] : undefined;

const executer = promisify(execFile);
const powershell = async commande => (await executer('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', commande], { windowsHide: true, timeout: 60_000 })).stdout.trim();
/** Tout l'écran : les boîtes de dialogue du système n'apparaissent pas dans une capture de la page. */
const nomDeFichier = nom => nom.normalize('NFD').replace(/[^A-Za-z0-9]+/g, '-');
const ecran = nom => powershell(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $e=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $e.Width,$e.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen($e.Location,[System.Drawing.Point]::Empty,$e.Size); $i.Save('${join(dossiers.captures, `${nomDeFichier(nom)}.png`)}')`).catch(error => console.error('Capture impossible :', error.message));
const attendre = async (vrai, quoi, ms = 20_000) => { for (const limite = Date.now() + ms; Date.now() < limite; await pause(100)) { const vu = await vrai(); if (vu) return vu; } throw new Error(`Jamais arrivé : ${quoi}`); };
const portLibre = () => new Promise(ok => { const s = ecoute().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// --- Le faux modèle
const REPONSE = 'Réponse du faux modèle local.';
const modele = createServer((req, res) => {
  let texte = '';
  req.on('data', m => { texte += m; }).on('end', () => {
    const json = corps => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corps)); };
    if (req.url === '/v1/models') { json({ object: 'list', data: [{ id: 'faux-modele', object: 'model' }] }); return; }
    if (req.url !== '/v1/chat/completions') { res.writeHead(404).end(); return; }
    const commun = { id: 'essai', created: 0, model: 'faux-modele' }, usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
    if (!JSON.parse(texte).stream) { json({ ...commun, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: REPONSE }, finish_reason: 'stop' }], usage }); return; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const dire = (delta, fin = null) => res.write(`data: ${JSON.stringify({ ...commun, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: fin }], ...(fin ? { usage } : {}) })}\n\n`);
    dire({ role: 'assistant', content: REPONSE }); dire({}, 'stop'); res.end('data: [DONE]\n\n');
  });
});
await new Promise(ok => modele.listen(0, '127.0.0.1', ok));

// --- L'application
const portRA = await portLibre();
writeFileSync(join(dossiers.profil, 'bureau.json'), JSON.stringify({ coffre: dossiers.notes, port: portRA, sansBacASable: true, integrationRefusee: 'essai', misesAJourAutomatiques: false }));
// Comme chez quelqu'un qui n'est pas développeur : ni Node ni npm dans le PATH.
const cheminSansNode = (process.env.Path ?? process.env.PATH).split(delimiter).filter(dossier => !['node.exe', 'npm.cmd'].some(nom => existsSync(join(dossier, nom)))).join(delimiter);
const env = Object.fromEntries(Object.entries(process.env).filter(([nom]) => !/^(path|github_.*|actions_.*|runner_.*)$/i.test(nom)));
Object.assign(env, { Path: cheminSansNode, RA_COMPANION_HOME: join(dossiers.maison, 'companion'), RA_SECRETS_HOME: join(dossiers.maison, 'secrets') });

async function ouvrir() {
  const portCdp = await portLibre();
  const enfant = spawn(app, [`--remote-debugging-port=${portCdp}`, `--user-data-dir=${dossiers.profil}`, '--lang=fr'], { env, cwd: base, stdio: ['ignore', 'pipe', 'pipe'] });
  let sortie = ''; for (const flux of [enfant.stdout, enfant.stderr]) flux.on('data', m => { sortie += m; });
  let navigateur;
  try {
    await attendre(async () => {
      if (enfant.exitCode !== null) throw new Error(`L’application s’est arrêtée (${enfant.exitCode}).\n${sortie}`);
      return (await fetch(`http://127.0.0.1:${portCdp}/json/list`).then(r => r.json(), () => [])).some(({ url }) => url === `http://127.0.0.1:${portRA}/`);
    }, 'la page du moteur', OUVRIR_MS);
    navigateur = await chromium.connectOverCDP(`http://127.0.0.1:${portCdp}`);
    const page = await attendre(() => navigateur.contexts()[0].pages().find(une => une.url() === `http://127.0.0.1:${portRA}/`), 'la fenêtre');
    page.setDefaultTimeout(20_000);
    await page.locator('.atelier-dock .dv-tab:visible, #ra-accueil').first().waitFor();
    // À la réouverture, « Quoi de neuf » se pose sur l'atelier : on le ferme comme le ferait une personne.
    if (!await page.locator('#ra-accueil').count()) await page.getByRole('button', { name: /^C.est parti$/ }).click({ timeout: 4_000 }).catch(() => undefined);
    return { enfant, page, navigateur, sortie: () => sortie };
  } catch (error) { await navigateur?.close().catch(() => undefined); await tuer(enfant); throw new Error(`${error.message}\n${sortie}`); }
}
const tuer = enfant => enfant.exitCode === null ? executer('taskkill', ['/PID', String(enfant.pid), '/T', '/F']).catch(() => undefined) : Promise.resolve();
const partie = (enfant, ms) => attendre(() => enfant.exitCode !== null, 'la fin de l’application', ms).then(() => true, () => false);
/** La croix de la fenêtre : Windows envoie le même message. */
const cliquerLaCroix = enfant => powershell(`(Get-Process -Id ${enfant.pid}).CloseMainWindow()`);

// --- Les gestes
async function premiereConfiguration(page) {
  await page.getByRole('button', { name: 'Commencer' }).click();
  await page.getByRole('heading', { name: 'Comment aimez-vous travailler ?' }).waitFor();
  await page.getByRole('button', { name: 'Continuer', exact: true }).click();
  await page.getByRole('radio', { name: /IA locale/ }).click();
  await page.getByRole('button', { name: 'Continuer', exact: true }).click();
  await page.getByText('Elle tourne à une autre adresse').click();
  await page.getByLabel('Adresse ou port').fill(String(modele.address().port));
  await page.getByRole('button', { name: 'Chercher', exact: true }).click();
  await page.getByText('avec 1 modèle.').waitFor();
  await page.getByLabel(/^Modèle/).click();
  await page.getByText('faux-modele').last().click();
  await page.getByRole('button', { name: 'Essayer' }).click();
  await page.getByRole('heading', { name: 'C’est prêt' }).waitFor();
  await page.getByRole('button', { name: 'Continuer', exact: true }).click();
  await page.getByRole('button', { name: 'Continuer sans rien ajouter' }).click();
  await page.getByRole('button', { name: 'Entrer dans Deuxfois lab' }).click();
  await page.locator('#ra-accueil').waitFor({ state: 'detached' });
}
/** Une discussion neuve et une discussion reprise n'ont pas le même champ. */
const saisie = page => page.locator('#draft-message:visible').or(page.getByPlaceholder(/^Écrire à l.orchestrateur/).locator('visible=true')).first();
async function envoyer(page, message) {
  await saisie(page).fill(message);
  await page.getByRole('button', { name: /^Envoyer/ }).click();
  await page.getByText(message).first().waitFor();
}
function discussions(dossier = join(dossiers.notes, '.research-assistant', 'discussions')) {
  if (!existsSync(dossier)) return [];
  return readdirSync(dossier, { recursive: true }).map(nom => join(dossier, String(nom))).filter(la => /[0-9a-f-]{36}\.json$/.test(la)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
}
const ecrite = message => attendre(() => discussions().some(la => { try { return readFileSync(la, 'utf8').includes(message); } catch { return false; } }), `« ${message} » dans le fichier de la discussion`, 15_000);
async function commande(page, nom) {
  // Par le bouton : dans un terminal, Ctrl+P va au programme.
  await page.getByRole('button', { name: /Chercher ou ouvrir/ }).click();
  await page.locator('.atelier-palette input').fill(`>${nom}`);
  await page.keyboard.press('Enter');
  await page.locator('.atelier-palette').waitFor({ state: 'detached' });
}
async function ouvrirUnTerminal(page) {
  await commande(page, 'ouvrir un terminal');
  await page.locator('.atelier-terminal .xterm:visible').first().waitFor();
  await attendre(async () => (await page.locator('.atelier-terminal:visible').first().innerText()).includes('>'), 'l’invite du terminal');
}
/** Un terminal se voit seulement là où se trouve sa propre fenêtre de l'atelier. Rend ceux qui débordent sur une autre. */
const terminauxMalPlaces = page => page.evaluate(() => [...document.querySelectorAll('.atelier-terminal')].flatMap(terminal => {
  const { x, y, width, height } = terminal.getBoundingClientRect();
  if (width < 20 || height < 20) return [];
  const dessus = document.elementFromPoint(x + width / 2, y + height / 2);
  if (!dessus || !terminal.contains(dessus)) return [];
  const sous = [...document.querySelectorAll('.dv-groupview')].find(groupe => { const c = groupe.getBoundingClientRect(); return x + width / 2 > c.left && x + width / 2 < c.right && y + height / 2 > c.top && y + height / 2 < c.bottom; });
  const actif = sous?.querySelector('.dv-active-tab')?.textContent?.trim() ?? '(aucun)';
  return /terminal/i.test(actif) ? [] : [{ actif, x, y, width, height }];
}));

// --- Les situations
async function situation(nom, faire) {
  // La première prépare les autres : elle se joue toujours.
  if (seule && !nom.startsWith('1 ') && !nom.startsWith(`${seule} `)) return;
  const debut = Date.now(); let ouverte;
  try {
    const note = await faire(async () => { ouverte = await ouvrir(); return ouverte; });
    resultats.push({ nom, reussi: true, secondes: Math.round((Date.now() - debut) / 1000), ...(note ? { note } : {}) });
  } catch (error) {
    await ecran(`ECHEC ${nom}`);
    resultats.push({ nom, reussi: false, secondes: Math.round((Date.now() - debut) / 1000), raison: String(error.message).slice(0, 1500), application: ouverte?.sortie().slice(-1500) });
  } finally {
    await ouverte?.navigateur.close().catch(() => undefined);
    if (ouverte) await tuer(ouverte.enfant);
    await pause(1500);
    console.log(JSON.stringify(resultats.at(-1), null, 2));
  }
}
async function fermerParLaCroix({ enfant }) {
  const debut = Date.now();
  await cliquerLaCroix(enfant);
  if (!await partie(enfant, FERMER_MS)) throw new Error(`La fenêtre est encore ouverte ${FERMER_MS / 1000} s après la croix.`);
  return `fermée en ${Date.now() - debut} ms`;
}

await situation('1 première configuration, discussion, fermeture', async demarrer => {
  const ouverte = await demarrer(), { page } = ouverte;
  await premiereConfiguration(page);
  await envoyer(page, 'Bonjour depuis Windows');
  await page.getByText(REPONSE).first().waitFor();
  await ecrite('Bonjour depuis Windows');
  await ecran('1 discussion');
  return fermerParLaCroix(ouverte);
});
await situation('2 discussion écrite pendant qu’un autre programme tient son fichier', async demarrer => {
  const { page } = await demarrer();
  const [fichier] = discussions();
  if (!fichier) throw new Error('Aucune discussion sur le disque.');
  // Ouvert en lecture sans laisser le remplacer, comme le fait un antivirus ou une synchronisation.
  const tenir = spawn('powershell.exe', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${fichier}','Open','Read','ReadWrite'); Write-Output tenu; $null=[Console]::In.ReadLine(); Start-Sleep -Milliseconds ${FICHIER_TENU_MS}; $f.Close()`], { stdio: ['pipe', 'pipe', 'ignore'] });
  await new Promise((ok, non) => { tenir.stdout.once('data', ok); tenir.once('exit', () => non(new Error('Le fichier n’a pas pu être tenu.'))); });
  await saisie(page).waitFor();
  tenir.stdin.write('\n');
  await envoyer(page, 'Écrit malgré le verrou');
  await ecrite('Écrit malgré le verrou');
  const erreur = await page.getByText(/EPERM|EBUSY|operation not permitted/).count();
  await ecran('2 fichier tenu');
  if (erreur) throw new Error('L’écran montre une erreur d’écriture.');
});
await situation('3 terminal : jamais par-dessus un autre onglet', async demarrer => {
  const { page, enfant } = await demarrer();
  const controler = async quand => { await pause(600); const vus = await terminauxMalPlaces(page); if (vus.length) throw new Error(`Terminal par-dessus un autre onglet, ${quand} : ${JSON.stringify(vus)}`); };
  await ouvrirUnTerminal(page);
  await ecran('3 terminal ouvert');
  await controler('à l’ouverture');
  await commande(page, 'Configuration'); await controler('Configuration ouverte');
  await commande(page, 'Masquer les terminaux'); await controler('terminaux masqués');
  await commande(page, 'Montrer les terminaux'); await controler('terminaux remontrés');
  await ouvrirUnTerminal(page); await controler('deuxième terminal');
  for (const [largeur, hauteur] of [[900, 600], [1400, 900]]) { await powershell(`Add-Type -Name F -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern bool MoveWindow(System.IntPtr h,int x,int y,int l,int a,bool r);'; $null=[W.F]::MoveWindow((Get-Process | Where-Object { $_.MainWindowTitle -and $_.Path -eq '${app}' } | Select-Object -First 1).MainWindowHandle,0,0,${largeur},${hauteur},$true)`); await controler(`fenêtre en ${largeur} × ${hauteur}`); }
  await ecran('3 terminal fin');
  // Le cas d'un vrai testeur : le moteur disparaît pendant qu'une page et un terminal sont ouverts, puis on ferme le terminal.
  await commande(page, 'Configuration');
  await powershell(`Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${enfant.pid} -and $_.CommandLine -like '*moteur.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`);
  await pause(4000); await ecran('3 moteur mort');
  await controler('moteur arrêté');
  for (const fermer of await page.getByRole('button', { name: /^Fermer Terminal/ }).all()) await fermer.click({ timeout: 3000, force: true }).catch(() => undefined);
  await ecran('3 terminal ferme sans moteur');
  await controler('terminal fermé sans moteur');
});
await situation('4 fermeture avec un terminal ouvert', async demarrer => {
  const ouverte = await demarrer();
  await ouvrirUnTerminal(ouverte.page);
  await commande(ouverte.page, 'Configuration');
  return fermerParLaCroix(ouverte);
});
await situation('5 fermeture avec un moteur bloqué', async demarrer => {
  const { enfant } = await demarrer();
  // Le moteur est figé par Windows lui-même : il ne répondra plus à aucune demande.
  const fige = await powershell(`$m=Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${enfant.pid} -and $_.CommandLine -like '*moteur.mjs*' }; if (-not $m) { exit 1 }; Add-Type -Name N -Namespace W -MemberDefinition '[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(System.IntPtr h);'; $null=[W.N]::NtSuspendProcess((Get-Process -Id $m.ProcessId).Handle); $m.ProcessId`);
  await cliquerLaCroix(enfant);
  // Une ou deux questions se suivent : la page muette, puis l'arrêt refusé. Chacune est captée.
  for (let tour = 1; tour <= 4; tour++) {
    if (await partie(enfant, 12_000)) return `fermée au tour ${tour}, moteur ${fige}`;
    await ecran(`5 question ${tour}`);
    if (tour > 1) await powershell(`Add-Type -AssemblyName System.Windows.Forms; $null=(New-Object -ComObject WScript.Shell).AppActivate(${enfant.pid}); [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')`).catch(() => undefined);
  }
  throw new Error('Aucune réponse ne permet de fermer la fenêtre.');
});

modele.close(); modele.closeAllConnections();
// Le journal du moteur dit à quelle étape un arrêt a échoué.
const maison = join(dossiers.maison, 'companion');
if (existsSync(maison)) for (const nom of readdirSync(maison, { recursive: true }).map(String).filter(nom => /moteur-onglet.*\.log$/.test(nom))) copyFileSync(join(maison, nom), join(dossiers.captures, nom.replaceAll(/[\\/]/g, '_')));
writeFileSync(join(dossiers.captures, 'resultats.json'), JSON.stringify(resultats, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, ['| Situation | Résultat | Détail |', '|---|---|---|', ...resultats.map(({ nom, reussi, note, raison = '' }) => `| ${nom} | ${reussi ? 'réussi' : '**échec**'} | ${(note ?? raison.split('\n')[0]).replaceAll('|', '/')} |`)].join('\n'), { flag: 'a' });
// Une machine qui joue une seule situation répond d'elle ; la première a la sienne.
const juges = seule ? resultats.filter(({ nom }) => nom.startsWith(`${seule} `)) : resultats;
process.exit(juges.length && juges.every(({ reussi }) => reussi) ? 0 : 1);
