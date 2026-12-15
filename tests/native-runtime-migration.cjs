// node tests/native-runtime-migration.cjs <old disposable Saveit.exe> <new disposable Saveit.exe>
// Both executables must contain an unmodified app payload. Only synthetic profile data is used.
'use strict';
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const current = require('../app/package.json');

async function session(exe, profile, version, run) {
  exe = fs.realpathSync(exe);
  assert.doesNotMatch(exe, /appdata[\\/]local[\\/]programs[\\/]saveit[\\/]/i);
  const app = await _electron.launch({executablePath:exe, args:['--hidden'], env:{...process.env,SAVEIT_REVIEW_DATA:profile}});
  try {
    const info = await app.evaluate(({app}) => ({
      runtime:process.versions.electron, version:app.getVersion(), profile:app.getPath('userData')
    }));
    assert.equal(info.profile, profile);
    assert.equal(info.runtime, version);
    if (version === current.electronVersion) assert.equal(info.version,current.version);
    const p = await app.firstWindow();
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.waitForFunction(() => document.body.dataset.catalogCount);
    const result = await run(p);
    assert.deepEqual(errors, []);
    console.log('PASS', info.version, info.runtime, result.map(r=>r.name));
    return result;
  } finally {
    await app.evaluate(({app})=>{app.isQuitting=true});
    await app.close();
  }
}

async function readLibrary(p, count) {
  await p.waitForFunction(n => +document.body.dataset.catalogCount === n, count);
  return p.evaluate(async n => {
    if (localStorage.getItem('saveit.quality') !== '0.78') throw Error('Save preference lost');
    const db = await new Promise((resolve,reject) => {
      const req = indexedDB.open('capture-bench');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      for(let i=0; i<100; i++){
        const tx=db.transaction(['items','catalog']);
        const [items,catalog]=await Promise.all(['items','catalog'].map(store=>new Promise((resolve,reject)=>{
          const req=tx.objectStore(store).getAll();
          req.onsuccess=()=>resolve(req.result);
          req.onerror=()=>reject(req.error);
        })));
        if(items.length===n && catalog.length===n){
          return Promise.all(items.map(async item=>{
            const {id,kind,name}=item, blob=item.png||item.blob;
            if(!catalog.some(c=>c.id===id && c.kind===kind && c.name===name)) throw Error('Catalog mismatch');
            if(!blob?.size) throw Error('Empty '+name);
            const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())));
            return {id,kind,name,size:blob.size,digest};
          }));
        }
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      throw Error('Library writes did not commit');
    } finally { db.close(); }
  },count);
}

(async()=>{
  const [prev,next]=process.argv.slice(2);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'saveit-migration-'));
  const profile=path.join(dir,'profile'), png=path.join(__dirname,'fixtures','sample-capture.png');
  console.log('Scratch directory',dir);
  const fixture=(file,...args)=>{
    const dest=path.join(dir,file);
    execFileSync(process.env.SAVEIT_FFMPEG||'ffmpeg',['-v','error',...args,dest]);
    return dest;
  };
  const wav=fixture('tone.wav','-f','lavfi','-i','sine=frequency=550:duration=2');
  const video=fixture('motion.webm','-f','lavfi','-i','testsrc2=size=320x180:duration=2','-c:v','libvpx-vp9');
  const old=await session(prev,profile,'33.2.1',async p=>{
    await p.evaluate(()=>localStorage.setItem('saveit.quality','0.78'));
    // A clean Saveit profile automatically persists the annotated sample image.
    let n=1, rows=await readLibrary(p,n);
    assert.equal(rows[0].kind,'image');
    for(const file of [video,wav,png]){
      await p.locator('#file').setInputFiles(file);
      rows=await readLibrary(p,++n);
    }
    assert.deepEqual(rows.map(r=>r.kind).sort(),['audio','image','image','video']);
    return rows;
  });
  const migrated=await session(next,profile,current.electronVersion,async p=>{
    assert.deepEqual(await readLibrary(p,old.length),old);
    await p.locator('#file').setInputFiles({name:'After upgrade.png',mimeType:'image/png',buffer:fs.readFileSync(png)});
    const rows=await readLibrary(p,old.length+1);
    assert.deepEqual(rows.filter(r=>old.some(o=>o.id===r.id)),old);
    return rows;
  });
  assert.deepEqual(await session(next,profile,current.electronVersion,p=>readLibrary(p,migrated.length)),migrated);
  console.log('PASS media hashes, catalog, preference, new write and restart');
})().catch(e=>{console.error(e);process.exitCode=1});
