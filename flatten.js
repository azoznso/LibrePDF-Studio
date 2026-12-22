export const isFixed = a => !!a?.flattened || ['zoneFlatten','zoneErase','erase'].includes(a?.type);
export const intersects = (a,b) => a.x < b.x+b.w && a.x+a.w > b.x && a.y < b.y+b.h && a.y+a.h > b.y;
export function fixAnnotation(p,index){
 const a=p?.annotations[index];if(!a||isFixed(a))return false;
 p.annotations[index]={...a,flattened:true};return true;
}
export function lockZoneAnnotations(page,bounds,boundsOf){
 page.annotations=page.annotations.map(a=>!isFixed(a)&&intersects(bounds,boundsOf(a))?{...a,flattened:true}:a);
}
