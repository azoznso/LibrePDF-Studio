// Geometry in canonical PDF page coordinates, before page zoom or page rotation.
export const clampAngle=a=>((a%360)+360)%360;
export const centerOf=b=>({x:b.x+b.w/2,y:b.y+b.h/2});
export function rotatePoint(p,center,degrees){
 const a=degrees*Math.PI/180,c=Math.cos(a),s=Math.sin(a),x=p.x-center.x,y=p.y-center.y;
 return {x:center.x+x*c-y*s,y:center.y+x*s+y*c};
}
export function shapeFrame(b,zoom=1){
 const c=centerOf(b),w=Math.max(b.w,16/zoom),h=Math.max(b.h,16/zoom);
 return {x:c.x-w/2,y:c.y-h/2,w,h};
}
export function handles(frame,angle,zoom){
 const c=centerOf(frame),points=[];
 for(const y of [-1,0,1])for(const x of [-1,0,1])if(x||y){
  const local={x:c.x+x*frame.w/2,y:c.y+y*frame.h/2};
  points.push({...rotatePoint(local,c,angle),hx:x,hy:y,kind:'resize'});
 }
 points.push({...rotatePoint({x:c.x,y:frame.y-28/zoom},c,angle),kind:'rotate'});
 return points;
}
export function rotationFromDrag(originalAngle,start,point,center,snap=false){
 const initial=Math.atan2(start.y-center.y,start.x-center.x),end=Math.atan2(point.y-center.y,point.x-center.x);
 let a=originalAngle+(end-initial)*180/Math.PI;
 if(snap)a=Math.round(a/15)*15;
 return clampAngle(a);
}
export function resizeFromDrag(original,frame,handle,start,point,keepRatio=false){
 const c=centerOf(frame),angle=original.angle||0;
 const a=rotatePoint(start,c,-angle),b=rotatePoint(point,c,-angle);
 const dx=b.x-a.x,dy=b.y-a.y,{hx,hy}=handle;
 let w=hx?Math.max(3,frame.w+hx*dx):frame.w;
 let h=hy?Math.max(3,frame.h+hy*dy):frame.h;
 if(keepRatio&&hx&&hy){const sx=w/frame.w,sy=h/frame.h;const factor=Math.abs(sx-1)>Math.abs(sy-1)?sx:sy;w=frame.w*factor;h=frame.h*factor}
 const sx=w/frame.w,sy=h/frame.h;
 const newLocalCenter={x:c.x+hx*(w-frame.w)/2,y:c.y+hy*(h-frame.h)/2};
 const nextCenter=rotatePoint(newLocalCenter,c,angle);
 const scalePoint=p=>({x:nextCenter.x+(p.x-c.x)*sx,y:nextCenter.y+(p.y-c.y)*sy});
 if(original.points?.length&&(!Number.isFinite(original.w)||!Number.isFinite(original.h)))return {...original,points:original.points.map(scalePoint)};
 const origin=scalePoint({x:original.x,y:original.y});
 return {...original,x:origin.x,y:origin.y,w:original.w*sx,h:original.h*sy};
}
