import {tableDividers,localTablePoint} from './table-geometry.js';
const dimension=(a,axis)=>Math.max(1,Math.min(50,Math.round(Number(a[axis])||(axis==='rows'?4:3))));
const edges=(a,axis)=>[0,...tableDividers(dimension(a,axis),a[axis+'Breaks']),1];
export function cellBounds(a,b,row,col){
 const xs=edges(a,'cols'),ys=edges(a,'rows');
 if(row<0||col<0||row>=ys.length-1||col>=xs.length-1)return null;
 return {x:b.x+xs[col]*b.w,y:b.y+ys[row]*b.h,w:(xs[col+1]-xs[col])*b.w,h:(ys[row+1]-ys[row])*b.h};
}
export function tableCellAt(a,b,p){
 if(!b.w||!b.h)return null;
 const q=localTablePoint(a,b,p),x=(q.x-b.x)/b.w,y=(q.y-b.y)/b.h;
 if(x<0||x>1||y<0||y>1)return null;
 const xs=edges(a,'cols'),ys=edges(a,'rows');
 let col=xs.findIndex((v,i)=>i>0&&x<=v)-1,row=ys.findIndex((v,i)=>i>0&&y<=v)-1;
 return row>=0&&col>=0?{row,col}:null;
}
export function cellFont(a){return ['Arial','Georgia','Courier New','Verdana','Times New Roman','Trebuchet MS'].includes(a.tableFont)?a.tableFont:'Arial'}
function wrapLines(c,text,width){
 const lines=[];
 for(const paragraph of String(text).replace(/\r/g,'').split('\n')){
  if(!paragraph){lines.push('');continue}
  let line='';
  // Preserve whitespace within lines, and break otherwise unfit long words.
  for(const token of paragraph.match(/\S+|\s+/gu)||[]){
   if(!line&&/^\s+$/u.test(token))continue;
   if(c.measureText(line+token).width<=width){line+=token;continue}
   if(line.trimEnd()){lines.push(line.trimEnd());line=''}
   if(/^\s+$/u.test(token))continue;
   for(const char of Array.from(token)){if(line&&c.measureText(line+char).width>width){lines.push(line);line=''}line+=char}
  }
  lines.push(line.trimEnd());
 }
 return lines;
}
export function fitCellText(c,text,b,font,maxSize=72){
 const pad=Math.min(4,b.w*.08,b.h*.10),width=Math.max(.1,b.w-pad*2),height=Math.max(.1,b.h-pad*2);
 const evaluate=size=>{c.font=size+'px "'+font+'"';const lines=wrapLines(c,text,width),lineHeight=size*1.17;return {size,lines,lineHeight,pad,valid:lines.length*lineHeight<=height+1e-6&&lines.every(line=>c.measureText(line).width<=width+1e-6)}};
 let hi=Math.max(.15,Math.min(maxSize,height/1.17)),lo=.15,best=evaluate(lo);
 if(!text)return evaluate(Math.min(hi,14));
 const high=evaluate(hi);if(high.valid)return high;
 for(let i=0;i<14;i++){const mid=(lo+hi)/2,fit=evaluate(mid);if(fit.valid){best=fit;lo=mid}else hi=mid}
 return best;
}
export function drawTableText(c,a,b){
 if(!a.cells)return;
 const font=cellFont(a),align=['left','center','right'].includes(a.tableAlign)?a.tableAlign:'center';
 for(const [key,value] of Object.entries(a.cells)){
  if(typeof value!=='string'||!value.trim())continue;
  const [row,col]=key.split(':').map(Number),cell=cellBounds(a,b,row,col);
  if(!cell||cell.w<=0||cell.h<=0)continue;
  c.save();
  c.beginPath();c.rect(cell.x,cell.y,cell.w,cell.h);c.clip();
  const fit=fitCellText(c,value,cell,font);
  c.font=fit.size+'px "'+font+'"';c.textBaseline='middle';c.textAlign=align;c.fillStyle=a.tableTextColor||'#172033';
  const x=align==='left'?cell.x+fit.pad:align==='right'?cell.x+cell.w-fit.pad:cell.x+cell.w/2;
  const y=cell.y+(cell.h-fit.lines.length*fit.lineHeight)/2+fit.lineHeight/2;
  fit.lines.forEach((line,i)=>c.fillText(line,x,y+i*fit.lineHeight));
  c.restore();
 }
}
