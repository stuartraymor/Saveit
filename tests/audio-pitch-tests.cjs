// Real audio graph / MediaRecorder tests. Native mode uses a disposable profile
// and a separate runtime; never touches the installed app or personal devices.
const {chromium,_electron}=require('playwright'),fs=require('fs'),path=require('path'),assert=require('assert/strict');
const native=process.argv.includes('--native'),out=path.resolve(process.env.SAVEIT_PITCH_OUT||'../pitch-evidence');fs.mkdirSync(out,{recursive:true});
(async()=>{let app,browser,page;const results=[],errors=[];try{
 if(native){const exe=process.env.SAVEIT_ELECTRON_PATH;const temp=fs.realpathSync(require('os').tmpdir())+path.sep;if(!exe||!fs.realpathSync(exe).toLowerCase().startsWith(temp.toLowerCase()))throw Error('Use a disposable runtime under the system temp directory');app=await _electron.launch({executablePath:exe,env:{...process.env,SAVEIT_REVIEW_DATA:path.join(out,'native-profile-'+Date.now())}});page=await app.firstWindow()}
 else{browser=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--autoplay-policy=no-user-gesture-required']});page=await browser.newPage();await page.goto(process.env.SAVEIT_QA_URL||'http://127.0.0.1:8943')}
 page.on('pageerror',e=>errors.push(String(e)));await page.waitForFunction(()=>document.body.dataset.catalogCount);
 if(native){await page.addScriptTag({path:path.join(__dirname,'harness-helpers.js')});const identity=await app.evaluate(({app})=>({version:app.getVersion(),electron:process.versions.electron,profile:app.getPath('userData'),source:app.getAppPath()}));assert.equal(identity.electron,require('../app/package.json').electronVersion);assert.equal(identity.version,require('../app/package.json').version);assert.equal(path.dirname(path.resolve(identity.profile)),out);for(const f of ['aedit.js','audio-timeline.js','audio-editor.js'])assert.equal(fs.readFileSync(path.join(identity.source,f),'utf8'),fs.readFileSync(path.join(__dirname,'../app',f),'utf8'));results.push({name:'Native profile isolation and matching application source',pass:true,...identity})}
 const test=async(name,fn)=>{try{const detail=await fn();results.push({name,pass:true,detail});console.log('PASS',name,JSON.stringify(detail))}catch(e){results.push({name,pass:false,error:e.stack});console.error('FAIL',name,e.message)}};
 await test('Measurement rejects real speed/pitch errors and ignores codec-level noise',()=>page.evaluate(()=>{
  const analyze=(rate,noise=false)=>{const sr=48000,b=new AudioBuffer({length:sr*2,sampleRate:sr}),d=b.getChannelData(0);let seed=17;for(let i=0;i<d.length;i++){seed=(Math.imul(seed,1664525)+1013904223)|0;d[i]=noise&&i<sr*.01?(seed/2147483648)*1e-5:.5*Math.sin(2*Math.PI*440*rate*i/sr)}return QA.toneAnalysis(b,0,1)};
  const normal=analyze(1,true),wrong=[analyze(48000/44100),analyze(.5),analyze(2)];if(Math.abs(normal.hz-440)>1||normal.stable<.95||wrong.some(r=>Math.abs(r.hz-440)<15))throw Error(JSON.stringify({normal,wrong}));return{normal,wrong}
 }));
 for(const sr of [44100,48000])await test('Mixed-rate PCM import/export preserves pitch and duration at '+sr+' Hz',()=>page.evaluate(async sr=>{
  const make=(rate,f)=>{const b=new AudioBuffer({numberOfChannels:1,length:rate*2,sampleRate:rate}),d=b.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=.4*Math.sin(2*Math.PI*f*i/rate);return AEdit.wav(b)};
  const it={tracks:[{blob:make(sr,440),mute:false,solo:false},{blob:make(sr===44100?48000:44100,660),mute:true,solo:false}]},r=[];
  for(let i=0;i<2;i++){it.tracks.forEach((t,j)=>t.mute=i!==j);const b=await AEdit.decode(await AEdit.renderWav(it)),m=QA.toneAnalysis(b,.1,1.9);if(Math.abs(m.hz-[440,660][i])>1||Math.abs(b.duration-2)>.001)throw Error(JSON.stringify({i,m,duration:b.duration}));r.push({pitch:m.hz,duration:b.duration,sampleRate:b.sampleRate})}return r
 },sr));
 await test('Two recorded microphones preserve source pitch, mute/solo, and elapsed duration',()=>page.evaluate(async()=>{
  const md=navigator.mediaDevices,original=md.getUserMedia;md.getUserMedia=async c=>{const rate=c.audio?.deviceId?.exact==='pitchB'?48000:44100,ctx=new AudioContext({sampleRate:rate});await ctx.resume();const o=ctx.createOscillator(),g=ctx.createGain(),dest=ctx.createMediaStreamDestination();o.frequency.value=rate===48000?660:440;g.gain.value=.25;o.connect(g);g.connect(dest);o.start();const s=dest.stream,stop=s.getTracks()[0].stop.bind(s.getTracks()[0]);s.getTracks()[0].stop=()=>{if(s.getTracks()[0].readyState!=='ended'){stop();ctx.close().catch(()=>{})}};return s};
  let ctl;try{ctl=await AEdit.record({mics:['pitchA','pitchB'],sys:false});await QA.sleep(400);ctl.start();await QA.sleep(3300);const elapsed=ctl.elapsed(),tracks=await ctl.stop(),it={tracks};window.__pitchItem=it;const bufs=await AEdit.buffers(it),r=[];
   for(let i=0;i<2;i++){tracks.forEach((t,j)=>{t.mute=i===0&&j===1;t.solo=i===1&&j===1});const b=await AEdit.decode(await AEdit.renderWav(it)),input=QA.toneAnalysis(bufs[i],.1,2.9),saved=QA.toneAnalysis(b,.1,2.9);if(Math.abs(input.hz-[440,660][i])>1||Math.abs(saved.hz-[440,660][i])>1||saved.stable<.99||Math.abs(b.duration-elapsed)>.15)throw Error(JSON.stringify({i,input,saved,duration:b.duration,elapsed}));r.push({input,saved,duration:b.duration,elapsed})}tracks.forEach((t,i)=>{t.mute=i===1;t.solo=false});return r
  }finally{md.getUserMedia=original;ctl?.cancel()}
 }));
 await test('Editor playback loopback has correct pitch and runs at real-time speed',async()=>{
  // Feed the recorded fixture into the actual editor in both modes.
  const bytes=await page.evaluate(async()=>Array.from(new Uint8Array(await (await AEdit.renderWav(window.__pitchItem)).arrayBuffer()))),fixture=path.join(out,'Recorded pitch fixture.wav');fs.writeFileSync(fixture,Buffer.from(bytes));await page.locator('#file').setInputFiles(fixture);await page.waitForFunction(()=>document.querySelectorAll('.alane').length===1);await page.waitForTimeout(200);
  // Stop the tap on the renderer's Pause -> Play transition. A busy Playwright
  // driver can take hundreds of milliseconds to observe that transition over IPC.
  await page.evaluate(()=>{
    const play=document.querySelector('.aedit [data-a="play"],.abtns [data-a="play"],button[data-a="play"]');
    let playing=false;
    const observer=window.__pitchObserver=new MutationObserver(()=>{
      if(play.textContent.includes('Pause'))playing=true;
      const t=window.__pitchTap;
      if(playing&&play.textContent.includes('Play')&&t&&t.rec.state==='recording'){
        t.ended=performance.now();t.contextSeconds=t.ctx.currentTime-t.contextStart;t.rec.stop();observer.disconnect();
      }
    });
    observer.observe(play,{childList:true,subtree:true,characterData:true});
    const connect=AudioNode.prototype.connect;window.__pitchConnect=connect;AudioNode.prototype.connect=function(dest,...args){if(dest instanceof AudioDestinationNode&&this.context instanceof AudioContext){const tap=this.context.createMediaStreamDestination(),chunks=[],rec=new MediaRecorder(tap.stream);connect.call(this,tap);window.__pitchTap={ctx:this.context,chunks,rec,contextStart:this.context.currentTime,started:performance.now(),done:new Promise(r=>rec.onstop=r)};rec.ondataavailable=e=>chunks.push(e.data);rec.start();window.__pitchTap.recorderStartupMs=performance.now()-window.__pitchTap.started}return connect.call(this,dest,...args)}});
  const start=Date.now();try{await page.locator('.aedit [data-a="play"],.abtns [data-a="play"],button[data-a="play"]').first().click();await page.waitForFunction(()=>window.__pitchTap);await page.waitForFunction(()=>window.__pitchTap.ended&&document.querySelector('[data-a="play"]')?.textContent.includes('Play'),{},{timeout:7000});const triggerWall=(Date.now()-start)/1000;
   const r=await page.evaluate(async()=>{const t=window.__pitchTap,wallSeconds=(t.ended-t.started)/1000;await t.done;const b=await AEdit.decode(new Blob(t.chunks,{type:t.rec.mimeType})),m=QA.toneAnalysis(b,.2,Math.min(2.7,b.duration-.1));return{...m,wallSeconds,contextSeconds:t.contextSeconds,recorderStartupMs:t.recorderStartupMs,duration:b.duration,expectedDuration:(await AEdit.mix(window.__pitchItem)).duration}});assert.ok(Math.abs(r.hz-440)<1,JSON.stringify(r));assert.ok(r.stable>.99,JSON.stringify(r));assert.ok(Math.abs(r.wallSeconds-r.expectedDuration)<.15,'audio graph wall clock '+JSON.stringify(r));assert.ok(Math.abs(r.duration-r.expectedDuration)<.1,JSON.stringify(r));return{...r,triggerWallSeconds:triggerWall}
  }finally{await page.evaluate(()=>{window.__pitchObserver.disconnect();AudioNode.prototype.connect=window.__pitchConnect;window.__pitchTap?.rec.state==='recording'&&window.__pitchTap.rec.stop()})}
 });
 if(!native)await test('Complete existing browser regression suite',async()=>{const r=await page.evaluate(()=>QA.runAll());assert.equal(r.failed,0,JSON.stringify(r.failures));return r});
 results.push({name:'No renderer errors',pass:errors.length===0,errors});
 }finally{fs.writeFileSync(path.join(out,native?'native-audio-pitch.json':'audio-pitch.json'),JSON.stringify({passed:results.filter(r=>r.pass).length,failed:results.filter(r=>!r.pass).length,results},null,2));if(app){await app.evaluate(({app})=>{app.isQuitting=true});await app.close()}if(browser)await browser.close()}process.exitCode=results.some(r=>!r.pass)?1:0;
})().catch(e=>{console.error(e);process.exitCode=1});
