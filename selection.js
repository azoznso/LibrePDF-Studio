function distance(p,a,b){const x=b.x-a.x,y=b.y-a.y,d=x*x+y*y,t=d?Math.max(0,Math.min(1,((p.x-a.x)*x+(p.y-a.y)*y)/d)):0;return Math.hypot(p.x-a.x-t*x,p.y-a.y-t*y)}
export function annotationHit(a,point,b,zoom){
 const t=Math.max(1,5/zoom),inside=point.x>=b.x-t&&point.x<=b.x+b.w+t&&point.y>=b.y-t&&point.y<=b.y+b.h+t;
 if(!inside)return 0;
 if(a.type==='pen'&&a.points?.length){if(a.points.length===1)return Math.hypot(point.x-a.points[0].x,point.y-a.points[0].y)<=t+Number(a.stroke||1)/2?2:0;return a.points.some((p,i)=>i&&distance(point,a.points[i-1],p)<=t+Number(a.stroke||1)/2)?2:0}
 if(a.type==='rect'&&a.shape==='line')return distance(point,{x:a.x,y:a.y},{x:a.x+a.w,y:a.y+a.h})<=t+Number(a.stroke||1)/2?2:0;
 if(a.type==='rect'&&!a.fill&&a.shape!=='table'){const edge=Math.min(Math.abs(point.x-b.x),Math.abs(point.x-b.x-b.w),Math.abs(point.y-b.y),Math.abs(point.y-b.y-b.h));return edge<=t+Number(a.stroke||1)/2?2:1}
 return 2;
}
