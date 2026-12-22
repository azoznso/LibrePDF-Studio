// Estimate paper colour from the perimeter and remove nearby colours in RGBA pixels.
export function estimateBackground(data,w,h){
 const samples=[[],[],[]],step=Math.max(1,Math.floor(Math.max(w,h)/240));
 const add=(x,y)=>{const i=(y*w+x)*4;if(data[i+3]<220)return;for(let j=0;j<3;j++)samples[j].push(data[i+j])};
 for(let x=0;x<w;x+=step){add(x,0);add(x,h-1)}
 for(let y=0;y<h;y+=step){add(0,y);add(w-1,y)}
 return samples.map(a=>a.length?a.sort((x,y)=>x-y)[Math.floor(a.length/2)]:255)
}
export function removeBackground(data,w,h,tolerance){
 const bg=estimateBackground(data,w,h),out=new Uint8ClampedArray(data),lo=tolerance*.30,hi=Math.max(lo+1,tolerance*1.45);
 let left=w,top=h,right=-1,bottom=-1;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=(y*w+x)*4,originalAlpha=data[i+3]/255;
  if(!originalAlpha)continue;
  const delta=Math.max(Math.abs(data[i]-bg[0]),Math.abs(data[i+1]-bg[1]),Math.abs(data[i+2]-bg[2]));
  const t=Math.max(0,Math.min(1,(delta-lo)/(hi-lo))),a=t*t*(3-2*t);
  out[i+3]=Math.round(data[i+3]*a);
  if(a>0&&a<1){for(let k=0;k<3;k++)out[i+k]=Math.max(0,Math.min(255,(data[i+k]-(1-a)*bg[k])/a))}
  if(out[i+3]>8){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y)}
 }
 if(right<left)return {data:out,bounds:null};
 const pad=Math.max(3,Math.round(Math.max(w,h)*.012));
 left=Math.max(0,left-pad);top=Math.max(0,top-pad);right=Math.min(w-1,right+pad);bottom=Math.min(h-1,bottom+pad);
 return {data:out,bounds:{x:left,y:top,w:right-left+1,h:bottom-top+1}};
}
