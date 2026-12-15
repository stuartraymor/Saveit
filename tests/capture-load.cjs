// Generated video and tone on a separate audio clock, plus bounded renderer contention.
// node tests/capture-load.cjs <harness URL> <empty evidence directory> [seconds] [busy workers] [--interrupt | --device]
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync:run}=require('node:child_process');
const interrupt=process.argv.includes('--interrupt');
const device=process.argv.includes('--device');
assert.ok(!(interrupt&&device),'Only the Web Audio generator can be suspended');
const [url,dir,seconds='30',workers='8']=process.argv.slice(2);
fs.mkdirSync(dir);
(async()=>{
 const args=['--autoplay-policy=no-user-gesture-required'];
 if(device){
   const wav=path.resolve(dir,'input.wav');
   run(process.env.FFMPEG||'ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=20',wav],{windowsHide:true});
   args.push('--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+wav);
 }
 const b=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH,args});
 try{
 const p=await b.newPage();p.setDefaultTimeout(90000);
 p.on('pageerror',e=>console.error('Page error',e.message));await p.goto(url);
 await p.waitForFunction(()=>window.__T&&window.QA);
 const stats=await p.evaluate(async({seconds,workers,interrupt,device})=>{
   for(const id of ['mic','clipOn','camOn'])document.getElementById(id).checked=false;
   const ac=new AudioContext(),o=ac.createOscillator(),d=ac.createMediaStreamDestination();
   o.frequency.value=440;o.connect(d);o.start();await ac.resume();
   const c=QA.canvas(1280,720),g=c.getContext('2d'),st=c.captureStream(30);
   const input=device?await MediaDevices.prototype.getUserMedia.call(navigator.mediaDevices,{audio:{autoGainControl:false,noiseSuppression:false,echoCancellation:false}}):d.stream;
   st.addTrack(input.getAudioTracks()[0]);
   let frame=0;const draw=()=>{g.fillStyle='#174466';g.fillRect(0,0,1280,720);g.fillStyle='#eee';g.font='32px Arial';g.fillText('Inspect station '+frame++,64,120);for(let j=0;j<40;j++)g.fillRect((j*123+frame*4)%1200,180+j*12,65,9)};
   draw();const iv=setInterval(draw,1000/30);
   const count=__T.S.items.length;
   await __T.beginRecording(st,st,null,null);if(!__T.rec)throw Error('Recorder did not start');
   const t0=performance.now(),a0=ac.currentTime;
   const u=URL.createObjectURL(new Blob(['onmessage=e=>{const end=performance.now()+e.data;function work(){const start=performance.now();while(performance.now()-start<78){}if(performance.now()<end)setTimeout(work,15)}work()}'],{type:'text/javascript'}));
   const load=Array.from({length:workers},()=>new Worker(u));load.forEach(w=>w.postMessage(seconds*1000-1000));
   if(interrupt){
     await QA.sleep(2000);await ac.suspend();await QA.sleep(420);await ac.resume();
   }
   await QA.sleep(Math.max(0,seconds*1000-performance.now()+t0));const wall=(performance.now()-t0)/1000,audio=ac.currentTime-a0;__T.rec.stop();
   load.forEach(w=>w.terminate());URL.revokeObjectURL(u);
   await QA.until(()=>__T.S.items.length>count,60000);clearInterval(iv);o.stop();await ac.close();
   window.take=__T.S.items[0];
   return{wall,audio:device?'file':audio,frame,type:take.webm?.type,alerts:window.__toasts};
 },{seconds:+seconds,workers:+workers,interrupt,device});
 console.log('clocks',JSON.stringify(stats));const result=[];
 for(const fmt of ['webm','mp4']){
   const file=path.join(dir,'original.'+fmt),size=await p.evaluate(f=>take[f].size,fmt);
   for(let i=0;i<size;i+=1048576){
    const s=await p.evaluate(({fmt,i})=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=()=>reject(r.error);r.readAsDataURL(take[fmt].slice(i,i+1048576))}),{fmt,i});
    fs.appendFileSync(file,Buffer.from(s,'base64'));
   }
   const probe=run(process.env.FFPROBE||'ffprobe',['-v','error','-select_streams','a:0','-show_entries','packet=pts_time,duration_time','-of','csv=p=0',file],{encoding:'utf8',maxBuffer:32*1024*1024,windowsHide:true});
   let end=0,sound=0,gap=0;
   for(const row of probe.trim().split(/\r?\n/)){const [t,d]=row.split(',').map(Number);if(!Number.isFinite(t)||!Number.isFinite(d))continue;if(end)gap=Math.max(gap,t-end);end=t+d;sound+=d}
   const pcm=run(process.env.FFMPEG||'ffmpeg',['-v','error','-i',file,'-vn','-ac','1','-ar','8000','-f','s16le','pipe:1'],{maxBuffer:64*1024*1024,windowsHide:true});
   // Compressed silence contains zero crossings. Require both halves of a cycle
   // to exceed the same level used for the quiet-interval check.
   let cycles=0,last=0,quiet=0,at=0,negative=false;
   for(let j=0;j<pcm.length;j+=2){const v=pcm.readInt16LE(j);if(v< -200)negative=true;if(v>200&&negative){cycles++;negative=false}if(Math.abs(v)>200){if(last&&j-last>quiet){quiet=j-last;at=last/16000}last=j}}
   const info={fmt,sound,end,gap,quiet:quiet/16000,at,hz:cycles*16000/(pcm.length-(interrupt?quiet:0))};console.log(JSON.stringify(info));result.push(info);
 }
 fs.writeFileSync(path.join(dir,'metrics.json'),JSON.stringify({stats,result},null,2));
 for(const v of result){assert.ok(Math.abs(v.end-stats.wall)<.3&&Math.abs(v.sound-stats.wall)<.3,'Audio length '+v.fmt);assert.ok(v.gap<.06,'Packet gap '+v.fmt);
   if(interrupt){
    assert.ok(Math.abs(v.at-2)<.15&&Math.abs(v.quiet-(stats.wall-stats.audio))<.12&&v.quiet>.30,'Missing input must stay at two seconds in '+v.fmt);
    assert.ok(stats.alerts.some(a=>/interrupt/i.test(a)&&/0:02/.test(a)),'Missing review warning');
   }else assert.ok(v.quiet<.06,'Sound interruption '+v.fmt);assert.ok(Math.abs(v.hz-440)<4,'Tone '+v.fmt)}
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
