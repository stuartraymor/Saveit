'use strict';
// Playwright serializes each evaluate callback into the Electron main process.
// Electron 33 has synchronous NativeImage methods. Electron 45 uses ClipboardItem and Blob.
const readText=app=>app.evaluate(async({clipboard})=>await clipboard.readText());
const writeText=(app,text)=>app.evaluate(async({clipboard},value)=>{await clipboard.writeText(value)},text);

const readHtml=app=>app.evaluate(async({clipboard})=>{
  if(typeof clipboard.readHTML==='function')return clipboard.readHTML();
  const item=(await clipboard.read()).find(i=>i.types.includes('text/html'));
  return item?(await item.getType('text/html')).text():'';
});

const read=app=>app.evaluate(async({clipboard,nativeImage})=>{
  let image,formats;
  if(typeof clipboard.readImage==='function'){
    image=clipboard.readImage();
    formats=clipboard.availableFormats();
  }else{
    const items=await clipboard.read();
    formats=items.flatMap(item=>item.types);
    for(const type of ['image/png','image/jpeg']){
      const item=items.find(i=>i.types.includes(type));
      if(!item)continue;
      const blob=await item.getType(type);
      image=nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
      break;
    }
  }
  const empty=!image||image.isEmpty();
  const {width:w,height:h}=empty?{width:0,height:0}:image.getSize();
  return {w,h,empty,formats,text:await clipboard.readText()};
});

async function size(app){
  const {w,h,empty}=await read(app);
  return empty?null:{width:w,height:h};
}

// Accept a fixture path or the dimensions and BGRA colour of a solid bitmap.
const writeImage=(app,source)=>app.evaluate(async({clipboard,nativeImage,ClipboardItem},fixture)=>{
  let image;
  if(typeof fixture==='string')image=nativeImage.createFromPath(fixture);
  else{
    const {width,height,bgra}=fixture;
    const pixels=Buffer.alloc(width*height*4,Buffer.from(bgra));
    image=nativeImage.createFromBitmap(pixels,{width,height});
  }
  if(image.isEmpty())throw Error('Could not load the test clipboard image');
  if(typeof clipboard.writeImage==='function'){clipboard.writeImage(image);return}
  const png=new Blob([image.toPNG()],{type:'image/png'});
  await clipboard.write([new ClipboardItem({'image/png':png})]);
},source);

module.exports={read,size,readHtml,readText,writeText,writeImage};
