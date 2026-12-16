// Clock repair must change only the packet timestamps on a new, complete take.
const assert=require('node:assert/strict');
global.window=global;
require('../app/vexport.js');
const build=(gap=0,toc=0x18)=>{
  const video={codecId:'V_VP9',w:320,h:200,chunks:Array.from({length:30},(_,i)=>({ts:i*40000,key:i%10===0,data:Uint8Array.of(100,i)}))};
  const audio={channels:1,rate:48000,chunks:Array.from({length:20},(_,i)=>({
    ts:1000*(i*60+(i%2?10:68)+(i<10?0:gap)),data:Uint8Array.of(toc,i,83)
  }))};
  return VExport.webm({durationMs:1210+gap,video,audio});
};
(async()=>{
  const original=build(),fixed=await VExport.alignRecording(original,1210);
  assert.notEqual(fixed,original);
  const bytes=new Uint8Array(await fixed.arrayBuffer()),before=new Uint8Array(await original.arrayBuffer());
  const times=[],after=bytes.slice(),prior=before.slice(),payloads=[];
  for(const data of [prior,after]){
    const packets=[];
    VExport._demuxWebm(data,(_t,ts,payload,_fl,off)=>{
      if(data===after)times.push(ts);
      packets.push(Array.from(payload));data[off]=data[off+1]=0;
    });
    payloads.push(packets);
  }
  assert.deepEqual(times,Array.from({length:20},(_,i)=>10000+60000*i));
  assert.deepEqual(payloads[1],payloads[0]);
  assert.deepEqual(after,prior);
  assert.equal(await VExport.alignRecording(fixed,1210),fixed);
  for(const [blob,ms] of [[build(450),1660],[build(250),1210],[build(0,0x08),1210],[original,3000],[new Blob(['invalid']),1210]]){
    assert.equal(await VExport.alignRecording(blob,ms),blob);
  }
  const noisy=VExport.opusClock(await build(120).arrayBuffer());
  assert.deepEqual(noisy.spans,[{input:0,start:.01},{input:.6,start:.73}]);
  assert.equal(noisy.end,1.33);
  // The first 60 ms packets after resume can arrive 40 ms closer together
  // without losing samples. Never overwrite the end of the previous run.
  const shifted=offsets=>VExport.webm({durationMs:offsets.length*60+offsets.at(-1),
    video:{codecId:'V_VP9',w:320,h:200,chunks:[{ts:0,key:true,data:Uint8Array.of(0,1)}]},
    audio:{channels:1,rate:48000,chunks:offsets.map((ms,i)=>({
      ts:1000*(i*60+ms),data:Uint8Array.of(0x18,i)
    }))}});
  const resumed=shifted([...Array(8).fill(40),...Array(8).fill(0),...Array(8).fill(120)]);
  const resumeClock=VExport.opusClock(await resumed.arrayBuffer());
  assert.deepEqual(resumeClock.spans,[{input:0,start:.04},{input:.96,start:1.08}]);
  assert.equal(resumeClock.end,1.56);
  // Even a long delay can catch up. Do not turn one into a permanent
  // offset and push the tail past the picture if a real gap follows.
  const caughtUp=shifted([...Array(8).fill(0),...Array(6).fill(240),180,120,60,
    ...Array(8).fill(0),...Array(8).fill(120)]);
  const catchClock=VExport.opusClock(await caughtUp.arrayBuffer());
  assert.deepEqual(catchClock.spans,[{input:0,start:0},{input:1.5,start:1.62}]);
  assert.equal(catchClock.end,2.1);
  const bytesIn=require('node:fs').readFileSync(require('node:path').join(__dirname,'fixtures','short-audio-source.mp4'));
  const aux=new Blob([bytesIn],{type:'video/mp4'});
  const master=VExport.webm({durationMs:3000,
    video:{codecId:'V_VP9',w:320,h:200,chunks:[{ts:0,key:true,data:Uint8Array.of(0,1)}]},
    audio:{channels:2,rate:48000,chunks:Array.from({length:43},(_,i)=>({
      ts:i*60000+(i>=17?420000:0),data:Uint8Array.of(0x18,i)
    }))}});
  const timing={};
  assert.equal(await VExport.alignRecording(master,3000,timing),master);
  assert.deepEqual(timing,{jumps:[{at:1020,shift:420}],encoded:2580});
  require('../app/capture-sound.js');
  // The opt-in physical test is never run by CI. Exercise routing and
  // ownership here without requesting permission to open a microphone.
  const savedStream=global.MediaStream;
  try{
    global.MediaStream=class {constructor(tracks){this.tracks=tracks}getTracks(){return this.tracks}getAudioTracks(){return this.tracks}};
    let releases=0;
    const source={enabled:true,getSettings:()=>({deviceId:'usb',groupId:'input-group'}),
      clone:()=>({enabled:true,stop(){releases++}})};
    const generated={...source,getSettings:()=>({deviceId:'generated'})};
    const ctx={createMediaStreamDestination:()=>({stream:new MediaStream([])}),
      createMediaStreamSource:()=>({connect(){},disconnect(){}})};
    const direct=CaptureSound.bus(ctx,[source],true);
    assert.equal(direct.direct,true);
    const [copy]=direct.stream.getAudioTracks();
    assert.notEqual(source,copy);
    direct.mute();
    assert.equal(copy.enabled,false);
    assert.equal(source.enabled,true);
    direct.close();
    assert.equal(releases,1);
    for(const [tracks,eligible] of [[[generated],true],[[source],false],[[source,generated],true]]){
      const mixed=CaptureSound.bus(ctx,tracks,eligible);
      assert.ok(!mixed.direct);
      mixed.close();
    }
  }finally{
    if(savedStream)global.MediaStream=savedStream;else delete global.MediaStream;
  }
  const monitor=CaptureSound.watch([],()=>null);
  monitor.stop();
  assert.equal(monitor.note({}),'');
  assert.match(monitor.note(timing),/timing skipped near 0:01/);
  assert.match(monitor.note({jumps:[{at:59760}]}),/near 1:00/);
  assert.equal(await VExport.alignAuxiliary(aux,3000,{}),aux);
  assert.equal(await VExport.alignAuxiliary(aux,3000,{...timing,encoded:1200}),aux);
  const paired=await VExport.alignAuxiliary(aux,3000,timing);
  assert.notEqual(paired,aux);
  const repaired=Buffer.from(await paired.arrayBuffer());
  const picture=VExport._demuxMp4(bytesIn).samples,output=VExport._demuxMp4(repaired).samples;
  const sound=VExport._demuxMp4(bytesIn,true).samples;
  assert.deepEqual(output.map(c=>c.data),picture.map(c=>c.data));
  // Walk the two sample tables independently of the writer.
  function checkAacPackets(bytes,firstSilent){
    const second=tag=>bytes.indexOf(tag,bytes.indexOf(tag)+4);
    const sz=second('stsz'),off=second('stco'),n=bytes.readUInt32BE(sz+12);
    const silence=Buffer.from([33,16,4,96,140,28]);
    assert.equal(n,140);
    for(let i=0;i<n;i++){
      const pos=bytes.readUInt32BE(off+12+4*i),size=bytes.readUInt32BE(sz+16+4*i);
      const expected=i<firstSilent?sound[i].data:i<firstSilent+20?silence:sound[i-20].data;
      assert.deepEqual(bytes.subarray(pos,pos+size),expected,'Unexpected AAC packet '+i);
    }
  }
  checkAacPackets(repaired,48);
  // A delayed callback batch catches up with four 2 ms packet spacings
  // before the real gap. No silent AAC frame belongs at the earlier delay.
  const burst=shifted([...Array(8).fill(0),...Array(6).fill(240),182,124,66,8,
    ...Array(7).fill(0),...Array(18).fill(420)]);
  const burstTiming={};
  await VExport.alignRecording(burst,3000,burstTiming);
  const aligned=await VExport.alignAuxiliary(aux,3000,burstTiming);
  checkAacPackets(Buffer.from(await aligned.arrayBuffer()),71);
  assert.deepEqual(burstTiming,{jumps:[{at:1500,shift:420}],encoded:2580});
  console.log('PASS Resume and delayed callbacks preserve audio until the real gap');
  console.log('PASS Paired AAC repair keeps all 87 picture and 120 audio packets in order and fills the missing interval');
  console.log('PASS Correct paired audio callbacks, retain compressed content, skip real gaps and unsupported inputs');
})().catch(e=>{console.error(e);process.exitCode=1});
