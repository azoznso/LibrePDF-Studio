const mul=(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
export function nativeRegions(content,viewport){
 const result=[];
 for(const item of content.items){
  if(!item.str?.trim()||!item.transform)continue;
  const t=mul(viewport.transform,item.transform),height=Math.hypot(t[2],t[3]),width=Math.abs(item.width*viewport.scale);
  if(!height||!width||Math.abs(t[1])>height*.15||t[0]<=0)continue; // horizontal text only
  const font=content.styles[item.fontName]||{},ascent=Number.isFinite(font.ascent)?font.ascent:.83,descent=Number.isFinite(font.descent)?font.descent:-.2;
  const y=t[5]-height*ascent,h=Math.max(height*(ascent-descent),height*.8);
  const family=font.fontFamily?.includes('monospace')?'Courier New':font.fontFamily?.includes('sans')?'Arial':font.fontFamily?.includes('serif')?'Georgia':'Arial';
  result.push({id:'native-'+result.length,text:item.str,x:t[4],y,w:width,h,size:height,font:family});
 }
 // Adjacent spans on the same baseline behave like a single editable line.
 const out=[];
 for(const r of result){const p=out.at(-1),gap=p?r.x-p.x-p.w:Infinity;
  if(p&&Math.abs(r.y-p.y)<Math.min(p.h,r.h)*.23&&Math.abs(r.size-p.size)<p.size*.18&&gap>=-1&&gap<r.size*.75){p.text+=(gap>r.size*.15&&!/\s$/.test(p.text)&&!/^\s/.test(r.text)?' ':'')+r.text;p.w=Math.max(p.w,r.x+r.w-p.x);p.h=Math.max(p.h,r.y+r.h-p.y)}
  else out.push({...r});
 }
 return out;
}
export function ocrRegions(data,scale){
 const lines=data.lines||data.blocks?.flatMap(b=>b.paragraphs?.flatMap(p=>p.lines||[])||[])||[];
 return lines.filter(l=>l.text?.trim()&&l.bbox&&l.bbox.x1>l.bbox.x0&&l.bbox.y1>l.bbox.y0).map((l,i)=>({id:'ocr-'+i,text:l.text.trim(),x:l.bbox.x0/scale,y:l.bbox.y0/scale,w:(l.bbox.x1-l.bbox.x0)/scale,h:(l.bbox.y1-l.bbox.y0)/scale,size:(l.bbox.y1-l.bbox.y0)/scale*1.4,font:'Arial',confidence:l.confidence}));
}
export function regionHit(regions,p,zoom){
 const tolerance=3/zoom;
 return regions.filter(r=>p.x>=r.x-tolerance&&p.x<=r.x+r.w+tolerance&&p.y>=r.y-tolerance&&p.y<=r.y+r.h+tolerance).sort((a,b)=>a.w*a.h-b.w*b.h)[0]||null;
}
export function drawReplacement(c,a){
 c.save();const pad=a.pad??.65;
 c.globalAlpha=1;c.fillStyle=a.background||'#fff';c.fillRect(a.x-pad,a.y-pad,a.w+pad*2,a.h+pad*2);
 if(a.text){c.beginPath();c.rect(a.x,a.y,a.w,a.h);c.clip();c.fillStyle=a.color||'#172033';c.textBaseline='alphabetic';let size=Math.max(1,a.size||a.h);const setFont=()=>{c.font=Math.max(.5,size)+'px "'+(a.font||'Arial')+'"'};setFont();let m=c.measureText(a.text);const glyphHeight=(m.actualBoundingBoxAscent||size*.8)+(m.actualBoundingBoxDescent||0);size*=Math.min(1,m.width?a.w/m.width:1,glyphHeight?a.h/glyphHeight:1);setFont();m=c.measureText(a.text);const ascent=m.actualBoundingBoxAscent||size*.8,descent=m.actualBoundingBoxDescent||0;const rtl=/^[\s\d\p{P}]*[\u0600-\u08ff]/u.test(a.text);c.direction=rtl?'rtl':'ltr';c.textAlign=rtl?'right':'left';c.fillText(a.text,rtl?a.x+a.w:a.x,a.y+(a.h-ascent-descent)/2+ascent)}
 c.restore();
}
export async function makeOcrWorker(language,logger){
 if(!window.Tesseract)await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=new URL('./vendor/ocr/tesseract.min.js',import.meta.url).href;script.onload=resolve;script.onerror=()=>reject(Error('Moteur OCR indisponible'));document.head.append(script)});
 const dir=new URL('./vendor/ocr/',import.meta.url);
 return window.Tesseract.createWorker(language,1,{workerPath:new URL('worker.min.js',dir).href,corePath:new URL('tesseract-core-lstm.wasm.js',dir).href,langPath:new URL('lang/',dir).href,workerBlobURL:false,logger});
}

// PaddleOCR uses the same editable-region schema as Tesseract.
export async function makePaddleWorker(language){
 const api=window.libreDesktop;
 if(!api?.paddleStart)throw Error('PaddleOCR est disponible dans la version portable.');
 await api.paddleStart(({fra:'latin','fra+eng':'latin',eng:'en',ara:'ar'})[language]);
 return {
  async recognize(canvas){
   const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Conversion PNG impossible')),'image/png'));
   return {data:await api.paddleRecognize(new Uint8Array(await blob.arrayBuffer()))};
  },
  terminate:()=>api.paddleStop()
 };
}
