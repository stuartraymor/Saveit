// Drive the Electron Step Capture UI without watching the desktop or accepting any real keyboard events.
// Test only the renderer and IPC path here. native-stepguide.cjs covers the Windows helper itself.
const {launch}=require('./native-driver.cjs'),path=require('node:path'),fs=require('node:fs');
(async()=>{
 const t=await launch({exe:process.argv[2],out:process.argv[3]});
 const {app,p,check,sleep}=t;
 try{
  const pdf=path.join(t.out,'Restore report access.pdf');
  await app.evaluate(({ipcMain,dialog},pdf)=>{
   ipcMain.removeHandler('steps-start');
   ipcMain.handle('steps-start',event=>{global.stepTarget=event.sender;return true});
   dialog.showSaveDialog=async()=>({canceled:false,filePath:pdf});
  },pdf);
  const labels=['Reports','Job number','Search','Show archived reports','Download report','Verify checksum'];
  const events=await p.evaluate(labels=>labels.map((name,i)=>{
   const c=document.createElement('canvas');c.width=1024;c.height=640;
   const g=c.getContext('2d');g.fillStyle='#f1f4f8';g.fillRect(0,0,1024,640);
   g.fillStyle='#1d384b';g.fillRect(0,0,1024,76);g.font='bold 28px sans-serif';
   g.fillStyle='#fff';g.fillText('Inspection reports',32,50);
   g.fillStyle='#22405b';g.fillText(i===0?'Report unavailable':'Find an archived inspection report',55,156);
   g.fillStyle='#126970';g.fillRect(54,216,414,64);g.fillStyle='#fff';g.fillText(name,72,258);
   return {shot:{seq:i+1,url:c.toDataURL(),click:{x:432,y:243},k:1},info:{n:i+1,window:'Inspection reports',name,ctype:[50019,50004,50000,50002,50000,50000][i]}};
  }),labels);
  await p.selectOption('#area','steps');await p.click('#capBtn');
  await app.evaluate((_,events)=>{
   const send=(channel,detail)=>global.stepTarget.send(channel,detail);
   events.forEach(({shot,info},i)=>{
    if(i%2)send('step-info',info);
    send('step-shot',shot);
    if(!(i%2))send('step-info',info);
    if(i===1)send('step-type',{field:'Job number',text:'J-2042'});
   });
   send('steps-done');
  },events);
  await p.waitForFunction(()=>__wf.cur?.kind==='guide'&&__wf.cur.steps.length===6);
  const contents=await p.evaluate(()=>__wf.cur.steps.map(st=>({title:st.title,text:st.text,shapes:st.shapes.map(s=>s.t)})));
  check('All six screenshots have the right instructions in event order',contents.every((s,i)=>s.title.includes(labels[i])),JSON.stringify(contents));
  check('Typed job number is attached to the correct step',contents[1].text.includes('J-2042')&&contents.filter(x=>x.text.includes('J-2042')).length===1);
  check('All six click locations marked',contents.every(x=>x.shapes.length>0));
  await p.fill('#gTitle','Restore report access');
  await p.locator('.gstep .gtx').nth(3).fill('If the job is missing, select Show archived reports.\nSearch again and check that the job number matches before downloading.');
  await p.click('#saveAsBtn');await p.click('#saveAsModal [data-f="pdf"]');
  for(let i=0;i<200&&!fs.existsSync(pdf);i++)await sleep(150);
  const bytes=fs.readFileSync(pdf);
  check('Native PDF includes six pages',bytes.subarray(0,5).toString()==='%PDF-'&&(bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length===6,bytes.length+' bytes');
  await p.reload();await p.waitForFunction(()=>__wf.cur?.title==='Restore report access');
  check('Guide revision survives reopening',await p.evaluate(()=>__wf.cur.steps[3].text.includes('Search again')&&__wf.cur.steps.length===6));
  check('No renderer errors',!t.errors.length,t.errors.join(', '));
 }catch(e){check('Troubleshooting workflow completed',false,e.stack)}
 await t.finish();
})().catch(e=>{console.error(e);process.exitCode=1});
