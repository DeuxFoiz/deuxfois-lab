/**
 * Essai de Deuxfois lab sur un vrai Windows : installer, discuter, ouvrir un terminal, fermer, comme quelqu'un qui le télécharge.
 * Un faux modèle répond sur la machine ; aucune clé, aucune donnée personnelle. Chaque situation est jugée à part : une panne n'arrête pas les autres.
 *
 *   node essai-windows.mjs --app <programme installé> --dans <dossier vide> [--situation <1 à 14>]
 *
 * `--situation` : celle-là seulement, après la première configuration ; les machines les jouent alors en même temps.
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
/** Les erreurs internes de la page pendant la situation en cours : relevées, sans la faire échouer. */
const alertes = new Set();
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
    const messages = JSON.parse(texte).messages ?? [], derniere = JSON.stringify(messages.findLast(({ role }) => role === 'user') ?? '');
    if (JSON.stringify(messages.filter(({ role }) => role === 'user').slice(-2)).includes('longue réponse')) {
      let i = 0; dire({ role: 'assistant', content: '' });
      const debit = setInterval(() => { for (let n = 0; n < 20; n++) dire({ content: `mot ${i++} ` }); if (i >= 2000) { clearInterval(debit); dire({}, 'stop'); res.end('data: [DONE]\n\n'); } }, 20);
      res.on('close', () => clearInterval(debit)); return;
    }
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
    const noter = texte => { if (alertes.size < 30) alertes.add(String(texte).slice(0, 400)); };
    page.on('pageerror', error => noter(`exception : ${error.stack ?? error.message}`)); page.on('console', dit => { if (dit.type() === 'error') noter(`console : ${dit.text()} ${dit.location().url ?? ''}`); });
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
  // Quatre écrans : l'espace, l'appel, qui répond, tout ce qui est là.
  let vus = 0;
  const suivant = async (titre, nom) => { await page.getByRole('heading', { name: titre }).waitFor(); await ecran(`1 accueil ${++vus}`); if (nom) await page.getByRole('button', { name: nom, exact: true }).click(); };
  await suivant('Un mini OS, pour vous et vos agents', 'Continuer');
  await suivant('Dites-le, l’écran le fait.', 'Plus tard');
  await suivant('Ce qui est long, les agents s’en chargent.');
  await page.getByRole('button', { name: /J’ai déjà un programme ailleurs/ }).click();
  await page.getByText('Il tourne à une autre adresse').click();
  await page.getByLabel('Adresse ou port').fill(String(modele.address().port));
  await page.getByRole('button', { name: 'Chercher', exact: true }).click();
  await page.getByText('avec 1 modèle.').waitFor();
  await page.getByLabel(/^Modèle/).click();
  await page.getByText('faux-modele').last().click();
  await page.getByRole('button', { name: 'Commencer', exact: true }).click();
  await suivant('Et tout est déjà là.', 'Entrer');
  await page.locator('#ra-accueil').waitFor({ state: 'detached' });
}
/** Une discussion neuve et une discussion reprise n'ont pas le même champ. */
const saisie = page => page.locator('#draft-message:visible').or(page.getByPlaceholder(/^Écrire à /).locator('visible=true')).first();
async function envoyer(page, message, clickCount = 1) {
  await saisie(page).fill(message);
  await page.getByRole('button', { name: /^Envoyer/ }).click({ clickCount });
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
const pannes = join(dossiers.notes, '.research-assistant', 'logs');
const plantages = () => existsSync(pannes) ? readdirSync(pannes).filter(nom => nom.startsWith('crash-')) : [];
async function situation(nom, faire) {
  // La première prépare les autres : elle se joue toujours.
  if (seule && !nom.startsWith('1 ') && !nom.startsWith(`${seule} `)) return;
  const debut = Date.now(), connus = new Set(plantages()); let ouverte; alertes.clear();
  try {
    const note = await faire(async () => { ouverte = await ouvrir(); return ouverte; });
    resultats.push({ nom, reussi: true, secondes: Math.round((Date.now() - debut) / 1000), ...(note ? { note } : {}) });
  } catch (error) {
    await ecran(`ECHEC ${nom}`);
    resultats.push({ nom, reussi: false, secondes: Math.round((Date.now() - debut) / 1000), raison: String(error.message).slice(0, 6000), application: ouverte?.sortie().slice(-1500) });
  } finally {
    await ouverte?.navigateur.close().catch(() => undefined);
    if (ouverte) await tuer(ouverte.enfant);
    await pause(1500);
    if (alertes.size) resultats.at(-1).alertes = [...alertes];
    // Un moteur tombé puis relancé ne se voit pas toujours à l'écran : c'est un échec quand même.
    const tombes = plantages().filter(nom => !connus.has(nom));
    if (tombes.length) Object.assign(resultats.at(-1), { reussi: false, raison: [resultats.at(-1).raison, ...tombes.map(nom => `Le moteur est tombé : ${readFileSync(join(pannes, nom), 'utf8').slice(0, 1500)}`)].filter(Boolean).join('\n') });
    console.log(JSON.stringify(resultats.at(-1), null, 2));
  }
}
async function fermerParLaCroix({ enfant }) {
  const debut = Date.now();
  await cliquerLaCroix(enfant);
  if (!await partie(enfant, FERMER_MS)) {
    const retenu = readdirSync(dossiers.maison, { recursive: true }).map(String).filter(nom => nom.endsWith('.log')).flatMap(nom => readFileSync(join(dossiers.maison, nom), 'utf8').split('\n').filter(ligne => ligne.startsWith('[fermeture]')));
    throw new Error(`La fenêtre est encore ouverte ${FERMER_MS / 1000} s après la croix. ${retenu.join(' | ')}`);
  }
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

// --- Un peu de tout, et la charge
/** La réponse est écrite et le tour est fini : le geste suivant ne coupe rien. */
const envoyerEtFinir = async (page, message, clics) => {
  const reponses = () => discussions().reduce((n, la) => { try { return n + readFileSync(la, 'utf8').split(REPONSE).length - 1; } catch { return n; } }, 0), avant = reponses();
  await envoyer(page, message, clics);
  await attendre(() => reponses() > avant, `réponse à « ${message} »`, 30_000);
  await attendre(async () => !await page.getByRole('button', { name: /^Arrêter l.exécution/ }).count(), `fin du tour « ${message} »`, 30_000);
};
const NOTE = '.atelier-note .cm-content:visible';
const gabarit = async (largeur, hauteur) => { await powershell(`Add-Type -Name F -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern bool MoveWindow(System.IntPtr h,int x,int y,int l,int a,bool r);'; $null=[W.F]::MoveWindow((Get-Process | Where-Object { $_.MainWindowTitle -and $_.Path -eq '${app}' } | Select-Object -First 1).MainWindowHandle,0,0,${largeur},${hauteur},$true)`); await pause(500); };
/** Les textes dessinés l'un sur l'autre, et ceux qu'une colonne trop étroite met une lettre par ligne. */
const textesIllisibles = page => page.evaluate(() => {
  const vus = [], marche = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = marche.nextNode());) {
    const mot = n.textContent.trim(), hote = n.parentElement;
    if (mot.length < 4 || !hote?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const plage = document.createRange(); plage.selectNodeContents(n);
    let r = plage.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
    // Un texte coupé exprès (« … ») ne compte que pour ce qu'il montre.
    const cadre = hote.getBoundingClientRect();
    if (getComputedStyle(hote).overflowY !== 'visible' && cadre.height < r.height) r = new DOMRect(r.x, r.y, r.width, Math.max(0, cadre.bottom - r.y));
    if (mot.length > 20 && r.height > r.width * 6) { vus.push({ mot: mot.slice(0, 40), hote, r, corps: r.height / 5 }); continue; }
    const dessus = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (!dessus || !(hote.contains(dessus) || dessus.contains(hote))) continue;
    vus.push({ mot: mot.slice(0, 40), hote, r, corps: parseFloat(getComputedStyle(hote).fontSize) });
  }
  const mal = vus.filter(({ r, corps, mot }) => r.width < corps * 1.5 && r.height > corps * 4 && mot.length > 5).map(({ mot }) => `une lettre par ligne : « ${mot} »`);
  for (const [i, a] of vus.entries()) for (const b of vus.slice(i + 1)) {
    if (a.hote === b.hote || a.hote.contains(b.hote) || b.hote.contains(a.hote)) continue;
    const l = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (l > 6 && h > 6 && l * h > 0.25 * Math.min(a.r.width * a.r.height, b.r.width * b.r.height)) mal.push(`superposés : « ${a.mot} » et « ${b.mot} »`);
  }
  return [...new Set(mal)].slice(0, 8);
});
const ecrireUneNote = async (page, texte) => {
  await commande(page, 'Créer une note');
  const champ = page.locator('.atelier-note .cm-content[aria-label*="Sans titre"]:visible').last();
  await champ.focus(); await page.keyboard.insertText(texte); return champ;
};
const notesSurLeDisque = () => readdirSync(dossiers.notes, { recursive: true }).map(String).filter(nom => nom.endsWith('.md') && !/(^|[\\/])\./.test(nom));

await situation('6 tous les écrans, large et étroit', async demarrer => {
  const { page } = await demarrer(), mal = []; let deSuite = 0;
  const ecrans = ['Ouvrir l’Accueil', 'Ouvrir les projets', 'Ouvrir le Kanban de tous les projets', 'Ouvrir la Bibliothèque', 'Ouvrir le Flux', 'Ouvrir le graphe des connaissances', 'Toutes les discussions', 'Ouvrir la page Artefacts', 'Ouvrir la page Assets', 'Ouvrir la page Connaissance', 'Ouvrir la page Attention', 'Ouvrir la page Automatisations', 'Ouvrir la page Nuits', 'Ouvrir la page Système', 'Ouvrir la page Modèles', 'Ouvrir la page Coffre', 'Ouvrir la page Agents', 'Ouvrir la page Workflows', 'Ouvrir la page Journaux', 'Créer une note', 'Chercher partout', 'Raccourcis clavier', 'Configuration'];
  for (const [largeur, hauteur] of [[1024, 720], [800, 600]]) {
    await gabarit(largeur, hauteur);
    for (const nom of ecrans) {
      if (deSuite >= 3) break;
      const debut = Date.now();
      try {
        await commande(page, nom); await pause(900);
        const textes = await textesIllisibles(page); if (textes.length) mal.push(`${nom}, ${largeur} : ${textes.join(' ; ')}`);
        deSuite = 0;
      } catch (error) { mal.push(`${nom}, ${largeur} : ${error.message.split('\n').slice(0, 6).join(' ')}`); deSuite++; await page.keyboard.press('Escape'); }
      await page.screenshot({ path: join(dossiers.captures, `6-${largeur}-${nomDeFichier(nom)}.jpg`), type: 'jpeg', quality: 60, timeout: 5000 }).catch(() => undefined);
      console.log(`${largeur} ${nom} : ${Date.now() - debut} ms`);
    }
  }
  if (mal.length) throw new Error(mal.join('\n'));
});
await situation('7 notes : écrire, renommer, rouvrir, corbeille', async demarrer => {
  let ouverte = await demarrer(), { page } = ouverte;
  await ecrireUneNote(page, '# Café à l’été\n\nUne note écrite sous Windows : é à ç ñ 日本 🙂');
  await page.keyboard.press('Control+s');
  await pause(1500); await ecran('7 enregistrer');
  const champ = page.locator('dialog[open] input:visible').first();
  if (await champ.count()) { await champ.fill('Café à l’été'); await page.keyboard.press('Enter'); }
  await attendre(() => notesSurLeDisque().some(nom => readFileSync(join(dossiers.notes, nom), 'utf8').includes('日本')), 'la note sur le disque');
  // Des noms que Windows refuse : l'application doit le dire, pas perdre la note.
  for (const nom of ['CON', 'a:b', 'point.']) {
    await ecrireUneNote(page, `Nom difficile ${nom}`); await page.keyboard.press('Control+s'); await pause(800);
    const boite = page.locator('dialog[open] input:visible').first();
    if (!await boite.count()) throw new Error(`La fenêtre d'enregistrement ne s'ouvre pas pour ${nom}.`);
    await boite.fill(nom); await page.keyboard.press('Enter');
    // Enregistrée ou refusée, mais dite : jamais une fenêtre muette.
    await attendre(async () => !await boite.count() || await page.locator('dialog[open] [role=alert]:visible').count(), `une réponse pour le nom « ${nom} »`, 15_000);
    await ecran(`7 nom ${nom}`);
    await page.keyboard.press('Escape'); await pause(300);
  }
  // Un autre programme change la note ouverte.
  const la = join(dossiers.notes, notesSurLeDisque().find(nom => readFileSync(join(dossiers.notes, nom), 'utf8').includes('日本')));
  writeFileSync(la, `${readFileSync(la, 'utf8')}\n\nAjout du dehors.`);
  await pause(2500); await ecran('7 change dehors');
  console.log('Notes sur le disque :', JSON.stringify(notesSurLeDisque()));
});
await situation('8 charge : discussions', async demarrer => {
  const ouverte = await demarrer(), { page } = ouverte;
  for (let i = 1; i <= 25; i++) {
    // Un message sur cinq part d'un double-clic : il part une fois, et rien ne l'arrête.
    await envoyerEtFinir(page, `Message de charge ${i}.`, i % 5 === 0 ? 2 : 1);
    if (await page.getByText('Tâche arrêtée').count()) throw new Error(`Le message ${i} s'est arrêté tout seul.`);
  }
  for (const i of [1, 13, 25]) await ecrite(`Message de charge ${i}.`);
  await envoyer(page, 'Donne une longue réponse.');
  await page.getByText('mot 1999').first().waitFor({ timeout: 60_000 });
  for (let i = 1; i <= 6; i++) { await commande(page, 'Nouvelle discussion'); await pause(400); await envoyer(page, `Discussion neuve ${i}`); }
  for (const i of [1, 6]) await ecrite(`Discussion neuve ${i}`);
  await ecran('8 apres la charge');
  return fermerParLaCroix(ouverte);
});
await situation('9 charge : terminaux', async demarrer => {
  const ouverte = await demarrer(), { page } = ouverte;
  for (let i = 0; i < 8; i++) await ouvrirUnTerminal(page);
  await page.locator('.atelier-terminal:visible .xterm').last().click();
  await page.keyboard.insertText('for /L %i in (1,1,20000) do @echo ligne %i'); await page.keyboard.press('Enter');
  await attendre(async () => (await page.locator('.atelier-terminal:visible').last().innerText()).includes('ligne 20000'), 'la fin des 20 000 lignes', 90_000);
  await ecran('9 huit terminaux');
  await page.keyboard.insertText('exit'); await page.keyboard.press('Enter'); await pause(1500);
  await ecran('9 apres exit');
  const note = await fermerParLaCroix(ouverte);
  const restes = await powershell(`(Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'cmd.exe','OpenConsole.exe' -and $_.CreationDate -gt (Get-Date).AddMinutes(-4) -and $_.CommandLine -notlike '*runner*' } | ForEach-Object { $_.Name + ' ' + $_.ProcessId }) -join ', '`);
  return `${note} ; programmes restants : ${restes || 'aucun'}`;
});
await situation('10 ouvrir et fermer six fois, et deux à la fois', async demarrer => {
  const temps = [];
  for (let i = 0; i < 6; i++) { const debut = Date.now(), ouverte = await demarrer(); const pret = Date.now() - debut; temps.push(`${pret} ms, ${await fermerParLaCroix(ouverte)}`); await ouverte.navigateur.close().catch(() => undefined); }
  const ouverte = await demarrer();
  const seconde = spawn(app, [`--user-data-dir=${dossiers.profil}`], { env, cwd: base, stdio: 'ignore' });
  if (!await partie(seconde, 15_000)) throw new Error('Un second lancement ne rend pas la main à la fenêtre ouverte.');
  await ouverte.page.locator('.atelier-dock').first().waitFor();
  await fermerParLaCroix(ouverte);
  return temps.join(' | ');
});
await situation('11 moteur tué, puis redémarré', async demarrer => {
  const ouverte = await demarrer(), { page, enfant, navigateur } = ouverte;
  await powershell(`Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${enfant.pid} -and $_.CommandLine -like '*moteur.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`);
  const bouton = await attendre(async () => { for (const une of navigateur.contexts()[0].pages()) { const b = une.getByRole('button', { name: 'Redémarrer le moteur' }); if (await b.count().catch(() => 0)) return b; } }, 'l’écran « Le moteur s’est arrêté »');
  await ecran('11 moteur arrete'); await bouton.click();
  await attendre(async () => { for (const une of navigateur.contexts()[0].pages()) if (await une.locator('.atelier-dock .dv-tab:visible').count().catch(() => 0)) return true; }, 'l’atelier de retour', 40_000);
  await pause(1500); await ecran('11 de retour');
  await envoyerEtFinir(navigateur.contexts()[0].pages().find(une => une.url().startsWith('http')) ?? page, 'Après le redémarrage');
  return fermerParLaCroix(ouverte);
});
await situation('12 grand dossier aux noms accentués', async demarrer => {
  // Deux mille notes, des espaces, des accents, un chemin long.
  for (let d = 0; d < 40; d++) { const dossier = join(dossiers.notes, `Été n° ${d} à trier`, 'sous dossier'.repeat(d === 0 ? 8 : 1)); mkdirSync(dossier, { recursive: true }); for (let i = 0; i < 50; i++) writeFileSync(join(dossier, `Idée ${d}-${i}.md`), `# Idée ${d}-${i}\n\nLe mot aiguille${d * 50 + i} est ici. [[Idée ${d}-${(i + 1) % 50}]]\n`); }
  const debut = Date.now(), ouverte = await demarrer(), { page } = ouverte, pret = Date.now() - debut;
  await page.getByRole('button', { name: /Chercher ou ouvrir/ }).click();
  await page.locator('.atelier-palette input').fill('Idée 39-49');
  const trouve = Date.now(); await page.locator('.atelier-palette').getByText('Idée 39-49').first().waitFor({ timeout: 60_000 });
  const fichier = Date.now() - trouve; await page.keyboard.press('Enter');
  await page.locator(NOTE).filter({ hasText: 'aiguille1999' }).first().waitFor(); await ecran('12 note ouverte');
  await page.getByRole('button', { name: /Chercher ou ouvrir/ }).click();
  await page.locator('.atelier-palette input').fill('%aiguille1234');
  const cherche = Date.now(); await page.locator('.atelier-palette').getByText(/Idée 24-34/).first().waitFor({ timeout: 60_000 }); const texte = Date.now() - cherche;
  await page.keyboard.press('Escape'); await commande(page, 'Ouvrir le graphe des connaissances'); await pause(4000); await ecran('12 graphe');
  return `ouverte en ${pret} ms, fichier trouvé en ${fichier} ms, texte en ${texte} ms, ${await fermerParLaCroix(ouverte)}`;
});
await situation('13 fichiers tenus pendant toute la séance', async demarrer => {
  // Un antivirus nerveux : chaque fichier écrit est aussitôt rouvert, sans laisser le remplacer, un tiers de seconde.
  const guet = spawn('powershell.exe', ['-NoProfile', '-Command', `$fin=(Get-Date).AddSeconds(70); while((Get-Date) -lt $fin){ foreach($f in Get-ChildItem '${dossiers.maison}','${dossiers.notes}','${dossiers.profil}' -Recurse -File -Force -Include *.json,*.md -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 8){ try{ $s=[IO.File]::Open($f.FullName,'Open','Read','ReadWrite'); Start-Sleep -Milliseconds 330; $s.Close() }catch{} } }`], { stdio: 'ignore' });
  try {
    const ouverte = await demarrer(), { page } = ouverte;
    for (let i = 1; i <= 5; i++) { await envoyer(page, `Sous l’antivirus ${i}`); await ecrite(`Sous l’antivirus ${i}`); await pause(800); }
    for (const nom of ['Configuration', 'Ouvrir la page Coffre', 'Ouvrir les projets']) { await commande(page, nom); await pause(700); }
    await ecran('13 sous antivirus');
    const erreurs = await page.getByText(/EPERM|EBUSY|EACCES|operation not permitted/).allInnerTexts();
    if (erreurs.length) throw new Error(`Erreurs à l’écran : ${erreurs.join(' | ').slice(0, 800)}`);
    return fermerParLaCroix(ouverte);
  } finally { guet.kill(); }
});

await situation('14 navigateur : télécharger, cliquer, écrire, se connecter', async demarrer => {
  // Un faux site, sur la machine : il note ce qui lui arrive.
  const recu = { pages: 0, clics: 0, texte: '', connecte: false, visites: [] }; let donner = false;
  const site = createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://site');
    if (pathname === '/clic') recu.clics++;
    if (pathname === '/texte') recu.texte = searchParams.get('t');
    if (pathname !== '/') { res.writeHead(204).end(); return; }
    recu.pages++; recu.visites.push(`${new Date().toISOString().slice(17, 23)} ${/HeadlessChrome/.test(req.headers['user-agent'] ?? '') ? 'sans fenêtre' : 'fenêtre'}, cookie « ${req.headers.cookie ?? ''} »`); if (/compte=ami/.test(req.headers.cookie ?? '')) recu.connecte = true;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...(donner ? { 'Set-Cookie': 'compte=ami; Path=/' } : {}) })
      .end(`<title>Faux site</title><body style="margin:0;font:40px sans-serif"><input style="position:fixed;inset:0;width:100%;height:100%;font:inherit;text-align:center" placeholder="Faux site" onclick="fetch('/clic')" oninput="fetch('/texte?t='+encodeURIComponent(this.value))">`);
  });
  await new Promise(ok => site.listen(0, '127.0.0.1', ok));
  const chromiums = (quoi = 'ProcessId') => powershell(`(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '*\\navigateurs\\*' } | ForEach-Object { $_.${quoi} }) -join ', '`);
  try {
    const ouverte = await demarrer(), { page } = ouverte, debut = Date.now(), vus = new Set();
    await commande(page, 'Discussions'); // La colonne, et non la page entière que le ruban ouvre en petite fenêtre.
    await page.getByRole('button', { name: 'Ouvrir un site' }).click();
    await page.getByRole('textbox', { name: 'Adresse du site' }).first().fill(`http://127.0.0.1:${site.address().port}/`);
    await page.keyboard.press('Enter');
    const image = page.locator('.ra-navigateur__image');
    await attendre(async () => {
      const etat = await page.locator('.ra-navigateur__etat:visible').first().innerText({ timeout: 500 }).catch(() => '');
      if (/indisponible|BROWSER_/.test(etat)) throw new Error(etat);
      if (/télécharge/.test(etat) && !vus.has(etat)) { if (!vus.size) await ecran('14 telechargement'); vus.add(etat); }
      return recu.pages && await image.evaluate(i => i.naturalWidth > 0, undefined, { timeout: 500 }).catch(() => false);
    }, 'la page du faux site', 300_000);
    const pret = Date.now() - debut; await ecran('14 site ouvert');
    if (!vus.size) throw new Error('Le téléchargement n’a jamais été annoncé.');
    await image.click(); await attendre(() => recu.clics, 'le clic sur le site');
    await page.keyboard.type('bonjour', { delay: 60 }); await attendre(() => recu.texte === 'bonjour', `le texte sur le site (reçu : « ${recu.texte} »)`);
    donner = true; const avant = recu.pages;
    await page.getByRole('button', { name: 'Me connecter' }).click();
    await attendre(() => recu.pages > avant, 'le site dans la vraie fenêtre', 60_000); donner = false; await pause(2500); await ecran('14 vraie fenetre');
    // L'utilisateur ferme la fenêtre : la page de Deuxfois lab reprend sa connexion.
    await powershell(`$f=Get-Process | Where-Object { $_.Path -like '*\\navigateurs\\*' -and $_.MainWindowHandle -ne 0 }; if (-not $f) { exit 1 }; $f | ForEach-Object { $null=$_.CloseMainWindow(); "$($_.Id) $($_.MainWindowTitle)" }`).then(fermees => console.log('Fenêtres fermées :', fermees));
    // Ce que la page dit pendant la reprise : un avis s'efface avant la capture de l'échec.
    const dits = new Set();
    await attendre(async () => {
      for (const ou of ['.ra-navigateur__avis', '.ra-navigateur__etat']) for (const dit of await page.locator(ou).allInnerTexts().catch(() => [])) if (dit.trim()) dits.add(dit.trim());
      return recu.connecte;
    }, 'la connexion reprise par la page', 60_000).catch(erreur => { throw new Error(`${erreur.message}. La page a dit : ${[...dits].join(' | ') || 'rien'}. Visites : ${recu.visites.join(' ; ')}`); }); await pause(1500); await ecran('14 connecte');
    const bacs = (await chromiums('CommandLine')).includes('--no-sandbox');
    const note = await fermerParLaCroix(ouverte);
    await attendre(async () => !await chromiums(), 'la fin de tous les Chromium', 15_000);
    if (bacs) throw new Error('Chromium tourne sans son bac à sable.');
    return `première page en ${Math.round(pret / 1000)} s, ${[...vus].at(-1)}, ${note}, aucun Chromium restant`;
  } finally { site.close(); site.closeAllConnections(); }
});

modele.close(); modele.closeAllConnections();
// Le journal du moteur dit à quelle étape un arrêt a échoué.
const maison = join(dossiers.maison, 'companion');
if (existsSync(maison)) for (const nom of readdirSync(maison, { recursive: true }).map(String).filter(nom => /moteur-onglet.*\.log$/.test(nom))) copyFileSync(join(maison, nom), join(dossiers.captures, nom.replaceAll(/[\\/]/g, '_')));
if (existsSync(pannes)) for (const nom of readdirSync(pannes).filter(nom => nom.startsWith('crash-'))) copyFileSync(join(pannes, nom), join(dossiers.captures, nom));
writeFileSync(join(dossiers.captures, 'resultats.json'), JSON.stringify(resultats, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, ['| Situation | Résultat | Détail |', '|---|---|---|', ...resultats.map(({ nom, reussi, note, raison = '' }) => `| ${nom} | ${reussi ? 'réussi' : '**échec**'} | ${(note ?? raison.split('\n')[0]).replaceAll('|', '/')} |`)].join('\n'), { flag: 'a' });
// Une machine qui joue une seule situation répond d'elle ; la première a la sienne.
const juges = seule ? resultats.filter(({ nom }) => nom.startsWith(`${seule} `)) : resultats;
process.exit(juges.length && juges.every(({ reussi }) => reussi) ? 0 : 1);
