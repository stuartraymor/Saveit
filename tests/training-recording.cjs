// Real-time training recording using generated slides and audio. No desktop, camera or microphone.
const {chromium}=require('playwright'), fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const out=path.resolve(process.argv[3]), seconds=Number(process.argv[4]||1800);
fs.mkdirSync(out);
(async()=>{
 const args=['--autoplay-policy=no-user-gesture-required'],device=process.argv.includes('--device');
 if(device){
  const wav=path.join(out,'tone.wav');
  require('node:child_process').execFileSync(process.env.FFMPEG||'ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=30','-af','volume=5',wav],{windowsHide:true});
  args.push('--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+wav);
 }
 const ctx=await chromium.launchPersistentContext(path.join(out,'profile'),{headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH,args,viewport:{width:1440,height:1000}});
 try{
  const p=ctx.pages()[0],errors=[];
  p.on('pageerror',e=>{console.log('PAGE ERROR',e.message);errors.push(e.message)});
  p.on('console',msg=>{if(msg.text().startsWith('Recording '))console.log(msg.text())});
  await p.goto(process.argv[2]);
  await p.waitForFunction(()=>window.__T&&window.QA&&document.body.dataset.catalogCount);
  await p.evaluate(async ({seconds,device})=>{
   for(const id of ['mic','sysAudio','clipOn','camOn'])document.getElementById(id).checked=false;
   const c=QA.canvas(640,360),g=c.getContext('2d'),ac=new AudioContext();
   await ac.resume();
   const osc=ac.createOscillator(),dest=ac.createMediaStreamDestination();
   osc.frequency.value=440;osc.connect(dest);osc.start();
   const st=c.captureStream(15),input=device?await MediaDevices.prototype.getUserMedia.call(navigator.mediaDevices,{audio:{echoCancellation:false,autoGainControl:false,noiseSuppression:false}}):dest.stream;
   st.addTrack(input.getAudioTracks()[0]);
   const lessons=['Open the work order','Read the revision','Check dimensions','Record the inspection','Save the report'];
   let start=performance.now(),paused=0,frames=0;
   function draw(){
     const t=Math.max(0,(performance.now()-start-paused)/1000);
     const n=Math.min(lessons.length-1,Math.floor(t/seconds*lessons.length));
     g.fillStyle='#174466';g.fillRect(0,0,640,360);g.fillStyle='#fff';g.font='20px sans-serif';
     g.fillText('Quality training    /    Lesson '+(n+1)+' of 5',30,50);g.font='bold 34px sans-serif';
     g.fillText(lessons[n],30,135);g.font='24px monospace';g.fillText(t.toFixed(1)+' s',30,280);
     g.fillStyle='#5fe2c3';g.fillRect(30,306,580*Math.min(1,t/seconds),9);frames++;
   }
   draw();const iv=setInterval(draw,1000/15);
   const count=__T.S.items.length;
   await __T.beginRecording(st,st,null,null);if(!__T.rec)throw Error('Could not start recording');
   start=performance.now();console.log('Recording started '+new Date().toISOString());
   const progress=setInterval(()=>console.log('Recording '+JSON.stringify({seconds:Math.round((performance.now()-start-paused)/1000),frames,heapMB:Math.round(performance.memory.usedJSHeapSize/1048576)})),60000);
   await QA.sleep(seconds*500);const pause=performance.now();__T.rec.togglePause();await QA.sleep(1300);__T.rec.togglePause();paused=performance.now()-pause;
   await QA.sleep(seconds*500);__T.rec.stop();clearInterval(progress);
   await QA.until(()=>__T.S.items.length>count,90000);
   clearInterval(iv);osc.stop();await ac.close();
   const item=window.take=__T.S.items[0];item.name='Inspection training';
   await __T.persistNow(item);
   const stored=await __T.dbRead(item.id);
   if(!stored?.webm?.size||!stored?.mp4?.size)throw Error('Both recording formats must persist');
   console.log('Recording stored '+JSON.stringify({frames,paused,mp4:stored.mp4.size,webm:stored.webm.size,alerts:window.__toasts}));
  },{seconds,device});
  for(const fmt of ['webm','mp4']){
   const file=path.join(out,'original.'+fmt);
   const size=await p.evaluate(fmt=>take[fmt].size,fmt);
   for(let n=0;n<size;n+=1024*1024){
    const b64=await p.evaluate(({fmt,n})=>new Promise((resolve,reject)=>{
     const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=()=>reject(r.error);
     r.readAsDataURL(take[fmt].slice(n,n+1024*1024));
    }),{fmt,n});
    fs.appendFileSync(file,Buffer.from(b64,'base64'));
   }
   assert.equal(fs.statSync(file).size,size);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS originals saved and stored');
 }finally{await ctx.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
