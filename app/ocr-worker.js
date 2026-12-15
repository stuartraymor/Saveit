'use strict';
const {spawn} = require('node:child_process');

// Keep one initialized Windows OCR engine between nearby requests. Each busy process
// owns exactly one job. Concurrent calls never share a bitmap or scratch directory.
function createOcrWorker(script, {idleMs=15000, timeoutMs=90000}={}) {
  let idle=null;
  const workers=new Set();
  function discard(w) {
    if (idle===w) idle=null;
    clearTimeout(w.timer);
    workers.delete(w);
    if (!w.child.killed && w.child.exitCode===null) w.child.kill();
  }
  function fail(w, message) {
    discard(w);
    if (w.job) {
      w.job.reject(new Error(message));
      w.job=null;
    }
  }
  function start() {
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Worker'],{windowsHide:true});
    const w={child, out:'', err:''};
    workers.add(w);
    const failed='Windows text recognition failed. Try a smaller area.';
    child.once('error',e=>fail(w,'Windows text recognition could not start: '+e.message));
    child.stdin.on('error',()=>fail(w,failed));
    child.stderr.setEncoding('utf8').on('data',chunk=>{w.err+=chunk});
    child.once('close',()=>fail(w,/NO_ENGINE/.test(w.err)?
      'No Windows OCR language is installed. Add a language with text recognition in Windows Settings.':failed));
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      if (!w.job) return;
      w.out+=chunk;
      if (!w.out.endsWith('\n')) return;
      let data;
      try {
        data=JSON.parse(w.out.trim());
        if (!Array.isArray(data.lines)) throw Error();
      } catch {
        return fail(w,'Windows returned unreadable text-recognition results.');
      }
      clearTimeout(w.timer);
      w.job.resolve(data);
      w.job=null;
      w.out='';
      if (idle) return discard(w);
      idle=w;
      w.timer=setTimeout(()=>discard(w),idleMs);
    });
    return w;
  }
  function recognize(file) {
    return new Promise((resolve,reject)=>{
      const w=idle||start();
      idle=null;
      clearTimeout(w.timer);
      w.job={resolve,reject};
      w.timer=setTimeout(()=>fail(w,'Text recognition took too long. Select a smaller area.'),timeoutMs);
      w.child.stdin.write(Buffer.from(file,'utf8').toString('base64')+'\n');
    });
  }
  function close() {
    for (const w of workers) fail(w,'Text recognition stopped.');
  }
  return {recognize,close};
}
module.exports={createOcrWorker};
