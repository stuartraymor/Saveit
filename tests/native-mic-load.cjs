// Explicit opt-in only. Never include in unattended suites.
// node tests/native-mic-load.cjs --real-mic <disposable Saveit.exe> <audio|video> <seconds> <workers> [microphone label substring]
// Launch a private copy and return aggregate timing statistics only. The test
// uses generated pictures. No display, system audio, playback or media export.
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {_electron}=require('playwright');
const [opt,exe,mode,sec,load,device='Default - ']=process.argv.slice(2);
assert.equal(opt,'--real-mic');
const duration=Number(sec),workers=Number(load);
assert.ok(['audio','video'].includes(mode)&&Number.isInteger(duration)&&duration>=3&&duration<=300);
assert.ok(Number.isInteger(workers)&&workers>=0&&workers<=16&&device.trim());
const tmp=fs.realpathSync(os.tmpdir()),runtime=path.dirname(fs.realpathSync(exe));
assert.ok(runtime.toLowerCase().startsWith(tmp.toLowerCase()+path.sep),'Provide a disposable runtime under TEMP');
const root=fs.mkdtempSync(path.join(tmp,'saveit-mic-trial-'));
async function run(){
  const copy=path.join(root,'runtime'),profile=path.join(root,'profile');
  fs.cpSync(runtime,copy,{recursive:true,filter:p=>!['resources/app','update-backup'].includes(path.relative(runtime,p).split(path.sep).join('/'))});
  const appDir=path.join(copy,'resources','app');
  fs.cpSync(path.join(__dirname,'../app'),appDir,{recursive:true});
  const index=path.join(appDir,'index.html');
  let html=fs.readFileSync(index,'utf8').replace(/\r\n/g,'\n');
  const at=html.lastIndexOf('})();\n})();\n</script>'),save='const v=addVideo(main,null,await videoThumb(main));';
  assert.ok(at>0&&html.includes(save));
  html=html.slice(0,at)+'\nwindow.micQA={beginRecording,get rec(){return rec},choose(id){devPick.mic=id}};\n'+html.slice(at);
  // Stop after the normal clock repair. Do not persist private audio in the library.
  html=html.replace(save,'window.takeQA={blobs,warning:monitor.note(timing)};return;'+save);
  fs.writeFileSync(index,html);
  fs.mkdirSync(profile);
  const app=await _electron.launch({executablePath:path.join(copy,path.basename(exe)),env:{...process.env,SAVEIT_REVIEW_DATA:profile}});
  try{
    const identity=await app.evaluate(({app})=>({profile:app.getPath('userData'),runtime:process.versions.electron,version:app.getVersion()}));
    assert.equal(path.relative(profile,identity.profile),'');
    const page=await app.firstWindow();
    await page.waitForFunction(()=>window.micQA&&document.body.dataset.catalogCount!==undefined);
    const take=page.evaluate(async ({duration,workers,mode,device})=>{
      const md=navigator.mediaDevices,inputs=(await md.enumerateDevices()).filter(d=>d.kind==='audioinput'&&d.label.includes(device));
      if(inputs.length!==1||/loopback|stereo mix|fake|test mic/i.test(inputs[0].label))throw Error('Expected one named physical microphone');
      const id=inputs[0].deviceId,delay=ms=>new Promise(r=>setTimeout(r,ms));
      const probes=[],pool=[],warnings=[];
      let raw,context,video,drawTimer,ctl,frames=0,direct=false;
      function probe(track){
        const reader=new MediaStreamTrackProcessor({track,maxBufferSize:256}).readable.getReader();
        let start,elapsed=0,end=0,prev=0,arrival=0,maxGap=0,zeros=0,longest=0,nonzero=0,count=0,mutes=0;
        let zeroAt=0,zeroTotal=0,zeroRuns=0,firstActive;
        track.addEventListener('mute',()=>mutes++);
        const pump=(async()=>{
          for(;;){
            const {value:f,done}=await reader.read();if(done)break;
            try{
              const now=performance.now(),t=f.timestamp/1000,dt=1000*f.numberOfFrames/f.sampleRate;
              if(prev)arrival=Math.max(arrival,now-prev);prev=now;
              if(start===undefined)start=t;else maxGap=Math.max(maxGap,t-end);
              end=t+dt;elapsed+=dt;count++;
              const plane=new Float32Array(f.numberOfFrames);
              let active=false;
              for(let c=0;c<f.numberOfChannels&&!active;c++){
                f.copyTo(plane,{planeIndex:c,format:'f32-planar'});
                for(const v of plane)if(Math.abs(v)>1e-7){active=true;break}
              }
              if(active){firstActive??=elapsed-dt;nonzero+=dt;zeros=0}
              else if(nonzero){
                if(!zeros)zeroRuns++;
                zeros+=dt;zeroTotal+=dt;
                if(zeros>longest){longest=zeros;zeroAt=elapsed-zeros}
              }
            }finally{f.close()}
          }
        })();
        probes.push(async()=>{await reader.cancel();await pump;
          return {count,samplesMs:elapsed,displacementMs:end-start-elapsed,maxTimestampGapMs:maxGap,maxReadDelayMs:arrival,nonzeroMs:nonzero,firstActive,maxZeroMs:longest,zeroAt,zeroTotal,zeroRuns,mutes}});
      }
      const bus=CaptureSound.bus;
      CaptureSound.bus=(ctx,tracks,single)=>{
        context=ctx;raw=tracks[0];probe(raw);
        const b=bus(ctx,tracks,single);direct=!!b.direct;probe(b.stream.getAudioTracks()[0]);return b;
      };
      try{
        if(mode==='audio'){
          ctl=await AEdit.record({mics:[id],warn:s=>warnings.push(s)});ctl.start();
        }else{
          const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;
          const g=canvas.getContext('2d');
          drawTimer=setInterval(()=>{g.fillStyle='#184868';g.fillRect(0,0,1280,720);g.fillStyle='white';frames++;
            for(let j=0;j<42;j++)g.fillRect((j*137+frames*5)%1200,50+j*15,60,10)},33);
          video=canvas.captureStream(30);
          document.querySelector('#mic').checked=true;document.querySelector('#clipOn').checked=false;
          micQA.choose(id);await micQA.beginRecording(video,video,null,null);
          if(!micQA.rec)throw Error('Video did not start');
        }
        if(!raw||raw.readyState!=='live'||raw.getSettings().deviceId!==id)throw Error('Requested mic is not live or fallback occurred');
        const {sampleRate,channelCount,echoCancellation,noiseSuppression,autoGainControl}=raw.getSettings();
        const start=performance.now(),clock=context.currentTime;
        const url=URL.createObjectURL(new Blob(['onmessage=e=>{const until=performance.now()+e.data;function work(){const t=performance.now();while(performance.now()-t<78){}if(performance.now()<until)setTimeout(work,15)}work()}'],{type:'text/javascript'}));
        for(let i=0;i<workers;i++){const w=new Worker(url);pool.push(w);w.postMessage(duration*1000-400)}
        await delay(duration*1000);
        const wall=performance.now()-start,rendered=(context.currentTime-clock)*1000;
        const metrics=probes.map(f=>f());
        let blobs;
        if(ctl){const tracks=await ctl.stop();blobs={webm:tracks[0].blob}}
        else{
          micQA.rec.stop();
          for(let i=0;!window.takeQA&&i<300;i++)await delay(50);
          blobs=window.takeQA.blobs;if(window.takeQA.warning)warnings.push(window.takeQA.warning);
        }
        const decoded={},internalZeroMs={};
        for(const [ext,b] of Object.entries(blobs)){
          const ac=new OfflineAudioContext(1,48000,48000);
          const pcm=await ac.decodeAudioData(await b.arrayBuffer());
          decoded[ext]=pcm.duration*1000;
          // Count only internal near-zero runs. Ignore the muted drain at Stop,
          // initial device warm-up and differences in codec priming.
          const channels=Array.from({length:pcm.numberOfChannels},(_,c)=>pcm.getChannelData(c));
          let previous=-1,max=0;
          for(let i=0;i<pcm.length;i++){
            if(channels.some(ch=>Math.abs(ch[i])>1e-7)){
              if(previous!==-1)max=Math.max(max,i-previous-1);
              previous=i;
            }
          }
          if(previous<0)throw Error('No signal in decoded recording');
          internalZeroMs[ext]=max*1000/pcm.sampleRate;
        }
        const [input,busStats]=await Promise.all(metrics);
        return {direct,mic:raw.label,sampleRate,channelCount,echoCancellation,noiseSuppression,autoGainControl,wall,rendered,frames,input,bus:busStats,decoded,internalZeroMs,warnings};
      }finally{
        for(const w of pool)w.terminate();clearInterval(drawTimer);ctl?.cancel();raw?.stop();video?.getTracks().forEach(t=>t.stop());
      }
    },{duration,workers,mode,device});
    let limit;
    const deadline=new Promise((_,reject)=>{
      limit=setTimeout(()=>reject(Error('Timed out waiting for the microphone test')),duration*1000+60000);
    });
    const result=await Promise.race([take,deadline]).finally(()=>clearTimeout(limit));
    console.log(JSON.stringify({version:identity.version,electron:identity.runtime,mode,workers,...result},(k,v)=>typeof v==='number'?+v.toFixed(3):v));
    assert.ok(result.direct,'Hardware mic was routed through an extra clock');
    assert.ok(result.input.count&&result.bus.count,'Missing microphone or bus frames');
    assert.ok(result.input.nonzeroMs>0&&result.bus.nonzeroMs>0,'No measurable microphone signal');
    assert.ok(Math.abs(result.input.samplesMs-result.bus.samplesMs)<=10.01,'Hardware delivery and recording diverged');
    assert.ok(Math.abs(result.input.displacementMs)<60,'Hardware sample clock skipped 60 ms or more');
    assert.equal(result.input.mutes,0,'Microphone muted during the test');
    if(result.input.maxZeroMs<20)assert.ok(result.bus.maxZeroMs<60,'Continuous input went silent on the recording bus');
    assert.ok(result.decoded.webm&&(mode==='audio'||result.decoded.mp4),'Missing encoded output');
    for(const ms of Object.values(result.decoded))assert.ok(Math.abs(ms-result.wall)<300,'Encoded audio length drifted by 300 ms or more');
  }finally{
    await app.evaluate(({app})=>{app.isQuitting=true}).catch(()=>{});
    await app.close();
  }
}
run().finally(async()=>{
  assert.equal(path.dirname(root),tmp);
  assert.ok(path.basename(root).startsWith('saveit-mic-trial-'));
  // Electron child processes can hold runtime DLLs briefly after app.close.
  // Always dispose of the private profile first and allow Windows to release
  // the remaining handles. Report any failure instead of hiding it.
  for(const dir of [path.join(root,'profile'),root]){
    await fs.promises.rm(dir,{recursive:true,force:true,maxRetries:12,retryDelay:300});
  }
}).catch(e=>{console.error(e.message);process.exitCode=1});
