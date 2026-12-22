// Middle-button hand tool, independent of the current editing tool.
export function installPan(surface,{canStart=()=>true,onStart=()=>{},onEnd=()=>{}}={}){
 let state=null;
 function suppress(event){event.preventDefault();event.stopPropagation()}
 function finish(){
  if(!state)return;
  const id=state.id;state=null;surface.classList.remove('is-panning');
  if(surface.hasPointerCapture?.(id))surface.releasePointerCapture(id);
  onEnd();
 }
 surface.addEventListener('pointerdown',event=>{
  if(event.button!==1||!canStart())return;
  suppress(event);
  if(state)return;
  state={id:event.pointerId,x:event.clientX,y:event.clientY};
  surface.classList.add('is-panning');
  surface.setPointerCapture?.(event.pointerId);
  onStart();
 },{capture:true,passive:false});
 surface.addEventListener('pointermove',event=>{
  if(!state||event.pointerId!==state.id)return;
  suppress(event);
  if(!(event.buttons&4)){finish();return}
  surface.scrollLeft-=event.clientX-state.x;
  surface.scrollTop-=event.clientY-state.y;
  state.x=event.clientX;state.y=event.clientY;
 },{capture:true,passive:false});
 surface.addEventListener('pointerup',event=>{
  if(!state||event.pointerId!==state.id)return;
  suppress(event);
  if(event.button===1||!(event.buttons&4))finish();
 },{capture:true,passive:false});
 for(const type of ['pointercancel','lostpointercapture']){
  surface.addEventListener(type,event=>{if(state&&event.pointerId===state.id){suppress(event);finish()}},{capture:true,passive:false});
 }
 // Prevent the browser's native autoscroll and auxiliary-click actions.
 for(const type of ['mousedown','auxclick']){
  surface.addEventListener(type,event=>{if(event.button===1&&canStart())suppress(event)},{capture:true,passive:false});
 }
 window.addEventListener('blur',finish);
 return finish;
}
