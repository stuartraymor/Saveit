// Voice tools: measured PCM, live UI, persistence and layout. Disposable harness only.
const {chromium}=require('playwright'),assert=require('assert/strict'),fs=require('fs'),path=require('path');
(async()=>{
const out=path.resolve(process.argv[3]||'../audio114-evidence');fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--autoplay-policy=no-user-gesture-required']});const page=await browser.newPage({viewport:{width:1440,height:1000}}),results=[],errors=[];page.on('pageerror',e=>errors.push(e.stack));page.setDefaultTimeout(12000);
try{
await page.goto(process.argv[2]||'http://127.0.0.1:18947');await page.waitForFunction(()=>window.__T?.addAudio&&document.body.dataset.catalogCount);
const ev=(fn,arg)=>page.evaluate(fn,arg),near=(a,b,t)=>assert.ok(Math.abs(a-b)<t,a+' vs '+b),test=async(name,fn)=>{try{const detail=await fn();results.push({name,pass:true,detail});console.log('PASS',name)}catch(e){results.push({name,pass:false,error:e.stack});console.log('FAIL',name,e.message);await page.screenshot({path:path.join(out,'failure-'+results.length+'.png')})}};
await ev(()=>{
window.fixture114=async(freq=440,amplitude=.2,seconds=1,channels=1)=>{const b=new AudioBuffer({numberOfChannels:channels,length:48000*seconds,sampleRate:48000});for(let ch=0;ch<channels;ch++){const d=b.getChannelData(ch);for(let i=0;i<d.length;i++)d[i]=amplitude*Math.sin(i*2*Math.PI*freq/48000)*(ch?-1:1)}return AEdit.wav(b,true)};
window.rms114=(b,a=.2,z=.8,ch=0)=>{const d=b.getChannelData(ch),start=Math.round(a*b.sampleRate),end=Math.round(z*b.sampleRate);let sum=0;for(let i=start;i<end;i++)sum+=d[i]**2;return Math.sqrt(sum/(end-start))};
window.itemFor114=async(freq=440,amplitude=.2)=>{const it={tracks:[{name:'Voice',blob:await fixture114(freq,amplitude),vol:1}]};AudioProject.ensure(it,await AEdit.buffers(it));return it};
});
const fresh=async(stereo=false,seconds=3)=>ev(async ([stereo,seconds])=>{document.querySelectorAll('.modal').forEach(e=>e.remove());window.it114=__T.addAudio([{name:'Narration',blob:await fixture114(440,.2,seconds,stereo?2:1),vol:1,mute:false,solo:false}],'Voice session');await QA.until(()=>__T.S.cur===it114&&__T.audio?.getProject?.());await __T.audio.ready},[stereo,seconds]);
await test('New effects validate settings and reject invalid saved parameters',async()=>{const r=await ev(async()=>{const it=await itemFor114(),p=it.audioProject,bufs=await AEdit.buffers(it);p.effects.push({...AudioProject.effect('compressor',0,1),ratio:0});let rejected=false;try{AudioProject.validate(p,bufs,it.tracks)}catch(_){rejected=true}return{rejected,types:Object.keys(AudioFX.defs)}});assert.ok(r.rejected);assert.ok(['highpass','eq','compressor','limiter','gain'].every(x=>r.types.includes(x)))});
await test('Rumble filter attenuates low tones and retains speech-band tones',async()=>{const r=await ev(async()=>{const result=[];for(const freq of [40,2000]){const it=await itemFor114(freq),before=await AEdit.mix(it);it.audioProject.effects.push({...AudioProject.effect('highpass',0,1),cutoffHz:100});result.push(rms114(await AEdit.mix(it))/rms114(before))}return result});assert.ok(r[0]<.2&&r[1]>.99,JSON.stringify(r));return r});
await test('EQ response controls match measured center-frequency gain',async()=>{const r=await ev(async()=>{const it=await itemFor114(2500,.1),before=await AEdit.mix(it);it.audioProject.effects.push({...AudioProject.effect('eq',0,1),midHz:2500,midDb:6});return rms114(await AEdit.mix(it))/rms114(before)});near(r,10**(6/20),.02);return r});
await test('Compressor lowers loud passages; makeup adds the requested gain',async()=>{const r=await ev(async()=>{const it=await itemFor114(1000,.8),before=rms114(await AEdit.mix(it)),f={...AudioProject.effect('compressor',0,1),thresholdDb:-24,ratio:4,kneeDb:0,attackMs:5,releaseMs:100,makeupDb:0};it.audioProject.effects.push(f);const compressed=rms114(await AEdit.mix(it));f.makeupDb=6;const gained=rms114(await AEdit.mix(it));return{before,compressed,gained}});assert.ok(r.compressed<r.before*.5,JSON.stringify(r));near(r.gained/r.compressed,10**(6/20),.01);return r});
await test('Neutral compressor has no added delay and preserves PCM',async()=>{const r=await ev(async()=>{const it=await itemFor114(),a=await AEdit.mix(it);it.audioProject.effects.push({...AudioProject.effect('compressor',0,1),ratio:1,makeupDb:0});const b=await AEdit.mix(it);let diff=0;for(let i=0;i<a.length;i++)diff=Math.max(diff,Math.abs(a.getChannelData(0)[i]-b.getChannelData(0)[i]));return{diff,a:a.duration,b:b.duration}});assert.ok(r.diff<1e-7);assert.equal(r.a,r.b);return r});
await test('Peak limiter contains overs and preserves stereo linking',async()=>{const r=await ev(async()=>{const b=new AudioBuffer({numberOfChannels:2,length:48000,sampleRate:48000});for(let i=0;i<b.length;i++){const v=2*Math.sin(i*2*Math.PI*440/48000);b.getChannelData(0)[i]=v;b.getChannelData(1)[i]=v*.25}const it={tracks:[{blob:AEdit.wav(b,true),vol:1}]};AudioProject.ensure(it,await AEdit.buffers(it));it.audioProject.effects.push({...AudioProject.effect('limiter',0,1),ceilingDb:-6});const mixed=await AEdit.mix(it);let peak=0,linkDiff=0;for(let i=0;i<mixed.length;i++){peak=Math.max(peak,Math.abs(mixed.getChannelData(0)[i]),Math.abs(mixed.getChannelData(1)[i]));linkDiff=Math.max(linkDiff,Math.abs(mixed.getChannelData(1)[i]-mixed.getChannelData(0)[i]*.25))}return{peak,linkDiff}});assert.ok(r.peak<=10**(-6/20)+1e-6,JSON.stringify(r));assert.ok(r.peak>.49);assert.ok(r.linkDiff<1e-6);return r});
await test('Timed processing leaves PCM outside the selected range untouched',async()=>{const r=await ev(async()=>{const it=await itemFor114(440,.8),a=await AEdit.mix(it);it.audioProject.effects.push({...AudioProject.effect('limiter',.25,.75),ceilingDb:-6});const b=await AEdit.mix(it);let outside=0;for(let i=0;i<a.length;i++)if(i<12000||i>=36000)outside=Math.max(outside,Math.abs(a.getChannelData(0)[i]-b.getChannelData(0)[i]));return{outside,inside:rms114(b,.3,.7),before:rms114(a,.3,.7)}});assert.ok(r.outside<1e-7);assert.ok(r.inside<r.before);return r});
await test('dB gain and bypassed rack have measured, reversible behavior',async()=>{const r=await ev(async()=>{const it=await itemFor114(),before=rms114(await AEdit.mix(it));it.audioProject.effects.push({...AudioProject.effect('gain',0,1),gainDb:-6});const gained=rms114(await AEdit.mix(it));it.audioProject.effectsBypassed114=true;const bypass=rms114(await AEdit.mix(it));return{before,gained,bypass}});near(r.gained/r.before,10**(-6/20),.001);near(r.bypass,r.before,1e-7)});
await test('Bypassed rack does not add silent echo tails',async()=>{const r=await ev(async()=>{const it=await itemFor114();it.audioProject.tails=true;it.audioProject.effects.push(AudioProject.effect('echo',0,1));const enabled=(await AEdit.mix(it)).duration;it.audioProject.effectsBypassed114=true;return{enabled,bypassed:(await AEdit.mix(it)).duration}});assert.ok(r.enabled>1);near(r.bypassed,1,.0001)});
await test('Preset replaces the prior preset, keeps manual effects, and undoes',async()=>{await fresh();await page.locator('[data-a="master"]').click();await page.locator('[data-fx="type"]').selectOption('echo');await page.locator('[data-fx="add"]').click();await page.locator('[data-applypreset114]').click();assert.equal(await ev(()=>it114.audioProject.effects.length),4);await page.locator('[data-preset114]').selectOption('warm');await page.locator('[data-applypreset114]').click();assert.equal(await ev(()=>it114.audioProject.effects.length),4);assert.equal(await ev(()=>it114.audioProject.effects[0].type),'echo');assert.equal(await ev(()=>it114.audioProject.effects.at(-1).voicePreset114),'warm');await ev(()=>__T.audio.undo());assert.equal(await ev(()=>it114.audioProject.effects.at(-1).voicePreset114),'narration')});
await test('FX slider updates during playback and records one undo step',async()=>{
 // Under concurrent load Playwright can take longer than a 3 s clip to fill and commit the control.
 await fresh(false,12);
 await page.locator('[data-addfx114="eq"]').click();
 await page.locator('[data-a="play"]').click();
 let edited;
 try{
  await page.waitForFunction(()=>__T.audio.playing&&__T.audio.time>0);
  await page.locator('[data-fxnumber="midDb"]').fill('5');
  await page.locator('[data-fxnumber="midDb"]').press('Tab');
  edited=await ev(()=>({midDb:it114.audioProject.effects[0].midDb,playing:__T.audio.playing,time:__T.audio.time}));
  assert.equal(edited.midDb,5);
  assert.equal(edited.playing,true);
 }finally{await ev(()=>__T.audio.pause())}
 await ev(()=>__T.audio.undo());
 assert.equal(await ev(()=>it114.audioProject.effects[0].midDb),0);
 assert.equal(await page.locator('svg[aria-label="Frequency response"]').count(),1);
 return edited;
});
await test('Invalid FX input cannot corrupt the project',async()=>{
 await fresh();
 await page.locator('[data-addfx114="eq"]').click();
 assert.equal(await ev(()=>it114.audioProject.effects[0].midDb),0);
 await page.locator('[data-fxnumber="midDb"]').fill('99');
 await page.locator('[data-fxnumber="midDb"]').press('Tab');
 assert.equal(await ev(()=>it114.audioProject.effects[0].midDb),0);
 assert.equal(await page.locator('[data-fxnumber="midDb"]').inputValue(),'0');
});
await test('Expanded effect window edits, synchronizes, closes and undoes',async()=>{await fresh();await page.locator('[data-addfx114="compressor"]').click();await page.locator('[data-i="expandfx114"]').click();await page.locator('.fx-dialog114 [data-fxnumber="thresholdDb"]').fill('-25');await page.locator('.fx-dialog114 [data-fxnumber="thresholdDb"]').press('Tab');assert.equal(await ev(()=>it114.audioProject.effects[0].thresholdDb),-25);assert.equal(await page.locator('.inspector-scroll114 [data-fxnumber="thresholdDb"]').inputValue(),'-25');await page.screenshot({path:path.join(out,'audio-studio-expanded.png')});await page.keyboard.press('Escape');assert.equal(await page.locator('.fx-dialog114').count(),0);await ev(()=>__T.audio.undo());assert.equal(await ev(()=>it114.audioProject.effects[0].thresholdDb),-18)});
await test('Peak normalize reaches target, saves editable gain and undoes',async()=>{await fresh();await page.locator('[data-r="peakTarget"]').selectOption('-3');await page.locator('[data-a="normalize"]').click();await page.waitForFunction(()=>it114.audioProject.effects.some(f=>f.type==='gain'));const r=await ev(async()=>({peak:await AudioFX.peak(await AEdit.mix(it114)),fx:it114.audioProject.effects.at(-1)}));near(20*Math.log10(r.peak),-3,.005);assert.equal(r.fx.type,'gain');await ev(()=>__T.audio.undo());near(await ev(async()=>AudioFX.peak(await AEdit.mix(it114))),.2,.0001);return r});
await test('Normalization refuses a bypassed master rack',async()=>{await page.locator('[data-i="bypassrack"]').click();await page.locator('[data-a="normalize"]').click();assert.match(await page.locator('[data-r="error"]').textContent(),/Enable the master/);assert.equal(await ev(()=>it114.audioProject.effects.length),0)});
await test('Normalization holds editing during measurement and unlocks afterward',async()=>{await fresh();const r=await ev(async()=>{const original=AudioEngine.mix;AudioEngine.mix=async(...args)=>{await new Promise(r=>setTimeout(r,100));return original(...args)};document.querySelector('[data-a="normalize"]').click();const locked=document.querySelector('.a94').inert;await QA.until(()=>document.querySelector('.a94').inert===false);AudioEngine.mix=original;return{locked,unlocked:!document.querySelector('.a94').inert,peak:await AudioFX.peak(await AEdit.mix(it114))}});assert.ok(r.locked&&r.unlocked);near(20*Math.log10(r.peak),-1,.005)});
await test('Track dB fader, reset and clip gain use correct amplitudes',async()=>{await fresh();await page.locator('[data-volume]').fill('-6');await page.locator('[data-volume]').dispatchEvent('input');await page.locator('[data-volume]').dispatchEvent('change');near(await ev(()=>it114.tracks[0].vol),10**(-6/20),.0001);await page.locator('[data-volume]').dblclick();assert.equal(await ev(()=>it114.tracks[0].vol),1);await page.locator('.aclip94').click();await page.locator('[data-field="gain"]').fill('-6');await page.locator('[data-field="gain"]').press('Tab');near(await ev(()=>it114.audioProject.clips[0].gain),10**(-6/20),.0001)});
await test('Separate stereo meters detect opposite-polarity audio and hold peaks',async()=>{
 await fresh(true);await page.locator('[data-a="play"]').click();
 // The audio context can start late under load. Sample both channels in the same rendered frame.
 const sample=await page.waitForFunction(()=>{
  const left=document.querySelector('[data-r="leftDb"]').textContent,right=document.querySelector('[data-r="rightDb"]').textContent;
  if(Number.isFinite(Number(left))&&Number.isFinite(Number(right)))return {left,right,peak:document.querySelector('[data-r="peak"]').textContent};
 });
 const r=await sample.jsonValue();await sample.dispose();
 assert.ok(Number(r.left)>-20&&Number(r.right)>-20,JSON.stringify(r));await ev(()=>__T.audio.pause());assert.match(await page.locator('[data-r="peak"]').textContent(),/Peak/);return r
});
await test('Range entry preserves the exact timeline end either side of a rounded millisecond',async()=>{
 const start=page.locator('[data-r="rangeStart"]'),end=page.locator('[data-r="rangeEnd"]');
 for(const seconds of [2.99975,3.00025]){
   await fresh(false,seconds);
   const duration=await ev(()=>__T.audio.duration);
   assert.equal(await end.inputValue(),'3');
   await start.fill('.5');await start.press('Tab');
   assert.deepEqual(await ev(()=>{const r=__T.audio.selection;return [r?.s,r?.e]}),[.5,duration]);
   assert.equal(await end.evaluate(n=>n.validity.valid),true);
   await end.fill('4');await end.press('Tab');
   assert.match(await page.locator('[data-r=error]').textContent(),/inside the audio timeline/);
   await end.fill('1.25');await end.press('Tab');
   assert.equal(await page.locator('[data-r=error]').textContent(),'');
   await page.locator('[data-a=ripple]').click();
   assert.deepEqual(await ev(()=>__T.audio.getProject().clips.map(c=>[c.start,c.a,c.b])),[[0,0,.5],[.5,1.25,duration]]);
   await page.keyboard.press('Control+z');
   assert.equal(await ev(()=>__T.audio.duration),duration);
 }
});
await test('Select all replaces a range and I/O replaces the clip selection before seeking',async()=>{
 await fresh();await ev(()=>{__T.audio.selection={s:.5,e:1}});
 await page.locator('[data-a=move]').click();
 await page.keyboard.press('Control+a');
 assert.equal(await ev(()=>__T.audio.selection),null);
 assert.equal(await ev(()=>__T.audio.selectedClips.length),1);
 await page.keyboard.press('i');await page.keyboard.press('ArrowRight');await page.keyboard.press('o');
 assert.deepEqual(await ev(()=>{const c=__T.audio;return[c.selectedClips,c.selection.s,c.selection.e,c.getProject().clips[0].start]}),[[],0,1,0]);
});
await test('Pausing a pending playback request prevents a late start',async()=>{
 await fresh();
 const result=await ev(async()=>{
  const prepare=AudioFX.prepare,c=__T.audio;
  let release;
  AudioFX.prepare=()=>new Promise(r=>release=r);
  try{
   const job=c.play();await QA.until(()=>release);
   const button=document.querySelector('[data-a=play]'),pendingState=button.dataset.state;
   button.click();release();await job;
   return [pendingState,c.playing,button.dataset.state]
  }finally{release?.();AudioFX.prepare=prepare;c.pause()}
 });
 assert.deepEqual(result,['pause',false,'play']);
});
await test('Resuming Play selection stops at the original endpoint',async()=>{
 await fresh(false,6);
 const result=await ev(async()=>{
  const c=__T.audio,button=document.querySelector('[data-a=play]');
  c.selection={s:.5,e:2};document.querySelector('[data-a=playrange]').click();
  await QA.until(()=>c.playing&&c.time>.6);button.click();const paused=c.time;
  button.click();await QA.until(()=>c.playing);await QA.until(()=>!c.playing||c.time>2.1);
  const result={paused,end:c.time,playing:c.playing};c.pause();return result
 });
 assert.ok(result.paused>.5&&result.paused<2);assert.equal(result.playing,false);near(result.end,2,.001);return result
});
await test('Play selection respects track scope and a mix adjustment preserves the loop start',async()=>{
 await fresh(false,4);
 const seen=await ev(async()=>{
  const c=__T.audio,schedule=AudioEngine.schedule,seen=[];
  await c.addSource(await fixture114(660,.1,4),'Music','stack',0);
  AudioEngine.schedule=(...args)=>{
   const graph=schedule(...args);seen.push([args[3],graph.srcs.length]);return graph
  };
  const play=()=>document.querySelector('[data-a=playrange]').click();
  try{
   c.selection={s:.25,e:1.8};play();await QA.until(()=>c.playing);c.pause();
   c.setScope('all');document.querySelector('[data-r=loop]').click();play();
   await QA.until(()=>c.playing&&c.time>.4);
   document.querySelector('[data-mute]').click();
   await QA.until(()=>seen.length>=4);
   return seen.slice(0,4)
  }finally{AudioEngine.schedule=schedule;c.pause()}
 });
 assert.deepEqual(seen.slice(0,2),[[.25,1],[.25,2]]);
 assert.ok(seen[2][0]>.25);assert.deepEqual(seen[3],[.25,2]);return seen
});
await test('Cut never deletes the replacement selection while rendering a copy',async()=>{
 await fresh();
 const result=await ev(async()=>{
  const c=__T.audio,mix=AudioEngine.mix;
  await c.addSource(await fixture114(660,.1,3),'Music','stack',0);
  let release;
  AudioEngine.mix=async(...args)=>{await new Promise(r=>release=r);return mix(...args)};
  try{
   const [voice,music]=c.getProject().clips;
   c.selectClip(voice.id);const cut=c.copySelected(true);await QA.until(()=>release);
   c.selectClip(music.id);release();await cut;
   return [c.getProject().clips.map(clip=>clip.name),c.selectedClips[0]===music.id]
  }finally{release?.();AudioEngine.mix=mix}
 });
 assert.deepEqual(result,[['Narration','Music'],true])
});
await test('Clicking a playing waveform seeks, and Split follows the live playhead',async()=>{
 await fresh(false,10);
 await page.locator('[data-a=play]').click();
 await page.waitForFunction(()=>__T.audio.playing&&__T.audio.time>.15);
 const split=page.locator('[data-a=split]');
 assert.ok(await split.isEnabled(),'Split stayed disabled after playback entered a clip');
 const lane=await page.locator('.atrack94').first().boundingBox();
 // Capture the scheduled offset so a failed seek cannot pass by simply playing for 5.5 seconds.
 await ev(()=>{
  window.schedule114=AudioEngine.schedule;window.seekOffset114=null;
  AudioEngine.schedule=(...args)=>{window.seekOffset114=args[3];return schedule114(...args)}
 });
 try{
  await page.mouse.click(lane.x+lane.width*.55,lane.y+lane.height*.5);
  await page.waitForFunction(()=>seekOffset114!==null&&__T.audio.playing);
  near(await ev(()=>seekOffset114),5.5,.04)
 }finally{await ev(()=>{AudioEngine.schedule=schedule114})}
 await page.waitForFunction(()=>__T.audio.time>5.5);
 await split.click();
 const clips=await ev(()=>{const c=__T.audio;c.pause();return c.getProject().clips.map(q=>[q.a,q.b])});
 assert.equal(clips.length,2);assert.ok(clips[0][1]>=5.5&&clips[0][1]<10);
 assert.equal(clips[0][1],clips[1][0]);return clips
});
await test('Escape and pointer cancellation end a range drag without a stuck selection',async()=>{
 await fresh();await page.locator('[data-a=range]').click();
 const lane=page.locator('.atrack94').first(),r=await lane.boundingBox();
 const move=x=>page.mouse.move(r.x+r.width*x,r.y+r.height*.5);
 for(const method of ['cancel','escape']){
  await ev(()=>{__T.audio.selection={s:.5,e:1}});
  await move(.55);await page.mouse.down();
  try{
   await move(.75);
   if(method==='cancel')await lane.evaluate(el=>el.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true})));
   else await page.keyboard.press('Escape');
   await move(.95)
  }finally{await page.mouse.up()}
  assert.deepEqual(await ev(()=>{const s=__T.audio.selection;return s&&[s.s,s.e]}),method==='cancel'?[.5,1]:null)
 }
});
await test('Short selections play from their own start',async()=>{
 await fresh();
 const at=await ev(async()=>{
   __T.audio.selection={s:2,e:2.003};
   document.querySelector('[data-a=playrange]').click();
   await QA.until(()=>__T.audio.playing||__T.audio.time>=2);
   const time=__T.audio.time;__T.audio.pause();return time;
 });
 assert.ok(at>=2&&at<=2.003,String(at));
});
await test('A replacement range can start after the old end or end before the old start',async()=>{
 await fresh();
 const enter=async(field,value)=>{
   const input=page.locator('[data-r='+field+']');
   await input.fill(value);await input.press('Tab');
 };
 const range=()=>ev(()=>{const r=__T.audio.selection;return[r.s,r.e]});
 await enter('rangeStart','.3');await enter('rangeEnd','1.2');
 await enter('rangeStart','1.7');await enter('rangeEnd','2.45');
 assert.deepEqual(await range(),[1.7,2.45]);
 await enter('rangeEnd','.8');await enter('rangeStart','.2');
 assert.deepEqual(await range(),[.2,.8]);
});
await test('Typed selection and Play selection respect exact endpoints',async()=>{
 await fresh();await page.locator('[data-r="rangeStart"]').fill('.5');await page.locator('[data-r="rangeStart"]').press('Tab');await page.locator('[data-r="rangeEnd"]').fill('1');await page.locator('[data-r="rangeEnd"]').press('Tab');
 assert.deepEqual(await ev(()=>{const r=__T.audio.selection;return[r.s,r.e]}),[.5,1]);
 await page.locator('[data-a="playrange"]').click();
 await page.waitForFunction(()=>!__T.audio.playing&&__T.audio.time>.5);
 assert.equal(await ev(()=>__T.audio.playing),false);near(await ev(()=>__T.audio.time),1,.001)
});
await test('Visible playback finishes even if the audio ended event is held back',async()=>{
 await fresh();
 const result=await ev(async()=>{
   const create=AudioContext.prototype.createConstantSource;
   let held=0;
   AudioContext.prototype.createConstantSource=function(){
     const source=create.call(this);
     source.addEventListener('ended',e=>{held++;e.stopImmediatePropagation()});
     return source;
   };
   try{
     __T.audio.selection={s:.5,e:1};
     document.querySelector('[data-a="playrange"]').click();
     await QA.until(()=>__T.audio.playing);
     await QA.until(()=>held>0,5000);
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     return {playing:__T.audio.playing,at:__T.audio.time};
   }finally{
     AudioContext.prototype.createConstantSource=create;
     if(__T.audio.playing)document.querySelector('[data-a="play"]').click();
   }
 });
 assert.equal(result.playing,false);near(result.at,1,.001);
});
await test('A selection stops on the audio clock while animation frames are suspended',async()=>{
 await fresh();
 const result=await ev(async()=>{
   __T.audio.selection={s:.5,e:1};
   const raf=window.requestAnimationFrame;
   window.requestAnimationFrame=()=>0;
   try{
     document.querySelector('[data-a="playrange"]').click();
     await QA.until(()=>__T.audio.playing);
     await QA.sleep(850);
     return {playing:__T.audio.playing,at:__T.audio.time};
   }finally{
     window.requestAnimationFrame=raf;
     if(__T.audio.playing)document.querySelector('[data-a="play"]').click();
   }
 });
 assert.equal(result.playing,false);near(result.at,1,.001);
});
await test('New effect settings and rack bypass survive library reload',async()=>{await fresh();await page.locator('[data-applypreset114]').click();const r=await ev(async()=>{it114.audioProject.effectsBypassed114=true;await __T.persistNow(it114);const rec=await __T.dbRead(it114.id),again={...rec,_lazy:true};await __T.hydrate(again);return{same:JSON.stringify(again.audioProject)===JSON.stringify(it114.audioProject),duration:(await AEdit.mix(again)).duration}});assert.ok(r.same);assert.equal(r.duration,3)});
await test('Studio layout fits desktop and compact sizes; effects and output remain accessible',async()=>{await fresh();await page.locator('[data-applypreset114]').click();for(const [w,h]of [[1440,1000],[1280,800],[800,600]]){await page.setViewportSize({width:w,height:h});await page.waitForTimeout(100);const r=await ev(()=>{const a=document.querySelector('.aside').getBoundingClientRect(),o=document.querySelector('.output114').getBoundingClientRect(),s=document.querySelector('.inspector-scroll114');return{overflow:document.documentElement.scrollWidth>innerWidth,output:o.bottom<=a.bottom+1,scroll:s.clientHeight,stage:document.querySelector('.alanes').clientHeight}});assert.ok(!r.overflow&&r.output&&r.scroll>30&&r.stage>45,JSON.stringify({w,h,...r}));await page.screenshot({path:path.join(out,'audio-studio-'+w+'.png')})}await page.setViewportSize({width:1440,height:1000})});
await test('New recording silences playback first, captures two test microphones and releases both',async()=>{
 await page.setViewportSize({width:960,height:580});await fresh(false,8);
 await page.locator('.aadd').click();
 await page.waitForFunction(()=>window.__openMics===2);
 await page.screenshot({path:path.join(out,'compact-two-inputs.png')});
 await ev(()=>{
  window.recording114={levels:[],playing:null};
  window.bench.recUI=active=>{if(active)recording114.playing=__T.audio.playing};
  window.bench.recLevel=levels=>{if(levels.length===2&&levels.every(x=>x>0))recording114.levels=levels}
 });
 await page.locator('[data-a=play]').click();
 await page.waitForFunction(()=>__T.audio.playing&&__T.audio.time>.1);
 await page.locator('[data-a=rec]').click();
 await page.waitForFunction(()=>recording114.playing!==null&&recording114.levels.length===2);
 await page.waitForTimeout(850); // Let MediaRecorder collect real frames from both synthetic inputs.
 await page.locator('#capBtn').click();
 await page.waitForFunction(()=>__T.S.cur!==it114&&__T.audio?.getProject?.());
 const result=await ev(async()=>{
  const recorded=__T.S.cur;
  return {...recording114,names:recorded.tracks.map(t=>t.name),durations:(await AEdit.buffers(recorded)).map(b=>b.duration)}
 });
 await page.locator('#mImg').click();await page.waitForFunction(()=>window.__openMics===0);
 assert.equal(result.playing,false);assert.deepEqual(result.names,['Mic 1','Mic 2']);
 assert.ok(result.durations.length===2&&result.durations.every(d=>d>.5));return result
});
results.push({name:'No renderer errors',pass:errors.length===0,errors});
}finally{fs.writeFileSync(path.join(out,'audio114-results.json'),JSON.stringify({passed:results.filter(r=>r.pass).length,failed:results.filter(r=>!r.pass).length,results},null,2));await browser.close()}process.exitCode=results.some(r=>!r.pass)?1:0;
})().catch(e=>{console.error(e);process.exitCode=1});
