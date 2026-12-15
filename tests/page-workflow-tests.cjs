// node tests/page-workflow-tests.cjs http://127.0.0.1:8944 [evidence directory]
// Serve tests/build-harness.js first. No desktop, real clipboard or profile.
'use strict';
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const out=process.argv[3];
if(out)fs.mkdirSync(out,{recursive:true});
function check(label,ok,extra=''){
  console.log(ok?'PASS':'FAIL',label,extra);
  if(!ok)process.exitCode=1;
}

// Exercise the actual main-side page controller in memory. Hold the editor's
// acknowledgement while the user continues typing, then read Recent again.
async function controller(){
  const handlers={},events={},files={},editor={isDestroyed:()=>false,webContents:{send:(_,d)=>sent=d}};
  let sent,didLoad;
  const app={getPath:()=>'/virtual',on:(name,fn)=>events[name]=fn,whenReady:()=>({then:fn=>fn()})};
  const disk={readFileSync:f=>files[f],writeFileSync:(f,d)=>files[f]=d,renameSync:(f,to)=>files[to]=files[f]};
  const electron={app},clipboard={};
  const scope={module:{},require:n=>({fs:disk,path,electron})[n],clearTimeout,
    setTimeout:(fn,ms)=>ms===4000?null:setTimeout(fn,ms)};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../app/textwin.js'),'utf8'),scope);
  const bind=(name,fn)=>handlers[name]=fn;
  const api=scope.module.exports({
    ipcMain:{on:bind,handle:bind},asset:x=>x,editor:()=>editor,clipboard,
    screen:{getCursorScreenPoint:()=>({}),getDisplayNearestPoint:()=>({workArea:{width:1440,height:960,x:0,y:0}})},
    BrowserWindow:class{
      constructor(){this.webContents={on(){},once:(_,fn)=>didLoad=fn,send(){},setWindowOpenHandler(){}}}
      isDestroyed(){return false}isMinimized(){return false}show(){}focus(){}setMenu(){}loadFile(){}on(){}
    }
  });
  const key=api.open({name:'Batch',text:'v1',html:'<div>v1</div>'});didLoad();
  const e={sender:api.window.webContents};
  let data;
  clipboard.write=value=>{data=value};
  const plain='A-1007\tTable lamp',html='<table><tr><td>A-1007</td><td>Table lamp</td></tr></table>';
  await handlers['te-copy'](e,plain,html);
  check('Page copy includes plain and HTML on the synchronous clipboard bridge',data.text===plain&&data.html===html);
  electron.ClipboardItem=class{constructor(parts){this.parts=parts}};
  clipboard.write=async value=>{await new Promise(r=>setImmediate(r));data=value};
  await handlers['te-copy'](e,plain,html);
  check('Page copy awaits one asynchronous clipboard write for both representations',Array.isArray(data)&&data.length===1&&data[0].parts['text/plain']===plain&&data[0].parts['text/html']===html);
  await handlers['te-copy'](e,plain,'');
  check('Side-panel text copy does not include unrelated HTML',data[0].parts['text/plain']===plain&&!('text/html' in data[0].parts));
  const pending=handlers['te-save-lib'](e,{key,name:'Batch',text:'v1',html:'<div>v1</div>'});
  handlers['te-update'](e,{key,name:'Batch revised',text:'v2',html:'<div>v2</div>',dirty:true});
  handlers['te-saved']({sender:editor.webContents},sent.req,{id:'lib-1'});await pending;
  const get=()=>handlers['te-pick'](e,key).entry;
  check('Late save keeps newer Recent draft and its library association',get().text==='v2'&&get().name==='Batch revised'&&get().dirty&&get().libId==='lib-1');
  api.open({libId:'lib-1',name:'Batch',text:'v1',html:'<div>v1</div>'});
  check('Opening the library copy leaves unsaved revision recoverable',get().text==='v2'&&get().dirty);
  const next=handlers['te-save-lib'](e,{key,name:'Batch revised',text:'v3',html:'<div>v3</div>'});
  handlers['te-update'](e,{key,name:'Batch revised',text:'v2',html:'<div>v2</div>',dirty:true});
  handlers['te-saved']({sender:editor.webContents},sent.req,{id:'lib-1'});await next;
  check('Undo while saving is retained even when it matches the previous draft',get().text==='v2'&&get().dirty);
  const blankTable=api.open({name:'Inspection form',text:'',html:'<table><tr><td><br></td></tr></table>'});
  events['before-quit']();
  const stored=JSON.parse(files[path.join('/virtual','text-pages.json')]).pages;
  check('An empty form table remains a draft on quit',stored.some(p=>p.key===blankTable));
}

async function browserChecks(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH});
  try{
    const p=await browser.newPage({viewport:{width:980,height:700}}),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.addInitScript(()=>{
      const rows=window.records=new Map(),list=()=>[...rows.values()].map(({name,key,libId,created})=>({name,key,libId,created}));
      window.pushPage=(key,html,name,libId=null)=>{
        const item={key,html,name,libId,created:Date.now()};rows.set(key,item);
        window.gotPage({entry:{...item},list:list()});
      };
      window.writes=[];window.acks=[];
      window.te={
        onLoad:fn=>window.gotPage=fn,onSide(){},onContext(){},
        update:o=>Object.assign(rows.get(o.key),o),pick:async key=>({entry:{...rows.get(key)},list:list()}),
        newPage:async o=>window.pushPage('p'+rows.size,o.html,o.name),
        saveLib:o=>new Promise(resolve=>{
          writes.push(o);
          acks.push(()=>{const id='saved-'+o.key;rows.get(o.key).libId=id;resolve({id,list:list()})});
        }),
        saveFile:async(name,fmt,data,setup)=>{window.exported={name,fmt,data,setup};return name+'.'+fmt}
      };
    });
    await p.goto(new URL('/textedit.html',process.argv[2]).href);
    const ev=(fn,arg)=>p.evaluate(fn,arg);
    const shot=async name=>{if(out)await p.screenshot({path:path.join(out,name+'.png')})};
    const tab=name=>p.locator('[data-tab='+name+']').click();
    const pick=key=>p.locator('#hist').selectOption(key);
    const ack=()=>ev(()=>acks.splice(0).forEach(fn=>fn()));
    await ev(()=>pushPage('a','<h1>Release inspection</h1><div>Batch 2042</div>','Roller A','lib-a'));
    await tab('layout');await p.selectOption('#pgSize','a4');await p.selectOption('#pgOrient','landscape');await p.selectOption('#pgMargin','0.75');
    check('Page layout edits mark the saved page as changed',await ev(()=>dirty));
    const count=async z=>ev(z=>{setZoom(z);counts();return $('counts').textContent.split(' · ').at(-1)},z);
    const countsByZoom=[];for(const z of [1,.5,2,1])countsByZoom.push(await count(z));
    check('Zoom does not change page count',new Set(countsByZoom).size===1,countsByZoom);
    await ev(()=>{doc.focus();caretToEnd()});await p.keyboard.press('Control+Enter');await p.keyboard.insertText('Second sheet');
    check('Explicit page break counts both pages',await count(1)==='2 pages',await count(1));
    await ev(()=>{hfSet({header:'Quality team',footer:'Internal',num:'bc',fmt:'nofm'});syncNow()});
    await shot('first');
    await ev(()=>pushPage('b','<div>Batch 2043</div>','Roller B'));
    await p.selectOption('#pgSize','letter');await p.selectOption('#pgOrient','portrait');await p.selectOption('#pgMargin','1');
    await pick('a');
    const layout=await ev(()=>pageSetup());
    check('Selecting another sheet preserves the original layout',layout.size==='a4'&&layout.orientation==='landscape'&&layout.margin===.75,layout);
    await ev(()=>saveFile('docx'));
    const reopened=await ev(async()=>{
      const r=await SaveitDocx.fromDocx(new Uint8Array(exported.data));return {page:r.page,html:r.html};
    });
    check('DOCX round trip retains layout, header and both sheets',reopened.page.orientation==='landscape'&&reopened.page.size==='a4'&&reopened.page.margin===.75&&reopened.page.hf.header==='Quality team'&&reopened.html.includes('Second sheet')&&reopened.html.includes('pgbreak'));
    if(out)fs.writeFileSync(path.join(out,'inspection.docx'),Buffer.from(await ev(()=>Array.from(new Uint8Array(exported.data)))));
    const pdf=await p.pdf({preferCSSPageSize:true,printBackground:true});
    if(out)fs.writeFileSync(path.join(out,'inspection.pdf'),pdf);
    check('Print layout makes two PDF pages',pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length===2);
    await p.keyboard.press('Control+s');await p.keyboard.press('Control+s');
    check('Repeated save shortcut coalesces while a page save is pending',await ev(()=>writes.length===1),await ev(()=>writes.length));
    await p.locator('#name').fill('Roller A revised');await ack();
    check('Typing while saving keeps the changed indicator',await ev(()=>dirty&&$('state').classList.contains('unsaved')));
    await p.keyboard.press('Control+s');await pick('b');await ack();
    check('A delayed save cannot assign another page the wrong library ID',await ev(()=>entry.key==='b'&&!entry.libId));
    await shot('switched');
    await ev(()=>pushPage('f','<div>Batch 2042 and Batch <b>2042</b></div><div>Batch 2042</div>','Checklist'));
    await p.keyboard.press('Control+h');await p.fill('#fq','Batch 2042');await p.fill('#fr','Batch 2043');
    const found=await p.locator('#findCount').innerText();
    check('Find crosses inline formatting within a paragraph',found==='3 found',found);
    await p.click('#fnext');await p.click('#fnext');
    check('Find Next selects the entire formatted match',await ev(()=>getSelection().toString()==='Batch 2042'&&$('findCount').textContent==='2 of 3'));
    await p.click('#fprev');
    check('Find Previous returns to the first occurrence',await ev(()=>$('findCount').textContent==='1 of 3'));
    await p.locator('#frepAll').click();
    const replaced=await ev(()=>plain());
    check('Replace all revises every matching ID',replaced==='Batch 2043 and Batch 2043\nBatch 2043',replaced);
    check('Inline bold is preserved through replacement',await ev(()=>doc.querySelector('b,strong')?.textContent==='2043'));
    await p.locator('#fclose').click();await p.keyboard.press('Control+z');
    check('One Undo reverses Replace all',await ev(()=>plain()==='Batch 2042 and Batch 2042\nBatch 2042'));
    await ev(()=>pushPage('t','<h1>Batch 2042</h1><div>Batch 2042</div>','Checklist'));
    await p.keyboard.press('Control+h');await p.fill('#fq','Batch 2042');await p.fill('#fr','Rev C');await p.locator('#frepAll').click();
    check('Replace all preserves headings',await ev(()=>doc.querySelector('h1')?.textContent==='Rev C'&&doc.lastElementChild.textContent==='Rev C'));
    await ev(()=>pushPage('w','<div>Batch 2042</div><div class="pgbreak" contenteditable="false"></div><table><tbody><tr><td>Batch</td><td>2042</td></tr></tbody></table><div>Batch 2042</div>','Inspection report'));
    await ev(()=>hfSet({header:'Quality',footer:'Line 4',num:'bc',fmt:'nofm'}));
    await p.keyboard.press('Control+h');await p.fill('#fq','Batch 2042');await p.fill('#fr','Batch 2043');await p.locator('#frepAll').click();
    const kept=await ev(()=>[hfGet().header,doc.querySelectorAll('.pgbreak').length,doc.querySelectorAll('td').length,doc.querySelector('td')?.textContent]);
    check('Replace all keeps header, manual break and table cells separate',kept.join('|')==='Quality|1|2|Batch',kept);
    await p.locator('#fclose').click();
    await ev(()=>{doc.focus();caretToEnd();saveSel()});await tab('insert');await p.click('#insTable');
    await p.click('.tgrid [data-r="1"][data-c="1"]');
    for(const label of ['Job','Qty','Batch 2043','24']){
      if(label!=='Job')await p.keyboard.press('Tab');await p.keyboard.insertText(label);
    }
    const table=await p.locator('#doc table').last().locator('td').allInnerTexts();
    check('Fill a four-cell inspection form with Tab',table.join('|')==='Job|Qty|Batch 2043|24',table);
    await ev(()=>{doc.focus();caretToEnd();saveSel();setPage({margin:.87});syncNow()});
    const picture=Buffer.from(await ev(()=>{
      const c=document.createElement('canvas');c.width=220;c.height=100;
      const x=c.getContext('2d');x.fillStyle='#173c36';x.fillRect(0,0,220,100);x.fillStyle='#fff';x.font='bold 20px Segoe UI';
      x.fillText('Batch 2043',24,55);return c.toDataURL().split(',')[1];
    }),'base64');
    await p.locator('#picFile').setInputFiles({name:'Batch 2043.png',mimeType:'image/png',buffer:picture});
    await p.locator('#doc img').waitFor();await shot('form');
    await ev(()=>saveFile('docx'));
    const form=await ev(async()=>{
      const {page,html}=await SaveitDocx.fromDocx(new Uint8Array(exported.data));
      return {margin:page.margin,images:html.match(/<img/g)?.length,tables:html.match(/<table/g)?.length};
    });
    check('Custom margins survive Word export to two decimal places',form.margin===.87,form);
    check('Word preserves the form and inserted picture',form.tables===2&&form.images===1);
    if(out)fs.writeFileSync(path.join(out,'form.docx'),Buffer.from(await ev(()=>Array.from(new Uint8Array(exported.data)))));
    await ev(()=>saveFile('html'));
    await ev(async()=>{setPage({margin:1});await openFromFile({name:'Reopened',ext:'html',text:exported.data})});
    check('Saved HTML reopens with custom margins and picture',await ev(()=>pageSetup().margin===.87&&doc.querySelector('img')?.alt==='Batch 2043'));
    const race=await ev(async()=>{
      const task=saveFile('docx');
      pushPage('race','<div>Unrelated document</div>','Different document');
      hfSet({header:'Other team',footer:'',num:'none',fmt:'n'});
      await task;const data=await SaveitDocx.fromDocx(new Uint8Array(exported.data));
      return [exported.name,data.page.hf?.header,exported.setup.hf?.header];
    });
    check('Switching pages during Word export keeps the original header',race.join('|')==='Reopened|Quality|Quality',race);
    const leaked=await ev(async data=>{
      doc.focus();caretToEnd();saveSel();
      const f=new File([Uint8Array.from(data)],'inspection.png',{type:'image/png'}),job=insertImageFiles([f]);
      pushPage('safe','<div>Unrelated page</div>','Unrelated');
      await job;return doc.querySelectorAll('img').length;
    },[...picture]);
    check('A late picture cannot land on another page',leaked===0,leaked);
    await ev(()=>pushPage('bulk',Array.from({length:250},(_,i)=>'<div>Inspection '+(i+1)+' · Lot <b>[C.1]</b></div>').join(''),'Weekly log'));
    await p.keyboard.press('Control+h');await p.fill('#fq','Lot [C.1]');await p.fill('#fr','Lot [D.2]');
    const begin=Date.now();await p.click('#frepAll');
    const totals=await ev(()=>[(plain().match(/Lot \[D\.2\]/g)||[]).length,doc.querySelectorAll('b,strong').length]);
    check('Replace 250 literal part codes across formatting',totals.join()=== '250,250',{totals,ms:Date.now()-begin});
    await p.click('#fclose');await p.keyboard.press('Control+z');
    check('Undo restores all 250 original part codes',await ev(()=>(plain().match(/Lot \[C\.1\]/g)||[]).length===250));
    // Match the native Grab Text sequence with the recognizer's tab-delimited
    // rows. In particular the replacement is only in the middle paragraph.
    const source='Order\tItem\tTotal\nA-1007\tDesk lamp\t$84.00\nA-1008\tMonitor stand\t$129.99';
    await ev(text=>{
      pushPage('grab',textToHtml(text),'Grabbed text');
      const r=document.createRange(),n=doc.firstChild.firstChild;
      r.setStart(n,0);r.setEnd(n,5);getSelection().removeAllRanges();getSelection().addRange(r);saveSel();
    },source);
    await tab('home');await p.click('[data-cmd=bold]');
    await p.keyboard.press('Control+h');await p.fill('#fq','Desk lamp');await p.fill('#fr','Table lamp');
    await p.click('#frepAll');await p.keyboard.press('Escape');
    check('Editing one OCR row preserves both neighboring lines',await ev(()=>plain())===source.replace('Desk','Table'),await ev(()=>doc.innerHTML));
    await p.click('#doc');await p.keyboard.press('Control+z');
    check('OCR replacement Undo restores the initial three rows',await ev(()=>plain())===source);
    await p.keyboard.press('Control+y');
    check('OCR replacement Redo preserves three rows',await ev(()=>plain())===source.replace('Desk','Table'));
    await ev(()=>getSelection().removeAllRanges());await tab('tools');await p.click('#table');
    const rows=await ev(()=>[...doc.querySelectorAll('tr')].map(r=>[...r.cells].map(c=>c.innerText).join('\t')).join('\n'));
    check('Grab Text converts all nine cells with their correct values',rows===source.replace('Desk','Table'),JSON.stringify(rows));
    await ev(()=>pushPage('empty','<div><br></div>','Blank'));
    await tab('layout');await p.selectOption('#pgSize','a5');await ev(()=>setPage({margin:3}));
    const width=await ev(()=>{const s=pageSetup(),d=pageDims(s);return Math.min(d.w,d.h)-2*s.margin});
    check('A5 custom margin leaves printable content space',width>0,width);
    await shot('margin');check('No unhandled page editor errors',!errors.length,errors);
  }finally{await browser.close()}
}
(async()=>{await controller();await browserChecks()})().catch(e=>{console.error(e);process.exitCode=1});
