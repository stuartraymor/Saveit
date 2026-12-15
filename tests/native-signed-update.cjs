// Windows. Run with Playwright on NODE_PATH, using the actual signed release files.
// node tests/native-signed-update.cjs <old-runtime> <old-Saveit-root> <Saveit-X.zip> <evidence-dir> [--live]
// The default uses loopback. --live lets the old updater use its public GitHub endpoints.
// All launches use a new copy of the runtime and a disposable profile kept with the evidence.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { _electron } = require('playwright');

const args = process.argv.slice(2);
const live = args.includes('--live');
const files = args.filter(a => a !== '--live');
if (files.length !== 4 || args.length !== 4 + Number(live)) {
  console.error('Usage: node tests/native-signed-update.cjs <old-runtime> <old-Saveit-root> <Saveit-X.zip> <evidence-dir> [--live]');
  process.exit(2);
}
const [runtime, prior, zip, evidence] = files.map(f => path.resolve(f));
const json = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const appVersion = dir => json(path.join(dir, 'package.json')).version;
const oldApp = path.join(prior, 'app');
const old = appVersion(oldApp);
const name = path.basename(zip);
const target = /^Saveit-(\d+\.\d+\.\d+)\.zip$/.exec(name)?.[1];
assert.ok(target, 'Expected a Saveit-X.Y.Z.zip release');
const assets = [zip, zip + '.sig', zip.replace(/\.zip$/, '.sha256')];
const digest = sha(zip);
assert.equal(fs.readFileSync(assets[2], 'utf8').trim(), digest + '  ' + name, 'Local checksum mismatch');
assert.equal(Buffer.from(fs.readFileSync(assets[1], 'utf8').trim(), 'base64').length, 64, 'Expected an Ed25519 signature');
assert.ok(fs.existsSync(path.join(runtime, 'Saveit.exe')) || fs.existsSync(path.join(runtime, 'electron.exe')), 'Runtime executable missing');
for (const root of [runtime, prior, path.join(process.env.LOCALAPPDATA, 'Programs', 'Saveit'),
  path.join(process.env.APPDATA, 'Saveit'), path.join(process.env.APPDATA, 'Capture Bench')]) {
  const relative = path.relative(root, evidence);
  assert.ok(relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative), 'Evidence must be outside ' + root);
}
fs.mkdirSync(evidence, { recursive: true });
const base = fs.mkdtempSync(path.join(evidence, 'signed-'));
const install = path.join(base, 'Saveit'), exe = path.join(install, 'Saveit.exe');
const appDir = path.join(install, 'resources', 'app');
const profile = path.join(base, 'profile'), updates = path.join(profile, 'updates');
const marker = 'Signed-update-' + crypto.randomUUID().slice(0, 8);
const log = () => fs.readFileSync(path.join(updates, 'update.log'), 'utf8');
const result = { mode: live ? 'live' : 'loopback', old, target, digest, base, hits: [], passed: false };
console.log('Evidence:', base);

function hashTree(dir) {
  const hashes = {};
  function walk(d) {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const file = path.join(d, entry.name);
      if (entry.isDirectory()) walk(file);
      else hashes[path.relative(dir, file)] = sha(file);
    }
  }
  walk(dir);
  return hashes;
}
function copyInstall() {
  // Exclude the runtime's packaged app, backups and any other directories at its root.
  fs.cpSync(runtime, install, { recursive: true, filter(file) {
    const rel = path.relative(runtime, file);
    if (!rel) return true;
    if (fs.lstatSync(file).isSymbolicLink()) return false;
    if (path.dirname(rel) === '.' && fs.statSync(file).isDirectory()) return /^(resources|locales)$/i.test(rel);
    return !/^resources[\\/](?:app|app\.asar|app\.asar\.unpacked|default_app\.asar)$/i.test(rel);
  } });
  if (!fs.existsSync(exe)) fs.renameSync(path.join(install, 'electron.exe'), exe);
  fs.cpSync(oldApp, appDir, { recursive: true, errorOnExist: true, force: false });
  for (const f of ['Reinstall.cmd', 'Uninstall.cmd', 'uninstall.ps1']) fs.copyFileSync(path.join(prior, f), path.join(install, f));
  assert.equal(fs.existsSync(path.join(install, 'update-backup')), false);
  fs.mkdirSync(profile);
}
// The updater launches a detached copy. Never match processes by name or path prefix alone.
function processes(stop = false) {
  const command = 'Get-Process | Where-Object { $_.ProcessName -eq "Saveit" -and $_.Path -eq $env:SIGNED_TEST_EXE } | ' +
    (stop ? 'Stop-Process -Force -ErrorAction SilentlyContinue' : 'Select-Object Id,MainWindowTitle | ConvertTo-Json -Compress');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    env: { ...process.env, SIGNED_TEST_EXE: exe }, windowsHide: true, encoding: 'utf8', timeout: 15000
  }).trim();
  return out ? [].concat(JSON.parse(out)) : [];
}
async function until(fn, timeout, label) {
  const end = Date.now() + timeout;
  do {
    const value = await fn();
    if (value) return value;
    await sleep(300);
  } while (Date.now() < end);
  throw new Error('Timed out waiting for ' + label);
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(SAVEIT_|ELECTRON_RUN_AS_NODE$|NODE_OPTIONS$)/i.test(k)));
env.SAVEIT_REVIEW_DATA = profile;
const latest = '/repos/stuartraymor/Saveit/releases/latest';
const download = '/download/v' + target + '/';
const server = http.createServer((req, res) => {
  const route = req.url.split('?')[0];
  result.hits.push(route);
  if (route === latest) {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ tag_name: 'v' + target, name: 'Saveit ' + target, draft: false, prerelease: false,
      body: 'Signed upgrade test', published_at: new Date().toISOString(),
      assets: assets.map(f => ({ name: path.basename(f), size: fs.statSync(f).size, digest: 'sha256:' + (f === zip ? digest : sha(f)) })) }));
  }
  const file = assets.find(f => route === download + path.basename(f));
  if (!file) { res.writeHead(404); return res.end(); }
  res.setHeader('Content-Length', fs.statSync(file).size);
  fs.createReadStream(file).on('error', e => res.destroy(e)).pipe(res);
});

let app, page;
async function launch(version) {
  app = await _electron.launch({ executablePath: exe, env, timeout: 90000 });
  const identity = await app.evaluate(({ app }) => ({ version: app.getVersion(), electron: process.versions.electron,
    exe: process.execPath, profile: app.getPath('userData'), keyOverride: !!process.env.SAVEIT_UPDATE_PUBKEY_FILE,
    api: process.env.SAVEIT_UPDATE_API || null }));
  assert.equal(identity.version, version);
  assert.equal(path.relative(exe, identity.exe), '');
  assert.equal(path.relative(profile, identity.profile), '');
  assert.equal(identity.keyOverride, false);
  assert.equal(identity.api, env.SAVEIT_UPDATE_API || null);
  page = await app.firstWindow({ timeout: 60000 });
  await page.waitForSelector('#updLink103');
  await page.waitForFunction(() => document.body.dataset.catalogCount !== undefined);
  await page.waitForFunction(v => document.title === 'Saveit ' + v, version);
  console.log('Started', version, 'on Electron', identity.electron);
  return identity;
}
async function libraryMarker() {
  return page.evaluate(async name => {
    const read = req => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const db = await read(indexedDB.open('capture-bench'));
    try {
      const entries = await read(db.transaction('catalog').objectStore('catalog').getAll());
      const item = entries.find(e => e.name === name && e.kind === 'image');
      if (!item) return null;
      const record = await read(db.transaction('items').objectStore('items').get(item.id));
      // Imported pictures are editable layers on top of a separate base canvas.
      const hash = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
        b => b.toString(16).padStart(2, '0')).join('');
      const picture = record.shapes.find(s => s.t === 'img');
      if (!picture?.src?.startsWith('data:image/png;base64,')) throw Error('Saved picture layer missing');
      return { id: item.id, name: record.name, total: entries.length, width: item.width, height: item.height,
        png: await hash(await record.png.arrayBuffer()), layer: await hash(new TextEncoder().encode(picture.src)),
        setting: localStorage.getItem('signed.keep') };
    } finally { db.close(); }
  }, marker);
}
async function seedLibrary() {
  const png = await page.evaluate(name => {
    localStorage.setItem('signed.keep', name);
    const canvas = document.createElement('canvas');
    canvas.width = 240; canvas.height = 100;
    const g = canvas.getContext('2d');
    g.fillStyle = '#258774'; g.fillRect(0, 0, 240, 100);
    g.fillStyle = 'white'; g.font = '14px Arial'; g.fillText(name, 10, 52);
    return canvas.toDataURL().split(',')[1];
  }, marker);
  await page.locator('#file').setInputFiles({ name: marker + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  const saved = await until(libraryMarker, 30000, 'the imported image to be persisted');
  assert.equal(saved.setting, marker);
  assert.deepEqual([saved.name, saved.width, saved.height], [marker, 240, 100]);
  return saved;
}
async function screenshot(file) { await page.screenshot({ path: path.join(base, file + '.png') }); }
async function run() {
  copyInstall();
  if (!live) {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    env.SAVEIT_UPDATE_API = 'http://127.0.0.1:' + server.address().port;
  }
  const initial = hashTree(oldApp), runtimeHash = sha(exe);
  assert.deepEqual(hashTree(appDir), initial);
  result.before = await launch(old);
  result.libraryBefore = await seedLibrary();
  const keep = path.join(profile, 'signed-update-marker.txt');
  fs.writeFileSync(keep, marker);
  await page.click('#updLink103');
  await page.waitForSelector('#updBody103 :is(.upd-big,.upd-err)', { timeout: 60000 });
  await screenshot('01-offer');
  const dialog = page.locator('#updBody103');
  assert.equal(await dialog.locator('.upd-big').first().textContent({ timeout: 3000 }), 'Version ' + target + ' is available.', await dialog.innerText());
  await page.click('#updInstall103');
  await page.waitForSelector('#updGo103, #updBody103 .upd-err', { timeout: 180000 });
  assert.ok(await page.locator('#updGo103').isVisible(), await dialog.innerText());
  await screenshot('02-verified');
  const stage = path.join(updates, target);
  assert.equal(sha(path.join(stage, name)), digest, 'Staged bytes differ from the supplied release');
  const extracted = path.join(stage, 'extracted', 'Saveit', 'app');
  assert.equal(appVersion(extracted), target);
  const expected = hashTree(extracted);
  if (!live) for (const route of [latest, ...assets.map(f => download + path.basename(f))]) {
    assert.ok(result.hits.includes(route), 'Missing request for ' + route);
  }
  console.log('Verified signed release', name, digest);
  const child = app.process();
  await page.click('#updGo103');
  await until(() => child.exitCode !== null || child.signalCode !== null, 60000, 'old Saveit to exit');
  await until(() => {
    if (!fs.existsSync(path.join(updates, 'update.log'))) return false;
    const text = log();
    if (/FAILED:|result: (rolled-back|unchanged)/i.test(text)) throw Error(text);
    return /result: ok/i.test(text);
  }, 180000, 'the independent updater to finish');
  assert.match(log(), /backup verified/i);
  assert.match(log(), /new app in place/i);
  const health = json(path.join(updates, 'health.json'));
  assert.equal(health.version, target);
  result.restarted = await until(() => processes().find(p => p.Id === health.pid && p.MainWindowTitle?.includes('Saveit ' + target)),
    30000, 'the restarted Saveit window and matching health PID');
  assert.equal(appVersion(appDir), target);
  assert.deepEqual(hashTree(appDir), expected, 'Installed app differs from the signed package');
  assert.deepEqual(hashTree(path.join(install, 'update-backup', 'app')), initial, 'Previous app backup mismatch');
  assert.equal(fs.existsSync(path.join(install, 'resources', 'app.old')), false);
  assert.equal(sha(exe), runtimeHash, 'App-only upgrade changed the runtime');
  console.log('Verified restart, backup, and installed files:', result.restarted);
  processes(true);
  await until(() => !processes().length, 30000, 'the disposable app to stop');
  result.after = await launch(target);
  assert.equal(result.after.electron, result.before.electron);
  result.libraryAfter = await libraryMarker();
  assert.deepEqual(result.libraryAfter, result.libraryBefore, 'Saved image, catalog or settings changed');
  assert.equal(fs.readFileSync(keep, 'utf8'), marker);
  const recent = page.locator('#thumbs').getByRole('button', { name: marker, exact: true });
  await recent.waitFor({ state: 'visible' });
  assert.equal(await recent.getAttribute('data-item-id'), result.libraryAfter.id);
  assert.equal(await recent.locator('..').locator('.tn').innerText(), marker);
  await screenshot('03-updated-library');
  await page.click('#updLink103');
  await page.waitForSelector('#updBody103 :is(.upd-big,.upd-err)', {timeout:60000});
  assert.match(await page.innerText('#updBody103'), /Saveit is up to date/);
  const recommended=json(path.join(appDir,'package.json')).electronVersion;
  assert.equal(await page.locator('#updSetup').count(),recommended&&recommended!==result.after.electron?1:0);
  await screenshot('04-current-version');
  result.passed = true;
  console.log('PASS signed app update', old, '->', target, 'with library and settings preserved');
}
run().catch(async err => {
  result.error = err.stack;
  console.error(err.stack);
  process.exitCode = 1;
  if (page && !page.isClosed()) await screenshot('failure').catch(() => {});
}).finally(async () => {
  if (server.listening) server.close();
  try { if (fs.existsSync(exe)) processes(true); }
  finally { fs.writeFileSync(path.join(base, 'result.json'), JSON.stringify(result, null, 2)); }
});
