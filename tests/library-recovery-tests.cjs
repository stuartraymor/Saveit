// Browser harness. SAVEIT_SOAK_SECONDS extends the seeded workflow loop.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.SAVEIT_BROWSER_PATH,headless:true});
 try {
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(process.argv[2]);
  await page.waitForFunction(()=>document.body.dataset.catalogCount && window.__T);
  const test=async(name,fn)=>{
    try {const r=await page.evaluate(fn);assert.equal(r.ok,true,JSON.stringify(r));console.log('PASS',name,r)}
    catch(e){console.error('FAIL',name,e.message);process.exitCode=1}
  };
  await page.evaluate(()=>{
    window.solid=(color,w=80,h=50)=>{
      const c=document.createElement('canvas');c.width=w;c.height=h;
      const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,w,h);return c;
    };
    window.pixel=async b=>{
      const i=await createImageBitmap(b),ctx=solid('white').getContext('2d');
      ctx.drawImage(i,0,0);i.close();return [...ctx.getImageData(2,2,1,1).data];
    };
  });
  await test('Guide metadata edits reuse unchanged PNGs and replace changed pixels',async()=>{
    const T=__T,g=T.newGuide('Timing');let count=0;
    for(let i=0;i<10;i++){
      const c=solid('red',1280,720),encode=c.toBlob.bind(c);
      c.toBlob=(...args)=>{count++;encode(...args)};T.makeStep(g,c);
    }
    await T.recordItem(g);count=0;
    const times=[];
    for(let i=0;i<7;i++){
      g.steps[0].text='Revision '+i;
      const start=performance.now();await T.recordItem(g);times.push(performance.now()-start);
    }
    g.steps[0].base=solid('blue');
    const r=await T.recordItem(g),rgb=await pixel(r.steps[0].png);
    return {ok:count===0 && rgb[2]===255 && r.steps[0].text==='Revision 6',encodes:count,ms:times};
  });
  await test('A failed encoder keeps the last good guide in IndexedDB and allows retry',async()=>{
    const T=__T,g=T.newGuide('Recovery'),s=T.makeStep(g,solid('red'));
    await T.persistNow(g);
    s.base=solid('blue');s.base.toBlob=f=>f(null);
    let rejected=false;try{await T.persistNow(g)}catch{rejected=true}
    const failed=document.querySelector('#librarySave').dataset.state;
    const old=(await T.dbRead(g.id)).steps[0].png;
    delete s.base.toBlob;await T.persistNow(g);
    const next=(await T.dbRead(g.id)).steps[0].png;
    const saved=document.querySelector('#librarySave').dataset.state;
    return {ok:rejected && !!old && (await pixel(old))[0]===255 && (await pixel(next))[2]===255&&failed==='error'&&saved==='done',rejected,failed,saved};
  });
  await test('Slow first save cannot overwrite newer pixels',async()=>{
    const T=__T,g=T.newGuide('Ordering'),s=T.makeStep(g,solid('red'));
    const encode=s.base.toBlob.bind(s.base);s.base.toBlob=f=>encode(b=>setTimeout(()=>f(b),130));
    T.persist(g);const first=T.persistNow(g);
    await new Promise(r=>setTimeout(r,10));
    s.base=solid('blue');T.persist(g);await first;
    const status=document.querySelector('#librarySave'),pending=status.dataset.state;
    await T.persistNow(g);
    const rgb=await pixel((await T.dbRead(g.id)).steps[0].png);return {ok:rgb[2]===255&&pending==='busy'&&status.dataset.state==='done',rgb,pending,saved:status.dataset.state};
  });
  await test('Delete removes anchored markup and stale cover, undo and redo restore the right steps',async()=>{
    const T=__T,g=T.newGuide('Instructions'),a=T.makeStep(g,solid('red')),b=T.makeStep(g,solid('blue'));
    g.pageShapes=[{...T.newShape('rect',5,5),x2:20,y2:20,anchor:a.id}];
    await T.openItem(g);await T.persistNow(g);
    document.querySelector('#guide [data-a=del]').click();await T.persistNow(g);
    const r=await T.dbRead(g.id),im=new Image();im.src=r.thumb;await im.decode();
    const ctx=solid('white').getContext('2d');ctx.drawImage(im,0,0);const blue=ctx.getImageData(5,5,1,1).data[2];
    T.undo();const restored=g.steps[0]===a && g.pageShapes[0]?.anchor===a.id;
    T.redo();const removed=g.steps.length===1 && g.steps[0]===b && !g.pageShapes.length;
    return {ok:restored && removed && blue>230 && !r.pageShapes.length,restored,removed,blue};
  });
  await test('Overlapping saves keep the selected path, name and pixels together',async()=>{
    const T=__T, saved=[], pending=[], pick=bench.savePick, save=bench.save;
    try{
      bench.savePick=async name=>'C:/proof/'+name+'.png';
      bench.save=async(name,data,file)=>{saved.push({name,file,rgb:await pixel(new Blob([data]))});return file};
      const encode=HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob=function(cb,...args){pending.push(()=>encode.call(this,cb,...args))};
      try{
        for(const name of ['red','blue']){
          const it=T.addImage(solid(name),name,{flat:true});await T.openItem(it);
          void T.save();await new Promise(r=>setTimeout(r,25));
        }
      } finally {HTMLCanvasElement.prototype.toBlob=encode}
      for(const go of pending)go();
      for(let i=0;i<100 && saved.length<2;i++)await new Promise(r=>setTimeout(r,10));
      return {ok:saved.length===2 && ['red','blue'].every((name,i)=>saved.some(s=>s.name===name+'.png' && s.file==='C:/proof/'+s.name && s.rgb[i*2]===255)),saved};
    }finally{bench.savePick=pick;bench.save=save}
  });
  await test('Pixelated image layer matches PNG and clipboard pixels at two zoom levels',async()=>{
    const T=__T,base=solid('white'),g=base.getContext('2d');
    g.fillStyle='black';for(let i=20;i<60;i+=2)g.fillRect(i,10,1,30);
    const it=T.addImage(base,'Private'),copy=bench.copyImage;let copied;
    it.shapes.push({...T.newShape('blur',20,10),x1:20,y1:10,x2:60,y2:40,bp:10,bm:'pixel',op:1});
    const bytes=c=>c.getContext('2d').getImageData(0,0,80,50).data;
    const decode=async blob=>{
      const im=await createImageBitmap(blob),c=solid('white');
      if(im.width!==80 || im.height!==50)throw Error('Wrong dimensions');
      c.getContext('2d').drawImage(im,0,0);im.close();return bytes(c);
    };
    const zoom=document.querySelector('#zoom'),old=zoom.value;
    try{
      bench.copyImage=async url=>{copied=await decode(await (await fetch(url)).blob())};
      for(const level of ['0.5','2']){
        zoom.value=level;zoom.dispatchEvent(new Event('change'));
        const png=await decode(await T.blobFor(it,'png'));
        await T.copyWhole(it);
        const view=bytes(T.exportCanvas()),raw=bytes(base);
        let changed=0;
        for(let i=0;i<png.length;i++){
          if(png[i]!==copied[i]||png[i]!==view[i])throw Error('Image mismatch at '+i);
          if(raw[i]!==png[i]){
            const x=(i>>2)%80,y=Math.floor(i/320);
            if(x<20||x>=60||y<10||y>=40)throw Error('Changed outside mask');
            changed++;
          }
        }
        if(changed<1000)throw Error('Mask did not change enough source pixels');
      }
      return {ok:true};
    }finally{bench.copyImage=copy;zoom.value=old;zoom.dispatchEvent(new Event('change'))}
  });
  // Repeat the same bounded workload. CDP force-collects detached nodes before
  // sampling so a busy renderer cannot pass just because GC ran between samples.
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const sample=async()=>{
    await cdp.send('HeapProfiler.collectGarbage');
    const values=(await cdp.send('Performance.getMetrics')).metrics;
    return Object.fromEntries(values.filter(m=>['JSHeapUsedSize','Nodes','JSEventListeners'].includes(m.name)).map(m=>[m.name,m.value]));
  };
  await page.evaluate(async()=>{
    const T=__T,g=T.newGuide('Workflow');
    for(const color of ['red','green','blue'])T.makeStep(g,solid(color)).title=color;
    await T.openItem(g);window.workflowGuide=g;
  });
  let seed=Number(process.env.SAVEIT_SEED||1056),actions=0;
  const seconds=Number(process.env.SAVEIT_SOAK_SECONDS||0),until=Date.now()+seconds*1000;
  console.log('Workflow seed',seed);
  let start;
  do{
    seed=await page.evaluate(async seed=>{
      const T=__T,g=workflowGuide,rand=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n);
      for(let i=0;i<25;i++){
        const which=rand(g.steps.length),action=rand(5),st=g.steps[which];
        const press=a=>document.querySelectorAll('#guide .gstep')[which].querySelector('[data-a='+a+']').click();
        const before=g.steps.slice();
        if(action===0){
          press('edit');T.setTool(['arrow','highlight','blur','rect'][rand(4)]);T.setTool('select');
          await T.openItem(g);
        }else{
          if(action===1)press('del');
          if(action===2)press(which?'up':'down');
          if(action===3){press('copy');press('paste')}
          if(action===4){await T.persistNow(g);const rec=await T.dbRead(g.id);
            if(rec.steps.some((s,j)=>s.id!==g.steps[j].id||!s.png?.size))throw Error('Stored order or image lost');
          }else{
            const after=g.steps.slice();
            if(after.length===before.length && after[which]===st)throw Error('Action did not change guide');
            T.undo();T.redo();
            if(g.steps.length!==after.length || after.some((s,j)=>s!==g.steps[j]))throw Error('Redo mismatch');
            T.undo();
          }
        }
        if(T.S.cur!==g || g.steps.length!==before.length || before.some((s,j)=>s!==g.steps[j]))throw Error('Wrong step after undo or switch');
      }
      await T.persistNow(g);return seed;
    },seed);
    actions+=25;
    await page.waitForTimeout(450);
    if(!start)start=await sample();
  }while(actions<100 || Date.now()<until);
  const end=await sample();
  console.log('Workflow samples',JSON.stringify({actions,start,end}));
  assert.ok(end.Nodes-start.Nodes<500,'Retained DOM nodes');
  assert.ok(end.JSEventListeners-start.JSEventListeners<200,'Retained listeners');
  assert.ok(end.JSHeapUsedSize-start.JSHeapUsedSize<8*1024*1024,'Heap growth exceeds 8 MiB');
  assert.deepEqual(errors,[]);
  console.log('PASS randomized step editing, persistence and resource bounds');
 } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
