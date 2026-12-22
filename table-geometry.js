import {centerOf,rotatePoint} from './shape-transform.js';
// Internal dividers are expressed in fractions of the table's width or height.
export function tableDividers(count,stored){
 const n=Math.max(1,Math.min(50,Math.round(Number(count)||1)));
 if(Array.isArray(stored)&&stored.length===n-1&&stored.every((v,i)=>Number.isFinite(v)&&v>0&&v<1&&(!i||v>stored[i-1])))return [...stored];
 return Array.from({length:n-1},(_,i)=>(i+1)/n);
}
export function localTablePoint(a,b,p){
 const c=centerOf(b),q=rotatePoint(p,c,-(a.angle||0));
 return {x:a.flipX?2*c.x-q.x:q.x,y:a.flipY?2*c.y-q.y:q.y};
}
export function tableDividerAt(a,b,p,zoom){
 if(!b.w||!b.h)return null;
 const q=localTablePoint(a,b,p),pad=6/zoom;
 if(q.x<b.x-pad||q.x>b.x+b.w+pad||q.y<b.y-pad||q.y>b.y+b.h+pad)return null;
 let best=null,dist=pad;
 for(const axis of ['cols','rows']){
  const vertical=axis==='cols',len=vertical?b.w:b.h,coordinate=vertical?q.x-b.x:q.y-b.y;
  tableDividers(a[axis]??(vertical?3:4),a[axis+'Breaks']).forEach((v,i)=>{
   const d=Math.abs(coordinate-v*len);
   if(d<dist){dist=d;best={axis,index:i}}
  })
 }
 return best;
}
export function moveTableDivider(original,b,divider,start,point){
 const axis=divider.axis,vertical=axis==='cols',len=vertical?b.w:b.h;
 const values=tableDividers(original[axis]??(vertical?3:4),original[axis+'Breaks']),i=divider.index;
 if(!len||i<0||i>=values.length)return values;
 const a=localTablePoint(original,b,start),p=localTablePoint(original,b,point),offset=(vertical?p.x-a.x:p.y-a.y)/len;
 const prev=values[i-1]??0,next=values[i+1]??1,initial=values[i],gap=Math.min(3/len,(next-prev)*.24,initial-prev,next-initial);
 values[i]=Math.max(prev+gap,Math.min(next-gap,initial+offset));return values;
}
