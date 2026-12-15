// Real-time synthetic recording through Saveit beginRecording; disposable browser profile.
// node tests/video-recording-matrix.cjs <harness URL> <evidence directory>
// RECORD_SECONDS=2,30,180 (default); source uses nine annotations and a caption.
const {chromium}=require('playwright'),fs=require('fs'),path=require('path'),assert=require('assert/strict'),{execFileSync}=require('child_process');
const out=path.resolve(process.argv[3]||'recording-matrix-evidence');fs.mkdirSync(out,{recursive:true});
// An audio-only source once exported as 1280x720 black video with a "correct" frame count.
// Check the actual background away from annotations, in the source and the rendered file.
function checkPicture(file){
  const probe=JSON.parse(execFileSync(process.env.FFPROBE||'ffprobe',['-v','error','-show_entries','stream=codec_type,width,height','-of','json',file]));
  assert.ok(probe.streams.some(s=>s.codec_type==='video'&&s.width===640&&s.height===360),'Missing 640x360 picture in '+file);
  assert.ok(probe.streams.some(s=>s.codec_type==='audio'),'Missing audio in '+file);
  const rgb=execFileSync(process.env.SAVEIT_FFMPEG||process.env.FFMPEG||'ffmpeg',['-v','error','-i',file,'-frames:v','1','-vf','crop=2:2:320:230,scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  // The live encoder can supply full-range or limited-range BT.709. Verify the
  // background against the source and the observed full-range conversion separately.
  const references=[[23,68,102]];
  if(file.endsWith('annotated.webm'))references.push([8,61,99]);
  if(file.endsWith('annotated.mp4'))references.push([12,64,97]);
  assert.ok(references.some(color=>color.every((v,i)=>Math.abs(rgb[i]-v)<6)),'Incorrect first frame in '+file+' RGB '+[...rgb]);
  console.log('PASS picture and sound',path.basename(file),[...rgb]);
}
(async()=>{const b=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--autoplay-policy=no-user-gesture-required']});const results=[];
try{const p=await b.newPage({viewport:{width:1440,height:1000}});p.setDefaultTimeout(30000);await p.goto(process.argv[2]||'http://127.0.0.1:8944');await p.waitForFunction(()=>window.__T&&window.QA);
for(const seconds of (process.env.RECORD_SECONDS||'2,30,180').split(',').map(Number)){console.log('Recording',seconds);await p.evaluate(async seconds=>{
 document.querySelector('#mic').checked=false;document.querySelector('#clipOn').checked=false;
 const c=document.createElement('canvas');c.width=640;c.height=360;const g=c.getContext('2d'),ac=new AudioContext();await ac.resume();await QA.until(()=>ac.currentTime>.05);const o=ac.createOscillator(),dst=ac.createMediaStreamDestination();o.frequency.value=440;o.connect(dst);o.start();const st=c.captureStream(30);st.addTrack(dst.stream.getAudioTracks()[0]);let frame=0;const draw=()=>{g.fillStyle='#174466';g.fillRect(0,0,640,360);g.fillStyle='#fff';g.font='36px sans-serif';g.fillText('Saveit recording '+frame++,30,320);g.fillStyle=frame%2?'#ff0000':'#00ff00';g.fillRect(500,30,80,80)};draw();const iv=setInterval(draw,1000/30);
 window.reviewBefore=__T.S.items.length;await __T.beginRecording(st,st,null,null);await QA.sleep(seconds*1000/2);__T.rec.togglePause();await QA.sleep(800);__T.rec.togglePause();await QA.sleep(seconds*1000/2);__T.rec.stop();await QA.until(()=>__T.S.items.length>reviewBefore,30000);clearInterval(iv);o.stop();await ac.close();window.reviewItem=__T.S.items[0];__T.openItem(reviewItem);await QA.until(()=>__T.vid?._ctl?._dbg?.ready,30000);
},seconds);
// Preserve the original formats before rendering, so capture and export failures can be distinguished.
for(const fmt of ['mp4','webm']){const base64=await p.evaluate(async fmt=>{const blob=reviewItem[fmt];if(!blob)return null;return new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result.split(',')[1]);f.readAsDataURL(blob)})},fmt);assert.ok(base64,'Missing '+fmt+' for '+seconds+'s capture');const original=path.join(out,seconds+'s-original.'+fmt);fs.writeFileSync(original,Buffer.from(base64,'base64'));checkPicture(original)}
for(const fmt of ['mp4','webm']){console.log('Export',seconds,fmt);const r=await p.evaluate(async fmt=>{const ctl=__T.vid._ctl,e=ctl.getProject();e.ovs=[];for(const [i,t] of ['arrow','rect','ellipse','line','highlight','text','step','stamp','blur'].entries()){const x=20+(i%5)*120,y=20+Math.floor(i/5)*100,s=__T.newShape(t,x,y);Object.assign(s,{x2:x+75,y2:y+60,t0:0,t1:ctl.duration(),c:'#ff0000',w:6,txt:'VIDEO',fs:20,n:1});e.ovs.push(s)}e.caps=[{id:'review-caption',t0:0,t1:ctl.duration(),text:'Saveit export review',pos:'b',fs:6,c:'#fff',bg:true}];const t=performance.now(),blob=(await ctl.renderBlob(fmt))[fmt];return{base64:await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=reject;r.readAsDataURL(blob)}),want:ctl.duration(),stats:ctl._dbg.eng.S.lastExport,exportSeconds:(performance.now()-t)/1000,annotations:e.ovs.map(s=>s.t)}},fmt);
 const file=path.join(out,seconds+'s-annotated.'+fmt);fs.writeFileSync(file,Buffer.from(r.base64,'base64'));delete r.base64;checkPicture(file);const probe=JSON.parse(execFileSync(process.env.FFPROBE||'ffprobe',['-v','error','-count_frames','-show_entries','stream=codec_type,codec_name,nb_read_frames,width,height:format=duration','-of','json',file]).toString());r.probe=probe;r.seconds=seconds;r.fmt=fmt;r.pass=Math.abs(+probe.format.duration-seconds)<.6&&+probe.streams.find(s=>s.codec_type==='video').nb_read_frames===Math.round(r.want*30)&&probe.streams.some(s=>s.codec_type==='audio');results.push(r);fs.writeFileSync(path.join(out,'recording-matrix-results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify(r));}
}
}finally{await b.close()}assert.ok(results.every(r=>r.pass));})().catch(e=>{console.error(e);process.exitCode=1});
