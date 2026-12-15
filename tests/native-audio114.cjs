// Audio Studio in real Electron: local-file worklets, real IPC exports, layout and persistence.
const {_electron}=require('playwright'),fs=require('fs'),path=require('path'),assert=require('assert/strict');
(async()=>{
const [exe,appDir,outArg]=process.argv.slice(2),out=path.resolve(outArg),profile=path.join(out,'profile'),source=path.resolve(appDir);fs.mkdirSync(out,{recursive:true});
const fixture=path.join(out,'Voiceover practice.wav'),sr=48000,n=sr*3,wav=Buffer.alloc(44+n*2);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(sr,24);wav.writeUInt32LE(sr*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(n*2,40);for(let i=0;i<n;i++)wav.writeInt16LE(Math.round(.8*Math.sin(i*2*Math.PI*440/sr)*32767),44+i*2);fs.writeFileSync(fixture,wav);
let app;const results=[],errors=[];const launch=()=>_electron.launch({executablePath:path.resolve(exe),args:[source],env:{...process.env,SAVEIT_REVIEW_DATA:profile},timeout:30000});
try{
app=await launch();let page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.stack));await page.waitForFunction(()=>document.body.dataset.catalogCount);
const test=async(name,fn)=>{try{const detail=await fn();results.push({name,pass:true,detail});console.log('PASS',name)}catch(e){results.push({name,pass:false,error:e.stack});console.log('FAIL',name,e.message);await page.screenshot({path:path.join(out,'failure-'+results.length+'.png')})}};
await test('Real runtime uses matching version and isolated profile',async()=>{const r=await app.evaluate(({app})=>({version:app.getVersion(),profile:app.getPath('userData'),source:app.getAppPath(),electron:process.versions.electron}));assert.equal(r.version,require('../app/package.json').version);assert.equal(path.resolve(r.profile),profile);assert.equal(path.resolve(r.source),source);assert.equal(r.electron,require('../app/package.json').electronVersion);return r});
await page.locator('#file').setInputFiles(fixture);await page.waitForSelector('.aclip94');
await test('Voice preset opens real controls and draws response diagram',async()=>{await page.locator('[data-a="master"]').click();await page.locator('[data-applypreset114]').click();assert.equal(await page.locator('[data-editfx]').count(),3);assert.equal(await page.locator('svg[aria-label="Compression curve"]').count(),1);await page.locator('[data-i="expandfx114"]').click();assert.equal(await page.locator('.fx-dialog114 [data-fxnumber="thresholdDb"]').count(),1);await page.keyboard.press('Escape')});
await test('Local-file AudioWorklet playback runs with responsive stereo meters',async()=>{
 const started=Date.now();
 await page.locator('[data-a="play"]').click();
 try{
  // Pause appears before the first worklet samples arrive. Read both meters and
  // the transport on the same animation frame, bounded by the page timeout.
  const sample=await page.waitForFunction(()=>{
   const button=document.querySelector('[data-a="play"]').textContent;
   const meter=Number(document.querySelector('[data-r="meter"]').getAttribute('aria-valuenow'));
   const db=side=>parseFloat(document.querySelector('[data-r="'+side+'Db"]').textContent);
   const left=db('left'),right=db('right');
   if(/Pause/.test(button)&&meter>0&&Number.isFinite(left)&&Number.isFinite(right))
    return {button,meter,left,right,time:document.querySelector('[data-r="time"]').textContent}
  });
  const reading=await sample.jsonValue();await sample.dispose();
  assert.match(reading.button,/Pause/);
  assert.ok(reading.meter>0&&reading.left>-60&&reading.right>-60,JSON.stringify(reading));
  return {...reading,elapsedMs:Date.now()-started}
 }finally{
  // Avoid restarting a short fixture if playback ended while the host was busy.
  await page.evaluate(()=>document.querySelector('[data-a="play"][data-state="pause"]')?.click())
 }
});
await test('Native limiter export contains peaks at the selected ceiling',async()=>{for(let i=0;i<3;i++)await page.locator('[data-enable]').nth(i).click();await page.locator('[data-addfx114="limiter"]').click();await page.locator('[data-fxnumber="ceilingDb"]').fill('-6');await page.locator('[data-fxnumber="ceilingDb"]').press('Tab');const target=path.join(out,'Limited voice.wav');await app.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target})},target);await page.locator('[data-a="save"]').click();await page.waitForFunction(()=>document.querySelector('.toast')?.textContent.startsWith('Saved the audio'));const b=fs.readFileSync(target);let peak=0;for(let i=44;i<b.length;i+=2)peak=Math.max(peak,Math.abs(b.readInt16LE(i)/32768));assert.ok(peak<=10**(-6/20)+.0001&&peak>.49,peak);return{peak,channels:b.readUInt16LE(22),bytes:b.length}});
await test('Precise range and expanded controls are usable at compact window size',async()=>{await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1000,700));await page.locator('[data-r="rangeStart"]').fill('.5');await page.locator('[data-r="rangeStart"]').press('Tab');await page.locator('[data-r="rangeEnd"]').fill('1.25');await page.locator('[data-r="rangeEnd"]').press('Tab');await page.locator('[data-a="master"]').click();await page.locator('[data-editfx]').last().click();await page.locator('[data-i="expandfx114"]').click();const r=await page.locator('.fx-dialog114 .box').boundingBox(),size=await page.evaluate(()=>({w:innerWidth,h:innerHeight}));assert.ok(r.x>=0&&r.y>=0&&r.x+r.width<=size.w+1&&r.y+r.height<=size.h+1);await page.screenshot({path:path.join(out,'audio114-native-controls.png')});await page.keyboard.press('Escape')});
await page.waitForTimeout(800);await app.evaluate(({app})=>{app.isQuitting=true});await app.close();app=await launch();page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.stack));await page.waitForFunction(()=>document.body.dataset.catalogCount);
await test('Native restart retains voice effects and parameter values',async()=>{await page.locator('#thumbs .thumb[aria-label="Voiceover practice"]').click();await page.waitForSelector('.aclip94');await page.locator('[data-a="master"]').click();assert.equal(await page.locator('[data-editfx]').count(),4);await page.locator('[data-editfx]').last().click();assert.equal(await page.locator('[data-fxnumber="ceilingDb"]').inputValue(),'-6')});
results.push({name:'No native renderer exceptions',pass:errors.length===0,errors});
}finally{fs.writeFileSync(path.join(out,'native-audio114-results.json'),JSON.stringify({passed:results.filter(r=>r.pass).length,failed:results.filter(r=>!r.pass).length,results},null,2));if(app){await app.evaluate(({app})=>{app.isQuitting=true});await app.close()}}
process.exitCode=results.some(r=>!r.pass)?1:0;
})().catch(e=>{console.error(e);process.exitCode=1});
