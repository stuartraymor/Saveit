// Exercise sample counts from a long training video without encoding the media in this unit test.
const assert=require('node:assert/strict');
global.window=global;
require('../app/vexport.js');
(async()=>{
 const data=new Uint8Array([0x12,0x34,0x56,0x78]);
 const n=100000;
 // Alternate durations and mark all frames as sync samples to stress all four tables.
 const chunks=Array.from({length:n},(_,i)=>({data,key:true,ts:i*40000,dur:i%2?39900:40100}));
 const blob=VExport.mp4({
   video:{w:640,h:360,avcC:new Uint8Array(8),chunks},
   audio:{rate:48000,channels:2,codec:'aac',asc:new Uint8Array([17,144]),chunks},
   durationMs:n*40
 });
 const b=Buffer.from(await blob.arrayBuffer()),mdat=b.indexOf('mdat')+4;
 assert.equal(b.length-mdat,n*2*data.length);
 const find=name=>{const at=b.indexOf(name);assert.ok(at>0,name);return at};
 const stts=find('stts'),stsz=find('stsz'),stss=find('stss'),stco=find('stco');
 assert.equal(b.readUInt32BE(stts+8),n);
 assert.equal(b.readUInt32BE(stts+12+(n-1)*8),1);
 assert.equal(b.readUInt32BE(stts+16+(n-1)*8),3591);
 assert.equal(b.readUInt32BE(stsz+12),n);
 assert.equal(b.readUInt32BE(stsz+16+(n-1)*4),4);
 assert.equal(b.readUInt32BE(stss+8),n);
 assert.equal(b.readUInt32BE(stss+12+(n-1)*4),n);
 assert.equal(b.readUInt32BE(stco+8),n);
 assert.equal(b.readUInt32BE(stco+12),mdat);
 assert.equal(b.readUInt32BE(stco+12+(n-1)*4),b.length-8);
 const audioOffsets=b.indexOf('stco',stco+4);
 assert.ok(audioOffsets>stco);
 assert.equal(b.readUInt32BE(audioOffsets+12+(n-1)*4),b.length-4);
 console.log('PASS 100,000 video and 100,000 audio samples with variable durations, offsets, sync frames and sizes');
})().catch(e=>{console.error(e);process.exitCode=1});
