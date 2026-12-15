// Replay the post-Stop pass on a paired training recording from an earlier build.
// node tests/replay-recording.cjs <training directory> <new output directory>
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
global.window = global;
require('../app/webm.js');
require('../app/vexport.js');

function hashes(file, stream) {
  const out = execFileSync(process.env.FFPROBE || 'ffprobe', [
    '-v', 'error', '-select_streams', stream, '-show_packets',
    '-show_entries', 'packet=data_hash', '-show_data_hash', 'sha256', '-of', 'csv=p=0', file
  ], {encoding:'utf8', windowsHide:true, maxBuffer:64*1024*1024});
  const result = out.match(/SHA256:[a-f0-9]+/gi);
  assert.ok(result?.length, 'Expected packet hashes for '+file+' '+stream);
  return result;
}

async function replay(src, dst) {
  const read = ext => new Blob([fs.readFileSync(path.join(src, 'original.'+ext))], {type:'video/'+ext});
  const webm = read('webm'), mp4 = read('mp4');
  const ms = await WebmFix.duration(webm);
  assert.ok(ms > 0, 'Missing master duration');
  fs.mkdirSync(dst);
  const timing = {};
  const master = await VExport.alignRecording(webm, ms, timing);
  const aux = await VExport.alignAuxiliary(mp4, ms, timing);
  console.log('Duration in ms', ms, 'timing jumps', timing.jumps?.length || 0);
  for (const [ext, blob] of [['webm',master],['mp4',aux]]) {
    const name = 'original.'+ext;
    const after = path.join(dst,name);
    fs.writeFileSync(after, Buffer.from(await blob.arrayBuffer()), {flag:'wx'});
    for (const stream of ['v:0','a:0']) {
      const a = hashes(path.join(src,name),stream), b = hashes(after,stream);
      let matched = 0;
      for (const h of b) if (h === a[matched]) matched++;
      assert.equal(matched, a.length, 'Lost or reordered '+name+' '+stream);
      if (ext === 'webm' || stream === 'v:0') assert.equal(a.length, b.length);
      console.log('PASS', name, stream, matched, 'original packets,', b.length-matched, 'added');
    }
  }
}
replay(process.argv[2], process.argv[3]).catch(e=>{console.error(e);process.exitCode=1});
