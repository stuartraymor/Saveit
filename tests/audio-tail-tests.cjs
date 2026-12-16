// Feed known 10 ms PCM blocks at the microphone boundary. No real device access.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.SAVEIT_BROWSER_PATH,
    args:['--autoplay-policy=no-user-gesture-required','--use-fake-device-for-media-stream']});
  try{
    const page=await browser.newPage();
    await page.goto(process.argv[2]);
    await page.waitForFunction(()=>window.__T&&window.AEdit);
    const trials=await page.evaluate(async()=>{
      const reports=[],sleep=ms=>new Promise(r=>setTimeout(r,ms));
      for(const count of [100,102,104,106,108,110]){
        const track=new MediaStreamTrackGenerator({kind:'audio'}),writer=track.writable.getWriter();
        navigator.mediaDevices.getUserMedia=async()=>new MediaStream([track]);
        const ctl=await AEdit.record({mics:['generated']});
        let n=0;
        const feed=async tone=>{
          const data=Float32Array.from({length:480},(_,i)=>tone ? .35*Math.sin(2*Math.PI*i/48) : 0);
          const f=new AudioData({data,format:'f32',sampleRate:48000,numberOfFrames:480,numberOfChannels:1,timestamp:n++*10000});
          await writer.write(f);f.close();
        };
        for(let i=0;i<20;i++){await feed(false);await sleep(10)}
        ctl.start();
        let next=performance.now();
        for(let i=0;i<count;i++){
          // Do not compress a 120 ms source burst into a single tick when
          // the synthetic input generator itself misses a timer callback.
          next=Math.max(next,performance.now()-1)+10;
          await feed(i>=count-12);
          await sleep(Math.max(0,next-performance.now()));
        }
        const elapsed=ctl.elapsed(),pending=ctl.stop(),closed=track.readyState==='ended'||!track.enabled;
        const tracks=await pending,pcm=await AEdit.decode(tracks[0].blob),ch=pcm.getChannelData(0);
        let audible=0;
        for(let i=0;i<ch.length;i++)if(Math.abs(ch[i])>.1)audible++;
        reports.push({elapsed,closed,ended:track.readyState==='ended',ms:Math.round(pcm.duration*1000),
          toneSamplesMs:Math.round(audible*1000/pcm.sampleRate)});
      }
      return reports;
    });
    console.log(JSON.stringify(trials));
    for(const t of trials){
      assert.ok(t.closed&&t.ended,'Input should stop immediately');
      assert.ok(t.toneSamplesMs>=60,'Lost the final microphone burst');
      assert.ok(Math.abs(t.ms-t.elapsed*1000)<150,'Track duration changed by 150 ms or more');
    }
    console.log('PASS microphone tail at six different Stop offsets');
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
