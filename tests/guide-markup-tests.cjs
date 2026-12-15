// Run against a served tests/build-harness.js output. No physical capture.
// node tests/guide-markup-tests.cjs http://127.0.0.1:8944 [evidence directory]
'use strict';
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path');
(async()=>{
  const out=process.argv[3];if(out)fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH});
  try{
    const p=await browser.newPage({viewport:{width:1360,height:960}}),err=[];
    p.on('pageerror',e=>err.push(e.message));p.setDefaultTimeout(7000);
    const ev=(fn,arg)=>p.evaluate(fn,arg);
    const shot=async name=>{if(out)await p.screenshot({path:path.join(out,name+'.png')})};
    const check=(name,ok,value='')=>{console.log(ok?'PASS':'FAIL',name,value);if(!ok)process.exitCode=1};
    const tool=t=>ev(t=>__T.setTool(t),t);
    const undo=()=>p.keyboard.press('Control+z'),redo=()=>p.keyboard.press('Control+y');
    const state=()=>ev(()=>__T.S.cur.pageShapes.map(s=>[s.t,s.txt]));
    const drag=async(x,y,w,h)=>{
      await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+w,y+h,{steps:3});await p.mouse.up();
    };
    await p.goto(process.argv[2]);await p.waitForFunction(()=>window.__T?.newGuide&&document.body.dataset.catalogCount);
    async function guide(){
      await ev(()=>{
        const g=__T.newGuide('Inspect the lot'),c=QA.canvas(960,520,'#e1f1f3');
        const a=__T.makeStep(g,c);a.title='Search incoming lots';a.text='Open the inspection queue.';
        window.bench.capture=async()=>c.toDataURL();
        __T.openItem(g);document.querySelector('#guide').scrollTop=0;
      });
      await p.locator('.gimg').first().scrollIntoViewIfNeeded();
      return p.locator('.gimg').first().boundingBox();
    }
    let area=await guide();
    await tool('arrow');
    for(const selector of ['#gTitle','.gst','.gtx']){
      await p.locator(selector).click();
      check('Click to type with arrow tool selected in '+selector,await ev(s=>document.activeElement.matches(s),selector));
    }
    await tool('select');await p.locator('.gtx').focus();
    const intercepted=await ev(()=>{
      window.bench.savePick=async()=>null;
      return !document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,cancelable:true,bubbles:true}));
    });
    check('Save shortcut works while correcting a step caption',intercepted);
    await p.locator('#gAdd').click();await p.locator('.gstep').nth(1).waitFor();
    await undo();check('Undo manual Add step',await p.locator('.gstep').count()===1);await redo();
    check('Redo manual Add step',await p.locator('.gstep').count()===2);
    area=await guide();const x=area.x+60,y=area.y+90;
    await tool('rect');await drag(x,y,100,60);await drag(x+200,y,100,60);
    await undo();await tool('select');await p.mouse.click(x+30,y+25);await redo();
    check('Selecting a different annotation retains Redo', (await state()).length===2,await state());
    area=await guide();await tool('callout');
    await p.mouse.click(area.x+area.width*.85,area.y+area.height*.18);
    await p.locator('#pte').fill('Compare the lot label');
    const fits=await p.locator('#pte').evaluate(el=>{
      const a=el.getBoundingClientRect(),r=document.querySelector('.gimg').getBoundingClientRect();
      return a.left>=r.left&&a.top>=r.top&&a.right<=r.right&&a.bottom<=r.bottom;
    });
    check('Automatic callout near a corner fits inside the exported screenshot',fits);
    await shot('corner');await p.locator('#pte').press('Control+Enter');
    area=await guide();await tool('callout');await drag(area.x+80,area.y+95,245,80);
    await p.locator('#pte').fill('Version B');await p.locator('#pte').press('Control+Enter');
    await tool('select');await p.mouse.dblclick(area.x+115,area.y+128);
    await p.locator('#pte').fill('Version C');await p.locator('#pte').press('Control+Enter');
    await undo();
    check('Undo a callout revision keeps its previous wording',(await state())[0]?.[1]==='Version B',await state());
    await redo();
    check('Redo a callout revision restores the new wording',(await state())[0]?.[1]==='Version C');
    area=await guide();await tool('text');await p.mouse.click(area.x+110,area.y+65);
    await p.locator('#pte').fill('Select a batch');
    await p.locator('#pte').click({position:{x:15,y:12}});
    check('Clicking in a new label edits the existing text instead of starting another',await ev(()=>document.querySelector('#pte')?.value==='Select a batch'),await state());
    await ev(()=>document.activeElement.blur());
    area=await guide();await tool('arrow');
    await p.mouse.move(area.x+80,area.y+70);await p.mouse.down();await p.mouse.move(area.x+220,area.y+95);
    await p.keyboard.press('Escape');await p.mouse.up();
    check('Escape cancels drawing before the pointer is released',(await state()).length===0,await state());
    check('No page exceptions',!err.length,err);
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
