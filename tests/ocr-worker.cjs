// Windows only. Compare a warm OCR process to independent cold runs on the same fixtures.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {createOcrWorker}=require('../app/ocr-worker');
const script=path.resolve(__dirname,'../app/ocr.ps1');
const run=async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'saveit-ocr-worker-'));
  const file=(name,png)=>{
    const folder=path.join(dir,name);
    fs.mkdirSync(folder);
    const p=path.join(folder,'image.png');
    fs.copyFileSync(png,p);
    return p;
  };
  const a=file('A ü 漢',path.join(__dirname,'fixtures/sample-capture.png'));
  const b=file('B',path.join(__dirname,'../app/icon.png'));
  const comparable=({lines,width,height,pass})=>({lines,width,height,pass});
  const worker=createOcrWorker(script);
  const timed=createOcrWorker(script,{timeoutMs:1});
  try{
    const start=Date.now();
    const cold=[a,b,a].map(p=>comparable(JSON.parse(execFileSync('powershell.exe',
      ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Path',p],
      {windowsHide:true,encoding:'utf8'}).trim())));
    const ready=Date.now();
    const warm=[];
    for(const p of [a,b,a])warm.push(comparable(await worker.recognize(p)));
    assert.deepEqual(warm,cold);
    assert.ok(warm[0].lines.length);
    console.log('PASS cold and reused results identical, milliseconds',ready-start,Date.now()-ready);
    const pair=await Promise.all([worker.recognize(a),worker.recognize(b)]);
    assert.deepEqual(pair.map(comparable),cold.slice(0,2));
    console.log('PASS concurrent requests isolate images and outputs');
    await assert.rejects(worker.recognize(path.join(dir,'missing.png')),/recognition failed/);
    assert.deepEqual(comparable(await worker.recognize(a)),cold[0]);
    console.log('PASS damaged request does not poison the next read');
    await assert.rejects(timed.recognize(a),/too long/);
    const pending=worker.recognize(b);
    worker.close();
    await assert.rejects(pending,/stopped/);
    console.log('PASS timeout and shutdown reject unfinished requests');
  }finally{
    worker.close();timed.close();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
};
run().catch(e=>{console.error(e);process.exitCode=1});
