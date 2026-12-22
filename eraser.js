// Opaque circular or square brush. Coordinates and size are PDF points.
function convexHull(points){
 points.sort((a,b)=>a.x-b.x||a.y-b.y);
 const cross=(o,a,b)=>(a.x-o.x)*(b.y-o.y)-(a.y-o.y)*(b.x-o.x);
 const lower=[],upper=[];
 for(const p of points){while(lower.length>=2&&cross(lower.at(-2),lower.at(-1),p)<=0)lower.pop();lower.push(p)}
 for(let i=points.length-1;i>=0;i--){const p=points[i];while(upper.length>=2&&cross(upper.at(-2),upper.at(-1),p)<=0)upper.pop();upper.push(p)}
 lower.pop();upper.pop();return lower.concat(upper)
}
export function drawEraser(c,a){
 const points=a.points;if(!points?.length)return;
 const r=a.size/2;c.save();c.globalAlpha=1;c.globalCompositeOperation='source-over';c.fillStyle=a.color;c.strokeStyle=a.color;
 if(a.brush==='square'){
  const corners=p=>[{x:p.x-r,y:p.y-r},{x:p.x+r,y:p.y-r},{x:p.x+r,y:p.y+r},{x:p.x-r,y:p.y+r}];
  c.fillRect(points[0].x-r,points[0].y-r,a.size,a.size);
  for(let i=1;i<points.length;i++){const hull=convexHull([...corners(points[i-1]),...corners(points[i])]);if(hull.length<3)continue;c.beginPath();hull.forEach((p,j)=>j?c.lineTo(p.x,p.y):c.moveTo(p.x,p.y));c.closePath();c.fill()}
 }else{
  c.beginPath();c.arc(points[0].x,points[0].y,r,0,Math.PI*2);c.fill();
  if(points.length>1){c.beginPath();points.forEach((p,i)=>i?c.lineTo(p.x,p.y):c.moveTo(p.x,p.y));c.lineWidth=a.size;c.lineCap='round';c.lineJoin='round';c.stroke()}
 }
 c.restore()
}
export function compositeColor(base,overlay){
 const alpha=overlay[3]/255;
 return '#'+[0,1,2].map(i=>Math.round(overlay[i]*alpha+base[i]*(1-alpha)).toString(16).padStart(2,'0')).join('')
}

// A square brush sweeps an axis-aligned square along each segment. For text
// regions a conservative expanded rectangle also covers the circular brush,
// so even partially covered strings are unavailable to selection.
function segmentIntersectsBox(a,b,l,t,r,bot){
 let lo=0,hi=1;
 for(const [p,d,min,max] of [[a.x,b.x-a.x,l,r],[a.y,b.y-a.y,t,bot]]){
  if(Math.abs(d)<1e-10){if(p<min||p>max)return false;continue}
  let x=(min-p)/d,y=(max-p)/d;if(x>y)[x,y]=[y,x];lo=Math.max(lo,x);hi=Math.min(hi,y);if(lo>hi)return false;
 }
 return true;
}
export function eraserIntersectsRect(stroke,rect){
 const pts=stroke.points;if(!pts?.length)return false;
 const r=stroke.size/2,l=rect.x-r,t=rect.y-r,rr=rect.x+rect.w+r,b=rect.y+rect.h+r;
 for(let i=0;i<pts.length;i++)if(segmentIntersectsBox(pts[Math.max(0,i-1)],pts[i],l,t,rr,b))return true;
 return false;
}
export function eraserCoversPoint(stroke,p){
 if(stroke.brush==='square')return eraserIntersectsRect(stroke,{...p,w:0,h:0});
 const pts=stroke.points||[],r=stroke.size/2;
 for(let i=0;i<pts.length;i++){const a=pts[Math.max(0,i-1)],b=pts[i],dx=b.x-a.x,dy=b.y-a.y,d=dx*dx+dy*dy,t=d?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/d)):0;if(Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)<=r)return true}
 return false;
}
