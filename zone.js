export function zonePath(g,z){
 g.beginPath();
 if(z.kind==='rect')g.rect(z.x,z.y,z.w,z.h);
 else if(z.kind==='circle')g.arc(z.x+z.w/2,z.y+z.h/2,z.w/2,0,Math.PI*2);
 else {z.points.forEach((p,i)=>i?g.lineTo(p.x,p.y):g.moveTo(p.x,p.y));if(z.closed!==false)g.closePath()}
}
export function zoneBounds(z){
 if(z.kind!=='polygon')return {x:z.x,y:z.y,w:z.w,h:z.h};
 const xs=z.points.map(p=>p.x),ys=z.points.map(p=>p.y),x=Math.min(...xs),y=Math.min(...ys);
 return {x,y,w:Math.max(...xs)-x,h:Math.max(...ys)-y};
}
export function dragZone(kind,a,b){
 let dx=b.x-a.x,dy=b.y-a.y;if(kind==='circle'){const d=Math.min(Math.abs(dx),Math.abs(dy));dx=Math.sign(dx)*d;dy=Math.sign(dy)*d}
 return {kind,x:Math.min(a.x,a.x+dx),y:Math.min(a.y,a.y+dy),w:Math.abs(dx),h:Math.abs(dy)};
}
