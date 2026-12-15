// Inject short writes and ENOSPC after a real prefix write. Never touch a user's exports.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {exportFile} = require('../app/export-file');
(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'saveit-file-'));
  const file = path.join(dir, 'existing.txt');
  try {
    await exportFile(file, 'Résumé 🔐');
    for (const failure of ['short','ENOSPC','EACCES']) {
      const open = fs.open, rename = fs.rename;
      try {
        if (failure === 'EACCES') {
          fs.rename = async () => { throw Object.assign(Error('locked'), {code:failure}); };
        } else {
          fs.open = async (...args) => {
            const h = await open(...args);
            h.writeFile = async () => {
              await h.write('prefix');
              if (failure === 'ENOSPC') throw Object.assign(Error('disk full'), {code:failure});
            };
            return h;
          };
        }
        await assert.rejects(exportFile(file, 'replacement'), failure === 'short' ? /incomplete/ : {code:failure});
      } finally {fs.open = open; fs.rename = rename;}
      assert.equal(await fs.readFile(file,'utf8'),'Résumé 🔐');
      assert.deepEqual(await fs.readdir(dir), ['existing.txt']);
      console.log('PASS',failure,'keeps existing bytes and cleans staging file');
    }
    await assert.rejects(exportFile(file,Buffer.alloc(0)), /empty/);
    await assert.rejects(exportFile(path.join(dir,'missing','file'), 'data'), {code:'ENOENT'});
    const names = await Promise.all(Array.from({length:12},(_,i) =>
      exportFile(file, Uint8Array.from([255,i,255]).subarray(1,2), {unique:true})));
    assert.equal(new Set(names).size,12);
    for (const [i,p] of names.entries()) assert.deepEqual(await fs.readFile(p), Buffer.from([i]));
    assert.equal((await fs.readdir(dir)).length,13);
    assert.equal(await fs.readFile(file,'utf8'),'Résumé 🔐');
    console.log('PASS empty, missing folder, 12 simultaneous duplicates and exact typed array boundaries');
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
})().catch(e=>{console.error(e);process.exitCode=1});
