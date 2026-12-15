// Run with a disposable runtime and a fresh evidence directory (see native-driver).
const {launch} = require('./native-driver.cjs');
const fs = require('node:fs'), path = require('node:path');
(async () => {
  const t = await launch({exe:process.argv[2], out:process.argv[3]});
  try {
    const dir = path.join(t.out, 'exports'), file = path.join(dir, 'proof.png');
    fs.mkdirSync(dir);
    fs.writeFileSync(file, 'original');
    await t.app.evaluate(({dialog}, dir) => {dialog.showOpenDialog=async()=>({canceled:false,filePaths:[dir]});}, dir);
    const batch = () => t.p.evaluate(() => window.bench.saveMany([1,2].map(n => ({
      name:'proof.png', data:new Uint8Array([n]).buffer
    }))));
    await batch();
    t.check('Existing file and both duplicate names survive a batch',
      ['proof.png','proof-2.png','proof-3.png'].every((n,i) => {
        const f = path.join(dir,n);
        return fs.existsSync(f) && fs.readFileSync(f).equals(i ? Buffer.from([i]) : Buffer.from('original'));
      }));
    fs.writeFileSync(file, 'original');
    const save = bytes => t.p.evaluate(({file,bytes}) =>
      window.bench.save('proof.png',new Uint8Array(bytes).buffer,file), {file,bytes});
    let rejected = false;
    try { await save([]); } catch { rejected = true; }
    t.check('Empty binary export cannot truncate an existing file', rejected && fs.readFileSync(file,'utf8') === 'original');
    await save([3,4,5]);
    t.check('Explicit replacement writes exact bytes', fs.readFileSync(file).equals(Buffer.from([3,4,5])));
    await t.app.evaluate(({dialog}) => {dialog.showOpenDialog=async()=>({canceled:true});});
    t.check('Batch cancellation returns null', await batch() === null);
    t.check('No renderer errors', !t.errors.length, t.errors.join(', '));
  } catch (e) { t.check('Save workflow', false, e.stack); }
  finally { await t.finish(); }
})().catch(e=>{console.error(e);process.exit(1)});
