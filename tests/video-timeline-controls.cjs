const {chromium}=require('playwright'),assert=require('assert/strict'),fs=require('fs'),path=require('path');
(async()=>{const out=path.resolve(process.argv[3]);fs.mkdirSync(out,{recursive:true});const b=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--autoplay-policy=no-user-gesture-required']});const results=[];
try{const p=await b.newPage({viewport:{width:1366,height:900}});await p.goto(process.argv[2]);await p.waitForFunction(()=>window.QA);await p.evaluate(async()=>{await QA.openVideo(3);await QA.until(()=>__T.vid?._ctl?._dbg?.ready);await __T.vid._ctl.seek(.6)});
const test=async(name,fn)=>{try{const detail=await fn();results.push({name,pass:true,detail});console.log('PASS',name,JSON.stringify(detail))}catch(e){results.push({name,pass:false,error:e.stack});console.log('FAIL',name,e.message);await p.screenshot({path:path.join(out,'failure-'+results.length+'.png')})}};
await test('One compact editing group, Crop label, and In/Out below history',async()=>{for(const a of ['split','del','delgap','addvid','dupclip','trimstart','trimend','cut','trim','undo','redo','reset']){assert.equal(await p.locator('.veditbar [data-a='+a+']').count(),1);assert.equal(await p.locator('[data-a='+a+']').count(),1)}assert.equal(await p.locator('[data-a=trim]').textContent(),'Keep middle');assert.equal(await p.locator('[data-tab=clip]').textContent(),'Crop');assert.equal(await p.getByRole('button',{name:'Keep selected part',exact:true}).count(),0);assert.equal(await p.locator('[data-a=playall]').count(),0);assert.equal(await p.getByRole('button',{name:'Undo',exact:true}).count(),1);const undo=await p.locator('[data-a=undo]').boundingBox(),input=await p.locator('[data-r=in]').boundingBox(),tl=await p.locator('.vtl').boundingBox();assert.ok(input.y>=undo.y+undo.height);assert.ok(input.y+input.height<=tl.y);await p.screenshot({path:path.join(out,'timeline-controls.png')});return{inBelowHistory:true,oneUndo:true}});
await test('Highlight hides clip and trim actions; history and range remain available',async()=>{await p.locator('#rail [data-t=highlight]').click();for(const a of ['split','del','delgap','addvid','dupclip','trimstart','trimend','cut','trim'])assert.equal(await p.locator('[data-a='+a+']').isVisible(),false,a);assert.equal(await p.locator('[data-a=undo]').isVisible(),true);assert.equal(await p.locator('[data-r=in]').isVisible(),true);await p.screenshot({path:path.join(out,'highlight-controls.png')});await p.locator('#videoBtn80').click();assert.equal(await p.locator('[data-a=split]').isVisible(),true)});
await test('Hide timeline hides every editing/range control, then restores them',async()=>{await p.locator('[data-a=tog]').click();for(const s of ['.vtl','.veditbar','.vselection','[data-r=in]','[data-r=out]','[data-a=fit]','[data-a=snapping]'])assert.equal(await p.locator(s).isVisible(),false,s);assert.equal(await p.locator('[data-a=play]').isVisible(),true);assert.equal(await p.locator('#undoBtn').isVisible(),false);await p.screenshot({path:path.join(out,'hidden-timeline.png')});await p.locator('[data-a=tog]').click();assert.equal(await p.locator('[data-r=in]').isVisible(),true);assert.equal(await p.locator('[data-a=trim]').isVisible(),true)});
await test('Keep middle removes both ends and Undo restores the timeline',async()=>{const before=await p.evaluate(()=>__T.vid._ctl.duration());for(const [r,value] of [['in','.5'],['out','2']]){await p.locator('[data-r='+r+']').fill(value);await p.locator('[data-r='+r+']').press('Tab')}await p.locator('[data-a=trim]').click();const after=await p.evaluate(()=>__T.vid._ctl.duration());assert.ok(Math.abs(after-1.5)<.01);await p.locator('[data-a=undo]').click();assert.ok(Math.abs(await p.evaluate(()=>__T.vid._ctl.duration())-before)<.01);return{before,after}});
const setRange=async(a,b)=>{
 for(const [field,value] of [['in',a],['out',b]]){
   const input=p.locator('[data-r='+field+']');
   await input.fill(String(value));await input.press('Tab');
 }
};
const marks=()=>p.evaluate(()=>{const d=__T.vid._ctl._dbg;return[d.inT,d.outT]});
await test('Typed In and Out replace the selected clip as the preview target',async()=>{
 await p.locator('.vtl').click({position:{x:127,y:45}});
 assert.equal(await p.evaluate(()=>__T.vid._ctl._dbg.sel?.type),'clip');
 await setRange(.4,1.2);
 assert.equal(await p.evaluate(()=>__T.vid._ctl._dbg.sel),null);
 await p.locator('[data-a=playsel]').click();
 await p.waitForFunction(()=>{const g=__T.vid._ctl._dbg.eng;return !g.playing&&Math.abs(g.t-1.2)<.02},null,{timeout:4000});
});
await test('Keep and remove accept exactly one tenth of a second and Undo restores the markers',async()=>{
 const duration=()=>p.evaluate(()=>__T.vid._ctl.duration()),before=await duration();
 for(const cmd of ['trim','cut']){
   await setRange(.4,.5);
   await p.locator('[data-a='+cmd+']').click();
   const after=await duration();
   assert.ok(Math.abs(after-(cmd==='trim'?.1:before-.1))<.001,String(after));
   await p.locator('[data-a=undo]').click();
   assert.deepEqual(await marks(),[.4,.5]);
   await p.locator('[data-a=redo]').click();
   assert.ok(Math.abs(await duration()-after)<.001);
   await p.locator('[data-a=undo]').click();
   assert.deepEqual(await marks(),[.4,.5]);
 }
});
await test('Replacing the range with a later or earlier one keeps the values typed',async()=>{
 await setRange(.3,1.2);await setRange(1.7,2.45);
 assert.deepEqual(await marks(),[1.7,2.45]);
 await p.locator('[data-a=trim]').click();
 assert.ok(Math.abs(await p.evaluate(()=>__T.vid._ctl.duration())-.75)<.001);
 await p.locator('[data-a=undo]').click();
 for(const [field,value] of [['out','.8'],['in','.2']]){
   const input=p.locator('[data-r='+field+']');
   await input.fill(value);await input.press('Tab');
 }
 assert.deepEqual(await marks(),[.2,.8]);
});
await test('The entire preview and annotation canvas fit inside the stage at minimum size',async()=>{
 await p.setViewportSize({width:960,height:620});
 try{
   await p.locator('.vprev').scrollIntoViewIfNeeded();
   const stage=await p.locator('.vstage').boundingBox();
   for(const selector of ['.vprev','.vov']){
     const r=await p.locator(selector).boundingBox();
     assert.ok(r.y>=stage.y&&r.y+r.height<=stage.y+stage.height,selector+' clipped '+JSON.stringify({stage,r}));
   }
 }finally{await p.setViewportSize({width:1366,height:900})}
});
await test('Image editing keeps its global Undo/Redo controls',async()=>{await p.locator('#thumbs .thumb').filter({hasText:'IMAGE'}).first().click();assert.equal(await p.locator('#undoBtn').isVisible(),true);assert.equal(await p.locator('#redoBtn').isVisible(),true)});
}finally{fs.writeFileSync(path.join(out,'timeline-control-results.json'),JSON.stringify(results,null,2));await b.close()}if(results.some(r=>!r.pass))process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
