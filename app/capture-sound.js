// Keep the recorder supplied by the audio rendering thread even when a device
// stalls. A source gap then occupies its real position, rather than shortening
// AAC or moving the second microphone ahead of the first. No speaker output.
(function(root){
'use strict';
function bus(ctx,tracks,singleMic=false){
  // A physical microphone already supplies a stable device clock. Passing
  // it through a second clock can insert zero blocks even with every frame
  // present. Keep a separate track so replacing the stream's inputs and
  // muting at Stop do not disturb the input monitor.
  // Generated tracks can have a deviceId too. Only a physical capture
  // endpoint supplies an audio device group in the supported runtimes.
  const mic=tracks[0],device=singleMic&&tracks.length===1&&mic.getSettings?.();
  if(device?.deviceId&&device.groupId){
    const copy=mic.clone();
    return {stream:new MediaStream([copy]),direct:true,ready:async()=>{},
      mute(){copy.enabled=false},close(){copy.stop()}};
  }
  const output=ctx.createMediaStreamDestination(),sources=[];
  if(tracks.length===1&&tracks[0].getSettings?.().channelCount===1)output.channelCount=1;
  for(const track of tracks){
    const source=ctx.createMediaStreamSource(new MediaStream([track]));
    source.connect(output);sources.push(source);
  }
  // resume() can resolve before the first render quantum on a cold device.
  const start=ctx.currentTime;
  const ready=async()=>{
    const deadline=performance.now()+4000;
    while(ctx.currentTime-start<.06){
      if(ctx.state==='closed'||performance.now()>deadline)throw Error('Audio clock did not start');
      await new Promise(r=>setTimeout(r,10));
    }
  };
  return {stream:output.stream,ready,close(){
    sources.forEach(n=>n.disconnect());output.stream.getTracks().forEach(t=>t.stop());
  }};
}
// Inspect delivery timestamps, not amplitude. A quiet speaker is not a dropout.
// This optional tap never forwards samples to the recorder or holds up the mix.
function watch(tracks,elapsed){
  let stopped=false,epoch=0,first=null;
  const readers=[],listeners=[];
  function report(at){
    if(!stopped&&at!=null&&at>=0&&(first==null||at<first))first=at;
  }
  async function inspect(reader){
    let origin,expected=0,prevEpoch=-1,late=0,start=0;
    while(!stopped){
      const {value:data,done}=await reader.read();if(done)break;
      const t=data.timestamp/1e6,d=data.numberOfFrames/data.sampleRate;data.close();
      const now=elapsed();
      if(now==null||prevEpoch!==epoch||origin==null||t<origin){
        origin=t;expected=0;prevEpoch=epoch;late=0;
      }
      // Allow short callback bursts to catch up before reporting a loss.
      if(now!=null&&t-origin-expected>.06){
        if(!late)start=Math.max(0,now-(t-origin-expected));
        if(++late===4){report(start);origin=t;expected=0;late=0}
      }else late=0;
      expected+=d;
    }
  }
  for(const track of tracks){
    const lost=()=>report(elapsed());
    for(const name of ['ended','mute']){
      track.addEventListener(name,lost);listeners.push(()=>track.removeEventListener(name,lost));
    }
    if(typeof MediaStreamTrackProcessor!=='undefined')try{
      const reader=new MediaStreamTrackProcessor({track,maxBufferSize:100}).readable.getReader();
      readers.push(reader);inspect(reader).catch(()=>{});
    }catch(_){/* Some runtimes only expose video frames. */}
  }
  return {
    reset(){epoch++},
    stop(){if(stopped)return;stopped=true;listeners.forEach(remove=>remove());readers.forEach(r=>r.cancel().catch(()=>{}))},
    note(timing){
      // The encoded clock can skip a block even when input kept arriving.
      const gap=timing?.jumps?.[0]?.at/1000;
      const clockGap=Number.isFinite(gap)&&gap>=0&&(first==null||gap<first);
      if(!clockGap&&first==null)return '';
      const sec=Math.round(clockGap?gap:first);
      return (clockGap?'Audio timing skipped near ':'Audio input was interrupted near ')+Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0')+'. Review that section before sharing.'}
  };
}
// No monitoring to the speakers. Use the silent render clock so a slow or
// changing output device cannot stall capture. A 60 ms buffer spans one
// normal Opus packet and gives the audio thread room under encoder load.
function clock(){return new AudioContext({sampleRate:48000,sinkId:{type:'none'},latencyHint:.060})}
root.CaptureSound={clock,bus,watch};
})(window);
