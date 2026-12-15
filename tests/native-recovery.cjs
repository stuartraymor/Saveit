// Only run against a disposable runtime. Crash the editor process while a rename is still being typed.
const {launch}=require('./native-driver.cjs');
(async()=>{
 const t=await launch({exe:process.argv[2],out:process.argv[3]});
 try{
  const {p,app,check,sleep}=t;
  const rename=async name=>{
   await p.click('#libBtn');await p.click('#libGrid [data-item-id]');await p.click('#libRen');
   await p.waitForFunction(()=>document.activeElement?.matches('#libGrid .rn'));
   await p.fill('#libGrid .rn',name);
  };
  await rename('Signed off inspection');await p.press('#libGrid .rn','Enter');
  // Verify a complete save by reopening from disk before inducing the failure.
  await p.evaluate(async()=>{
   const db=await new Promise((resolve,reject)=>{const q=indexedDB.open('capture-bench');q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
   try{
    for(let i=0;i<80;i++){
     const r=await new Promise((resolve,reject)=>{const q=db.transaction('items').objectStore('items').get(__wf.items[0].id);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
     if(r?.name==='Signed off inspection')return;
     await new Promise(r=>setTimeout(r,100));
    }
    throw Error('Rename was not persisted: '+document.querySelector('#saveAlert33')?.textContent);
   }finally{db.close()}
  });
  console.log('Name before reload',await p.evaluate(()=>__wf.items.map(i=>i.name)));
  await p.reload();
  await p.waitForFunction(()=>window.__wf&&document.body.dataset.catalogCount);
  console.log('After reload',await p.evaluate(()=>[__wf.items.map(i=>i.name),__wf.cur?.name]));
  await p.waitForFunction(()=>window.__wf?.cur?.name==='Signed off inspection');
  const id=await p.evaluate(()=>__wf.cur.id);
  await rename('Uncommitted edit');
  await app.evaluate(({BrowserWindow,dialog})=>{
   const w=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html'));
   w.show=w.focus=()=>{}; // Keep the recovered test window off the user's desktop.
   global.testEditor=w;global.recoveryPrompts=[];
   dialog.showMessageBox=async(...args)=>{global.recoveryPrompts.push(args.at(-1));return {response:0}};
   w.webContents.forcefullyCrashRenderer();
  });
  const started=Date.now();let result;
  for(let i=0;i<80;i++){
   await sleep(100);
   result=await app.evaluate(async()=>{
    const wc=global.testEditor.webContents;
    if(wc.isCrashed()||wc.isLoading())return null;
    return wc.executeJavaScript('window.__wf?.cur ? {name:__wf.cur.name,id:__wf.cur.id,n:__wf.cur.shapes.length} : null').catch(()=>null);
   }).catch(()=>null);
   if(result)break;
  }
  const prompts=await app.evaluate(()=>global.recoveryPrompts);
  check('Editor can recover without killing the tray process',!!result,(Date.now()-started)+' ms');
  check('Only the last saved name and all original annotations return',result?.id===id&&result?.name==='Signed off inspection'&&result?.n===6,JSON.stringify(result));
  check('One clear warning about unsaved work',prompts.length===1&&/unsaved/i.test(prompts[0].detail||''));
  if(result){
   const usable=await app.evaluate(async()=>global.testEditor.webContents.executeJavaScript("document.querySelector('#libBtn').click();!!document.querySelector('#libGrid [data-item-id]')"));
   check('Library still works after recovery',usable);
  }
 }catch(e){console.log(t.errors);t.check('Recovery test completed',false,e.stack)}
 await t.finish();
})().catch(e=>{console.error(e);process.exitCode=1});
