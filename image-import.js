export const supportedFile = name => /\.(pdf|jpe?g|png|tiff?)$/i.test(name);
export const pdfName = name => name.replace(/\.(jpe?g|png|tiff?)$/i,'.pdf');
const reverseByte=b=>{b=((b&0x55)<<1)|((b>>1)&0x55);b=((b&0x33)<<2)|((b>>2)&0x33);return ((b<<4)|(b>>4))&255};
function unpackBits(data,expected){
 const out=new Uint8Array(expected);let p=0,q=0;
 while(p<data.length&&q<expected){const n=data[p++];if(n<128){const len=n+1;out.set(data.subarray(p,p+Math.min(len,expected-q)),q);p+=len;q+=len}else if(n>128){const len=257-n;out.fill(data[p++],q,Math.min(q+len,expected));q+=len}}
 if(q<expected)throw Error('TIFF PackBits incomplet');return out;
}
export function readTiff(bytes){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),le=v.getUint16(0)===0x4949;
 if(!le&&v.getUint16(0)!==0x4d4d)throw Error('En-tête TIFF invalide');
 const u16=o=>v.getUint16(o,le),u32=o=>v.getUint32(o,le);
 if(u16(2)!==42)throw Error('BigTIFF non pris en charge');
 const result=[],visited=new Set();let offset=u32(4);
 while(offset){if(visited.has(offset)||result.length>=500)throw Error('TIFF invalide ou trop de pages');visited.add(offset);const n=u16(offset),tags=new Map();
 for(let i=0;i<n;i++){const e=offset+2+i*12,tag=u16(e),type=u16(e+2),count=u32(e+4),size={1:1,2:1,3:2,4:4,5:8,7:1}[type];if(!size||count>10000000)continue;const start=count*size<=4?e+8:u32(e+8);if(start+count*size>bytes.length)throw Error('TIFF tronqué');if(type===7){tags.set(tag,bytes.slice(start,start+count));continue}const values=[];for(let j=0;j<count;j++){const pos=start+j*size;values.push(type===3?u16(pos):type===4?u32(pos):type===5?u32(pos)/u32(pos+4):bytes[pos])}tags.set(tag,values)}
 offset=u32(offset+2+n*12);result.push(tags);
 }
 return result;
}
async function tiffToPdf(bytes,lib){
 const doc=await lib.PDFDocument.create();
 for(const t of readTiff(bytes)){
  const get=(k,d)=>t.get(k)?.[0]??d;
  const w=get(256,0),h=get(257,0),bits=get(258,1),compression=get(259,1),photo=get(262,0),samples=get(277,1),rows=get(278,h),predictor=get(317,1),orient=get(274,1),fill=get(266,1),offsets=t.get(273),lengths=t.get(279);
  if(!w||!h||w*h>160000000||!rows||!offsets?.length||offsets.length!==lengths?.length||get(284,1)!==1||![1,2,4,8].includes(bits)||![0,1,2,3].includes(photo)||!(samples===1||samples===3&&photo===2)||t.get(258)?.some(b=>b!==bits)||![1,3,6,8].includes(orient))throw Error('Organisation TIFF non prise en charge');
  const unit=get(296,2),factor=unit===3?2.54:1,rx=get(282,96)*factor,ry=get(283,96)*factor;
  const pw=w*72/(rx>0&&unit!==1?rx:96),ph=h*72/(ry>0&&unit!==1?ry:96);
  const page=doc.addPage([pw,ph]);if(orient!==1)page.setRotation(lib.degrees({3:180,6:90,8:270}[orient]));
  let colorSpace=lib.PDFName.of(photo===2?'DeviceRGB':'DeviceGray');
  if(photo===3){const palette=t.get(320),n=2**bits;if(!palette||palette.length!==n*3)throw Error('Palette TIFF invalide');const rgb=new Uint8Array(n*3);for(let i=0;i<n;i++){rgb[i*3]=palette[i]>>8;rgb[i*3+1]=palette[i+n]>>8;rgb[i*3+2]=palette[i+2*n]>>8}colorSpace=doc.context.obj([lib.PDFName.of('Indexed'),lib.PDFName.of('DeviceRGB'),n-1,lib.PDFHexString.of(Array.from(rgb,b=>b.toString(16).padStart(2,'0')).join(''))])}
  let y=0;
  for(let i=0;i<offsets.length&&y<h;i++){
   const height=Math.min(rows,h-y),start=offsets[i],end=start+lengths[i];if(end>bytes.length)throw Error('TIFF tronqué');
   let data=bytes.slice(start,end),filter=null,params=null,decode=photo===0?[1,0]:null;
   if(fill===2)data=data.map(reverseByte);
   if(compression===32773)data=unpackBits(data,Math.ceil(w*samples*bits/8)*height);
   else if(compression===5||compression===8||compression===32946){filter=compression===5?'LZWDecode':'FlateDecode';params={Predictor:predictor===2?2:1,Colors:samples,BitsPerComponent:bits,Columns:w};if(compression===5)params.EarlyChange=1}
   else if(compression===3||compression===4){filter='CCITTFaxDecode';const opts=get(292,0);params={K:compression===4?-1:opts&1?1:0,Columns:w,Rows:height,BlackIs1:photo===1,EndOfBlock:false,EndOfLine:compression===3,EncodedByteAlign:!!(opts&4)};decode=null}
   else if(compression===7){filter='DCTDecode';const tables=t.get(347);if(tables?.length>4&&data[0]===255&&data[1]===216){const merged=new Uint8Array(tables.length+data.length-4);merged.set(tables.subarray(0,tables.length-2));merged.set(data.subarray(2),tables.length-2);data=merged}}
   else if(compression!==1)throw Error('Compression TIFF non prise en charge : '+compression);
   const attrs={Type:'XObject',Subtype:'Image',Width:w,Height:height,BitsPerComponent:bits,ColorSpace:colorSpace};
   if(filter)attrs.Filter=filter;if(params)attrs.DecodeParms=params;if(decode)attrs.Decode=decode;
   const stream=doc.context.stream(data,attrs),ref=doc.context.register(stream),name=page.node.newXObject('Image',ref),sh=ph*height/h;
   page.pushOperators(lib.pushGraphicsState(),lib.concatTransformationMatrix(pw,0,0,sh,0,ph*(h-y-height)/h),lib.drawObject(name),lib.popGraphicsState());y+=height;
  }
  if(y!==h)throw Error('TIFF incomplet');
 }
 if(!doc.getPageCount())throw Error('TIFF vide');return doc.save();
}
export async function fileToPdf(file,lib){
 const bytes=new Uint8Array(await file.arrayBuffer());if(/\.pdf$/i.test(file.name))return bytes;
 if(/\.tiff?$/i.test(file.name))return tiffToPdf(bytes,lib);
 const doc=await lib.PDFDocument.create(),img=/\.jpe?g$/i.test(file.name)?await doc.embedJpg(bytes):await doc.embedPng(bytes);
 const scale=Math.min(.75,14400/Math.max(img.width,img.height)),w=img.width*scale,h=img.height*scale;
 doc.addPage([w,h]).drawImage(img,{x:0,y:0,width:w,height:h});return doc.save();
}
