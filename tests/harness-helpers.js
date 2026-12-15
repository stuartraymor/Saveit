// Loaded only by the test harness (tests/build-harness.js). Small helpers for the automated UI tests.
window.QA={
  sleep:ms=>new Promise(r=>setTimeout(r,ms)),
  async until(fn,ms=8000,step=50){const t=performance.now();for(;;){let v;try{v=await fn()}catch(_){}if(v)return v;if(performance.now()-t>ms)throw new Error('timed out waiting for '+fn);await QA.sleep(step)}},
  canvas(w=640,h=360,col='#8ac'){const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.fillStyle=col;g.fillRect(0,0,w,h);return c},
  // Records a short test video (moving colour + a time label + a tone) with MediaRecorder.
  async video(sec=3,w=640,h=360,webmOnly=false){const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d'),st=c.captureStream(30),ac=new AudioContext(),o=ac.createOscillator(),d=ac.createMediaStreamDestination();o.connect(d);o.start();st.addTrack(d.stream.getAudioTracks()[0]);
    const mt=webmOnly?'video/webm;codecs=vp9,opus':['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/webm;codecs=vp9,opus','video/webm'].find(m=>MediaRecorder.isTypeSupported(m)),mr=new MediaRecorder(st,{mimeType:mt}),ch=[];mr.ondataavailable=e=>e.data.size&&ch.push(e.data);
    const t0=performance.now();const iv=setInterval(()=>{const t=(performance.now()-t0)/1000;g.fillStyle=`hsl(${t*60},60%,45%)`;g.fillRect(0,0,w,h);g.fillStyle='#fff';g.font='bold 60px Segoe UI';g.fillText(t.toFixed(1)+' s',40,120)},33);
    // Under load the canvas stream can start even later than the audio clock, yielding an audio-only MP4.
    // Require an actual decoded frame from the stream before starting the recording interval.
    const preview=document.createElement('video');preview.muted=true;preview.srcObject=st;
    try{
      await ac.resume();preview.play().catch(()=>{});
      await QA.until(()=>ac.currentTime>=.05&&preview.readyState>=2&&preview.videoWidth===w&&preview.videoHeight===h,15000);
      let failure;
      const stopped=new Promise(resolve=>{mr.onstop=resolve;mr.onerror=e=>{failure=e.error}});
      mr.start(250);await QA.sleep(sec*1000);if(mr.state!=='inactive')mr.stop();await stopped;
      if(failure)throw failure;
      return{blob:new Blob(ch,{type:mt.split(';')[0]}),mp4:mt.includes('mp4')};
    }finally{clearInterval(iv);preview.srcObject=null;st.getTracks().forEach(t=>t.stop());o.stop();await ac.close()}},
  async openVideo(sec=3){const {blob,mp4}=await QA.video(sec);const it=__T.addVideo(blob,'QA test video '+Date.now());if(mp4)it.mp4=blob;else it.webm=blob;__T.openItem(it);await QA.until(()=>__T.vid&&__T.vid._ctl&&__T.vid._ctl.getProject&&__T.vid._ctl.getProject());return it},
  // Duration of a media blob, read the same way the editor does.
  async duration(blob){const v=document.createElement('video');v.preload='auto';v.src=URL.createObjectURL(blob);
    try{await new Promise(r=>{v.onloadedmetadata=r;v.onerror=r});if(isFinite(v.duration)&&v.duration>0)return v.duration;
      await new Promise(r=>{v.ontimeupdate=()=>{v.ontimeupdate=null;r()};v.currentTime=1e101;setTimeout(r,4000)});return v.duration}
    finally{URL.revokeObjectURL(v.src)}},
  key(k,o={}){(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true,...o}))},
  // Real pointer events on the editor canvas, in page (CSS) pixels. hold() presses and moves but does not let go.
  ev(x,y,b){return{clientX:x,clientY:y,bubbles:true,pointerId:1,button:0,buttons:b,isPrimary:true,pointerType:'mouse'}},
  async hold(x0,y0,x1,y1,steps=8,el){el=el||document.querySelector('#cv');el.dispatchEvent(new PointerEvent('pointerdown',QA.ev(x0,y0,1)));for(let i=1;i<=steps;i++){el.dispatchEvent(new PointerEvent('pointermove',QA.ev(x0+(x1-x0)*i/steps,y0+(y1-y0)*i/steps,1)));await QA.sleep(16)}},
  async release(x,y,el){el=el||document.querySelector('#cv');const p=QA.ev(x,y,0);el.dispatchEvent(new PointerEvent('pointerup',p));window.dispatchEvent(new PointerEvent('pointerup',p));await QA.sleep(60)},
  async drag(x0,y0,x1,y1,steps,el){await QA.hold(x0,y0,x1,y1,steps,el);await QA.release(x1,y1,el)},
  // canvas pixel at an image coordinate of the current picture
  px(ix,iy){const cv=document.querySelector('#cv'),g=cv.getContext('2d'),p=(cv.width-__T.S.cur.base.width)/2;return[...g.getImageData(Math.round(ix+p),Math.round(iy+p),1,1).data]},
  page(){const c=document.createElement('canvas');c.width=1200;c.height=700;const g=c.getContext('2d');g.fillStyle='#f5f7fa';g.fillRect(0,0,1200,700);g.fillStyle='#1f3b57';g.fillRect(0,0,1200,70);g.fillStyle='#fff';g.font='bold 30px Segoe UI';g.fillText('Account settings',30,46);
    g.fillStyle='#142130';g.font='22px Segoe UI';['Name: Jane Example','Email: jane@example.com','Card: 4111 1111 1111 1111','Phone: 555-0100'].forEach((t,i)=>g.fillText(t,60,140+i*60));g.fillStyle='#087f8c';g.fillRect(60,420,220,60);g.fillStyle='#fff';g.fillText('Save changes',95,458);g.fillStyle='#d52b3e';g.fillRect(320,420,160,60);g.fillStyle='#fff';g.fillText('Delete',360,458);return c},
  // image coordinate -> page pixel on the editor canvas
  at(ix,iy){const cv=document.querySelector('#cv'),r=cv.getBoundingClientRect(),p=(cv.width-__T.S.cur.base.width)/2;return[r.left+(ix+p)*r.width/cv.width,r.top+(iy+p)*r.height/cv.height]},
  // controls in the top bar that sit on top of each other or run off the window
  overlaps(){const top=document.querySelector('.top');const els=[...top.querySelectorAll('button,select,label,input')].filter(e=>e.offsetParent&&(!e.closest('label')||e.tagName==='LABEL'));const box=e=>e.getBoundingClientRect(),nm=e=>(e.id||e.textContent.trim().slice(0,14)||e.className).replace(/\s+/g,' ');const hits=new Set();
    for(let i=0;i<els.length;i++)for(let j=i+1;j<els.length;j++){const a=els[i],b=els[j];if(a.contains(b)||b.contains(a))continue;const A=box(a),B=box(b);if(Math.min(A.right,B.right)-Math.max(A.left,B.left)>3&&Math.min(A.bottom,B.bottom)-Math.max(A.top,B.top)>3)hits.add(nm(a)+' X '+nm(b))}
    return{w:innerWidth,hits:[...hits],offscreen:els.filter(e=>box(e).right>innerWidth+1).map(nm)}},
  // every visible control in a capture bar, measured from its logo: used to check the widget matches the top bar
  barLayout(root){root=typeof root==='string'?document.querySelector(root):root;const logo=root.querySelector('.brand i').getBoundingClientRect();
    const name=e=>(e.id==='widgetBtn'||e.id==='ed'?'[Widget/Editor]':e.id==='capBtn'||e.id==='ok'?'[Capture]':(e.getAttribute('aria-label')||e.textContent||e.title||e.tagName).trim().replace(/\s+/g,' ').slice(0,28));
    return [...root.querySelectorAll('button,select,input[type=checkbox],canvas.ameter')].filter(e=>e.offsetParent!==null&&e.getBoundingClientRect().width>0).map(e=>{const r=e.getBoundingClientRect();return{n:name(e),x:Math.round(r.left-logo.left),y:Math.round(r.top-logo.top),w:Math.round(r.width),h:Math.round(r.height)}})},
  results:[],
  check(name,ok,detail){QA.results.push({name,ok:!!ok,detail:detail===undefined?'':detail});return !!ok},
};
// A WAV with three one-second tones (300, 500, 700 Hz), so cuts can be checked by pitch.
QA.toneWav=async(freqs=[300,500,700],sec=1)=>{const sr=48000,off=new OfflineAudioContext(1,sr*sec*freqs.length,sr);freqs.forEach((f,i)=>{const o=off.createOscillator();o.frequency.value=f;o.connect(off.destination);o.start(i*sec);o.stop((i+1)*sec)});return AEdit.wav(await off.startRendering())};
// pitch (Hz) of an audio buffer between two times, by counting zero crossings
QA.pitch=(buf,t0,t1)=>{const d=buf.getChannelData(0),a=Math.floor(t0*buf.sampleRate),b=Math.floor(t1*buf.sampleRate);let z=0;for(let i=a+1;i<b;i++)if((d[i-1]<0)!==(d[i]<0))z++;return Math.round(z/2/(t1-t0))};
// Test tones only: hysteresis rejects near-zero codec startup noise. Measure full
// periods rather than counting every sign change (including quantized silence).
// No expected frequency is used, so sample-rate and playback-speed errors remain visible.
QA.toneAnalysis=(buf,t0=0,t1=buf.duration,channel=0)=>{
 const d=buf.getChannelData(channel),sr=buf.sampleRate,a=Math.max(0,Math.floor(t0*sr)),b=Math.min(d.length,Math.floor(t1*sr));
 let peak=0,power=0;for(let i=a;i<b;i++){peak=Math.max(peak,Math.abs(d[i]));power+=d[i]*d[i]}
 const rms=Math.sqrt(power/Math.max(1,b-a));if(peak<1e-4)return{hz:0,rms,peak,cycles:0,stable:0};
 const gate=peak*.1,crossings=[];let armed=false;
 for(let i=a;i<b;i++){if(d[i]<-gate)armed=true;if(armed&&d[i]>gate){crossings.push(i-1+(gate-d[i-1])/(d[i]-d[i-1]));armed=false}}
 const periods=crossings.slice(1).map((v,i)=>v-crossings[i]).sort((x,y)=>x-y),median=periods[Math.floor(periods.length/2)];
 return{hz:median?sr/median:0,rms,peak,cycles:periods.length,stable:periods.length?periods.filter(p=>Math.abs(p-median)<=Math.max(2,median*.03)).length/periods.length:0}
};
QA.savedWav=async()=>AEdit.decode(new Blob([__saved[__saved.length-1].data],{type:'audio/wav'}));
