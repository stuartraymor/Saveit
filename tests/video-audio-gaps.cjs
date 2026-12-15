// Regression for premature audio loss in a recording's raw AAC copy. All profiles are disposable.
const {chromium}=require('playwright'),assert=require('assert/strict'),fs=require('fs'),path=require('path');
(async()=>{const browser=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--autoplay-policy=no-user-gesture-required']});const out=path.resolve(process.argv[3]||'../gap-evidence');fs.mkdirSync(out,{recursive:true});const results=[];
try{const p=await browser.newPage();await p.goto(process.argv[2]||'http://127.0.0.1:8944');await p.waitForFunction(()=>window.QA&&window.__T);await p.evaluate(data=>{window.gapFixtures={};for(const [key,bytes]of Object.entries(data))gapFixtures[key]=new Blob([new Uint8Array(bytes)],{type:key==='webm'?'video/webm':'video/mp4'});
 window.gapStats=async(blob)=>{const ac=new OfflineAudioContext(1,48000,48000),buf=await ac.decodeAudioData(await blob.arrayBuffer()),d=buf.getChannelData(0),sr=buf.sampleRate;let run=0,max=0,firstSilent=null;for(let t=.1;t<buf.duration-.12;t+=.01){let peak=0;for(let i=Math.floor(t*sr);i<Math.min(d.length,Math.floor((t+.01)*sr));i++)peak=Math.max(peak,Math.abs(d[i]));if(peak<.01){run+=.01;if(firstSilent===null)firstSilent=t;max=Math.max(max,run)}else run=0}return{duration:buf.duration,gap:max,firstSilent}};
 window.openGap=async paired=>{document.querySelectorAll('.modal').forEach(m=>m.remove());const blob=paired?gapFixtures.webm:gapFixtures.mp4,it=__T.addVideo(blob,'Audio gap regression');if(paired){it.mp4=gapFixtures.short;it.webm=gapFixtures.webm}__T.openItem(it);await QA.until(()=>__T.vid?._ctl?._dbg?.ready);window.gapItem=it;return it};
},{mp4:[...fs.readFileSync(path.join(__dirname,'fixtures/continuous-audio-source.mp4'))],short:[...fs.readFileSync(path.join(__dirname,'fixtures/short-audio-source.mp4'))],webm:[...fs.readFileSync(path.join(__dirname,'fixtures/continuous-audio-source.webm'))]});
const run=async(name,fn)=>{try{const r=await fn();results.push({name,pass:true,detail:r});console.log('PASS',name,JSON.stringify(r))}catch(e){results.push({name,pass:false,error:e.stack});console.log('FAIL',name,e.message)}};
await run('WebM time gaps remain in place through Library MP4 export and a late trim',async()=>{
 const r=await p.evaluate(async()=>{
  // Encode 2.5 s of tone and insert a 500 ms timestamp gap at 1 s.
  const chunks=[],enc=new AudioEncoder({output:c=>{
   const data=new Uint8Array(c.byteLength);c.copyTo(data);
   const n=chunks.length;
   chunks.push({ts:n*20000+(n>=50?500000:0),data});
  },error:e=>{throw e}});
  enc.configure({codec:'opus',numberOfChannels:1,sampleRate:48000,bitrate:64000});
  for(let i=0;i<125;i++){
   const pcm=Float32Array.from({length:960},(_,j)=>.4*Math.sin((i*960+j)*2*Math.PI*440/48000));
   const a=new AudioData({format:'f32',sampleRate:48000,numberOfFrames:960,numberOfChannels:1,timestamp:i*20000,data:pcm});
   enc.encode(a);a.close();
  }
  await enc.flush();enc.close();
  const track=await VExport.demux(gapFixtures.webm);
  const webm=VExport.webm({durationMs:3000,video:{codecId:'V_VP9',w:640,h:360,chunks:track.samples.map(s=>({ts:s.pts,key:s.key,data:s.data}))},audio:{channels:1,rate:48000,chunks}});
  const it=__T.addVideo(webm,'Interruption in a lesson');it.webm=webm;it.mp4=gapFixtures.short;
  __T.openItem(it);await QA.until(()=>__T.vid?._ctl?._dbg.ready);
  const exported=await __T.blobFor(it,'mp4'),full=await gapStats(exported);
  const ctl=__T.vid._ctl,clip=ctl.getProject().clips[0];clip.a=2.6;clip.b=3;ctl._dbg.eng.sync();
  const late=await ctl._dbg.eng.mixAudio(.4,48000);
  return {full,latePeak:Math.max(...late.getChannelData(0))};
 });
 assert.ok(Math.abs(r.full.duration-3)<.06,JSON.stringify(r));
 assert.ok(Math.abs(r.full.firstSilent-1)<.04&&Math.abs(r.full.gap-.5)<.05,JSON.stringify(r));
 assert.ok(r.latePeak>.1,JSON.stringify(r));
 return r;
});
await run('Offline mixing preserves active echo and reverb and bypasses silent effects',async()=>{
 const r=await p.evaluate(async()=>{
  await openGap(false);
  const ctl=__T.vid._ctl,project=ctl.getProject(),eng=ctl._dbg.eng;
  project.clips[0].b=.7;eng.sync();
  const measure=async(rev,echo)=>{
   Object.assign(project.master,{rev,echo,echoT:.3});
   const buf=await eng.mixAudio(1.5,48000),data=buf.getChannelData(0);
   let max=0;for(let i=38400;i<45600;i++)max=Math.max(max,Math.abs(data[i]));
   return max;
  };
  return {dry:await measure(0,0),echo:await measure(0,50),reverb:await measure(50,0)};
 });
 assert.ok(r.dry<.001&&r.echo>.01&&r.reverb>.001,JSON.stringify(r));return r;
});
await run('Evidence: original AAC recording is already shorter than its picture',async()=>{const r=await p.evaluate(async()=>({source:await gapStats(gapFixtures.short),video:await QA.duration(gapFixtures.short)}));assert.ok(r.video-r.source.duration>.25);return r});
for(const fmt of ['mp4','webm'])await run('Complete MP4 exports to '+fmt+' without added silence at a cut',async()=>{const r=await p.evaluate(async fmt=>{await openGap(false);const d=__T.vid._ctl._dbg;await d.eng.seek(1);d.act.setin();await d.eng.seek(2);d.act.setout();d.act.cut();return gapStats((await __T.vid._ctl.renderBlob(fmt))[fmt])},fmt);assert.ok(r.gap<.03);assert.ok(Math.abs(r.duration-2)<.08);return r});
await run('Unedited MP4 Save uses full WebM audio rather than the short raw AAC copy',async()=>{await p.evaluate(async()=>{await openGap(true);window.gapSavedN=__saved.length;await __T.save('mp4')});await p.waitForFunction(()=>__saved.length>gapSavedN,null,{timeout:60000});const r=await p.evaluate(()=>gapStats(new Blob([__saved.at(-1).data],{type:'video/mp4'})));assert.ok(r.gap<.03);assert.ok(Math.abs(r.duration-3)<.08);return r});
await run('Library copy/export uses complete master recording with no edits',async()=>{const r=await p.evaluate(async()=>{await openGap(true);gapItem.edit=null;const blob=await VEdit.copyClip(gapItem,{});return{audio:await gapStats(blob),originalHasEdit:!!gapItem.edit}});assert.ok(r.audio.gap<.03);assert.ok(Math.abs(r.audio.duration-3)<.08);assert.equal(r.originalHasEdit,false);return r});
await run('Bulk library MP4 export uses the full master recording',async()=>{const r=await p.evaluate(async()=>{await openGap(true);gapItem.edit=null;return gapStats(await __T.blobFor(gapItem,'mp4'))});assert.ok(r.gap<.03);assert.ok(Math.abs(r.duration-3)<.08);return r});
await run('Imported short-audio file keeps its available audio and does not invent missing sound',async()=>{const r=await p.evaluate(async()=>{const it=__T.addVideo(gapFixtures.short,'Existing truncated recording');__T.openItem(it);await QA.until(()=>__T.vid?._ctl?._dbg?.ready);return{source:await gapStats(gapFixtures.short),output:await gapStats((await __T.vid._ctl.renderBlob('mp4')).mp4)}});assert.ok(Math.abs(r.output.firstSilent-r.source.duration)<.06);return r});
}finally{fs.writeFileSync(path.join(out,'audio-gaps-results.json'),JSON.stringify(results,null,2));await browser.close()}if(results.some(r=>!r.pass))process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
