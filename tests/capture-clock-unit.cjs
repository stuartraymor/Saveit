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
  const second=tag=>repaired.indexOf(tag,repaired.indexOf(tag)+4);
  const sz=second('stsz'),off=second('stco'),n=repaired.readUInt32BE(sz+12);
  assert.equal(n,140);
  for(let i=0;i<n;i++){
    const pos=repaired.readUInt32BE(off+12+4*i),size=repaired.readUInt32BE(sz+16+4*i);
    const expected=i<48?sound[i].data:i<68?Buffer.from([33,16,4,96,140,28]):sound[i-20].data;
    assert.deepEqual(repaired.subarray(pos,pos+size),expected);
  }
  console.log('PASS Paired AAC repair keeps all 87 picture and 120 audio packets in order and fills the missing interval');
  console.log('PASS Correct paired audio callbacks, retain compressed content, skip real gaps and unsupported inputs');
})().catch(e=>{console.error(e);process.exitCode=1});
