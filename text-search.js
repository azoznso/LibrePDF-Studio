export function normalizeSearch(text,caseSensitive=false){
 let value='',map=[],index=0;
 for(const char of String(text)){
  const s=(caseSensitive?char:char.toLocaleLowerCase('fr')).normalize('NFD').replace(/\p{M}/gu,'').replace(/\s/gu,' ');
  for(const c of s){if(c===' '&&value.endsWith(' '))continue;value+=c;for(let i=0;i<c.length;i++)map.push(index)}
  index+=char.length;
 }
 return {value,map};
}
export function quadBounds(quad){
 const xs=quad.map(p=>p.x),ys=quad.map(p=>p.y),x=Math.min(...xs),y=Math.min(...ys);return {x,y,w:Math.max(...xs)-x,h:Math.max(...ys)-y};
}
export const rectQuad=r=>[{x:r.x,y:r.y},{x:r.x+r.w,y:r.y},{x:r.x+r.w,y:r.y+r.h},{x:r.x,y:r.y+r.h}];
const lerp=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
export function findRegionMatches(region,query,caseSensitive=false){
 const text=String(region.text??''),{value,map}=normalizeSearch(text,caseSensitive),needle=normalizeSearch(query,caseSensitive).value.trim(),out=[];
 if(!needle||!value)return out;
 const q=region.quad||rectQuad(region);
 for(let start=value.indexOf(needle);start>=0;start=value.indexOf(needle,start+needle.length)){
  const first=map[start],last=map[start+needle.length-1],end=last+(text.codePointAt(last)>65535?2:1),l=first/Math.max(1,text.length),r=end/Math.max(1,text.length);
  const quad=[lerp(q[0],q[1],l),lerp(q[0],q[1],r),lerp(q[3],q[2],r),lerp(q[3],q[2],l)];out.push({quad,...quadBounds(quad)});
 }
 return out;
}
const mul=(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
// Native editable-line extraction excludes rotated text. Search also supports
// these spans, e.g. vertical dimension labels in a technical drawing.
export function rotatedSearchRegions(content,viewport){
 const out=[];
 for(const item of content.items){
  if(!item.str?.trim()||!item.transform)continue;
  const t=mul(viewport.transform,item.transform),height=Math.hypot(t[2],t[3]),width=Math.abs(item.width*viewport.scale),len=Math.hypot(t[0],t[1]);
  if(!height||!width||!len||(Math.abs(t[1])<=height*.15&&t[0]>0))continue;
  const font=content.styles[item.fontName]||{},ascent=Number.isFinite(font.ascent)?font.ascent:.83,descent=Number.isFinite(font.descent)?font.descent:-.2;
  const a={x:t[4]+t[2]*ascent,y:t[5]+t[3]*ascent},b={x:a.x+t[0]/len*width,y:a.y+t[1]/len*width},dx=t[2]*(descent-ascent),dy=t[3]*(descent-ascent);
  const quad=[a,b,{x:b.x+dx,y:b.y+dy},{x:a.x+dx,y:a.y+dy}];out.push({text:item.str,quad,...quadBounds(quad)});
 }
 return out;
}
