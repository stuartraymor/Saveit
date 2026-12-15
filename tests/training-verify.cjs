// Inspect recorded and exported streams independently of the editor and browser decoder.
// node tests/training-verify.cjs <evidence directory> [recording seconds]
// With --lesson, compare the full-length MP4 after a two-second middle cut to
// the master timestamps. Without it also diagnose the internal AAC take.
const {execFileSync}=require('node:child_process'),path=require('node:path'),assert=require('node:assert/strict');
const out=path.resolve(process.argv[2]),seconds=Number(process.argv[3]||1800);
const ff=process.env.FFMPEG||'ffmpeg',probe=process.env.FFPROBE||'ffprobe';
const failures=[];
const check=(ok,why)=>{if(!ok)failures.push(why)};
const lesson=process.argv.includes('--lesson');
const files=lesson?[['lesson.mp4',seconds-2]]:[['original.mp4',seconds],['original.webm',seconds],['edited.mp4',8]];
for(const [name,duration] of files){
 const file=path.join(out,name);
 const inspect=args=>execFileSync(probe,['-v','error',...args,file],{encoding:'utf8',maxBuffer:64*1024*1024,windowsHide:true});
 const meta=JSON.parse(inspect(['-show_entries','stream=codec_type,codec_name,index,width,height,sample_rate','-of','json']));
 const tracks=meta.streams.map(s=>({...s,count:0,end:0,maxGap:0}));
 for(const row of inspect(['-show_entries','packet=stream_index,pts_time,duration_time','-of','csv=p=0']).split('\n')){
  const [i,t,d]=row.split(',').map(Number);
  if(!Number.isFinite(t))continue;
  const s=tracks[i];s.count++;
  if(t-s.end>s.maxGap){s.maxGap=t-s.end;s.gapAt=t}
  s.end=Math.max(s.end,t+(Number.isFinite(d)?d:0));
 }
 console.log(name,JSON.stringify(tracks));
 const v=tracks.find(s=>s.codec_type==='video'),a=tracks.find(s=>s.codec_type==='audio');
 assert.ok(a&&v,'Expected both audio and video');
 check(v.width===640&&v.height===360,name+' picture dimensions');
 check(Math.abs(a.end-duration)<1&&Math.abs(v.end-duration)<1,name+' track length');
 check(Math.abs(a.end-v.end)<.3,name+' end times differ by more than 300 ms');
 const edited=name.startsWith('edited');
 for(const t of [1,duration/2,duration-1]){
  const decode=args=>execFileSync(ff,['-v','error','-ss',String(t),'-i',file,...args,'pipe:1'],{windowsHide:true,maxBuffer:1024*1024});
  const frame=decode(['-frames:v','1','-pix_fmt','rgb24','-f','rawvideo']);
  let progress=0;
  for(let x=30;x<610;x++){
   const j=(310*640+x)*3;
   if(frame[j+1]>160&&frame[j+2]>130)progress++;
  }
  const wanted=580*(edited?seconds-10+t:lesson&&t>=seconds/2-1?t+2:t)/seconds;
  const audio=decode(['-t','0.5','-ac','1','-ar','48000','-f','s16le']);
  let up=0,energy=0,last=0;
  for(let k=0;k<audio.length;k+=2){
   const value=audio.readInt16LE(k)/32768;
   if(value>0&&last<=0)up++;energy+=value*value;last=value;
  }
  const hz=up*96000/audio.length,rms=Math.sqrt(energy*2/audio.length);
  console.log('Sample',t,'s, bar pixels',progress,'expected',Math.round(wanted),'tone Hz',hz.toFixed(2),'RMS',rms.toFixed(3));
  check(Math.abs(progress-wanted)<Math.max(5,580*.4/seconds),name+' incorrect slide progress at '+t);
  check(audio.length>44000&&rms>.05&&Math.abs(hz-440)<5,name+' tone at '+t);
 }
}
if(lesson){
 // Compare audible gaps with the master packet clock, independently of the
 // implementation's Opus reader. The reference source is a continuous tone.
 const packets=execFileSync(probe,['-v','error','-select_streams','a:0','-show_entries','packet=pts_time,duration_time','-of','csv=p=0',path.join(out,'original.webm')],{encoding:'utf8',maxBuffer:32*1024*1024,windowsHide:true});
 const holes=[];let end=0;
 for(const row of packets.trim().split(/\r?\n/)){
  const [at,d]=row.split(',').map(Number);
  if(!Number.isFinite(at)||!Number.isFinite(d))continue;
  const offset=at>seconds/2+1?2:0;
  if(at-end>=.05&&(at<seconds/2-1||end>seconds/2+1))holes.push([end-offset,at-offset]);
  end=at+d;
 }
 const rate=8000,pcm=execFileSync(ff,['-v','error','-i',path.join(out,'lesson.mp4'),'-vn','-ac','1','-ar',String(rate),'-f','s16le','pipe:1'],{windowsHide:true,maxBuffer:64*1024*1024});
 const gaps=[];let start=null,valid=0,tones=0;
 for(let i=0;i+160<=pcm.length;i+=160){
  const t=i/(rate*2);let amp=0;
  for(let j=i;j<i+160;j+=2)amp=Math.max(amp,Math.abs(pcm.readInt16LE(j)));
  if(amp<655){if(start===null)start=t}
  else if(start!==null){if(t-start>=.06)gaps.push([start,t]);start=null}
 }
 if(start!==null)gaps.push([start,pcm.length/(rate*2)]);
 for(const [a,b] of gaps)check(holes.some(([s,e])=>Math.abs(a-s)<.05&&Math.abs(b-e)<.05),'Unexpected dropout '+a+' to '+b);
 for(const [a,b] of holes)if(b-a>=.10)check(gaps.some(([s,e])=>Math.abs(a-s)<.05&&Math.abs(b-e)<.05),'Missing gap '+a+' to '+b);
 for(let sec=0;sec<Math.floor(seconds-2);sec++){
  let changes=0;
  for(let j=sec*rate*2+2;j<(sec+1)*rate*2&&j<pcm.length;j+=2)if(pcm.readInt16LE(j-2)<=0&&pcm.readInt16LE(j)>0)changes++;
  tones++;if(Math.abs(changes-440)<=4)valid++;
 }
 console.log('Full-track check',JSON.stringify({sourceGapsOver100ms:holes.filter(([a,b])=>b-a>=.1).length,outputGaps:gaps,secondsAtReferencePitch:valid,measuredSeconds:tones}));
 check(valid>tones*.95,'Unexpected change in reference pitch');
}
assert.deepEqual(failures,[]);
console.log('PASS picture, timing and audio checks for '+files.map(f=>f[0]).join(', '));
