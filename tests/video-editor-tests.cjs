// Video editor checks for the bugs in VIDEO-EDITOR-REVIEW-10.1.6.md (B-numbers below match that review).
// node tests/video-editor-tests.cjs http://127.0.0.1:8944 <evidence-folder>
// Tests marked todo cover bugs planned for a later version: they are reported (TODO-FAIL / TODO-PASS)
// but do not fail the run. When a todo test passes, move it out of todo in the version that fixes it.
const {chromium}=require('playwright'),assert=require('assert/strict'),fs=require('fs'),path=require('path'),{execFileSync}=require('child_process');
// ffprobe measures the saved files when it is available (set FFPROBE to its path)
const FFPROBE=[process.env.FFPROBE,'C:/Users/stuar/AppData/Local/Programs/TasiaCraft/tools/ffprobe.exe'].find(p=>p&&fs.existsSync(p));
const probe=file=>FFPROBE?JSON.parse(execFileSync(FFPROBE,['-v','error','-count_frames','-show_entries','stream=codec_type,codec_name,width,height,r_frame_rate,nb_read_frames,duration:format=duration','-of','json',file]).toString()):null;
(async()=>{
const out=path.resolve(process.argv[3]||'../video-editor-evidence');fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--autoplay-policy=no-user-gesture-required']});
const page=await browser.newPage({viewport:{width:1440,height:1000}}),results=[],errors=[];page.on('pageerror',e=>errors.push(e.stack));page.setDefaultTimeout(15000);
const ev=(fn,arg)=>page.evaluate(fn,arg),near=(a,b,t=.02,m='')=>assert.ok(Math.abs(a-b)<=t,m+' '+a+' vs '+b);
// ONLY=<regex> runs just the matching checks
const test=async(name,fn,o={})=>{if(process.env.ONLY&&!new RegExp(process.env.ONLY).test(name))return;const tag=o.todo?'['+o.todo+'] ':'';let timeout;try{const detail=await Promise.race([fn(),new Promise((_,j)=>{timeout=setTimeout(()=>j(Error('timed out after 120 s')),120000)})]);results.push({name,todo:o.todo||null,pass:true,detail});console.log(o.todo?'TODO-PASS':'PASS',tag+name,detail?JSON.stringify(detail):'')}
  catch(e){results.push({name,todo:o.todo||null,pass:false,error:e.stack});console.log(o.todo?'TODO-FAIL':'FAIL',tag+name,'-',e.message.split('\n')[0]);await page.screenshot({path:path.join(out,(o.todo?'todo-':'failure-')+results.length+'.png')})}finally{clearTimeout(timeout)}};
try{
await page.goto(process.argv[2]||'http://127.0.0.1:8944');await page.waitForFunction(()=>window.__T?.addVideo&&window.QA);
// Stable input for all editor checks. Measure live recordings separately in B1.
const referenceFile=fmt=>path.join(__dirname,'fixtures','continuous-audio-source.'+fmt);
// Transfer each clip as one string. Playwright serializes every element of a number array separately.
await ev(({mp4,webm})=>{
  const clip=(data,type)=>new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type});
  window.vblob=clip(mp4,'video/mp4');
  window.vwebm=clip(webm,'video/webm');
  window.sources={mp4:vblob,webm:vwebm};
  window.clipBase64=blob=>new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
},{mp4:fs.readFileSync(referenceFile('mp4'),'base64'),webm:fs.readFileSync(referenceFile('webm'),'base64')});
await ev(()=>{
  window.D=()=>__T.vid._ctl._dbg;window.P=()=>__T.vid._ctl.getProject();
  window.openV=async(setup,blob=vblob)=>{document.querySelectorAll('.modal').forEach(m=>m.remove());const it=__T.addVideo(blob,'VE test '+Date.now());if(blob.type.includes('mp4'))it.mp4=blob;else it.webm=blob;if(setup)setup(it);__T.openItem(it);
    await QA.until(()=>__T.vid?._ctl?._dbg?.ready&&__T.vid._ctl._dbg.eng);await QA.sleep(150);window.cur=it;return it};
  window.splitAt=async t=>{await D().eng.seek(t);D().act.split()};
  // keeps the page busy for ms of every frame, like a slow PC
  window.busy=ms=>{let on=true;const f=()=>{if(!on)return;const t=performance.now();while(performance.now()-t<ms);requestAnimationFrame(f)};requestAnimationFrame(f);return()=>{on=false}};
  window.change=(sel,val)=>{const el=document.querySelector(sel);if(el.type==='checkbox')el.checked=val;else el.value=val;el.dispatchEvent(new Event('change',{bubbles:true}))};
});

// ---------- 10.2.9 ----------
await test('10.2.9 adaptive menus and live In Out fields',async()=>{
 await ev(async()=>{await openV();await D().eng.seek(.7);D().act.setin()});await QAnoop();
 async function QAnoop(){await page.waitForTimeout(100)}
 near(+(await page.locator('[data-r="in"]').inputValue()),.7,.03,'Set In field');
 await ev(async()=>{await D().eng.seek(2.2);D().act.setout()});await QAnoop();near(+(await page.locator('[data-r="out"]').inputValue()),2.2,.03,'Set Out field');
 const tl=page.locator('.vtl'),box=await tl.boundingBox();
 const markerDuration=await ev(()=>__T.vid._ctl.duration());
 const xx=t=>11+t/markerDuration*(box.width-22);
 await page.mouse.move(box.x+xx(.7),box.y+9);await page.mouse.down();await page.mouse.move(box.x+xx(1),box.y+9,{steps:8});await page.mouse.up();await QAnoop();
 const live=await ev(()=>({v:D().inT,field:+document.querySelector('[data-r="in"]').value}));near(live.v,live.field,.01,'drag sync');assert.ok(live.v>.85,'marker did not move');
 await tl.click({button:'right',position:{x:box.width/2,y:45}});await page.getByRole('menuitem',{name:'Mute video audio',exact:true}).click();assert.equal(await ev(()=>P().clips[0].mute),true);
 await tl.click({button:'right',position:{x:box.width/2,y:45}});await page.getByRole('menuitem',{name:'Undo',exact:true}).click();assert.equal(await ev(()=>P().clips[0].mute),false);
 await ev(()=>{const c=JSON.parse(JSON.stringify(P().clips[0]));c.id='menu-audio';P().aud.push(c);D().select('aud',c)});await QAnoop();await tl.click({button:'right',position:{x:box.width/2,y:90}});assert.equal(await page.getByRole('menuitem',{name:'Mute audio',exact:true}).count(),1);assert.equal(await page.getByRole('menuitem',{name:'Reset crop',exact:true}).count(),0);await page.keyboard.press('Escape');
 await ev(()=>{const o=__T.newShape('rect',50,50);Object.assign(o,{x2:100,y2:100,t0:0,t1:3});P().ovs.push(o);D().select('ov',o)});await QAnoop();
 await ev(()=>{const t=document.querySelector('.vtl');const r=t.getBoundingClientRect();t.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:r.left+30,clientY:r.top+r.height-16}))});
 assert.equal(await page.getByRole('menuitem',{name:'Mute video audio',exact:true}).count(),0);await page.keyboard.press('Escape');
 const overlay=page.locator('.vprev'),ob=await overlay.boundingBox();await overlay.click({button:'right',position:{x:75/640*ob.width,y:75/360*ob.height}});assert.equal(await ev(()=>D().sel?.type),'ov');assert.equal(await page.getByRole('menuitem',{name:'Mute audio',exact:true}).count(),0);await page.screenshot({path:path.join(out,'on-screen-context-menu.png')});await page.keyboard.press('Escape');return live;
});
// Trim actions must follow the numeric range even with a different playhead/selection.
for(const action of ['trimstart','trimend','cut','trim'])await test('10.2.12 '+action+' uses In Out and supports Undo',async()=>{
 const before=await ev(async()=>{await openV();const e=P();const a=JSON.parse(JSON.stringify(e.clips[0]));a.id='trim-audio';e.aud.push(a);e.caps.push({id:'trim-caption',t0:0,t1:2.8,text:'Test',pos:'b',fs:6,c:'#fff',bg:true});D().select('clip',e.clips[0]);await D().eng.seek(1.2);change('[data-r="in"]',.5);change('[data-r="out"]',2);return e.clips[0].b});
 await page.locator('[data-a="'+action+'"]').click();const r=await ev(()=>({clips:P().clips.map(c=>({a:c.a,b:c.b,start:c.start})),aud:P().aud.map(c=>({a:c.a,b:c.b,start:c.start})),caps:P().caps.map(c=>({t0:c.t0,t1:c.t1}))}));
 const want=action==='trimstart'?[{a:.5,b:before,start:0}]:action==='trimend'?[{a:0,b:2,start:0}]:action==='trim'?[{a:.5,b:2,start:0}]:[{a:0,b:.5,start:0},{a:2,b:before,start:.5}];
 for(const key of ['clips','aud']){assert.equal(r[key].length,want.length);for(let i=0;i<want.length;i++)for(const k of ['a','b','start'])near(r[key][i][k],want[i][k],.01,key+' '+k)}
 const cap=action==='trimstart'?{t0:0,t1:2.3}:action==='trimend'?{t0:0,t1:2}:action==='trim'?{t0:0,t1:1.5}:{t0:0,t1:1.3};near(r.caps[0].t0,cap.t0,.01);near(r.caps[0].t1,cap.t1,.01);
 await page.locator('[data-a="undo"]').click();const undo=await ev(()=>({a:P().clips[0].a,b:P().clips[0].b,n:P().clips.length,an:P().aud.length,ct:P().caps[0].t1}));near(undo.a,0);near(undo.b,before);assert.equal(undo.n,1);assert.equal(undo.an,1);near(undo.ct,2.8);return r;
});
// ---------- 10.1.7 ----------
await test('B5 clips whose media is missing are kept (offline), not deleted on the next edit',async()=>{const r=await ev(async()=>{
  const it=await openV(it=>{it.edit={v:2,srcs:[{id:'s0',self:true,name:'Video',kind:'video'},{id:'s9',name:'Lost music',kind:'audio'}],clips:[{id:'c1',src:'s0',a:0,b:2.8,start:0,speed:1,vol:1}],aud:[{id:'a1',src:'s9',a:0,b:2,start:.5,speed:1,vol:1}],nextId:200,W:640,H:360};it._edBlobs={}});
  const before=P().aud.length;change('[data-r="fi"]',true);await QA.sleep(500);await __T.persistNow(it);const rec=await __T.dbRead(it.id);
  // playback must still work with the offline clip present
  await D().eng.seek(1);await D().eng.play();await QA.sleep(300);D().eng.pause();
  const count=e=>(e.aud||[]).length+(e.offline||[]).filter(o=>o.kind==='aud').length;
  return{live:count(P()),saved:count(rec.edit),toast:__toasts.slice(-3).join(' | ')}});
  assert.equal(r.live,1,'missing clip was dropped on open');assert.equal(r.saved,1,'missing clip was deleted from the saved project');return r});

await test('B5 Relink brings the offline clip back on the timeline',async()=>{const btn=page.locator('[data-relink]');assert.equal(await btn.count(),1,'no Relink button');
  const wav=await ev(async()=>[...new Uint8Array(await (await QA.toneWav([300,500],1)).arrayBuffer())]);
  const [fc]=await Promise.all([page.waitForEvent('filechooser'),btn.click()]);await fc.setFiles({name:'music.wav',mimeType:'audio/wav',buffer:Buffer.from(wav)});
  await page.waitForFunction(()=>P().aud.length===1);const r=await ev(()=>({aud:P().aud.length,offline:P().offline.length,start:P().aud[0].start,button:document.querySelectorAll('[data-relink]').length}));
  assert.equal(r.offline,0);near(r.start,.5,.01,'clip kept its place');assert.equal(r.button,0);return r});

await test('B6 changing Size moves and scales on-screen items and zoom boxes',async()=>{const r=await ev(async()=>{await openV();const e=P();if(e.W+'x'+e.H!=='640x360')throw Error('test video is '+e.W+'x'+e.H);
  const s=__T.newShape('arrow',100,100);Object.assign(s,{x2:300,y2:200,t0:0,t1:3,w:6});e.ovs.push(s);e.zooms.push({id:'z1',t0:0,t1:2,x:160,y:90,w:320,ease:.5});
  change('[data-r="canvas"]','1280x720');const a=P().ovs[0],z=P().zooms[0];const same={x1:a.x1,y1:a.y1,x2:a.x2,y2:a.y2,w:a.w,zx:z.x,zy:z.y,zw:z.w};
  change('[data-r="canvas"]','1080x1920');const b=P().ovs[0],z2=P().zooms[0];
  return{same,vert:{x1:b.x1,y1:b.y1,x2:b.x2,y2:b.y2,zx:z2.x,zy:z2.y,zw:z2.w,W:P().W,H:P().H}}});
  const s=r.same;near(s.x1,200,1,'x1');near(s.y1,200,1,'y1');near(s.x2,600,1,'x2');near(s.y2,400,1,'y2');near(s.w,12,.6,'width');near(s.zx,320,1,'zoom x');near(s.zw,640,1,'zoom w');
  const v=r.vert;for(const k of ['x1','x2','zx'])assert.ok(v[k]>=0&&v[k]<=v.W,k+' outside vertical frame');for(const k of ['y1','y2','zy'])assert.ok(v[k]>=0&&v[k]<=v.H,k+' outside vertical frame');return r});

await test('B19 Undo keeps the selected clip and the In/Out range',async()=>{const r=await ev(async()=>{await openV();await splitAt(1.5);await D().eng.seek(.5);D().act.setin();await D().eng.seek(2.5);D().act.setout();
  const c2=P().clips.find(c=>c.start>1);D().select('clip',c2);change('[data-r="fi"]',true);D().act.undo();
  return{sel:D().sel?.ref?.id,want:c2.id,inT:D().inT,outT:D().outT,fi:P().fadeIn}});
  assert.equal(r.fi,false,'undo did not undo');assert.equal(r.sel,r.want,'selection lost');near(r.inT,.5,.02,'In');near(r.outT,2.5,.02,'Out');return r});

for(const [i,tool] of ['step','stamp'].entries())await test('New '+tool+' is saved immediately without another edit',async()=>{
 await ev(async()=>{await openV();await QA.sleep(1200)});
 await ev(tool=>__T.vid._ctl.tool(tool),tool);
 await page.locator('.vprev').locator('..').locator('canvas').last().click({position:{x:80+i*170,y:70}});
 await page.waitForTimeout(1300);
 const r=await ev(async()=>({live:P().ovs.map(s=>s.t),saved:(await __T.dbRead(cur.id))?.edit?.ovs?.map(s=>s.t)||[]}));
 assert.ok(r.live.includes(tool),'annotation not placed');assert.ok(r.saved.includes(tool),'annotation not saved');return r;
});

for(const fmt of ['mp4','webm'])await test('Timed annotation appears only inside its range in '+fmt+' export',async()=>{
 // Place the red annotation on the green bar. The reference picture is already red at x=40.
 const base64=await ev(async fmt=>{await openV(null,vwebm);const o=__T.newShape('rect',140,40);Object.assign(o,{x2:280,y2:150,c:'#ff0000',fill:'#ff0000',w:10,t0:.5,t1:1.5});P().ovs.push(o);const blob=(await __T.vid._ctl.renderBlob(fmt))[fmt];return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=reject;r.readAsDataURL(blob)})},fmt);
 const file=path.join(out,'timed-annotation.'+fmt);fs.writeFileSync(file,Buffer.from(base64,'base64'));
 const ffmpeg=FFPROBE&&path.join(path.dirname(FFPROBE),'ffmpeg.exe');assert.ok(ffmpeg&&fs.existsSync(ffmpeg),'ffmpeg is required for independent annotation checks');
 const colors=[.2,1,1.8].map(t=>{const rgb=execFileSync(ffmpeg,['-v','error','-ss',String(t),'-i',file,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{maxBuffer:2e6});return [...rgb.subarray((80*640+140)*3,(80*640+140)*3+3)]});
 const red=p=>p[0]>220&&p[1]<20&&p[2]<20;assert.equal(red(colors[0]),false,'annotation shown early '+JSON.stringify(colors));assert.equal(red(colors[1]),true,'annotation missing '+JSON.stringify(colors));assert.equal(red(colors[2]),false,'annotation shown late '+JSON.stringify(colors));return colors;
});

await test('B21 duplicated on-screen items always get unique ids',async()=>{const r=await ev(async()=>{await openV();const e=P();const a=__T.newShape('rect',50,50),b=__T.newShape('rect',150,50);Object.assign(a,{id:5,x2:100,y2:100,t0:0,t1:3});Object.assign(b,{id:6,x2:200,y2:100,t0:0,t1:3});e.ovs.push(a,b);
  D().select('ov',b);D().act.odup();D().select('ov',a);D().act.odup();D().select('ov',a);D().act.odup();const ids=P().ovs.map(o=>o.id);return{ids,unique:new Set(ids).size===ids.length}});assert.ok(r.unique,'duplicate ids '+r.ids);return r});

await test('B10 Play and Space play on from the playhead even when a clip is selected',async()=>{const r=await ev(async()=>{await openV();await splitAt(1.5);const c1=P().clips.find(c=>c.start<1);D().select('clip',c1);await D().eng.seek(0);
  document.querySelector('[data-a="play"]').click();await QA.sleep(2300);const t=D().eng.t,playing=D().eng.playing;D().eng.pause();
  await D().eng.seek(0);D().select('clip',c1);document.body.focus();QA.key(' ');await QA.sleep(2300);const t2=D().eng.t;D().eng.pause();return{t,playing,t2,label:document.querySelector('[data-a="play"]').textContent}});
  assert.ok(r.t>1.8,'Play stopped at the end of the selected clip ('+r.t.toFixed(2)+')');assert.ok(r.t2>1.8,'Space stopped at the end of the selected clip ('+r.t2.toFixed(2)+')');return r});

await test('B10 Shift+Space plays only the selection',async()=>{const r=await ev(async()=>{await openV();await splitAt(1.5);const c1=P().clips.find(c=>c.start<1);D().select('clip',c1);await D().eng.seek(0);
  document.body.focus();QA.key(' ',{shiftKey:true});await QA.sleep(2300);const t=D().eng.t;D().eng.pause();return{t}});near(r.t,1.5,.12,'stop point');return r});

// second review (Saveit 10.1.4 video editor review, V/VU numbers)
await test('V2 changing only the Size makes Save render at that size',async()=>{const r=await ev(async()=>{await openV();const before=__T.vid._ctl.needsRender();change('[data-r="canvas"]','1280x720');return{before,after:__T.vid._ctl.needsRender()}});
  assert.equal(r.before,false,'untouched video should still be copied');assert.equal(r.after,true,'a new Size alone is not rendered');return r});

await test('V7 the Export tab quality does not change the top-bar Save size',async()=>{const r=await ev(async()=>{await openV();change('[data-r="osize"]','480');change('[data-r="fi"]',true);const o=await __T.vid._ctl.renderBlob(),b=o.webm||o.mp4,v=document.createElement('video');v.src=URL.createObjectURL(b);await new Promise(r=>v.onloadedmetadata=r);return{w:v.videoWidth,h:v.videoHeight,dur:await QA.duration(b),want:__T.vid._ctl.duration()}});
  assert.equal(r.w+'x'+r.h,'640x360');near(r.dur,r.want,.25,'edited save length');return r});

await test('V4 typed crop applies with no clip selected (single clip under the playhead)',async()=>{const r=await ev(async()=>{await openV();D().select(null);await D().eng.seek(1);await QA.sleep(200);
  const g=c=>{const x=c.getContext('2d').getImageData(10,180,1,1).data;return[...x].slice(0,3)},before=g(__T.vid._ctl.grab());
  const inp=document.querySelector('[data-cr="l"]');inp.value='25';inp.dispatchEvent(new Event('change',{bubbles:true}));await D().eng.seek(1);await QA.sleep(200);
  return{crop:P().clips[0].crop.l,edited:__T.vid._ctl.needsRender(),before,after:g(__T.vid._ctl.grab()),disabled:inp.disabled,pe:getComputedStyle(inp.closest('[data-r="cprops"]')).pointerEvents}});
  assert.equal(r.crop,25,'crop not stored');assert.ok(r.edited);assert.notEqual(r.pe,'none','clip boxes are not usable without a selection');return r});

await test('V5 I and O keys set In and Out after clicking the timeline',async()=>{await ev(()=>openV());const box=await page.locator('.vtl').boundingBox(),D0=await ev(()=>__T.vid._ctl.duration()),xOf=t=>box.x+11+t/D0*(box.width-22);
  await page.mouse.click(xOf(.8),box.y+box.height-6);await page.waitForTimeout(150);await page.keyboard.press('i');await page.mouse.click(xOf(2.2),box.y+box.height-6);await page.waitForTimeout(150);await page.keyboard.press('o');
  const r=await ev(()=>({inT:D().inT,outT:D().outT,t:D().eng.t,active:document.activeElement?.tagName+'.'+document.activeElement?.className}));near(r.inT,.8,.08,'In');near(r.outT,2.2,.08,'Out');return r});

await test('VU1 every editor button and tab has a tooltip',async()=>{const r=await ev(async()=>{await openV();return[...document.querySelectorAll('.vwrap button, .vside button, .vpanel button')].filter(b=>b.offsetParent!==null||b.closest('.vtabs')).filter(b=>!b.title&&!b.getAttribute('aria-label')).map(b=>b.textContent.trim())});
  assert.deepEqual(r,[],'no tooltip: '+r.join(', '));return r.length});

await test('VU3 every editor field has a clear accessible name',async()=>{const r=await ev(async()=>{await openV();const bad=[];for(const i of document.querySelectorAll('.vside input:not([type=file]):not([type=checkbox]), .vside select, .vpanel input:not([type=checkbox])')){if(i.closest('[hidden]')&&!i.closest('[data-sec]'))continue;const n=(i.getAttribute('aria-label')||(i.labels&&i.labels[0]?i.labels[0].textContent:'')||'').trim();if(n.length<3)bad.push((i.dataset.cr||i.dataset.c||i.dataset.r||i.dataset.fx||i.dataset.eq||i.type)+':"'+n+'"')}return bad});
  assert.deepEqual(r,[],'unclear names: '+r.join(', '));return r.length});

// ---------- 10.1.9: frame-by-frame saving (B1 / V1) ----------
await ev(()=>{
  window.inspectTone=async (b,expectedEnd)=>{
    const ac=new OfflineAudioContext(1,48000,48000),buf=await ac.decodeAudioData(await b.arrayBuffer()),d=buf.getChannelData(0),sr=buf.sampleRate,win=Math.round(sr*.02);
    let last=d.length,gap=0,run=0;
    while(last>0&&Math.abs(d[last-1])<.01)last--;
    // Real recordings may contain a silent tail. Only their measured INPUT can set an earlier end.
    const end=expectedEnd===undefined?buf.duration-.2:expectedEnd-.02;
    for(let i=Math.round(sr*.1);i<Math.round(sr*end);i+=win){
      let m=0;for(let j=i;j<i+win&&j<d.length;j++)m=Math.max(m,Math.abs(d[j]));
      if(m<.01){run+=win/sr;gap=Math.max(gap,run)}else run=0;
    }
    const tone=QA.toneAnalysis(buf,.2,Math.max(.4,end));
    return {audioSecs:+buf.duration.toFixed(3),lastTone:last/sr,longestSilence:+gap.toFixed(3),hz:Math.round(tone.hz)};
  };
});
// Cache the promise, including failures, so both formats always test the same recording.
const inputs={};
const sourceInfo=(fmt,live=false)=>{
  const src=live?'recorded-'+fmt:fmt;
  return inputs[src]??=(async()=>{
    const file=path.join(out,'source-'+src+'.'+fmt);
    if(live){
      const bytes=await ev(async ({src,fmt})=>{
        const {blob}=await QA.video(3,640,360,fmt==='webm');
        if(blob.type!=='video/'+fmt)throw Error('Recorder could not produce '+fmt);
        sources[src]=blob;return clipBase64(blob);
      },{src,fmt});
      fs.writeFileSync(file,Buffer.from(bytes,'base64'));
    }else fs.copyFileSync(referenceFile(fmt),file);
    const info=await ev(async src=>{
      const b=sources[src],v=document.createElement('video');v.src=URL.createObjectURL(b);
      try{
        await new Promise((resolve,reject)=>{v.onloadedmetadata=resolve;v.onerror=()=>reject(Error('Source metadata unavailable'))});
        const duration=Number.isFinite(v.duration)?v.duration:await QA.duration(b);
        return {duration,width:v.videoWidth,height:v.videoHeight,...await inspectTone(b)};
      }finally{URL.revokeObjectURL(v.src)}
    },src);
    const source={...info,file,ffprobe:probe(file)};
    fs.writeFileSync(file+'.json',JSON.stringify(source,null,2));
    assert.deepEqual([info.width,info.height],[640,360],'Missing 640×360 video track. See '+file);
    if(live&&Math.abs(info.duration-info.lastTone)>.2)console.warn('Source duration and tone end differ by '+(info.duration-info.lastTone).toFixed(3)+' s before editing. See '+file);
    return source;
  })();
};
const saveEdit=async(o)=>{
  const r=await ev(async o=>{await openV(null,sources[o.src]);if(o.cut){await D().eng.seek(1);D().act.setin();await D().eng.seek(2);D().act.setout();D().act.cut()}if(o.speed){const i=document.querySelector('[data-c="speed"]');D().select('clip',P().clips[0]);i.value=String(o.speed);i.dispatchEvent(new Event('change',{bubbles:true}))}
    const stop=busy(o.load||0),t0=performance.now();let res;try{res=await __T.vid._ctl.renderBlob(o.fmt)}finally{stop()}const b=res[o.fmt],secs=(performance.now()-t0)/1000,want=__T.vid._ctl.duration();
    // sound: decoded back, checked for gaps and pitch
    const sound=await inspectTone(b,o.expectedEnd);
    // the file plays and seeks
    const v=document.createElement('video');v.muted=true;v.src=URL.createObjectURL(b);await new Promise((r,j)=>{v.onloadedmetadata=r;v.onerror=()=>j(Error('saved file does not open'))});const sought=await new Promise(r=>{v.onseeked=()=>r(true);v.currentTime=want/2;setTimeout(()=>r(false),4000)});
    const playerDuration=v.duration;URL.revokeObjectURL(v.src);
    return{want,stats:D().eng.S.lastExport,secs:+secs.toFixed(2),...sound,playerDuration,sought,size:b.size,bytes:await clipBase64(b)}},o);
  const file=path.join(out,'saved-'+o.src+'-'+o.fmt+(o.load?'-load':'')+(o.speed?'-speed':'')+'.'+o.fmt);fs.writeFileSync(file,Buffer.from(r.bytes,'base64'));delete r.bytes;r.file=file;r.ffprobe=probe(file);return r};
const checkSave=(r,fps=30)=>{assert.equal(r.stats.mode,'frames','used '+r.stats.mode+': '+r.stats.reason);const n=Math.round(r.want*fps);assert.equal(r.stats.frames,n);
  near(r.audioSecs,r.want,.08,'sound length');assert.ok(r.longestSilence<.03,'silence '+r.longestSilence+' s');assert.ok(r.sought,'saved file does not seek');near(r.playerDuration,r.want,.1,'player length');
  if(r.ffprobe){const v=r.ffprobe.streams.find(x=>x.codec_type==='video'),a=r.ffprobe.streams.find(x=>x.codec_type==='audio');assert.ok(a,'no audio stream');assert.equal(+v.nb_read_frames,n,'frames in file');near(+r.ffprobe.format.duration,r.want,.08,'file length')}};
for(const src of ['mp4','webm']){
  await test('B1 reference '+src.toUpperCase()+' has three seconds of continuous tone',async()=>{
    const reference=await sourceInfo(src);near(reference.duration,3,.04);near(reference.lastTone,3,.04);
    near(reference.hz,440,6);assert.ok(reference.longestSilence<.03);return reference;
  });
  for(const fmt of ['mp4','webm'])await test('B1 live '+src.toUpperCase()+' saved as '+fmt.toUpperCase()+' preserves the input tone and picture ending',async()=>{
    const recorded=await sourceInfo(src,true);
    assert.ok(recorded.lastTone>2.1,'input tone ended before the second clip');
    near(recorded.hz,440,6);assert.ok(recorded.longestSilence<.03);
    const r=await saveEdit({src:'recorded-'+src,fmt,cut:true,expectedEnd:recorded.lastTone-1});
    checkSave(r);near(r.want,recorded.duration-1,.02,'picture length');near(r.hz,440,6,'pitch');
    near(r.lastTone,recorded.lastTone-1,.05,'tone end');return {recorded,export:r};
  });
}
for(const [src,fmt] of [['mp4','mp4'],['mp4','webm'],['webm','mp4'],['webm','webm']])
  await test('B1 an edited '+src.toUpperCase()+' saved as '+fmt.toUpperCase()+' keeps every frame and all of its sound',async()=>{const r=await saveEdit({src,fmt,cut:true});checkSave(r);near(r.hz,440,6,'pitch');return r});
await test('B1 saving under CPU load still keeps every frame and all of its sound',async()=>{const r=await saveEdit({src:'webm',fmt:'mp4',cut:true,load:25});checkSave(r);return r});
await test('B1 saving an MP4 under CPU load keeps every frame and the full tone',async()=>{
  const r=await saveEdit({src:'mp4',fmt:'mp4',cut:true,load:25});checkSave(r);
  near(r.lastTone,(await sourceInfo('mp4')).lastTone-1,.05,'tone end');near(r.hz,440,6,'pitch');return r;
});
await test('B1 a 2× clip saves at half length with the sound at its own pitch',async()=>{const r=await saveEdit({src:'webm',fmt:'mp4',speed:2});assert.ok(r.want>1.3&&r.want<1.7,'length '+r.want);checkSave(r);near(r.hz,440,10,'pitch at 2×');return r});
await test('B18 Frame rate 60 makes a 60 fps file',async()=>{await ev(async()=>{await openV(null,vwebm);change('[data-r="ofps"]','60')});const r=await ev(async()=>{const o=await __T.vid._ctl.renderBlob('mp4');return{stats:D().eng.S.lastExport,need:__T.vid._ctl.needsRender(),fps:P().fps,want:__T.vid._ctl.duration()}});
  assert.equal(r.stats.fps,60);assert.equal(r.stats.frames,Math.round(r.want*60));assert.equal(r.fps,60);assert.ok(r.need,'a new frame rate alone is not rendered');return r});

// ---------- later versions (todo) ----------
await test('B4 one video element per source, not per clip',async()=>{const r=await ev(async()=>{await openV();for(const t of [.5,1,1.5,2,2.5])await splitAt(t);await D().eng.seek(0);await D().eng.play();await QA.sleep(2800);D().eng.pause();
  const els=Object.values(D().eng.S.pool).flat().filter(o=>!o.isAud).length;return{clips:P().clips.length,videoElements:els}});assert.ok(r.videoElements<=2,r.videoElements+' video elements for '+r.clips+' clips');return r});

await test('B14 the editor does not redraw the timeline while idle',async()=>{const r=await ev(async()=>{await openV();D().eng.pause();await QA.sleep(300);const g=document.querySelector('.vtl').getContext('2d'),orig=g.clearRect;let n=0;g.clearRect=function(...a){n++;return orig.apply(this,a)};await QA.sleep(1000);g.clearRect=orig;return{redrawsPerSecond:n}});
  assert.ok(r.redrawsPerSecond<5,r.redrawsPerSecond+' redraws in 1 s idle');return r});

await test('B7 the timeline scale stays fixed while dragging the last clip',async()=>{await ev(async()=>{await openV();await splitAt(1.5);await D().eng.seek(0)});
  const box=await page.locator('.vtl').boundingBox(),m=await ev(()=>({D:__T.vid._ctl.duration(),start:P().clips.find(c=>c.start>1).start}));
  const xOf=t=>box.x+11+t/m.D*(box.width-22),y=box.y+46,x0=xOf(2.25);await page.mouse.move(x0,y);await page.mouse.down();for(let i=1;i<=10;i++){await page.mouse.move(x0+i*10,y);await page.waitForTimeout(16)}await page.mouse.up();
  const now=await ev(()=>P().clips.find(c=>c.start>1).start),want=m.start+100/(box.width-22)*m.D;near(now,want,want*.03+.02,'clip start after a 100 px drag');return{start:m.start,now,want}});

await test('B17 Right arrow steps one frame',async()=>{const r=await ev(async()=>{await openV();await D().eng.seek(1);document.body.focus();QA.key('ArrowRight');await QA.sleep(300);return{t:D().eng.t}});near(r.t,1+1/30,.005,'after one step');return r});

await test('B9 ripple delete keeps spanning audio in sync with the picture',async()=>{
  const wav=await ev(async()=>[...new Uint8Array(await (await QA.toneWav([300,500,700],1)).arrayBuffer())]);
  await ev(async()=>{await openV();await splitAt(1.5)});await page.locator('[data-tab="audio"]').click().catch(()=>{});
  await page.locator('[data-r="audfile"]').setInputFiles({name:'music.wav',mimeType:'audio/wav',buffer:Buffer.from(wav)});
  const r=await ev(async()=>{await QA.until(()=>P().aud.length===1);const a=P().aud[0];a.start=0;const c1=P().clips.find(c=>c.start<1);D().select('clip',c1);D().act.del();
    // the audio that was under the deleted 1.5 s must be gone too: what plays at t=0 should be source time 1.5
    const at0=P().aud.filter(x=>x.start<=1e-3).map(x=>x.a);return{aud:P().aud.map(x=>({a:+x.a.toFixed(2),b:+x.b.toFixed(2),start:+x.start.toFixed(2)})),at0}});
  assert.ok(r.at0.some(a=>Math.abs(a-1.5)<.05),'audio at 0 s starts at source '+r.at0);return r});

await test('B22 Space on a focused button presses that button and does not start playback',async()=>{const r=await ev(async()=>{await openV();await D().eng.seek(1);const before=P().clips.length;return{before}});
  await page.keyboard.press('Shift');await page.locator('[data-a="split"]').focus();await page.keyboard.press('Space');await page.waitForTimeout(400);
  const r2=await ev(()=>{const x={clips:P().clips.length,playing:D().eng.playing};D().eng.pause();return x});assert.ok(r2.clips>r.before,'the focused Split button was not pressed');assert.ok(!r2.playing,'playback started');return{...r,...r2}});

await test('B22 after clicking a button with the mouse, Space still plays',async()=>{await ev(async()=>{await openV();await D().eng.seek(1)});await page.locator('[data-a="split"]').click();await page.waitForTimeout(150);
  const n=await ev(()=>P().clips.length);await page.keyboard.press('Space');await page.waitForTimeout(400);const r=await ev(()=>{const x={clips:P().clips.length,playing:D().eng.playing};D().eng.pause();return x});
  assert.equal(r.clips,n,'Space pressed the button again');assert.ok(r.playing,'Space did not play');return r});

for(const load of [0,25])await test('B3 no black or blank frames at cuts (split, and a cut to another video)'+(load?' under CPU load':''),async()=>{const r=await ev(async load=>{const stop=busy(load);try{await openV();await splitAt(1.5);await __T.vid._ctl.insertClip({blob:vblob,name:'Second'},'stack',P().clips.reduce((m,c)=>Math.max(m,c.start+(c.b-c.a)),0));
  const cv=document.querySelector('.vprev'),g=cv.getContext('2d'),runs=[];
  for(const [a,b] of [[1.1,1.9],[2.5,3.4]]){await D().eng.seek(a);await D().eng.play();let min=999,n=0;await new Promise(res=>{const f=()=>{const t=D().eng.t;if(t>a+.1){const d=g.getImageData(cv.width>>1,cv.height>>1,1,1).data,v=d[0]+d[1]+d[2];min=Math.min(min,v);n++}if(t>=b||!D().eng.playing)return res();requestAnimationFrame(f)};requestAnimationFrame(f)});D().eng.pause();runs.push({a,b,minBrightness:min,frames:n})}return runs}finally{stop()}},load);
  for(const x of r)assert.ok(x.minBrightness>60,'dark frame near '+x.a+'-'+x.b+': '+x.minBrightness);return r});

await test('Decoder buffering holds the last decoded picture instead of flashing black',async()=>{const r=await ev(async()=>{await openV();await D().eng.seek(1);D().eng.render();const el=Object.values(D().eng.S.els).find(o=>!o.isAud&&!o.cam).el,cv=document.querySelector('.vprev'),g=cv.getContext('2d'),pixel=()=>[...g.getImageData(cv.width>>1,cv.height>>1,1,1).data].slice(0,3),before=pixel();try{Object.defineProperty(el,'readyState',{configurable:true,get:()=>1});D().eng.render();return{before,buffering:pixel()}}finally{delete el.readyState;D().eng.render()}});assert.ok(r.before.reduce((a,b)=>a+b,0)>60);assert.ok(r.buffering.reduce((a,b)=>a+b,0)>60,'decoded picture lost during buffering '+JSON.stringify(r));return r});

for(const load of [0,25])await test('B2 picture stays within 25 ms of the timeline clock while playing'+(load?' under CPU load':''),async()=>{const r=await ev(async load=>{const stop=busy(load);try{await openV();await D().eng.seek(0);await D().eng.play();await QA.sleep(600);let max=0,n=0;const c=P().clips[0];
  await new Promise(res=>{const t0=performance.now(),f=()=>{const o=D().eng.S.els[c.id];if(o&&!o.el.paused&&!o.el.seeking){const want=c.a+(D().eng.t-c.start)*(c.speed||1);max=Math.max(max,Math.abs(o.el.currentTime-want));n++}if(performance.now()-t0>1500)return res();requestAnimationFrame(f)};requestAnimationFrame(f)});D().eng.pause();return{maxDriftMs:Math.round(max*1000),samples:n}}finally{stop()}},load);
  assert.ok(r.samples>10,'too few samples');assert.ok(r.maxDriftMs<25,'drift '+r.maxDriftMs+' ms');return r});

results.push({name:'No renderer errors',pass:errors.length===0,errors});if(errors.length)console.log('FAIL No renderer errors',errors[0]);
}finally{const req=results.filter(r=>!r.todo),todo=results.filter(r=>r.todo);
  fs.writeFileSync(path.join(out,'video-editor-results.json'),JSON.stringify({passed:req.filter(r=>r.pass).length,failed:req.filter(r=>!r.pass).length,todoPassed:todo.filter(r=>r.pass).length,todoFailed:todo.filter(r=>!r.pass).length,results},null,2));
  console.log(`\n${req.filter(r=>r.pass).length}/${req.length} required passed; todo ${todo.filter(r=>r.pass).length}/${todo.length} passing`);await browser.close();process.exitCode=req.some(r=>!r.pass)?1:0}
})().catch(e=>{console.error(e);process.exitCode=1});
