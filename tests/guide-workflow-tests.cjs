// Run against tests/build-harness.js + tests/serve.js with a disposable browser.
// node tests/guide-workflow-tests.cjs http://127.0.0.1:8944 [evidence-directory]
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), zlib=require('node:zlib');
const out=process.argv[3];
if(out)fs.mkdirSync(out,{recursive:true});
const save=(name,data)=>{if(out)fs.writeFileSync(path.join(out,name),data)};
// Inspect Office archives with Node only. The central directory records the
// compressed sizes even for ZIP writers that use data descriptors.
function entries(buf){
  const end=buf.lastIndexOf(Buffer.from([80,75,5,6])),files={};
  assert.ok(end>0);
  let pos=buf.readUInt32LE(end+16);
  for(let n=buf.readUInt16LE(end+10);n;n--){
    assert.equal(buf.readUInt32LE(pos),0x02014b50);
    const len=buf.readUInt16LE(pos+28),name=buf.toString('utf8',pos+46,pos+46+len);
    const local=buf.readUInt32LE(pos+42),start=local+30+buf.readUInt16LE(local+26)+buf.readUInt16LE(local+28);
    const bytes=buf.subarray(start,start+buf.readUInt32LE(pos+20));
    files[name]=buf.readUInt16LE(pos+10)===8?zlib.inflateRawSync(bytes):bytes;
    pos+=46+len+buf.readUInt16LE(pos+30)+buf.readUInt16LE(pos+32);
  }
  return files;
}
const steps=[
  ['Find the work order','Search for J-2042 in the production queue.','Work order','J-2042'],
  ['Check the revision','Match the drawing revision to the traveler.','Drawing','FR-228 / Rev C'],
  ['Confirm the material','Compare the stock code and lot number to the label.','Material','Aluminium / lot 8821'],
  ['Record the quantity','Enter the number of finished rollers in the lot.','Finished pieces','24'],
  ['Open the inspection plan','Choose the inspection plan for the feed roller.','Inspection','IP-74'],
  ['Record the measurement','Enter the measured width in millimetres.','Width','48.02 mm'],
  ['Review the results','Check that each sample has a recorded result.','Inspection results','24 of 24 complete'],
  ['Resolve a missing result','If a row is blank, open Sample details.\nCheck the sample number.\nReview the inspection log.\nEnter the verified reading.\nIf it is missing, place the lot on hold.','Sample details','No missing readings'],
  ['Attach the report','Select the inspection report for this lot.','Inspection report','J-2042-C.pdf'],
  ['Request a review','Route the completed traveler to Quality.','Next reviewer','Quality team']
];
(async()=>{
  const tmp=fs.realpathSync(require('node:os').tmpdir());
  const profile=fs.mkdtempSync(path.join(tmp,'saveit-guide-test-'));
  const launch=()=>chromium.launchPersistentContext(profile,{
    headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH,viewport:{width:1440,height:960}
  });
  let browser;
  try{
    browser=await launch();
    let page=browser.pages()[0];const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const ready=()=>page.waitForFunction(()=>window.__T?.makeStep&&document.body.dataset.catalogCount);
    const ev=(fn,a)=>page.evaluate(fn,a);
    const check=(name,ok,details='')=>{console.log(ok?'PASS':'FAIL',name,details);if(!ok)process.exitCode=1};
    const sec=i=>page.locator('.gstep').nth(i);
    const act=(i,a)=>sec(i).locator('[data-a='+a+']').click();
    const visible=i=>sec(i).locator('.gst').evaluate(el=>{
      const r=el.getBoundingClientRect(),v=document.querySelector('#guide').getBoundingClientRect();
      return r.top>=v.top&&r.bottom<=v.bottom;
    });
    await page.goto(process.argv[2]);await ready();
    const id=await ev(data=>{
      const T=__T,g=T.newGuide('Feed roller inspection');T.openItem(g);
      g.created-=180*86400000;
      let next=0;
      window.bench.capture=async()=>{
        const [,,field,value]=data[next++],c=QA.canvas(1200,800,'#eff3f6'),x=c.getContext('2d');
        x.fillStyle='#163b36';x.fillRect(0,0,1200,98);x.fillStyle='#ffffff';x.font='bold 34px Segoe UI';
        x.fillText('Production    /    Inspection    /    J-2042',56,63);x.fillRect(50,150,1100,570);
        x.fillStyle='#173c36';x.font='bold 42px Segoe UI';x.fillText('Feed roller    /    Line 4',100,246);
        x.font='32px Segoe UI';x.fillText(field,100,354);x.strokeStyle='#718885';x.lineWidth=3;
        x.strokeRect(100,386,948,90);x.fillText(value,122,444);x.fillRect(780,574,264,88);
        x.fillStyle='#ffffff';x.fillText('Continue',844,630);return c.toDataURL();
      };
      return g.id;
    },steps);
    for(const [i,[name,caption]] of steps.entries()){
      await page.locator('#gAdd').click();await sec(i).waitFor();
      if(i===9)check('Add step brings the new heading into view',await visible(i));
      await sec(i).locator('.gst').fill(name);await sec(i).locator('.gtx').fill(caption);
    }
    let title='Feed roller inspection - Rev B';
    await page.locator('#gTitle').fill(title);
    if(await page.locator('#nm').count())check('Revision title matches the name panel',(await page.locator('#nm').inputValue())===title);
    await act(7,'up');
    check('Moved heading remains visible',await visible(6));
    assert.equal(await sec(6).locator('.gst').inputValue(),steps[7][0]);
    await act(6,'down');
    await act(8,'edit');
    await ev(()=>__T.setTool('arrow'));
    const canvas=await page.locator('#cv').boundingBox();
    await page.mouse.move(canvas.x+.56*canvas.width,canvas.y+.52*canvas.height);
    await page.mouse.down();await page.mouse.move(canvas.x+.36*canvas.width,canvas.y+.52*canvas.height);await page.mouse.up();
    assert.equal(await ev(()=>__T.S.cur.shapes[0]?.t),'arrow');
    await page.locator('#nextStep').click();await page.locator('#backGuide').click();
    check('Back from editing another screenshot shows the edited step',await visible(9));
    await sec(7).locator('.gtx').scrollIntoViewIfNeeded();
    const size=await sec(7).locator('.gtx').evaluate(e=>[e.clientHeight,e.scrollHeight]);
    check('All troubleshooting lines are visible and fit above the image',size[0]>=size[1]-1,size);
    if(out)save('instructions.png',await page.screenshot());
    await page.locator('#guide').evaluate(el=>el.scrollTop=0);
    await ev(()=>{__T.setTool('rect');__T.S.p.stroke='#e5372a'});
    const firstImage=sec(0).locator('.gimg');await firstImage.scrollIntoViewIfNeeded();
    const box=await firstImage.boundingBox();
    await page.mouse.move(box.x+.60*box.width,box.y+.66*box.height);
    await page.mouse.down();await page.mouse.move(box.x+.91*box.width,box.y+.88*box.height);await page.mouse.up();
    await ev(()=>__T.setTool('select'));
    await act(0,'copy');await page.locator('#gPasteEnd').click();await sec(10).waitFor();
    const anchors=()=>ev(()=>__T.S.cur.pageShapes.map(s=>__T.S.cur.steps.findIndex(t=>t.id===s.anchor)));
    check('Pasted instructions carry independent markup',await ev(()=>{
      const [a,b]=__T.S.cur.pageShapes;return !!(b&&a.id!==b.id&&b.anchor===__T.S.cur.steps[10].id);
    }),await anchors());
    await act(10,'del');await page.keyboard.press('Control+z');
    check('Undo restores pasted screenshot and markup',(await anchors()).join(',')==='0,10',await anchors());
    await page.keyboard.press('Control+y');assert.equal(await page.locator('.gstep').count(),10);
    assert.deepEqual(await anchors(),[0]);
    await ev(()=>__T.persistNow(__T.S.cur));await browser.close();
    browser=await launch();page=browser.pages()[0];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(process.argv[2]);await ready();
    const retrieve=async()=>{
      await page.locator('#libBtn').click();await page.locator('#libQ').fill(title);
      const found=await ev(async id=>({query:__T.libQuery,catalog:__T.S.items.find(i=>i.id===id)?.title,saved:(await __T.dbRead(id))?.title,visible:__T.libVisible().some(i=>i.id===id)}),id);
      assert.ok(found.visible,JSON.stringify(found));
      await page.locator('#libGrid [data-item-id="'+id+'"]').press('Enter');
      await page.waitForFunction(id=>__T.S.cur?.id===id&&__T.S.cur.steps?.length===10,id);
      assert.ok(await ev(()=>Date.now()-__T.S.cur.created>=180*86400000));
    };
    await retrieve();
    const verify=async()=>{
      assert.equal(await page.locator('#gTitle').inputValue(),title);
      assert.deepEqual(await ev(()=>__T.S.cur.steps.map(s=>[s.title,s.text])),steps.map(s=>s.slice(0,2)));
      assert.deepEqual(await anchors(),[0]);
      assert.equal(await ev(()=>__T.S.cur.steps[8].shapes[0]?.t),'arrow');
      assert.deepEqual(await page.locator('.gnum').allTextContents(),steps.map((_,i)=>String(i+1)));
    };
    await verify();console.log('PASS library search after browser restart, 180-day-old guide, captions, numbers and markup');
    title='Feed roller inspection - Rev C';
    steps[1][1]='Match revision C to the signed traveler before entering measurements.';
    await page.locator('#gTitle').fill(title);await sec(1).locator('.gtx').fill(steps[1][1]);
    // Poll outside waitForFunction. Some Playwright versions treat a pending
    // Promise as truthy and reload before the debounce timer has even fired.
    const end=Date.now()+30000;
    while(!await ev(async([id,title,text])=>{
      const r=await __T.dbRead(id);return r?.title===title&&r.steps[1].text===text;
    },[id,title,steps[1][1]])){
      assert.ok(Date.now()<end,'Revision did not reach the saved library');
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    await page.reload();await ready();await retrieve();await verify();
    console.log('PASS revised title and instructions autosave and reopen');
    if(out)save('guide.png',await page.screenshot());
    await ev(()=>{
      window.bench.save=async(name,data)=>{window.lastExport={name,data};return 'C:/test/'+name};
      window.bench.printPdf=async(html,name)=>{window.pdfSource=html;return 'C:/test/'+name};
    });
    async function exported(ext){
      await ev(()=>window.lastExport=null);
      await page.locator('#g'+ext[0].toUpperCase()+ext.slice(1)).click();
      await page.waitForFunction(ext=>window.lastExport?.name.endsWith('.'+ext),ext);
      const bytes=Buffer.from(await ev(async()=>{
        const r=new FileReader();r.readAsDataURL(new Blob([lastExport.data]));
        await new Promise(resolve=>r.onload=resolve);return r.result.split(',')[1];
      }),'base64');save('inspection.'+ext,bytes);return bytes;
    }
    const doc=entries(await exported('docx')),xml=doc['word/document.xml'].toString();
    assert.ok(xml.includes(title));
    assert.equal(Object.keys(doc).filter(s=>/^word\/media\//.test(s)).length,10);
    for(const [i,[heading,body]] of steps.entries()){
      assert.ok(xml.includes('Step '+(i+1)+'  ')&&xml.includes(heading)&&body.split('\n').every(line=>xml.includes(line)));
    }
    console.log('PASS Word, 10 numbered headings, instructions and screenshots');
    const ppt=entries(await exported('pptx'));
    assert.equal(Object.keys(ppt).filter(s=>/^ppt\/slides\/slide\d+\.xml$/.test(s)).length,11);
    const slide=ppt['ppt/slides/slide2.xml'].toString();
    check('PowerPoint numbers titled steps',slide.includes('Step 1')&&slide.includes(steps[0][0]));
    const first=ppt[Object.keys(ppt).find(s=>/^ppt\/media\/.*\.png$/.test(s))];
    check('PowerPoint preserves the same marked screenshot as Word',first.equals(doc['word/media/image1.png']));
    for(const [i,[heading,body]] of steps.entries()){
      const s=ppt['ppt/slides/slide'+(i+2)+'.xml'].toString();assert.ok(s.includes(heading)&&body.split('\n').every(line=>s.includes(line)));
    }
    await page.locator('#gPdf').click();await page.waitForFunction(()=>window.pdfSource);
    const print=await browser.newPage({viewport:{width:720,height:930}});
    await print.setContent(await ev(()=>pdfSource));await print.emulateMedia({media:'print'});
    assert.deepEqual(await print.locator('.st').evaluateAll(els=>els.map(el=>[el.querySelector('h2').textContent,el.querySelector('p').textContent,el.querySelector('img').naturalWidth])),steps.map(([h,b],i)=>[(i+1)+h,b,1200]));
    const pdf=await print.pdf({printBackground:true,preferCSSPageSize:true});save('inspection.pdf',pdf);
    const pages=pdf.toString('latin1').match(/\/Type\s*\/Page\b/g).length;
    check('Searchable print source with 10 numbered illustrated pages',pages===10,pages);
    if(out)save('print.png',await print.screenshot());await print.close();
    for(const ext of ['png','jpg']){
      await exported(ext);
      const dims=await ev(async()=>{
        const b=await createImageBitmap(new Blob([lastExport.data]));const d=[b.width,b.height];b.close();return d;
      });
      check(ext+' full guide decodes',dims[0]>1000&&dims[1]>9000,dims);
    }
    const file=await exported('saveit');
    await page.locator('#file').setInputFiles({name:'inspection.saveit',mimeType:'application/json',buffer:file});
    await page.waitForFunction(id=>__T.S.cur.id!==id&&__T.S.cur.steps?.length===10,id);
    await verify();console.log('PASS native Saveit file re-import with ten screenshots');
    // Resize after import and grow the first caption. The red border should
    // remain around the same target and must still be selectable.
    await page.setViewportSize({width:1024,height:880});
    const image=sec(0).locator('.gimg');
    await sec(0).locator('.gtx').fill(steps[7][1]);await image.scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>document.querySelector('#gOver').width===document.querySelector('#gpage').clientWidth);
    const marked=await image.evaluate(img=>{
      const r=img.getBoundingClientRect(),overlay=document.querySelector('#gOver'),p=overlay.getBoundingClientRect();
      const pixels=overlay.getContext('2d').getImageData(r.left-p.left+.60*r.width-4,r.top-p.top+.75*r.height-4,9,9).data;
      return pixels.some((v,i)=>i%4===0&&v>175&&pixels[i+1]<110&&pixels[i+2]<110&&pixels[i+3]>150);
    });
    check('Marker stays over the button after resize and caption growth',marked);
    if(out)save('compact.png',await page.screenshot());
    const small=await image.boundingBox();
    await ev(()=>__T.setTool('select'));
    await page.mouse.click(small.x+.60*small.width,small.y+.75*small.height);
    check('Resized marker is still selectable',await ev(()=>__T.S.sel===__T.S.cur.pageShapes[0]));
    assert.deepEqual(errors,[]);
  }finally{
    await browser?.close();
    const dir=fs.realpathSync(profile);
    if(path.dirname(dir)===tmp&&path.basename(dir).startsWith('saveit-guide-test-'))fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});
  }
})().catch(e=>{console.error(e);process.exitCode=1});
