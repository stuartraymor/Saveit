// Run against the disposable profile created by training-recording.cjs, at the same origin.
// Cut across the pause, undo, keep an excerpt of the final lesson and verify the reopened export.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const [url,dir,expected='1800']=process.argv.slice(2),seconds=Number(expected),out=path.resolve(dir);
(async()=>{
 const ctx=await chromium.launchPersistentContext(path.join(out,'profile'),{
  headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH,args:['--autoplay-policy=no-user-gesture-required'],
  viewport:{width:1366,height:768}
 });
 try{
  const p=ctx.pages()[0],errors=[];
  p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});
  p.on('console',msg=>{if(msg.type()==='warning')console.log('Editor warning',msg.text().slice(0,240))});
  p.setDefaultTimeout(90000);
  const duration=()=>p.evaluate(()=>__T.vid._ctl.duration());
  const open=async()=>{
   const start=Date.now();
   await p.goto(url);
   await p.waitForFunction(()=>window.__T?.S?.items.some(i=>i.name==='Inspection training'));
   await p.waitForFunction(()=>__T.vid?._ctl?._dbg.ready);
   await p.evaluate(()=>__T.vid._ctl.whenReady());
   const d=await duration();
   console.log('Timeline ready in',Date.now()-start,'ms. Duration',d);
   return d;
  };
  const setRange=async(a,b)=>{
   for(const [field,value] of [['in',a],['out',b]]){
    const q=p.locator('[data-r='+field+']');
    await q.fill(String(value));await q.press('Tab');
   }
  };
  const action=id=>p.click('[data-a='+id+']');
  const seek=async(t,name)=>{
   const start=Date.now();
   await p.evaluate(t=>__T.vid._ctl.seek(t),t);
   console.log('Seek to',t,'in',Date.now()-start,'ms');
   await p.screenshot({path:path.join(out,name+'.png')});
  };
  const original=await open();
  if(process.argv.includes('--lesson')){
   // Exercise a full render, including the end of the original source.
   await action('reset');
   const total=await duration();assert.ok(Math.abs(total-seconds)<2);
   await setRange(seconds/2-1,seconds/2+1);await action('cut');
   assert.ok(Math.abs(await duration()-(total-2))<.03);
   const started=Date.now();
   await p.click('[data-tab=export]');await action('exportfile');await p.click('#saveAsModal [data-f=mp4]');
   for(let i=0;i<360;i++){
    const state=await p.evaluate(()=>({saved:__saved.length,stats:__T.vid._ctl._dbg.eng.S.lastExport}));
    if(state.stats?.mode==='realtime')throw Error('Unexpected fallback: '+state.stats.reason);
    if(state.saved){console.log('Render mode',JSON.stringify(state.stats));break}
    if(i%6===0)console.log('Full export',Math.round((Date.now()-started)/1000),'s',await p.evaluate(()=>document.querySelector('[data-r="prog"]')?.firstElementChild?.style.width));
    await p.waitForTimeout(5000);
   }
   const size=await p.evaluate(()=>{window.lesson=new Blob([__saved.at(-1).data]);return lesson.size});
   const file=path.join(out,'lesson.mp4');fs.writeFileSync(file,'');
   for(let n=0;n<size;n+=1048576){
    const b64=await p.evaluate(n=>new Promise((resolve,reject)=>{
     const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=()=>reject(r.error);
     r.readAsDataURL(lesson.slice(n,n+1048576));
    }),n);
    fs.appendFileSync(file,Buffer.from(b64,'base64'));
   }
   assert.equal(fs.statSync(file).size,size);assert.deepEqual(errors,[]);
   console.log('PASS full render',size,'bytes in',Date.now()-started,'ms');
   return;
  }
  if(original>9){
   assert.ok(Math.abs(original-seconds)<2,'Unexpected source duration '+original);
   await seek(seconds/2,'midpoint');
   await setRange(seconds/2-1,seconds/2+1);await action('cut');
   assert.ok(Math.abs(await duration()-(original-2))<.03,'Two-second cut');
   await action('undo');assert.ok(Math.abs(await duration()-original)<.03,'Undo restores full take');
   await seek(seconds-3,'last-lesson');
   await setRange(seconds-10,seconds-2);await action('trim');
   assert.ok(Math.abs(await duration()-8)<.03,'Keep last lesson excerpt');
   await p.evaluate(async()=>{
    const it=__T.S.cur;
    for(let i=0;i<200;i++){
     await QA.sleep(100);
     const stored=await __T.dbRead(it.id);
     if(stored?.edit?.clips?.length&&JSON.stringify(stored.edit.clips)===JSON.stringify(__T.vid._ctl.getProject().clips))return;
    }
    throw Error('Edited project was not autosaved');
   });
  }
  await p.goto('about:blank');
  assert.ok(Math.abs(await open()-8)<.03,'Edited duration survives reload');
  const sizes=await p.evaluate(async()=>{
   const rec=await __T.dbRead(__T.S.cur.id);
   return {webm:rec.webm.size,mp4:rec.mp4.size};
  });
  for(const ext of Object.keys(sizes))assert.equal(sizes[ext],fs.statSync(path.join(out,'original.'+ext)).size);
  await seek(3,'edited');
  await p.click('[data-tab=export]');await action('exportfile');await p.click('#saveAsModal [data-f=mp4]');
  await p.waitForFunction(()=>__saved.length>0);
  const data=await p.evaluate(()=>new Promise((resolve,reject)=>{
   const f=new FileReader();f.onload=()=>resolve(f.result.split(',')[1]);f.onerror=()=>reject(f.error);
   f.readAsDataURL(new Blob([__saved.at(-1).data]));
  }));
  fs.writeFileSync(path.join(out,'edited.mp4'),Buffer.from(data,'base64'));
  const exported=await p.evaluate(()=>QA.duration(new Blob([__saved.at(-1).data],{type:'video/mp4'})));
  assert.ok(Math.abs(exported-8)<.1,'Export duration '+exported);
  assert.deepEqual(errors,[]);console.log('PASS edited excerpt',exported,'s, original sizes',sizes);
 }finally{await ctx.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
