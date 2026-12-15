// Run on the disposable browser harness. Only getUserMedia is replaced.
// node tests/audio-interruption-tests.cjs <harness URL> <evidence directory>
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const [url='http://127.0.0.1:8944',out='audio-interruption-evidence']=process.argv.slice(2);
fs.mkdirSync(out,{recursive:true});

// The two microphones deliberately do not share an AudioContext, sample rate or pitch.
// All measurements below are taken from the decoded MediaRecorder output and saved mix.
async function take(scenario){
 const md=navigator.mediaDevices,original=md.getUserMedia,sources=[],warnings=[],levels=[],readers=[];
 const mics=['interruption-a','interruption-b'];
 md.getUserMedia=async constraints=>{
  const index=mics.indexOf(constraints.audio?.deviceId?.exact);
  if(index<0)throw Error('Unexpected input request');
  // Generated inputs need independent clocks even when the physical output
  // device stalls. Keep the separate delivery measurements below.
  const ctx=new AudioContext({sampleRate:[44100,48000][index],sinkId:{type:'none'},latencyHint:.06});
  const osc=ctx.createOscillator(),gain=ctx.createGain(),dest=ctx.createMediaStreamDestination();
  osc.frequency.value=[440,660][index];gain.gain.value=.25;
  osc.connect(gain);gain.connect(dest);osc.start();
  sources[index]={ctx,gain,track:dest.stream.getAudioTracks()[0]};
  await ctx.resume();return dest.stream
 };
 let ctl;
 // Record independent delivery statistics. A loaded host can interrupt either
 // source in addition to the test gap, even when its decoded pitch is correct.
 function observe(track){
  if(typeof MediaStreamTrackProcessor==='undefined')return null;
  const reader=new MediaStreamTrackProcessor({track,maxBufferSize:300}).readable.getReader();
  readers.push(reader);
  const stats={frames:0,seconds:0,largestGap:0,gapAt:null,drift:0,maxDrift:0};
  (async()=>{
   let end,segment=0;
   for(;;){
    const {done,value}=await reader.read();if(done)return;
    const t=value.timestamp/1e6,d=value.numberOfFrames/value.sampleRate;value.close();
    if(ctl.paused){end=undefined;segment=0;continue}
    const gap=end==null?0:t-end;
    stats.frames++;stats.seconds+=d;stats.drift+=gap;segment+=gap;
    stats.maxDrift=Math.max(stats.maxDrift,segment);
    if(gap>stats.largestGap){stats.largestGap=gap;stats.gapAt=ctl.elapsed()}
    end=t+d
   }
  })().catch(e=>{stats.error=String(e)});
  return stats
 }
 try{
  ctl=await AEdit.record({mics,sys:false,warn:message=>warnings.push(message),onLevel:v=>levels.push(v)});
  await QA.until(()=>sources.every(s=>s.ctx.currentTime>.2));
  const origin=sources.map(s=>s.ctx.currentTime);
  const clocks=()=>sources.map((s,i)=>s.ctx.currentTime-origin[i]);
  ctl.start();
  const until=async t=>{
   const limit=performance.now()+6000;
   while(ctl.elapsed()<t){
    if(performance.now()>limit)throw Error('Recorder clock stalled');
    await QA.sleep(Math.max(1,(t-ctl.elapsed())*1000))
   }
  };
  const ended=()=>sources.every(s=>s.track.readyState==='ended');
  if(scenario==='cancel'){
   await until(.25);ctl.pause();ctl.cancel();ctl.cancel();
   const n=levels.length,discarded=(await ctl.stop())===null;
   await QA.sleep(220);
   return {discarded,ended:ended(),lateLevels:levels.length-n,warnings}
  }
  const timing={delivery:sources.map(s=>observe(s.track))};
  if(scenario==='pause'){
   await until(.4);ctl.pause();
   const t=ctl.elapsed(),n=levels.length,start=performance.now();
   // Even a device that stops delivering samples entirely during a user pause
   // must not create a dropout warning or a gap in the active recording.
   await sources[0].ctx.suspend();await QA.sleep(430);await sources[0].ctx.resume();
   await QA.sleep(200);
   timing.pausedSeconds=(performance.now()-start)/1000;
   timing.clockAdvance=ctl.elapsed()-t;
   timing.metersPaused=levels.length>n&&levels.slice(n).every(row=>row.every(v=>v===0));
   ctl.resume()
  }
  await until(1);
  const index=scenario==='lost'?1:0,input=sources[index];
  timing.start=ctl.elapsed();timing.sourceStart=clocks();
  if(scenario==='lost'){
   // stop() ends the real input but does not emit the device-unplug event itself.
   input.track.stop();input.track.dispatchEvent(new Event('ended'));
   timing.liveWarnings=warnings.slice()
  }else{
   if(scenario==='gap')await input.ctx.suspend();
   else input.gain.gain.value=0; // Quiet audio is still delivering frames.
   await until(timing.start+.55);
   timing.resume=ctl.elapsed();timing.sourceResume=clocks();
   if(scenario==='gap')await input.ctx.resume();
   else input.gain.gain.value=.25
  }
  await until((timing.resume??timing.start)+.95);
  timing.elapsed=ctl.elapsed();timing.sourceEnd=clocks();
  for(const reader of readers)reader.cancel().catch(()=>{});
  const tracks=await ctl.stop(),released=ended(),item={tracks},buffers=await AEdit.buffers(item);
  AudioProject.ensure(item,buffers);
  const measure=buffer=>{
   const sample=(a,b)=>{
    const {rms,hz,stable}=QA.toneAnalysis(buffer,a,b);
    return {rms,hz,stable}
   };
   // Locate the silent interval from the signal itself, independently of the requested times.
   const quiet=[];
   for(let t=.15;t+.02<buffer.duration-.1;t+=.02){
    if(sample(t,t+.02).rms<.015)quiet.push(t)
   }
   return {
    duration:buffer.duration,quietFrames:quiet.length,
    firstQuiet:quiet[0]??null,lastQuiet:quiet.length?quiet.at(-1)+.02:null,
    before:sample(.18,timing.start-.2),during:sample(timing.start+.18,(timing.resume??timing.elapsed)-.18),
    after:sample((timing.resume??timing.start)+.23,timing.elapsed-.18)
   }
  };
  const recorded=buffers.map(measure),isolated=[];
  for(let i=0;i<2;i++){
   // Exercise both ways of hearing a single source through the real WAV renderer.
   tracks.forEach((track,j)=>{track.mute=i===0&&j===1;track.solo=i===1&&j===1});
   isolated.push(measure(await AEdit.decode(await AEdit.renderWav(item))))
  }
  return {timing,names:tracks.map(t=>t.name),released,warnings,recorded,isolated}
 }finally{
  md.getUserMedia=original;ctl?.cancel();
  await Promise.all(readers.map(reader=>reader.cancel().catch(()=>{})));
  await Promise.all(sources.map(async s=>{s.track.stop();await s.ctx.close()}))
 }
}
function check(scenario,result){
 if(scenario==='cancel'){
  assert.deepEqual(result,{discarded:true,ended:true,lateLevels:0,warnings:[]});return
 }
 const {timing:t,names,released,warnings,recorded,isolated}=result;
 assert.deepEqual(names,['Mic 1','Mic 2']);assert.ok(released,'Microphone still open after stop');
 if(scenario==='pause'){
  assert.equal(t.clockAdvance,0);assert.ok(t.pausedSeconds>.5&&t.metersPaused);
  assert.deepEqual(warnings,[],'User pause or quiet audio misreported as input loss')
 }else{
  const mic=scenario==='gap'?'Mic 1':'Mic 2';
  if(scenario==='lost')assert.ok(t.liveWarnings.some(v=>v.includes(mic)&&v.includes('stopped sending sound')));
  assert.ok(warnings.some(v=>v.includes(mic)&&v.includes('interrupted near 0:01')),JSON.stringify(warnings));
  assert.ok(warnings.every(v=>!v.includes(mic==='Mic 1'?'Mic 2':'Mic 1')),'Warning named the unaffected input')
 }
 for(const [name,pair] of Object.entries({recorded,isolated})){
  assert.equal(pair.length,2);
  assert.ok(Math.abs(pair[0].duration-pair[1].duration)<.075,name+' tracks drifted apart');
  for(const [i,signal] of pair.entries()){
   const label=name+' microphone '+(i+1),affected=i===(scenario==='lost'?1:0);
   const tone=segment=>{
    const m=signal[segment];
    assert.ok(m.rms>.1&&Math.abs(m.hz-[440,660][i])<1.5&&m.stable>.97,label+' '+segment+' '+JSON.stringify(m))
   };
   assert.ok(Math.abs(signal.duration-t.elapsed)<.15,label+' duration '+signal.duration+' vs '+t.elapsed);
   tone('before');
   if(!affected){
    tone('during');tone('after');assert.equal(signal.quietFrames,0,label+' lost steady audio');continue
   }
   assert.ok(signal.during.rms<.015,label+' should be silent during interruption');
   assert.ok(signal.firstQuiet!=null&&Math.abs(signal.firstQuiet-t.start)<.13,label+' gap starts at '+signal.firstQuiet);
   if(scenario==='lost')assert.ok(signal.after.rms<.015,label+' did not remain silent after unplug');
   else{
    tone('after');
    assert.ok(Math.abs(signal.lastQuiet-t.resume)<.13,label+' gap ends at '+signal.lastQuiet)
   }
  }
 }
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--autoplay-policy=no-user-gesture-required']});
 const results=[],errors=[];
 try{
  const page=await browser.newPage();
  page.on('pageerror',e=>errors.push(e.stack));
  await page.goto(url);await page.waitForFunction(()=>window.__T&&window.QA&&document.body.dataset.catalogCount);
  for(const scenario of ['gap','pause','lost','cancel']){
   let detail;
   try{
    detail=await page.evaluate(take,scenario);check(scenario,detail);
    results.push({scenario,pass:true,detail});console.log('PASS',scenario,detail.warnings)
   }catch(e){results.push({scenario,pass:false,error:e.stack,detail});console.error('FAIL',scenario,e.message)}
  }
  results.push({scenario:'No renderer exceptions',pass:errors.length===0,errors})
 }finally{
  await browser.close();
  const passed=results.filter(r=>r.pass).length,failed=results.length-passed;
  fs.writeFileSync(path.join(out,'audio-interruption-results.json'),JSON.stringify({passed,failed,results},null,2));
  console.log({passed,failed,errors});if(failed)process.exitCode=1
 }
})().catch(e=>{console.error(e);process.exitCode=1});
