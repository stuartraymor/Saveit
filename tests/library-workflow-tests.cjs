// A disposable quarter's inspection history. Exercise actual pointer, keyboard and IndexedDB behavior.
// Pass --full after the evidence folder to capture a generated inspection window 100 times
// and annotate every screen by hand via the pointer driver. No desktop or clipboard access.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const url=process.argv[2],out=path.resolve(process.argv[3]);
fs.mkdirSync(out,{recursive:true});
(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH});
 try{
  const p=await b.newPage({viewport:{width:1366,height:768}}),errors=[],failures=[];
  p.setDefaultTimeout(8000);
  p.on('pageerror',e=>errors.push(e.message));
  const click=s=>p.locator(s).click(),card=p.locator('#libGrid [data-item-id]'),count=()=>p.evaluate(()=>__T.libChosen().length);
  const check=(name,actual,expected)=>{
   if(actual!==expected)failures.push({name,actual,expected});
   console.log(actual===expected?'PASS':'FAIL',name,actual);
  };
  const boot=()=>p.waitForFunction(()=>window.__T&&window.QA&&document.body.dataset.catalogCount);
  await p.goto(url);await boot();
  await click('#libBtn');await card.first().click();await click('#libDel');await click('#libModal [data-x]');
  const full=process.argv.includes('--full');
  const source=full?await b.newPage({viewport:{width:640,height:360}}):null;
  if(source){
   await source.setContent('<style>body{margin:0;background:#eff5f8;color:#27495c;font:18px sans-serif}header{padding:18px 22px;background:#194261;color:white;font:bold 24px sans-serif}p{margin:22px}div{position:absolute;left:320px;top:180px;width:160px;height:80px}</style><header></header><p>Assembly clearance</p><div></div>');
   await p.evaluate(()=>{
    document.querySelector('#clipOn').checked=false;
    window.bench.capture=async()=>({url:window.fixtureShot,area:'screen'});
   });
   await p.selectOption('#area','screen');
  }
  const start=Date.now(),today=await p.evaluate(()=>new Date().toLocaleDateString('sv-SE'));
  const draw=async()=>{
   await p.keyboard.press('a');
   const pos=await p.evaluate(()=>{
    const t=__T,r=document.querySelector('#cv').getBoundingClientRect(),z=t.scale();
    return [r.x+(t.padX()+210)*z,r.y+(t.padY()+125)*z,z];
   });
   const [x,y,z]=pos;
   await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+120*z,y+70*z,{steps:2});await p.mouse.up();
  };
  for(let n=1;n<=100;n++){
   if(source){
    await source.evaluate(n=>{
     document.querySelector('header').textContent='Line B    /    Inspection '+n;
     document.querySelector('div').style.background='rgb('+n+',130,160)';
    },n);
    const png=await source.screenshot();
    await p.evaluate(data=>{window.fixtureShot='data:image/png;base64,'+data},png.toString('base64'));
    await click('#capBtn');
    await p.waitForFunction(n=>__T.S.items.length===n&&__T.S.cur?.shapes?.[0]?.t==='img',n);
   }
   await p.evaluate(({n,full})=>{
    const c=QA.canvas(640,360,'#eff5f8'),g=c.getContext('2d');
    g.fillStyle='#194261';g.fillRect(0,0,640,64);g.fillStyle='#fff';g.font='bold 24px sans-serif';
    g.fillText('Line B    /    Inspection '+n,22,41);
    g.fillStyle='#27495c';g.font='18px sans-serif';g.fillText('Assembly clearance',24,108);
    g.fillStyle='rgb('+n+',130,160)';g.fillRect(320,180,160,80);
    const it=full?__T.S.cur:__T.addImage(c,'Inspection',{flat:true});
    it.name='Station '+String(n).padStart(3,'0');
    it.created=Date.now()-(101-n)*86400000;
    it.tags=n%10===0?['recheck']:['passed'];
   },{n,full});
   if(full||n===1)await draw();
   else await p.evaluate(()=>__T.S.cur.shapes.push(Object.assign(__T.newShape('arrow',210,125),{x2:330,y2:195})));
   await p.evaluate(async()=>{
    const i=__T.S.cur;
    if(i.shapes.filter(s=>s.t==='arrow').length!==1)throw Error('Missing annotation on '+i.name+' ('+__T.S.tool+')');
    await __T.persistNow(i);
   });
  }
  console.log('100 annotated captures saved in',Date.now()-start,'ms');
  await p.reload();await boot();
  await p.waitForFunction(()=>__T.S.items.length===100);
  const opened=Date.now();await click('#libBtn');await card.first().waitFor();
  console.log('Cold Library click to first visible card',Date.now()-opened,'ms');
  await p.setViewportSize({width:960,height:580});
  await p.screenshot({path:path.join(out,'compact.png')});
  check('At least two rows of thumbnails fit at minimum size',await p.evaluate(()=>{
   const grid=document.querySelector('#libGrid'),cards=[...grid.querySelectorAll('[data-item-id]')];
   return cards[7].getBoundingClientRect().top+100<=grid.getBoundingClientRect().bottom;
  }),true);
  check('Compact Library toolbar fits',await p.evaluate(()=>[...document.querySelectorAll('#libModal button:not(.x),#libModal input')].filter(e=>e.getBoundingClientRect().right>innerWidth).length),0);
  await p.setViewportSize({width:1366,height:768});
  await click('#libAll');check('Select all across pages',await count(),100);
  await p.fill('#tagFilter33','recheck');check('Narrowing by tag excludes hidden items from actions',await count(),10);
  await p.fill('#dateFilter33',today);check('No matching dates clears selection',await count(),0);
  check('No matching dates disables Delete',await p.isDisabled('#libDel'),true);
  await p.fill('#dateFilter33','');await p.fill('#tagFilter33','');
  await card.first().focus();await p.keyboard.press('Space');
  check('Space preserves focus on selected card',await p.evaluate(()=>!!document.activeElement.dataset.itemId),true);
  await card.first().click();await click('#libRen');
  await p.fill('#libGrid .rn','Discard this change');await p.keyboard.press('Escape');
  check('Escape cancels just the rename',await p.isVisible('#libModal'),true);
  if(!await p.isVisible('#libModal'))await click('#libBtn');
  check('Cancel preserves the original name',await p.evaluate(()=>__T.S.items.some(i=>i.name==='Station 100')),true);
  if(!await p.evaluate(()=>__T.S.items.some(i=>i.name==='Station 100'))){
   await card.first().click();await click('#libRen');await p.fill('#libGrid .rn','Station 100');await p.keyboard.press('Enter');
  }
  await card.first().click();await card.nth(1).click({modifiers:['Control']});await click('#libCopy');
  await click('#libFoldersBtn');await p.fill('#libQ','Station 001');
  check('Find an old item from Folders view',await card.count(),1);
  await p.fill('#libQ','');await click('#libUp');
  await click('#libGrid [data-next]');
  check('Page two starts within view',await card.first().evaluate(el=>el.getBoundingClientRect().bottom>el.closest('#libGrid').getBoundingClientRect().top),true);
  await click('#libGrid [data-next]');check('Final page size',await card.count(),4);
  await p.fill('#libQ','Station');await click('#libAll');
  check('All captures chosen for folder move',await count(),100);
  await click('#libToFolder');await click('#folPick [data-new]');
  await p.fill('.modal:has([data-ok]) input[type=text]','Line B');await p.keyboard.press('Enter');
  await p.waitForFunction(()=>__T.S.items.every(i=>i.folder==='Line B'));
  const moved=await p.evaluate(async()=>{
   for(let n=0;n<60;n++){
    await QA.sleep(150);
    const rows=await Promise.all(__T.S.items.map(i=>__T.dbRead(i.id)));
    if(rows.length===100&&rows.every(i=>i?.folder==='Line B'))return rows.length;
   }
   throw Error('Folder assignments did not reach disk');
  });
  assert.equal(moved,100);
  await p.reload();await boot();await click('#libBtn');await p.fill('#libQ','Station 001');
  await card.first().click();await click('#libRen');await p.fill('#libGrid .rn','Clearance revision B');await p.keyboard.press('Enter');
  check('Renaming out of results deselects the hidden item',await count(),0);
  await p.fill('#libQ','revision b');await card.first().dblclick();
  await p.waitForFunction(()=>__T.S.cur?.name==='Clearance revision B'&&__T.S.cur.base);
  await p.evaluate(()=>__T.persistNow(__T.S.cur));
  await p.reload();await boot();
  const summary=await p.evaluate(async full=>{
   const rows=await Promise.all(__T.S.items.map(i=>__T.dbRead(i.id)));
   const oldest=rows.find(r=>r.name==='Clearance revision B');
   const src=full?await (await fetch(oldest.shapes[0].src)).blob():oldest.png;
   const pixels=await createImageBitmap(src),g=QA.canvas(640,360).getContext('2d');
   g.drawImage(pixels,0,0);pixels.close();
   return {examples:[oldest,rows[0]].map(i=>[i.name,i.folder,i.shapes?.length,i.shapes?.[0]?.t,i.tags,i.png.size]),ok:rows.filter(i=>i.folder==='Line B'&&i.shapes?.length===(full?2:1)&&i.shapes.at(-1).t==='arrow'&&(!full||i.shapes[0].src.startsWith('data:image/png'))&&i.tags.length===1&&i.png.size>0).length,pixel:g.getImageData(440,240,1,1).data[0]};
  },full);
  console.log('Stored examples',summary.examples);
  check('Every original, arrow, folder and tag persisted',summary.ok,100);
  check('Oldest source pixels survived rename',summary.pixel,1);
  await click('#libBtn');await p.fill('#libQ','Station 00');await click('#libAll');
  await click('#libCopy');await click('#libFoldersBtn');
  await p.focus('#libFoldersBtn');await p.keyboard.press('Control+v');
  await p.waitForTimeout(500);
  check('Keyboard cannot paste into the Folders list',await p.evaluate(()=>__T.S.items.filter(i=>i.folder==='__folders').length),0);
  assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
