// Disposable browser + tests/build-harness.js. All saved files stay in the mock bridge.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const [url='http://127.0.0.1:8933',out='image-workflow-evidence']=process.argv.slice(2);
fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH||'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'});
 try{
  const page=await browser.newPage({viewport:{width:1366,height:768}}),errors=[],results=[];
  page.on('pageerror',e=>errors.push(e.stack));
  await page.goto(url);await page.waitForFunction(()=>window.__T?.setTool);
  const run=async(name,fn)=>{
   try{const details=await fn();results.push({name,pass:true,details});console.log('PASS',name,details||'')}
   catch(e){results.push({name,pass:false,error:e.stack});console.error('FAIL',name,e.stack);
    await page.screenshot({path:path.join(out,'failure-'+results.length+'.png')})}
  };
  const tool=t=>page.locator('#rail [data-t="'+t+'"]').click(),key=k=>page.keyboard.press(k);
  const at=(x,y)=>page.evaluate(([x,y])=>{
   const T=__T,r=document.querySelector('#cv').getBoundingClientRect(),z=T.scale();
   return [r.left+(x+T.padX())*z,r.top+(y+T.padY())*z]
  },[x,y]);
  const drag=async(x,y,a,b)=>{
   await page.mouse.move(...await at(x,y));await page.mouse.down();
   await page.mouse.move(...await at(a,b),{steps:6});await page.mouse.up();
  };
  const fresh=async(layer=false)=>page.evaluate(layer=>{
   const T=__T;T.S.zoom='fit';T.setTool('select');
   const c=QA.canvas(800,450,'#edf2f7'),g=c.getContext('2d');
   g.fillStyle='#0b84ea';g.fillRect(0,0,800,38);g.fillStyle='#fff';g.fillRect(38,90,730,300);
   g.fillStyle='#10488a';g.fillRect(500,120,200,45);
   T.addImage(c,'Ticket list',{flat:!layer});
  },layer);
  const edit=async value=>{await page.locator('#te').fill(value);await key('Control+Enter')};
  const text=()=>page.evaluate(()=>__T.S.cur.shapes.map(s=>s.txt));
  await run('Callout creation and each later edit have independent undo steps',async()=>{
   await fresh();await tool('callout');await drag(80,110,330,240);await edit('First');
   await tool('select');await page.mouse.dblclick(...await at(190,170));await edit('Revised');
   assert.deepEqual(await text(),['Revised']);await key('Control+z');assert.deepEqual(await text(),['First']);
   await key('Control+z');assert.deepEqual(await text(),[]);
   await key('Control+y');assert.deepEqual(await text(),['First']);
   await key('Control+y');assert.deepEqual(await text(),['Revised']);
  });
  await run('Selecting and inspecting an annotation preserve redo. A real drag replaces it',async()=>{
   await fresh();await tool('callout');await drag(80,110,330,240);await edit('Move');
   await tool('select');const x=()=>page.evaluate(()=>__T.S.cur.shapes[0].x1),left=await x();
   await drag(190,170,290,220);const moved=await x();assert.ok(moved-left>95);
   await key('Control+z');await page.mouse.click(...await at(190,170));
   await page.mouse.click(...await at(80,110));await key('Control+y');assert.equal(await x(),moved);
   await key('Control+z');await drag(190,170,240,210);
   assert.equal(await page.evaluate(()=>__T.S.cur.redo.length),0);
   await key('Control+z');assert.equal(await x(),left);
  });
  await run('Editing rotated text hides the old glyphs and preserves rotation through undo and redo',async()=>{
   await fresh();await tool('text');await page.mouse.click(...await at(100,140));await edit('BEFORE');
   await tool('select');const angle=page.locator('[data-rot103]');await angle.fill('45');await angle.blur();
   const label=()=>page.evaluate(()=>__T.S.cur.shapes.map(s=>[s.txt,s.rot]));
   assert.deepEqual(await label(),[['BEFORE',45]]);
   await page.mouse.dblclick(...await at(149,157));await page.locator('#te').fill('AFTER');
   await page.screenshot({path:path.join(out,'editing-text.png')});
   const red=await page.evaluate(()=>{
    const cv=document.querySelector('#cv'),data=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data;
    let count=0;for(let i=0;i<data.length;i+=4)if(data[i]>data[i+1]+80)count++;return count
   });
   assert.equal(red,0,'The original red text is still underneath the editor');
   await key('Control+Enter');assert.deepEqual(await label(),[['AFTER',45]]);
   await key('Control+z');assert.deepEqual(await label(),[['BEFORE',45]]);
   await key('Control+y');assert.deepEqual(await label(),[['AFTER',45]]);
  });
  for(const action of ['switch','reopen','cancel','double']){
   await run('Pending crop and immediate '+action,async()=>{
    await fresh(true);await tool('crop');await drag(60,30,500,370);
    const result=await page.evaluate(async action=>{
     const T=__T,it=T.S.cur,button=document.querySelector('#doCrop'),jobs=[button.onclick()];
     if(action==='switch'||action==='reopen'){
      if(action==='switch')T.addImage(QA.canvas(500,300,'#ffffff'),'Other');
      else T.openItem(it);
      T.setTool('arrow')
     }else if(action==='double')jobs.push(button.onclick());
     else document.querySelector('#noCrop').click();
     await Promise.all(jobs);
     return [it.undo.length,T.S.cur.undo.length,T.S.tool,it.base.width,it.shapes[0].x2]
    },action);
    assert.deepEqual(result,action==='double'?[1,1,'select',440,440]:[0,0,action==='cancel'?'select':'arrow',800,800]);
   });
  }
  for(const rotation of [0,45,90]){
   await run('PNG matches the selected area of a '+rotation+'° picture with editable markup',async()=>{
    await fresh(true);await page.waitForFunction(()=>__T.exportCanvas().getContext('2d').getImageData(10,10,1,1).data[0]===11);
    await page.evaluate(deg=>{__T.S.cur.shapes[0].rot=deg;__T.render()},rotation);
    await tool('arrow');await drag(200,150,390,215);
    await tool('crop');await drag(60,30,500,370);
    const n=await page.evaluate(()=>{
     window.expectedPixels=__T.exportCanvas().getContext('2d').getImageData(60,30,440,340).data;
     return __saved.length
    });
    await key('Enter');await page.waitForFunction(()=>__T.S.cur.base.width===440);
    await page.locator('#saveBtn').click();await page.waitForFunction(n=>__saved.length>n,n);
    const result=await page.evaluate(async()=>{
     const image=await createImageBitmap(new Blob([__saved.at(-1).data],{type:'image/png'}));
     const g=QA.canvas(image.width,image.height,'#ffffff').getContext('2d');g.drawImage(image,0,0);
     const data=g.getImageData(0,0,image.width,image.height).data,expected=window.expectedPixels;
     let changed=0;for(let i=0;i<data.length;i+=4){
      if(Math.abs(expected[i]-data[i])+Math.abs(expected[i+1]-data[i+1])+Math.abs(expected[i+2]-data[i+2])>10)changed++;
     }
     return [image.width,image.height,__T.S.cur.shapes.map(s=>s.t),changed]
    });
    assert.deepEqual(result,[440,340,['img','arrow'],0]);
    await key('Control+z');assert.deepEqual(await page.evaluate(()=>[__T.S.cur.base.width,__T.S.cur.shapes[0].rot]),[800,rotation]);
    await key('Control+y');assert.equal(await page.evaluate(()=>__T.S.cur.base.width),440);
    return {changedPixels:result[3],testedPixels:440*340};
   });
  }
  await run('Compact layout supports repeated tool switches, resize, undo and redo',async()=>{
   await page.setViewportSize({width:960,height:580});await fresh(true);
   for(const t of ['arrow','text','crop','image','select','arrow','crop','text','image'])await tool(t);
   const width=page.locator('#resW87');await width.fill('400');await width.blur();
   const dims=()=>page.evaluate(()=>{const s=__T.S.cur.shapes[0];return [s.x2-s.x1,s.y2-s.y1]});
   await page.waitForFunction(()=>__T.S.cur.shapes[0].x2===400);
   assert.deepEqual(await dims(),[400,225]);await tool('select');await key('Control+z');
   assert.deepEqual(await dims(),[800,450]);await key('Control+y');assert.deepEqual(await dims(),[400,225]);
   await page.screenshot({path:path.join(out,'compact-resize.png')});
  });
  await run('Open eight images, annotate, copy and paste, save and reopen at compact size',async()=>{
   await page.setViewportSize({width:960,height:580});
   const sources=await page.evaluate(()=>{
    // This is the disposable harness bridge. No OS clipboard operations.
    window.bench.copyImage=async data=>{window.mockClipboard=data;return true};
    window.bench.readClipboard=async()=>({image:window.mockClipboard});
    return Array.from({length:8},(_,i)=>{
     const c=QA.canvas(800+i*16,450+i*9,'#f8f8f8'),g=c.getContext('2d');
     for(let x=0;x<800;x+=16){g.fillStyle=x%32?'#0b84ea':'#10488a';g.fillRect(x,0,16,60)}
     g.font='bold 28px sans-serif';g.fillText('Ticket '+i,80,120);
     return c.toDataURL().split(',')[1]
    })
   });
   const files=sources.map((src,i)=>({name:'Ticket-'+i+'.png',mimeType:'image/png',buffer:Buffer.from(src,'base64')}));
   const chooser=page.waitForEvent('filechooser');await page.locator('#openBtn').click();await (await chooser).setFiles(files);
   await page.waitForFunction(()=>__T.S.cur.name==='Ticket-7');
   assert.deepEqual(await page.evaluate(()=>__T.S.items.slice(0,8).map(it=>it.name)),files.map(f=>f.name.slice(0,-4)).reverse());
   const recent=name=>page.locator('#thumbs').getByRole('button',{name,exact:true}).click();
   await recent('Ticket-1');await key('F2');await page.locator('.modal input').fill('Reviewed ticket');await key('Enter');
   await tool('blur');await drag(100,10,450,52);
   await tool('text');await page.mouse.click(...await at(120,180));await edit('Reviewed');
   await key('Control+c');await page.waitForFunction(()=>__toasts.some(t=>t.includes('Annotations copied')));
   await page.locator('#pasteQuick').click();await page.waitForFunction(()=>__T.S.cur.shapes.length===4);
   assert.deepEqual(await page.evaluate(()=>__T.S.cur.shapes.map(s=>s.t)),['img','blur','text','text']);
   await key('Control+z');await page.locator('#copyBtn').click();
   await page.waitForFunction(()=>__toasts.some(t=>t.includes('Image copied')));
   const savedCount=await page.evaluate(()=>__saved.length);await page.locator('#saveBtn').click();
   await page.waitForFunction(n=>__saved.length>n&&__T.S.cur.savedPath,savedCount);
   const original=await page.evaluate(async()=>{
    const it=__T.S.cur;await __T.persistNow(it);
    const c=__T.exportCanvas(),png=await createImageBitmap(new Blob([__saved.at(-1).data],{type:'image/png'}));
    const g=QA.canvas(c.width,c.height,'#fff').getContext('2d');g.drawImage(png,0,0);
    return {id:it.id,created:it.created,path:it.savedPath,clipEqualsExport:mockClipboard===g.canvas.toDataURL(),png:g.canvas.toDataURL()}
   });
   assert.ok(original.clipEqualsExport,'Saved PNG and copied image differ');
   await recent('Ticket-2');await page.locator('#pasteQuick').click();await page.waitForFunction(()=>__T.S.cur.shapes.length===2);
   assert.deepEqual(await page.evaluate(()=>__T.S.cur.shapes.map(s=>s.t)),['img','img']);
   await page.reload();await page.waitForFunction(id=>window.__T?.S.items.some(i=>i.id===id),original.id);
   await recent('Reviewed ticket');
   await page.waitForFunction(id=>__T.S.cur?.id===id&&__T.exportCanvas().getContext('2d').getImageData(10,10,1,1).data[0]<100,original.id);
   const reopened=await page.evaluate(()=>{
    const it=__T.S.cur;return {id:it.id,created:it.created,path:it.savedPath,types:it.shapes.map(s=>s.t),text:it.shapes.at(-1).txt,png:__T.exportCanvas().toDataURL()}
   });
   assert.equal(reopened.id,original.id);assert.equal(reopened.created,original.created);assert.equal(reopened.path,original.path);
   assert.deepEqual(reopened.types,['img','blur','text']);assert.equal(reopened.text,'Reviewed');
   assert.ok(reopened.png===original.png,'Reloaded pixels differ from the exported PNG');
   await page.screenshot({path:path.join(out,'compact-reopened.png')});
  });
  for(const action of ['cut','paste']){
   await run('Switching captures during delayed clipboard '+action+' leaves both captures intact',async()=>{
    await fresh(true);
    const result=await page.evaluate(async action=>{
     const T=__T,it=T.S.cur,src=it.shapes[0].src;T.S.sel=it.shapes[0];
     let release,notify;const blocked=new Promise(r=>release=r),entered=new Promise(r=>notify=r);
     const timeout=new Promise((_,reject)=>setTimeout(()=>reject(Error('Delayed clipboard operation did not finish')),10000));
     bench.copyImage=async()=>true;bench.readClipboard=async()=>{notify();await blocked;return {image:src}};
     const before=__toasts.length;
     let job;
     if(action==='paste')job=document.querySelector('#pasteQuick').onclick();
     else document.dispatchEvent(new KeyboardEvent('keydown',{key:'x',ctrlKey:true,bubbles:true}));
     await Promise.race([entered,timeout]);
     const other=T.addImage(QA.canvas(500,300,'#fff'),'Other');T.setTool('select');T.S.sel=other.shapes[0];
     release();await Promise.race([job,timeout]);
     if(action==='cut')await Promise.race([new Promise(resolve=>{
      const check=()=>__toasts.slice(before).some(t=>/cut/i.test(t))?resolve():requestAnimationFrame(check);check()
     }),timeout]);
     return [it.shapes.length,it.undo.length,other.shapes.length,other.undo.length]
    },action);
    assert.deepEqual(result,[1,0,1,0]);
   });
  }
  results.push({name:'No renderer exceptions',pass:!errors.length,errors});
  const report={passed:results.filter(r=>r.pass).length,failed:results.filter(r=>!r.pass).length,results};
  fs.writeFileSync(path.join(out,'image-workflow-results.json'),JSON.stringify(report,null,2));
  console.log({passed:report.passed,failed:report.failed,errors});if(report.failed)process.exitCode=1;
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
