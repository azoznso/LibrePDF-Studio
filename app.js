import {readDefaultSignature,writeDefaultSignature} from './signature-memory.js';
import {desktop,desktopHandle} from './desktop.js';
import {findRegionMatches,rotatedSearchRegions,quadBounds,rectQuad} from './text-search.js';
import {isFixed,intersects,fixAnnotation,lockZoneAnnotations} from './flatten.js';
import {moveDocumentBetweenSessions} from './session-move.js';
import {fileToPdf,supportedFile,pdfName} from './image-import.js';
import {zonePath,zoneBounds,dragZone} from './zone.js';
import {makePageClipboard,insertCopyIntoDocument} from './page-copy.js';
import {nativeRegions,ocrRegions,regionHit,drawReplacement,makeOcrWorker,makePaddleWorker} from './text-recognition.js';
import {annotationHit} from './selection.js';
import {installPan} from './pan.js';
import {fingerprint,changedFingerprint,inspectFile} from './file-watch.js';
import {cellBounds,tableCellAt,cellFont,fitCellText} from './table-text.js';
import {tableDividers,tableDividerAt,moveTableDivider} from './table-geometry.js';
import {catalog,shapes,drawShape,shapeIcon} from './shapes.js';
import {drawEraser,compositeColor,eraserIntersectsRect,eraserCoversPoint} from './eraser.js';
import {removeBackground} from './signature.js';
import {clampAngle,centerOf,rotatePoint,shapeFrame,handles,rotationFromDrag,resizeFromDrag} from './shape-transform.js';
import * as pdfjs from './vendor/pdf.mjs';
pdfjs.GlobalWorkerOptions.workerSrc='./vendor/pdf.worker.mjs';
const {PDFDocument,StandardFonts,rgb,degrees}=window.PDFLib;
const $=id=>document.getElementById(id);
const toolMeta={clipboardPaste:['Coller','Cliquez sur le PDF pour placer le contenu du presse-papiers.','clipboard-paste'],zone:['Sélection de zone','Tracez la zone à découper.','scan'],zonePaste:['Coller une zone','Cliquez pour placer la zone copiée.','clipboard-paste'],erase:['Gomme','Gommez directement le contenu visible du document.','eraser'],eyedropper:['Pipette','Cliquez sur le document pour prélever une couleur.','pipette'],select:['Sélection','Cliquez pour sélectionner un objet ou du texte. Double-cliquez pour modifier.','mouse-pointer-2'],text:['Texte','Cliquez pour ajouter plusieurs textes. Échap : terminer.','type'],highlight:['Surligner','Tracez autant de zones que nécessaire. Échap : terminer.','highlighter'],pen:['Dessiner','Dessinez librement sur la page. Échap : terminer.','pen-line'],rect:['Forme','Tracez un rectangle sur la page.','square'],signature:['Signature','Cliquez pour ajouter une signature saisie.','signature'],image:['Image','Cliquez pour placer votre image.','image-plus']};
function icons(){window.lucide.createIcons({icons:window.lucide.icons});}
icons();
let sources=[],pages=[],idx=0,zoom=.82,tool='select',selection=-1,history=[],future=[],dirty=false,renderId=0,thumbId=0,drag=null,ghost=null,imagePending=null,viewport=null,canonical=null,renderTask=null;
const persistentTools=new Set(['text','highlight','pen']);
const defaults={color:'#172033',font:'Arial',size:16,stroke:3,opacity:1};
let style={...defaults};
let propertySelectionKey=null;
let clipboardPending=null,clipboardSequence=0,zoneSystemClipboard=null,pasteFallbackTimer=null;
const findState={generation:0,timer:null,results:[],byPage:new Map(),index:-1,doc:null,scanning:false,emptyPages:0};const searchSourceCache=new Map();
let zoneKind='rect',zoneSelection=null,zoneDrag=null,zonePoints=[],zoneHover=null,zoneClipboard=null;
let tableSettings={rows:4,cols:3},hoverDivider=null,cellEditing=null;
const isTable=a=>a?.type==='rect'&&a.shape==='table';
let chosenShape='rect', shapeFill=null, freePoints=null, pendingSignature=false, pendingSignatureText=null;
let eraseSettings={brush:'circle',size:24,color:'#ffffff'},erasePointer=null;
const canTransform=a=>a?.type==='rect'||a?.type==='image';
const appearance=a=>Object.fromEntries(Object.keys(defaults).map(k=>[k,a[k]??defaults[k]]));
const base=$('base'),overlay=$('overlay'),ctx=overlay.getContext('2d'),imageCache=new Map();
const current=()=>pages[idx];
const clone=x=>JSON.parse(JSON.stringify(x));
const uid=()=>Math.random().toString(36).slice(2);
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').hidden=true,3600)}
function status(t){$('status').textContent=t}
function changed(){invalidateSearch();dirty=true;if(activeDoc)activeDoc.dirty=true;$('dirty').hidden=false;renderTabs();sync()}
function snapshot(){return {pages:clone(pages),idx}}
function remember(){history.push(snapshot());if(history.length>50)history.shift();future=[];changed()}
function undo(){if(!history.length)return;future.push(snapshot());restore(history.pop())}
function redo(){if(!future.length)return;history.push(snapshot());restore(future.pop())}
function restore(s){clearZone();finishPdfEdit(false);selectedRegion=null;hoverRegion=null;pages=s.pages;idx=Math.min(s.idx,pages.length-1);selection=-1;changed();refresh()}
function setTool(t){finishPdfEdit();finishCellEdit();if(drag?.original&&selection>=0&&current()?.annotations[selection])current().annotations[selection]=drag.original;drag=null;if(t==='select')dismissSelectionProperties();selectedRegion=null;hoverRegion=null;tool=t;if(t!=='clipboardPaste'){clipboardPending=null;++clipboardSequence}if(t!=='zone'&&t!=='zonePaste'){zoneSelection=null;zoneDrag=null;zonePoints=[];zoneHover=null;$('zoneMenu').hidden=true;$('zoneToggle').setAttribute('aria-expanded','false')}selection=-1;hoverDivider=null;freePoints=null;ghost=null;erasePointer=null;let [name,hint,icon]=toolMeta[t];if(t==='image'&&pendingSignature){name='Signature';hint='Cliquez sur le PDF pour placer votre signature.';icon='signature'}if(t==='signature'&&pendingSignatureText){hint='Cliquez sur le PDF pour placer votre signature.'}if(t==='rect'){name=shapes[chosenShape].label;hint=shapes[chosenShape].free?'Cliquez pour placer les sommets. Double-cliquez ou appuyez sur Entrée pour terminer.':'Cliquez et faites glisser pour tracer la forme.';icon='shapes';if(chosenShape==='table'){hint='Choisissez les dimensions, puis tracez le tableau sur la page.';icon='table-2'}}$('toolLabel').textContent=name;$('toolHint').textContent=hint;$('toolSymbol').parentElement.innerHTML='<i id="toolSymbol" data-lucide="'+icon+'"></i>';icons();document.querySelectorAll('[data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool===t));$('image').classList.toggle('active',t==='image'&&!pendingSignature);$('signatureToggle').classList.toggle('active',t==='signature'||(t==='image'&&pendingSignature));$('shapeToggle').classList.toggle('active',t==='rect');overlay.style.cursor=t==='erase'?'none':t==='select'?'default':t==='text'||t==='signature'?'text':'crosshair';$('eraserToggle').classList.toggle('active',t==='erase'||t==='eyedropper');if(t==='highlight'){style.color='#f0c242';style.opacity=.32}else if(t!=='select'){style.opacity=1;if(style.color==='#f0c242')style.color=defaults.color}syncStyle();paint();sync();syncZone()}
function syncStyle(){for(const k of ['color','font','size','stroke'])$(k).value=style[k];$('opacity').value=Math.round(style.opacity*100);$('opacityValue').textContent=Math.round(style.opacity*100)+' %';$('strokeValue').textContent=style.stroke;document.querySelectorAll('[data-color]').forEach(b=>b.classList.toggle('chosen',b.dataset.color===style.color))}
function sync(){const selected=current()?.annotations[selection];syncTable();const eraseActive=tool==='erase'||tool==='eyedropper';$('eraserProperties').hidden=!eraseActive;$('normalAppearance').hidden=eraseActive;$('annotationActions').hidden=eraseActive;syncEraser();const isImage=selected?.type==='image'||tool==='image',isShape=selected?.type==='rect'||tool==='rect';$('swatches').hidden=isImage;$('swatches').previousElementSibling.hidden=isImage;$('font').closest('.field').hidden=isImage||isShape;$('size').closest('.field').hidden=isImage||isShape;$('stroke').closest('.field').hidden=isImage;syncTransform();$('shapeFill').hidden=!(tool==='rect'||selected?.type==='rect');const fill=selected?.type==='rect'?selected.fill:shapeFill;$('fillEnabled').checked=!!fill;if(fill)$('fillColor').value=fill;if(tool==='select'&&!selected){$('toolLabel').textContent=toolMeta.select[0];$('toolHint').textContent=toolMeta.select[1]}if(tool==='select'&&selected?.type==='rect'){$('toolLabel').textContent=shapes[selected.shape]?.label||'Rectangle';$('toolHint').textContent=isTable(selected)?'Double-cliquez sur une cellule pour écrire, ou glissez ses séparations.':'Déplacez, redimensionnez ou faites pivoter la forme.'}if(tool==='select'&&selected?.type==='image'){$('toolLabel').textContent=selected.signatureImage?'Signature importée':'Image';$('toolHint').textContent='Déplacez, redimensionnez ou faites pivoter l’image.'}let n=pages.length;$('pageCount').textContent=n;$('total').textContent=n;$('pageNum').value=n?idx+1:0;$('pageNum').max=n;$('pageInfo').textContent=n?'Page '+(idx+1)+' sur '+n:'Aucun document';$('zoomVal').textContent=Math.round(zoom*100)+' %';$('undo').disabled=!history.length;$('redo').disabled=!future.length;$('prev').disabled=idx<=0;$('next').disabled=idx>=n-1;$('deletePage').disabled=n<2;$('rotate').disabled=!n;$('save').disabled=!n;$('deleteAnnotation').disabled=selection<0;$('editText').disabled=selection<0||!['text','signature'].includes(current()?.annotations[selection]?.type);document.querySelectorAll('.thumb').forEach((el,i)=>el.classList.toggle('active',i===idx));$('paper').hidden=!n;$('empty').hidden=!!n;$('addPage').disabled=!n;$('merge').disabled=!n;$('save').disabled=busy||!n;$('print').disabled=busy||!n;$('saveAs').disabled=busy||!n;syncPdfText();syncSelectionProperties()}
async function sourceFrom(bytes){const data=new Uint8Array(bytes);const pdf=await pdfjs.getDocument({data:data.slice(),cMapUrl:'./vendor/cmaps/',cMapPacked:true,standardFontDataUrl:'./vendor/standard_fonts/',wasmUrl:'./vendor/wasm/'}).promise;const s={bytes:data,pdf};sources.push(s);return Array.from({length:pdf.numPages},(_,i)=>({id:uid(),source:sources.length-1,num:i+1,rotation:0,annotations:[]}))}
async function appendFile(file){if(!file)return;try{status('Chargement…');const newPages=await sourceFrom(await fileToPdf(file,window.PDFLib));if(!activeDoc){const d=makeDoc(pdfName(file.name),newPages,{diskName:file.name,fingerprint:fingerprint(file),watch:'manual'});session.docs.push(d);await activateDocument(d)}else{remember();idx=pages.length;pages.push(...newPages);selection=-1;await refresh()}status('Prêt');toast('PDF importé')}catch(e){console.error(e);status('Erreur');toast('Impossible d’ouvrir ce fichier. Format, compression ou protection non pris en charge.')}}
async function render(anchor=null){const p=current();if(!p){sync();return}const id=++renderId;if(renderTask){try{renderTask.cancel();await renderTask.promise}catch{}if(id!==renderId)return;renderTask=null}const page=await sources[p.source].pdf.getPage(p.num);if(id!==renderId)return;canonical=page.getViewport({scale:1});viewport=page.getViewport({scale:zoom,rotation:(page.rotate+p.rotation)%360});const ratio=Math.min(devicePixelRatio||1,2);const w=Math.ceil(viewport.width),h=Math.ceil(viewport.height);$('paper').style.width=w+'px';$('paper').style.height=h+'px';for(const c of [base,overlay]){c.width=Math.ceil(w*ratio);c.height=Math.ceil(h*ratio);c.style.width=w+'px';c.style.height=h+'px'}if(anchor&&anchor.pageId===p.id){const paper=$('paper').getBoundingClientRect(),scroll=$('scroll');scroll.scrollLeft+=paper.left+anchor.x*paper.width-anchor.clientX;scroll.scrollTop+=paper.top+anchor.y*paper.height-anchor.clientY}const v=page.getViewport({scale:zoom*ratio,rotation:(page.rotate+p.rotation)%360});const task=page.render({canvasContext:base.getContext('2d'),canvas:base,viewport:v});renderTask=task;try{await task.promise}catch(e){if(e.name!=='RenderingCancelledException')console.error(e)}if(id!==renderId)return;renderTask=null;paint();sync();if(cellEditing)updateCellEditor();if(pdfEditing)positionPdfEditor();loadNativeText(p,page,canonical)}
function transform(c,w,h,rotation,scale=1){c.scale(scale,scale);switch(rotation%360){case 90:c.translate(h,0);c.rotate(Math.PI/2);break;case 180:c.translate(w,h);c.rotate(Math.PI);break;case 270:c.translate(0,w);c.rotate(-Math.PI/2);break}}
function annotationBounds(a){if(a.type==='text'||a.type==='signature'){const lines=a.text.split('\n');ctx.save();ctx.font=fontString(a);const w=Math.max(...lines.map(s=>ctx.measureText(s).width),10);ctx.restore();return {x:a.x,y:a.y,w,h:a.size*1.25*lines.length}}if(a.type==='pen'||(a.type==='rect'&&shapes[a.shape]?.free)){const xs=a.points.map(p=>p.x),ys=a.points.map(p=>p.y);return {x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)}}return {x:Math.min(a.x,a.x+a.w),y:Math.min(a.y,a.y+a.h),w:Math.abs(a.w),h:Math.abs(a.h)}}
function fontString(a){return (a.type==='signature'?'italic ':'')+a.size+'px "'+(a.type==='signature'?'Georgia':a.font)+'"'}
function drawAnnotation(c,a){if(a.type==='zoneFlatten'){const img=imageCache.get(a.src);if(img?.complete)c.drawImage(img,a.x,a.y,a.w,a.h);else loadImage(a.src).then(paint);return}if(a.type==='zoneErase'){c.save();zonePath(c,a.zone);c.fillStyle='#fff';c.fill();c.restore();return}if(a.type==='replacement'){drawReplacement(c,a);return}if(a.type==='erase'){drawEraser(c,a);return}c.save();c.globalAlpha=a.opacity;c.fillStyle=a.color;c.strokeStyle=a.color;c.lineWidth=a.stroke;c.lineCap='round';c.lineJoin='round';if(canTransform(a)){const m=centerOf(annotationBounds(a));c.translate(m.x,m.y);c.rotate((a.angle||0)*Math.PI/180);c.scale(a.flipX?-1:1,a.flipY?-1:1);c.translate(-m.x,-m.y)}if(a.type==='text'||a.type==='signature'){c.font=fontString(a);c.textBaseline='top';a.text.split('\n').forEach((line,i)=>c.fillText(line,a.x,a.y+i*a.size*1.25))}else if(a.type==='highlight'){c.fillRect(a.x,a.y,a.w,a.h)}else if(a.type==='rect'){drawShape(c,a)}else if(a.type==='pen'){c.beginPath();a.points.forEach((p,i)=>i?c.lineTo(p.x,p.y):c.moveTo(p.x,p.y));if(a.points.length===1)c.lineTo(a.points[0].x+.1,a.points[0].y);c.stroke()}else if(a.type==='image'){const img=imageCache.get(a.src);if(img?.complete)c.drawImage(img,a.x,a.y,a.w,a.h);else loadImage(a.src).then(paint)}c.restore()}
function selectionHandles(a){return handles(shapeFrame(annotationBounds(a),zoom),a.angle||0,zoom)}
function findHandle(a,pt){if(!canTransform(a))return null;return selectionHandles(a).find(h=>Math.hypot(pt.x-h.x,pt.y-h.y)<=9/zoom)||null}
function paintSelection(a){
 const b=annotationBounds(a);
 ctx.save();ctx.strokeStyle='#315ddd';ctx.lineWidth=1.2/zoom;
 if(!canTransform(a)){ctx.setLineDash([4/zoom,3/zoom]);ctx.strokeRect(b.x-4,b.y-4,b.w+8,b.h+8);ctx.restore();return}
 const frame=shapeFrame(b,zoom),m=centerOf(frame),angle=a.angle||0;
 ctx.translate(m.x,m.y);ctx.rotate(angle*Math.PI/180);ctx.translate(-m.x,-m.y);
 ctx.setLineDash([4/zoom,3/zoom]);ctx.strokeRect(frame.x,frame.y,frame.w,frame.h);ctx.setLineDash([]);
 ctx.beginPath();ctx.moveTo(m.x,frame.y);ctx.lineTo(m.x,frame.y-28/zoom);ctx.stroke();ctx.restore();
 ctx.save();ctx.strokeStyle='#315ddd';ctx.fillStyle='#fff';ctx.lineWidth=1.4/zoom;
 for(const h of selectionHandles(a)){ctx.beginPath();if(h.kind==='rotate'){ctx.arc(h.x,h.y,5.5/zoom,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.beginPath();ctx.arc(h.x,h.y,2/zoom,0,Math.PI*2);ctx.fillStyle='#315ddd';ctx.fill();ctx.fillStyle='#fff'}else{const r=3.8/zoom;ctx.rect(h.x-r,h.y-r,r*2,r*2);ctx.fill();ctx.stroke()}}
 ctx.restore();
}
function paintEraserCursor(c,p){const size=eraseSettings.size,r=size/2;c.save();c.beginPath();if(eraseSettings.brush==='square')c.rect(p.x-r,p.y-r,size,size);else c.arc(p.x,p.y,r,0,Math.PI*2);
 c.lineWidth=3/zoom;c.strokeStyle='white';c.stroke();c.lineWidth=1.25/zoom;c.strokeStyle='#26334c';c.stroke();
 c.beginPath();const h=3/zoom;c.moveTo(p.x-h,p.y);c.lineTo(p.x+h,p.y);c.moveTo(p.x,p.y-h);c.lineTo(p.x,p.y+h);c.lineWidth=2.5/zoom;c.strokeStyle='white';c.stroke();c.lineWidth=1/zoom;c.strokeStyle='#26334c';c.stroke();c.restore()}
function paintTableGuide(c,a,divider){
 const b=annotationBounds(a),vertical=divider.axis==='cols',values=tableDividers(a[divider.axis]??(vertical?3:4),a[divider.axis+'Breaks']),v=values[divider.index];if(!Number.isFinite(v))return;
 const m=centerOf(b);c.save();c.translate(m.x,m.y);c.rotate((a.angle||0)*Math.PI/180);c.scale(a.flipX?-1:1,a.flipY?-1:1);c.translate(-m.x,-m.y);
 c.beginPath();if(vertical){const x=b.x+b.w*v;c.moveTo(x,b.y);c.lineTo(x,b.y+b.h)}else{const y=b.y+b.h*v;c.moveTo(b.x,y);c.lineTo(b.x+b.w,y)}
 c.strokeStyle='#fff';c.lineWidth=4/zoom;c.stroke();c.strokeStyle='#315ddd';c.lineWidth=2/zoom;c.stroke();
 const x=vertical?b.x+b.w*v:b.x+b.w/2,y=vertical?b.y+b.h/2:b.y+b.h*v;
 c.beginPath();c.arc(x,y,4.5/zoom,0,Math.PI*2);c.fillStyle='#fff';c.fill();c.strokeStyle='#315ddd';c.lineWidth=1.5/zoom;c.stroke();c.restore()
}
function dividerCursor(a,divider){const angle=((a.angle||0)+current().rotation+(divider.axis==='rows'?90:0)+180)%180;return ['ew-resize','nwse-resize','ns-resize','nesw-resize'][Math.round(angle/45)%4]}
function paint(){if(!current()||!canonical||!viewport)return;ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,overlay.width,overlay.height);ctx.save();transform(ctx,canonical.width,canonical.height,current().rotation,overlay.width/Math.round(viewport.width)*zoom);current().annotations.forEach(a=>drawAnnotation(ctx,a));paintSearchHighlights();if(ghost)drawAnnotation(ctx,ghost);if(selection>=0&&current().annotations[selection]){const a=current().annotations[selection];paintSelection(a);if(isTable(a)&&hoverDivider)paintTableGuide(ctx,a,hoverDivider)}if(tool==='select'&&selection<0&&!pdfEditing){drawRegionOutline(hoverRegion);drawRegionOutline(activeRegion(),true)}if(tool==='erase'&&erasePointer)paintEraserCursor(ctx,erasePointer);if(tool==='zone'&&zoneSelection){ctx.save();zonePath(ctx,zoneSelection);ctx.fillStyle='#315ddd20';ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=3/zoom;ctx.stroke();ctx.strokeStyle='#315ddd';ctx.lineWidth=1.5/zoom;ctx.setLineDash([6/zoom,4/zoom]);ctx.stroke();ctx.restore()}ctx.restore()}
async function thumbs(){let id=++thumbId;const box=$('thumbs');box.replaceChildren();if($('pagesPanel').hidden)return;for(let i=0;i<pages.length;i++){if(id!==thumbId)return;const p=pages[i],btn=document.createElement('button'),c=document.createElement('canvas'),label=document.createElement('span');btn.className='thumb'+(i===idx?' active':'');btn.title='Page '+(i+1);label.textContent='Page '+(i+1);btn.append(c,label);btn.onclick=()=>go(i);btn.oncontextmenu=e=>openPageMenu(e,p.id);box.append(btn);try{const page=await sources[p.source].pdf.getPage(p.num);const original=page.getViewport({scale:1});const rot=(page.rotate+p.rotation)%360;const dimensions=page.getViewport({scale:1,rotation:rot});const scale=226/dimensions.width;const v=page.getViewport({scale,rotation:rot});c.width=Math.ceil(v.width);c.height=Math.ceil(v.height);const context=c.getContext('2d');await page.render({canvas:c,canvasContext:context,viewport:v}).promise;context.save();transform(context,original.width,original.height,p.rotation,scale);p.annotations.forEach(a=>drawAnnotation(context,a));context.restore()}catch(e){console.error(e)}}}
async function refresh(){sync();await render();thumbs()}
function go(i){clearZone();finishPdfEdit();selectedRegion=null;hoverRegion=null;finishCellEdit();if(i<0||i>=pages.length)return;dismissSelectionProperties();idx=i;selection=-1;erasePointer=null;hoverDivider=null;const rendering=render();sync();persistDesktop();return rendering}
function changeZoom(z,anchor=null){const next=Math.max(.25,Math.min(3,z));if(next===zoom)return;zoom=next;render(anchor);sync();persistDesktop()}
function zoomWithWheel(e){
 if(!e.ctrlKey||!current())return; // ordinary wheel scrolling is unchanged
 e.preventDefault(); // keep the browser's page zoom out of the PDF viewer
 if(busy||!e.deltaY||!viewport)return;
 const rect=$('paper').getBoundingClientRect();if(!rect.width||!rect.height)return;
 const anchor={pageId:current().id,x:(e.clientX-rect.left)/rect.width,y:(e.clientY-rect.top)/rect.height,clientX:e.clientX,clientY:e.clientY};
 const pixels=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?$('scroll').clientHeight:1);
 const factor=Math.exp(-Math.max(-240,Math.min(240,pixels))*.0015);
 changeZoom(zoom*factor,anchor);
}
$('scroll').addEventListener('wheel',zoomWithWheel,{passive:false});
const endPan=installPan($('scroll'),{
 canStart:()=>!!current()&&!busy&&!drag,
 onStart:()=>{erasePointer=null;hoverDivider=null;paint()}
});
async function fit(){if(!current())return;const page=await sources[current().source].pdf.getPage(current().num);const v=page.getViewport({scale:1,rotation:(page.rotate+current().rotation)%360});changeZoom(Math.min(($('scroll').clientWidth-60)/v.width,($('scroll').clientHeight-50)/v.height))}
function position(e){const r=overlay.getBoundingClientRect();const x=(e.clientX-r.left)/zoom,y=(e.clientY-r.top)/zoom,w=canonical.width,h=canonical.height;switch(current().rotation%360){case 90:return{x:y,y:h-x};case 180:return{x:w-x,y:h-y};case 270:return{x:w-y,y:x};default:return{x,y}}}
function hit(point){let fallback=-1;for(let i=current().annotations.length-1;i>=0;i--){const a=current().annotations[i];if(a.type==='erase'){if(eraserCoversPoint(a,point))return fallback;continue}if(a.type==='zoneFlatten'||a.type==='zoneErase'){const b=zoneBounds(a.zone);if(point.x>=b.x&&point.x<=b.x+b.w&&point.y>=b.y&&point.y<=b.y+b.h){ctx.save();ctx.setTransform(1,0,0,1,0,0);zonePath(ctx,a.zone);const inside=ctx.isPointInPath(point.x,point.y);ctx.restore();if(inside)return fallback}continue}if(isFixed(a))continue;const b=annotationBounds(a),p=canTransform(a)?rotatePoint(point,centerOf(b),-(a.angle||0)):point;const h=annotationHit(a,p,b,zoom);if(h===2)return i;if(h===1&&fallback<0)fallback=i}return fallback}
function addAnnotation(a){
 const continuous=persistentTools.has(tool)&&tool===a.type;
 remember();current().annotations.push(a);
 if(!continuous)setTool('select');
 // Keep the new object selected for its contextual properties, without
 // changing the active creation tool or resetting its chosen appearance.
 selection=current().annotations.length-1;style=appearance(a);syncStyle();paint();sync();thumbs()
}
function textPrompt(title,value=''){return new Promise(resolve=>{const d=$('textDialog');$('dialogTitle').textContent=title;$('textInput').value=value;d.returnValue='cancel';d.showModal();$('textInput').focus();d.onclose=()=>resolve(d.returnValue==='ok'?$('textInput').value.trim():null)})}
$('textDialog').addEventListener('cancel',()=>{if(tool==='text')setTool('select')});
function loadImage(src){if(imageCache.has(src)){const img=imageCache.get(src);if(img.complete)return Promise.resolve(img);return new Promise((r,j)=>{img.addEventListener('load',()=>r(img),{once:true});img.addEventListener('error',j,{once:true})})}return new Promise((resolve,reject)=>{let img=new Image();imageCache.set(src,img);img.onload=()=>resolve(img);img.onerror=reject;img.src=src})}
overlay.addEventListener('pointerdown',async e=>{if(!current()||!canonical||e.button!==0)return;if(persistentTools.has(tool)&&selection>=0){selection=-1;selectedRegion=null;hoverRegion=null;sync();paint()}const pt=position(e);if(tool==='clipboardPaste'){placeClipboard(pt);return}if(tool==='zone'||tool==='zonePaste'){zoneDown(e,pt);return}if(tool==='eyedropper'){const color=sampleDocumentColor(e);if(color){eraseSettings.color=color;setTool('erase');erasePointer=pt;syncEraser();paint()}return}
 if(tool==='erase'){overlay.setPointerCapture(e.pointerId);erasePointer=pt;ghost={type:'erase',...eraseSettings,points:[pt]};drag={type:'erase',start:pt};paint();return}if(tool==='text'||tool==='signature'){const t=tool;const value=t==='signature'&&pendingSignatureText?pendingSignatureText:await textPrompt(t==='signature'?'Ajouter une signature':'Ajouter du texte');if(t==='signature')pendingSignatureText=null;if(value)addAnnotation({type:t,...style,...pt,text:value,size:t==='signature'?Math.max(24,style.size):style.size});return}if(tool==='image'&&imagePending){const img=await loadImage(imagePending);const w=Math.min(pendingSignature?150:180,canonical.width/2,canonical.height*.45*img.width/img.height);const h=w*img.height/img.width;const isSignature=pendingSignature;addAnnotation({type:'image',...style,x:Math.max(0,Math.min(pt.x,canonical.width-w)),y:Math.max(0,Math.min(pt.y,canonical.height-h)),w,h,src:imagePending,signatureImage:isSignature});imagePending=null;pendingSignature=false;return}if(tool==='rect'&&shapes[chosenShape].free){if(!freePoints)freePoints=[];if(e.detail!==2)freePoints.push(pt);ghost={type:'rect',shape:chosenShape,...style,fill:shapeFill,points:[...freePoints]};paint();return}overlay.setPointerCapture(e.pointerId);if(tool==='select'){const active=current().annotations[selection],handle=findHandle(active,pt);
 if(handle){drag={type:handle.kind,handle,start:pt,original:clone(active),frame:shapeFrame(annotationBounds(active),zoom),before:snapshot(),moved:false};overlay.style.cursor=handle.kind==='rotate'?'grabbing':'nwse-resize';return}
 if(isTable(active)){const divider=tableDividerAt(active,annotationBounds(active),pt,zoom);if(divider){hoverDivider=divider;drag={type:'tableDivider',divider,start:pt,original:clone(active),bounds:annotationBounds(active),before:snapshot(),moved:false};overlay.style.cursor=dividerCursor(active,divider);paint();return}}
 hoverDivider=null;hoverRegion=null;selectedRegion=null;selection=hit(pt);if(selection>=0){const a=current().annotations[selection];style=appearance(a);syncStyle();if(a.type!=='replacement')drag={type:'move',start:pt,original:clone(a),before:snapshot(),moved:false}}else{const r=regionHit(pageRegions(),pt,zoom);if(r)selectedRegion={pageId:current().id,region:r}}paint();sync();syncSelectionProperties(true)}else{ghost={type:tool,...style,x:pt.x,y:pt.y,w:0,h:0,points:[pt],...(tool==='rect'?{shape:chosenShape,fill:shapeFill,...(chosenShape==='table'?tableSettings:{})}:{})};drag={type:'draw',start:pt};paint()}});
overlay.addEventListener('pointermove',e=>{if(tool==='zone'){zoneMove(e);return}if(tool==='zonePaste')return;if(tool==='erase'&&current()&&canonical){erasePointer=position(e);if(drag?.type==='erase'&&ghost){const prior=ghost.points.at(-1);if(Math.hypot(prior.x-erasePointer.x,prior.y-erasePointer.y)>.15)ghost.points.push(erasePointer)}paint();return}if(freePoints?.length){ghost={type:'rect',shape:chosenShape,...style,fill:shapeFill,points:[...freePoints,position(e)]};paint();return}if(!drag){if(tool==='select'&&current()&&canonical){const pt=position(e),a=current().annotations[selection],h=findHandle(a,pt);const divider=!h&&isTable(a)?tableDividerAt(a,annotationBounds(a),pt,zoom):null;if(divider?.axis!==hoverDivider?.axis||divider?.index!==hoverDivider?.index){hoverDivider=divider;paint()}if(h?.kind==='rotate')overlay.style.cursor='grab';else if(h){const bearing=(Math.atan2(h.hy,h.hx)*180/Math.PI+(a.angle||0)+current().rotation+180)%180;overlay.style.cursor=['ew-resize','nwse-resize','ns-resize','nesw-resize'][Math.round(bearing/45)%4]}else if(divider)overlay.style.cursor=dividerCursor(a,divider);else{const i=hit(pt),r=i<0?regionHit(pageRegions(),pt,zoom):null;if(r!==hoverRegion){hoverRegion=r;paint()}overlay.style.cursor=r||current().annotations[i]?.type==='replacement'?'text':i>=0?'move':'default'}}return}const pt=position(e);if(drag.type==='tableDivider'){const a=current().annotations[selection],axis=drag.divider.axis,values=moveTableDivider(drag.original,drag.bounds,drag.divider,drag.start,pt);a[axis+'Breaks']=values;drag.moved=values.some((v,i)=>Math.abs(v-tableDividers(drag.original[axis]??(axis==='cols'?3:4),drag.original[axis+'Breaks'])[i])>0.00001);syncTable()}
 else if(drag.type==='rotate'){const a=current().annotations[selection];a.angle=rotationFromDrag(drag.original.angle||0,drag.start,pt,centerOf(drag.frame),e.shiftKey);drag.moved=Math.abs(a.angle-(drag.original.angle||0))>.01;syncTransform()}
 else if(drag.type==='resize'){current().annotations[selection]=resizeFromDrag(drag.original,drag.frame,drag.handle,drag.start,pt,e.shiftKey);drag.moved=Math.hypot(pt.x-drag.start.x,pt.y-drag.start.y)>1;syncTransform()}
 else if(drag.type==='draw'){if(ghost.type==='pen')ghost.points.push(pt);else{ghost.w=pt.x-drag.start.x;ghost.h=pt.y-drag.start.y}}else{let dx=pt.x-drag.start.x,dy=pt.y-drag.start.y;if(Math.hypot(dx,dy)*zoom>3)drag.moved=true;const a=current().annotations[selection],o=drag.original;if(o.type==='pen'||(o.type==='rect'&&shapes[o.shape]?.free))a.points=o.points.map(p=>({x:p.x+dx,y:p.y+dy}));else{a.x=o.x+dx;a.y=o.y+dy}}paint()});
overlay.addEventListener('pointerleave',()=>{erasePointer=null;if(!drag&&(hoverDivider||hoverRegion)){hoverDivider=null;hoverRegion=null;paint()}if(tool==='erase')paint()});
overlay.addEventListener('pointerenter',e=>{if(tool==='erase'&&current()&&canonical){erasePointer=position(e);paint()}});
overlay.addEventListener('pointerup',e=>{if(tool==='zone'){zoneUp(e);return}if(!drag)return;if(drag.type==='erase'&&ghost){const a=ghost;ghost=null;const last=position(e);if(Math.hypot(last.x-a.points.at(-1).x,last.y-a.points.at(-1).y)>.15)a.points.push(last);remember();current().annotations.push(a);drag=null;erasePointer=last;overlay.style.cursor='none';sync();paint();thumbs();return}if(drag.type==='draw'&&ghost){const a=ghost;ghost=null;if(a.type==='pen'||(a.type==='rect'&&shapes[a.shape]?.line?Math.hypot(a.w||0,a.h||0)>2:(Math.abs(a.w)>2&&Math.abs(a.h)>2)))addAnnotation(a);else paint()}else if(drag.moved){history.push(drag.before);if(history.length>50)history.shift();future=[];changed();thumbs()}else if(drag.original&&selection>=0){current().annotations[selection]=drag.original;sync()}drag=null;overlay.style.cursor=tool==='select'?'default':'crosshair';paint()});
overlay.addEventListener('pointercancel',()=>{if(tool==='zone'){clearZone();return}if(drag?.original&&selection>=0)current().annotations[selection]=drag.original;drag=null;ghost=null;erasePointer=null;hoverDivider=null;sync();paint()});
function finishFree(){if(!freePoints)return;const s=shapes[chosenShape];if(freePoints.length<(s.closed?3:2)){toast(s.closed?'Placez au moins trois sommets.':'Placez au moins deux points.');return}const a={type:'rect',shape:chosenShape,...style,fill:shapeFill,points:freePoints};freePoints=null;ghost=null;addAnnotation(a)}
overlay.addEventListener('dblclick',e=>{if(tool==='zone'){if(zoneKind==='polygon')finishZonePolygon();return}if(freePoints){e.preventDefault();finishFree();return}const a=current()?.annotations[selection];if(tool==='select'&&(activeRegion()||a?.type==='replacement')){e.preventDefault();startPdfEdit();return}if(tool==='select'&&isTable(a)){const cell=tableCellAt(a,annotationBounds(a),position(e));if(cell){e.preventDefault();startCellEdit(a,cell.row,cell.col);return}}$('editText').click()});
const editor=$('cellEditor');
function pagePixel(p){const w=canonical.width,h=canonical.height;let q=p;switch(current().rotation%360){case 90:q={x:h-p.y,y:p.x};break;case 180:q={x:w-p.x,y:h-p.y};break;case 270:q={x:p.y,y:w-p.x};break}return {x:q.x*zoom,y:q.y*zoom}}
function tablePixel(a,b,p){const m=centerOf(b),q={x:a.flipX?2*m.x-p.x:p.x,y:a.flipY?2*m.y-p.y:p.y};return pagePixel(rotatePoint(q,m,a.angle||0))}
function updateCellEditor(){
 if(!cellEditing||!canonical)return;
 const {a,row,col}=cellEditing,b=annotationBounds(a),cell=cellBounds(a,b,row,col);if(!cell)return;
 const origin=tablePixel(a,b,{x:cell.x,y:cell.y}),xx=tablePixel(a,b,{x:cell.x+1,y:cell.y}),yy=tablePixel(a,b,{x:cell.x,y:cell.y+1});
 editor.style.width=cell.w+'px';editor.style.height=cell.h+'px';editor.style.transform='matrix('+(xx.x-origin.x)+','+(xx.y-origin.y)+','+(yy.x-origin.x)+','+(yy.y-origin.y)+','+origin.x+','+origin.y+')';
 ctx.save();const fit=fitCellText(ctx,editor.value,cell,cellFont(a));ctx.restore();
 editor.style.fontFamily='"'+cellFont(a)+'"';editor.style.fontSize=fit.size+'px';editor.style.lineHeight=fit.lineHeight+'px';editor.style.padding= Math.max(fit.pad,(cell.h-fit.lines.length*fit.lineHeight)/2)+'px '+fit.pad+'px '+fit.pad+'px';
 editor.style.textAlign=a.tableAlign||'center';editor.style.color=a.tableTextColor||'#172033';editor.style.backgroundColor=a.fill||'#fff';
}
function startCellEdit(a,row,col){
 const cell=cellBounds(a,annotationBounds(a),row,col);if(!cell)return;
 finishCellEdit();hoverDivider=null;
 cellEditing={a,row,col,pageId:current().id};editor.value=a.cells?.[row+':'+col]||'';editor.hidden=false;updateCellEditor();paint();editor.focus({preventScroll:true});editor.setSelectionRange(editor.value.length,editor.value.length);
}
function finishCellEdit(commit=true){
 if(!cellEditing)return;const {a,row,col,pageId}=cellEditing,value=editor.value;cellEditing=null;editor.hidden=true;
 if(commit&&current()?.id===pageId&&current().annotations.includes(a)&&value!==(a.cells?.[row+':'+col]||'')){remember();a.cells={...(a.cells||{})};if(value.trim())a.cells[row+':'+col]=value;else delete a.cells[row+':'+col];thumbs()}
 paint();
}
editor.oninput=updateCellEditor;editor.onblur=()=>finishCellEdit();
editor.addEventListener('keydown',e=>{if(!cellEditing)return;if(e.key==='Escape'){e.preventDefault();e.stopPropagation();finishCellEdit(false);return}
 if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();e.stopPropagation();finishCellEdit();return}
 if(e.key==='Tab'){e.preventDefault();e.stopPropagation();const {a,row,col}=cellEditing,nCols=a.cols||3,nRows=a.rows||4;let n=row*nCols+col+(e.shiftKey?-1:1);finishCellEdit();if(n>=0&&n<nCols*nRows)startCellEdit(a,Math.floor(n/nCols),n%nCols)}
});
const menu=$('shapeMenu'),shapeToggle=$('shapeToggle');
function closeShapeMenu(){menu.hidden=true;shapeToggle.setAttribute('aria-expanded','false')}
function chooseShape(s){chosenShape=s.id;closeShapeMenu();document.activeElement?.blur();setTool(s.pen?'pen':'rect')}
function renderShapeMenu(query=''){const filtered=catalog.filter(s=>(s.label+' '+s.group).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').includes(query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')));$('shapeCount').textContent=filtered.length+' formes';const root=$('shapeGroups');root.replaceChildren();let groups=new Map();for(const shape of filtered){if(!groups.has(shape.group))groups.set(shape.group,[]);groups.get(shape.group).push(shape)}for(const [name,items] of groups){const section=document.createElement('section'),h=document.createElement('h3'),grid=document.createElement('div');h.textContent=name;grid.className='shape-grid';for(const s of items){const b=document.createElement('button');b.className='shape-option'+(s.id===chosenShape?' chosen':'');b.title=s.label;b.setAttribute('aria-label',s.label);b.innerHTML=shapeIcon(s);b.onmouseenter=b.onfocus=()=>$('shapePreviewName').textContent=s.label;b.onclick=()=>chooseShape(s);grid.append(b)}section.append(h,grid);root.append(section)}if(!filtered.length){const p=document.createElement('p');p.className='no-shapes';p.textContent='Aucune forme trouvée.';root.append(p)}}
shapeToggle.onclick=()=>{if(!menu.hidden){closeShapeMenu();return}const b=shapeToggle.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(b.left,innerWidth-Math.min(440,innerWidth-16)-8))+'px';menu.style.top=b.bottom+8+'px';$('shapeSearch').value='';renderShapeMenu();menu.hidden=false;shapeToggle.setAttribute('aria-expanded','true');$('shapeSearch').focus()};
$('closeShapes').onclick=closeShapeMenu;$('shapeSearch').oninput=e=>renderShapeMenu(e.target.value);document.addEventListener('pointerdown',e=>{if(!menu.hidden&&!menu.contains(e.target)&&!shapeToggle.contains(e.target))closeShapeMenu()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeShapeMenu();if(freePoints){freePoints=null;ghost=null;paint()}}if(e.key==='Enter'&&freePoints&&!['INPUT','TEXTAREA'].includes(document.activeElement.tagName)){e.preventDefault();finishFree()}});
const tableCount=v=>Math.max(1,Math.min(50,Math.round(Number(v)||1)));
function syncTable(){
 const selected=current()?.annotations[selection],isTable=selected?.type==='rect'&&selected.shape==='table',visible=isTable||(tool==='rect'&&chosenShape==='table');
 $('tableProperties').hidden=!visible;if(!visible)return;
 const rows=tableCount(isTable?selected.rows??4:tableSettings.rows),cols=tableCount(isTable?selected.cols??3:tableSettings.cols);
 $('tableRows').value=rows;$('tableCols').value=cols;
 const preview=$('tableGridPreview');preview.replaceChildren();
 for(const axis of ['rows','cols']){const count=axis==='rows'?rows:cols;for(const fraction of tableDividers(count,isTable?selected[axis+'Breaks']:null)){const line=document.createElement('span');line.className=axis==='rows'?'table-preview-row':'table-preview-col';line.style[axis==='rows'?'top':'left']=(fraction*100)+'%';preview.append(line)}}
 $('tableDistribution').hidden=!isTable;$('tableDragHint').hidden=!isTable;$('tableTextOptions').hidden=!isTable;if(isTable){$('tableFont').value=cellFont(selected);$('tableTextColor').value=selected.tableTextColor||'#172033';for(const direction of ['Left','Center','Right']){const active=(selected.tableAlign||'center')===direction.toLowerCase();$('tableAlign'+direction).classList.toggle('active',active);$('tableAlign'+direction).setAttribute('aria-pressed',String(active))}}
 $('tableCellCount').textContent=(rows*cols)+' cellule'+(rows*cols===1?'':'s');
}
function changeTableDimension(k,v){
 const n=tableCount(v),a=current()?.annotations[selection];tableSettings[k]=n;
 if(a?.type==='rect'&&a.shape==='table'&&a[k]!==n){remember();a[k]=n;delete a[k+'Breaks'];hoverDivider=null;sync();paint();thumbs()}else syncTable();
}
function tableTextProperty(key,value){const a=current()?.annotations[selection];if(!isTable(a))return;finishCellEdit();remember();a[key]=value;sync();paint();thumbs()}
$('tableFont').onchange=e=>tableTextProperty('tableFont',e.target.value);
$('tableTextColor').onchange=e=>tableTextProperty('tableTextColor',e.target.value);
for(const direction of ['Left','Center','Right'])$('tableAlign'+direction).onclick=()=>tableTextProperty('tableAlign',direction.toLowerCase());
function equalTable(axis){const a=current()?.annotations[selection];if(!isTable(a))return;remember();delete a[axis+'Breaks'];hoverDivider=null;sync();paint();thumbs()}
$('equalRows').onclick=()=>equalTable('rows');$('equalCols').onclick=()=>equalTable('cols');
$('tableRows').onchange=e=>changeTableDimension('rows',e.target.value);
$('tableCols').onchange=e=>changeTableDimension('cols',e.target.value);
for(const id of ['tableRows','tableCols'])$(id).addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur()}});
function syncEraser(){
 $('eraserCircle').classList.toggle('active',eraseSettings.brush==='circle');$('eraserSquare').classList.toggle('active',eraseSettings.brush==='square');
 $('eraserCircle').setAttribute('aria-pressed',String(eraseSettings.brush==='circle'));$('eraserSquare').setAttribute('aria-pressed',String(eraseSettings.brush==='square'));
 $('eraserSize').value=eraseSettings.size;$('eraserSizeValue').value=eraseSettings.size;$('eraserColor').value=eraseSettings.color;$('eraserHex').textContent=eraseSettings.color.toUpperCase();
 $('eraserPipette').classList.toggle('active',tool==='eyedropper');$('eraserPipetteLabel').textContent=tool==='eyedropper'?'Cliquez sur le PDF':'Prélever une couleur';
}
function setEraseSize(v){eraseSettings.size=Math.max(2,Math.min(200,Math.round(Number(v)||24)));syncEraser();paint()}
$('eraserCircle').onclick=()=>{eraseSettings.brush='circle';syncEraser();paint()};
$('eraserSquare').onclick=()=>{eraseSettings.brush='square';syncEraser();paint()};
$('eraserSize').oninput=e=>setEraseSize(e.target.value);$('eraserSizeValue').onchange=e=>setEraseSize(e.target.value);
$('eraserColor').oninput=e=>{eraseSettings.color=e.target.value;syncEraser();paint()};$('eraserWhite').onclick=()=>{eraseSettings.color='#ffffff';syncEraser();paint()};
$('eraserPipette').onclick=()=>setTool(tool==='eyedropper'?'erase':'eyedropper');
function sampleDocumentColor(e){try{const r=overlay.getBoundingClientRect();const x=Math.max(0,Math.min(overlay.width-1,Math.floor((e.clientX-r.left)*overlay.width/r.width))),y=Math.max(0,Math.min(overlay.height-1,Math.floor((e.clientY-r.top)*overlay.height/r.height)));return compositeColor(base.getContext('2d').getImageData(x,y,1,1).data,ctx.getImageData(x,y,1,1).data)}catch{toast('Impossible de prélever cette couleur.');return null}}
function syncTransform(){
 const a=current()?.annotations[selection],visible=canTransform(a);$('shapeTransform').hidden=!visible;
 if(!visible)return;const angle=a.angle===360?360:clampAngle(a.angle||0);$('shapeAngle').value=Number(angle.toFixed(1));$('shapeAngleSlider').value=angle;$('shapeFlipX').setAttribute('aria-pressed',String(!!a.flipX));$('shapeFlipY').setAttribute('aria-pressed',String(!!a.flipY));
}
function changeShapeTransform(change){const a=current()?.annotations[selection];if(!canTransform(a))return;remember();change(a);sync();paint();thumbs()}
$('shapeAngle').onchange=e=>{const value=Number(e.target.value);if(Number.isFinite(value))changeShapeTransform(a=>{a.angle=value===360?360:clampAngle(value)});else syncTransform()};
let angleSnapshot=null;
$('shapeAngleSlider').oninput=e=>{const a=current()?.annotations[selection];if(!canTransform(a))return;if(!angleSnapshot){angleSnapshot=snapshot()}a.angle=Number(e.target.value);$('shapeAngle').value=a.angle;paint()};
function commitAngle(){if(!angleSnapshot)return;history.push(angleSnapshot);if(history.length>50)history.shift();future=[];angleSnapshot=null;changed();thumbs()}
$('shapeAngleSlider').onchange=commitAngle;$('shapeAngleSlider').onblur=commitAngle;

$('shapeAngle').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur()}});
$('shapeRotateLeft').onclick=()=>changeShapeTransform(a=>{a.angle=clampAngle((a.angle||0)-90)});
$('shapeRotateRight').onclick=()=>changeShapeTransform(a=>{a.angle=clampAngle((a.angle||0)+90)});
$('rotateReset').onclick=()=>changeShapeTransform(a=>{a.angle=0});
$('shapeFlipX').onclick=()=>changeShapeTransform(a=>{a.flipX=!a.flipX});
$('shapeFlipY').onclick=()=>changeShapeTransform(a=>{a.flipY=!a.flipY});
function updateFill(){const value=$('fillEnabled').checked?$('fillColor').value:null;shapeFill=value;if(current()?.annotations[selection]?.type==='rect'){remember();current().annotations[selection].fill=value;paint();thumbs()}sync()}
$('fillEnabled').onchange=updateFill;$('fillColor').onchange=updateFill;
function setProperty(k,v){style[k]=v;if(selection>=0&&current()){const a=current().annotations[selection];if(a[k]!==v){remember();a[k]=v;paint();thumbs()}}syncStyle()}
document.querySelectorAll('[data-color]').forEach(b=>b.onclick=()=>setProperty('color',b.dataset.color));$('color').onchange=e=>setProperty('color',e.target.value);$('font').onchange=e=>setProperty('font',e.target.value);$('size').onchange=e=>setProperty('size',Math.max(6,Math.min(120,Number(e.target.value)||16)));$('stroke').oninput=e=>{$('strokeValue').textContent=e.target.value};$('stroke').onchange=e=>setProperty('stroke',Number(e.target.value));$('opacity').oninput=e=>{$('opacityValue').textContent=e.target.value+' %'};$('opacity').onchange=e=>setProperty('opacity',Number(e.target.value)/100);
$('deleteAnnotation').onclick=()=>{if(selection<0)return;remember();current().annotations.splice(selection,1);selection=-1;paint();sync();thumbs()};
$('editText').onclick=async()=>{if(selection<0)return;const a=current().annotations[selection];if(!['text','signature'].includes(a.type))return;const value=await textPrompt('Modifier le texte ajouté',a.text);if(value){remember();a.text=value;paint();thumbs()}};
async function blankPage(){const pdf=await PDFDocument.create();pdf.addPage([595.28,841.89]);return sourceFrom(await pdf.save())}
$('addPage').onclick=()=>runBusy(async()=>{try{const p=await blankPage();remember();pages.splice(idx+1,0,...p);idx++;selection=-1;refresh()}catch(e){toast('Impossible d’ajouter une page.')}});
$('deletePage').onclick=()=>{if(pages.length<2)return;remember();pages.splice(idx,1);idx=Math.min(idx,pages.length-1);selection=-1;refresh()};
$('rotate').onclick=()=>{remember();current().rotation=(current().rotation+90)%360;refresh()};
function movePage(delta){const next=idx+delta;if(next<0||next>=pages.length)return;remember();[pages[idx],pages[next]]=[pages[next],pages[idx]];idx=next;refresh()}

$('open').onclick=$('openEmpty').onclick=chooseDocuments;$('fileInput').onchange=e=>{const entries=[...e.target.files].map(file=>({file}));e.target.value='';runBusy(()=>openDocuments(entries))};$('merge').onclick=()=>$('mergeInput').click();$('mergeInput').onchange=e=>{const files=[...e.target.files];e.target.value='';runBusy(async()=>{for(const f of files)await appendFile(f)})};
$('image').onclick=()=>$('imageInput').click();$('imageInput').onchange=e=>{const f=e.target.files[0];if(!f)return;const reader=new FileReader();reader.onload=async()=>{try{await loadImage(reader.result);imagePending=reader.result;pendingSignature=false;setTool('image')}catch{toast('Image non prise en charge.')}};reader.readAsDataURL(f);e.target.value=''};
const signatureDialog=$('signatureDialog'),signatureCanvas=$('signaturePreview'),signatureCtx=signatureCanvas.getContext('2d');
let signatureMode='import',signatureOriginal=null,signatureProcessed=null,signatureTimer=0,signatureRequest=0;
function switchSignatureMode(mode){signatureMode=mode;const isImport=mode==='import';$('signatureImportTab').classList.toggle('active',isImport);$('signatureTextTab').classList.toggle('active',!isImport);$('signatureImportTab').setAttribute('aria-pressed',String(isImport));$('signatureTextTab').setAttribute('aria-pressed',String(!isImport));$('signatureImportPanel').hidden=!isImport;$('signatureTextPanel').hidden=isImport;$('placeSignature').disabled=isImport?!signatureProcessed:!$('signatureName').value.trim();if(!isImport)$('signatureName').focus()}
let storedSignature=null,signatureOpening=false,signatureStorageQueue=Promise.resolve();
function signatureMemoryStatus(message=''){
 $('forgetSignature').hidden=!storedSignature;
 $('signatureMemoryStatus').textContent=message|| (storedSignature?'Signature mémorisée : '+storedSignature.label:'');
}
function persistSignature(record){
 storedSignature=record;signatureMemoryStatus();
 signatureStorageQueue=signatureStorageQueue.catch(()=>{}).then(()=>writeDefaultSignature(record));
 signatureStorageQueue.catch(e=>{console.warn('Signature non mémorisée',e);toast('Impossible de mémoriser la signature sur cet appareil.');signatureMemoryStatus('Stockage local indisponible.')});
 return signatureStorageQueue;
}
function resetSignatureDraft(){
 clearTimeout(signatureTimer);++signatureRequest;signatureOriginal=null;signatureProcessed=null;
 $('signatureName').value='';$('signatureTextPreview').textContent='Votre signature';$('signatureLabel').value='';
 $('signatureFileName').textContent='Aucun fichier sélectionné';$('signatureEmpty').hidden=false;$('signaturePreviewBox').hidden=true;
 $('signatureRemoveBg').checked=false;$('signatureTolerance').value='42';$('signatureToleranceValue').textContent='42';$('signatureToleranceRow').hidden=true;$('signatureMessage').textContent='';
 signatureCanvas.width=signatureCanvas.height=1;
}
async function restoreSignature(record){
 if(!record||!['import','text'].includes(record.mode))return;
 $('signatureLabel').value=record.label||'Ma signature';
 if(record.mode==='text'){$('signatureName').value=record.text||'';$('signatureTextPreview').textContent=record.text||'Votre signature';switchSignatureMode('text');return}
 if(!record.original)return;
 const image=await loadImage(record.original);const w=image.naturalWidth,h=image.naturalHeight;if(!w||!h||w>1800||h>1800)throw Error('Signature invalide');
 const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(image,0,0);
 signatureOriginal={pixels:g.getImageData(0,0,w,h),w,h};$('signatureFileName').textContent=record.fileName||record.label||'Signature mémorisée';
 $('signatureEmpty').hidden=true;$('signaturePreviewBox').hidden=false;
 $('signatureRemoveBg').checked=!!record.removeBg;$('signatureTolerance').value=String(record.tolerance??42);$('signatureToleranceValue').textContent=$('signatureTolerance').value;$('signatureToleranceRow').hidden=!$('signatureRemoveBg').checked;
 switchSignatureMode('import');renderSignaturePreview();
}
$('signatureToggle').onclick=async()=>{
 if(signatureOpening||signatureDialog.open||busy||!current())return;signatureOpening=true;
 try{
  await signatureStorageQueue.catch(()=>{});
  try{storedSignature=await readDefaultSignature()||null}catch(e){console.warn(e)}
  resetSignatureDraft();$('signatureRemember').checked=true;switchSignatureMode('import');
  if(storedSignature)try{await restoreSignature(storedSignature)}catch(e){console.warn(e);resetSignatureDraft();switchSignatureMode('import');signatureMemoryStatus('Signature enregistrée illisible.')}
  signatureMemoryStatus();signatureDialog.showModal();
  if(signatureMode==='text')$('signatureName').focus();
 }finally{signatureOpening=false}
};
$('forgetSignature').onclick=async()=>{
 if(!storedSignature)return;
 $('forgetSignature').disabled=true;
 try{await persistSignature(null);resetSignatureDraft();switchSignatureMode('import');signatureMemoryStatus('Signature mémorisée effacée.')}catch{try{storedSignature=await readDefaultSignature()||null}catch{}signatureMemoryStatus('Impossible d’effacer la signature mémorisée.')}finally{$('forgetSignature').disabled=false}
};
function rememberCurrentSignature(mode,text){
 if(!$('signatureRemember').checked)return;
 const label=$('signatureLabel').value.trim()||'Ma signature';
 if(mode==='text'){persistSignature({mode,label,text});return}
 if(!signatureOriginal)return;
 try{const {pixels,w,h}=signatureOriginal,c=document.createElement('canvas');c.width=w;c.height=h;c.getContext('2d').putImageData(pixels,0,0);persistSignature({mode,label,original:c.toDataURL('image/png'),fileName:$('signatureFileName').textContent,removeBg:$('signatureRemoveBg').checked,tolerance:Number($('signatureTolerance').value)});c.width=c.height=1}catch(e){toast('Impossible de mémoriser cette image.')}
}
$('signatureImportTab').onclick=()=>switchSignatureMode('import');$('signatureTextTab').onclick=()=>switchSignatureMode('text');
$('closeSignature').onclick=$('cancelSignature').onclick=()=>signatureDialog.close();
$('signatureName').oninput=e=>{$('signatureTextPreview').textContent=e.target.value.trim()||'Votre signature';$('placeSignature').disabled=!e.target.value.trim()};
$('chooseSignatureFile').onclick=()=>$('signatureFile').click();$('signatureDrop').onclick=()=>$('signatureFile').click();
$('signatureDrop').ondragover=e=>{e.preventDefault();$('signatureDrop').classList.add('dragover')};$('signatureDrop').ondragleave=()=>$('signatureDrop').classList.remove('dragover');$('signatureDrop').ondrop=e=>{e.preventDefault();$('signatureDrop').classList.remove('dragover');importSignatureFile(e.dataTransfer.files[0])};
$('signatureFile').onchange=e=>{importSignatureFile(e.target.files[0]);e.target.value=''};
async function importSignatureFile(file){if(!file)return;const request=++signatureRequest;$('signatureMessage').textContent='';$('placeSignature').disabled=true;signatureProcessed=null;try{const url=URL.createObjectURL(file);let image;try{image=await loadImage(url)}finally{URL.revokeObjectURL(url)}if(request!==signatureRequest)return;const scale=Math.min(1,1800/Math.max(image.naturalWidth,image.naturalHeight)),w=Math.max(1,Math.round(image.naturalWidth*scale)),h=Math.max(1,Math.round(image.naturalHeight*scale));const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(image,0,0,w,h);signatureOriginal={pixels:g.getImageData(0,0,w,h),w,h};$('signatureFileName').textContent=file.name;$('signatureEmpty').hidden=true;$('signaturePreviewBox').hidden=false;renderSignaturePreview()}catch{if(request!==signatureRequest)return;signatureOriginal=null;signatureProcessed=null;$('signaturePreviewBox').hidden=true;$('signatureEmpty').hidden=false;$('signatureMessage').textContent='Impossible de lire ce fichier. Choisissez une image PNG, JPG, WebP ou BMP.';$('signatureFileName').textContent='Aucun fichier sélectionné'}}
function renderSignaturePreview(){if(!signatureOriginal)return;const {pixels,w,h}=signatureOriginal;try{const original=document.createElement('canvas');original.width=w;original.height=h;const g=original.getContext('2d');let bounds={x:0,y:0,w,h};if($('signatureRemoveBg').checked){const r=removeBackground(pixels.data,w,h,Number($('signatureTolerance').value));if(!r.bounds){signatureProcessed=null;$('signatureMessage').textContent='La signature n’est plus visible. Diminuez la tolérance.';signatureCanvas.width=1;signatureCanvas.height=1;$('placeSignature').disabled=true;return}g.putImageData(new ImageData(r.data,w,h),0,0);bounds=r.bounds}else g.putImageData(pixels,0,0);signatureCanvas.width=bounds.w;signatureCanvas.height=bounds.h;signatureCtx.drawImage(original,bounds.x,bounds.y,bounds.w,bounds.h,0,0,bounds.w,bounds.h);signatureProcessed=signatureCanvas.toDataURL('image/png');$('signatureMessage').textContent='';$('placeSignature').disabled=signatureMode==='import'?false:!$('signatureName').value.trim()}catch(e){signatureProcessed=null;$('placeSignature').disabled=true;$('signatureMessage').textContent='Impossible de traiter cette image.';console.error(e)}}
$('signatureRemoveBg').onchange=()=>{$('signatureToleranceRow').hidden=!$('signatureRemoveBg').checked;renderSignaturePreview()};
$('signatureTolerance').oninput=e=>{$('signatureToleranceValue').textContent=e.target.value;if(signatureMode==='import')$('placeSignature').disabled=true;clearTimeout(signatureTimer);signatureTimer=setTimeout(renderSignaturePreview,70)};
$('placeSignature').onclick=async()=>{if(signatureMode==='text'){const value=$('signatureName').value.trim();if(!value)return;rememberCurrentSignature('text',value);pendingSignatureText=value;signatureDialog.close();setTool('signature');return}if(!signatureProcessed)return;try{await loadImage(signatureProcessed);rememberCurrentSignature('import');imagePending=signatureProcessed;pendingSignature=true;signatureDialog.close();setTool('image')}catch{toast('Impossible de préparer la signature.')}};
document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>setTool(b.dataset.tool));$('undo').onclick=undo;$('redo').onclick=redo;$('prev').onclick=()=>go(idx-1);$('next').onclick=()=>go(idx+1);$('pageNum').onchange=e=>go(Number(e.target.value)-1);$('plus').onclick=()=>changeZoom(zoom+.15);$('minus').onclick=()=>changeZoom(zoom-.15);$('fit').onclick=fit;$('hidePages').onclick=()=>showPanel('pagesPanel','showPages',false);$('showPages').onclick=()=>showPanel('pagesPanel','showPages',$('pagesPanel').hidden);$('toggleProps').onclick=()=>showPanel('properties','toggleProps',$('properties').hidden);
// The automatic panel follows the actual selected object, not hover, and
// does not override an intentional manual close until a new selection.
function syncSelectionProperties(force=false){
 const p=current(),a=p?.annotations[selection],r=activeRegion();
 const key=p&&(tool==='select'||persistentTools.has(tool))?(a?p.id+':annotation:'+selection:r?p.id+':text:'+(r.id??r.x+','+r.y):null):null;
 if(force||key!==propertySelectionKey){propertySelectionKey=key;showPanel('properties','toggleProps',!!key)}
}
function dismissSelectionProperties(){propertySelectionKey=null;showPanel('properties','toggleProps',false)}
function showPanel(id,button,visible){const panel=$(id);panel.hidden=!visible;panel.classList.toggle('mobile-open',visible);$(button).setAttribute('aria-expanded',String(visible));if(id==='pagesPanel'){if(visible)thumbs();else ++thumbId}}
$('scroll').addEventListener('pointerdown',e=>{
 if(e.button!==0||busy||tool!=='select'||$('paper').contains(e.target)||e.target.closest('button'))return;
 finishPdfEdit();finishCellEdit();selection=-1;selectedRegion=null;hoverRegion=null;hoverDivider=null;clearZone();paint();sync();syncSelectionProperties(true);
});
$('scroll').ondragover=e=>{e.preventDefault();$('scroll').classList.add('dragover')};$('scroll').ondragleave=()=>$('scroll').classList.remove('dragover');$('scroll').ondrop=e=>{e.preventDefault();$('scroll').classList.remove('dragover');runBusy(async()=>{const files=[...e.dataTransfer.files],items=[...e.dataTransfer.items].filter(i=>i.kind==='file');const promises=items.map(async i=>{const file=i.getAsFile();let handle=null;try{handle=await i.getAsFileSystemHandle?.()}catch{}return {file,handle:handle?.kind==='file'?handle:null}});const entries=(items.length?await Promise.all(promises):files.map(file=>({file}))).filter(x=>x.file&&supportedFile(x.file.name));await openDocuments(entries)})};
document.addEventListener('keydown',e=>{if(!busy&&e.key==='Escape'&&persistentTools.has(tool)&&!document.querySelector('dialog[open]')){e.preventDefault();document.activeElement?.blur();setTool('select');return}if(busy||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)||$('textDialog').open||$('renameDialog').open||$('ocrDialog').open||$('copyPageDialog').open||signatureDialog.open)return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo()}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='y'){e.preventDefault();redo()}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();exportPDF()}if(e.key==='Enter'&&tool==='select'&&(activeRegion()||current()?.annotations[selection]?.type==='replacement')){e.preventDefault();startPdfEdit()}if(e.key==='Delete')$('deleteAnnotation').click();if(e.key==='Escape')setTool('select')});
async function addRecognizedText(out,page,p,flattened=false){
 // Never reintroduce erased content in an invisible searchable layer.
 if(p.annotations.some(a=>a.type==='erase'||a.type==='zoneErase'))return;
 const rec=textRegions.get(p.id);
 if(!rec?.regions?.length||(!flattened&&(rec.kind!=='ocr'||rec.hadNative)))return;
 const font=await out.embedFont(StandardFonts.Helvetica),src=await sources[p.source].pdf.getPage(p.num),v=src.getViewport({scale:1}),rotation=p.rotation%360;
 function point(x,y){if(!flattened)return v.convertToPdfPoint(x,y);let q=[x,y];if(rotation===90)q=[v.height-y,x];else if(rotation===180)q=[v.width-x,v.height-y];else if(rotation===270)q=[y,v.width-x];return [q[0],page.getHeight()-q[1]]}
 for(const r of pageRegions(p)){
  const edit=p.annotations.find(a=>a.type==='replacement'&&a.regionId===r.id),raw=edit?edit.text:r.text;if(!raw)continue;
  const text=[...raw].map(c=>{try{font.encodeText(c);return c}catch{return ' '}}).join('');if(!text.trim())continue;
  const [x,y]=point(r.x,r.y+r.h*.82),[u,w]=point(r.x+r.w,r.y+r.h*.82),width=Math.hypot(u-x,w-y),size=Math.max(.5,Math.min(r.h*1.1,width/Math.max(.01,font.widthOfTextAtSize(text,1))));
  page.drawText(text,{x,y,size,font,opacity:0,rotate:degrees(Math.atan2(w-y,u-x)*180/Math.PI)});
 }
}
async function appendErasedPage(out,p){
 const src=await sources[p.source].pdf.getPage(p.num),original=src.getViewport({scale:1}),rotation=(src.rotate+p.rotation)%360,dims=src.getViewport({scale:1,rotation});
 const scale=Math.min(3,6500/Math.max(dims.width,dims.height),Math.sqrt(22000000/(dims.width*dims.height))),v=src.getViewport({scale,rotation});
 const c=document.createElement('canvas');c.width=Math.ceil(v.width);c.height=Math.ceil(v.height);const g=c.getContext('2d');await src.render({canvas:c,canvasContext:g,viewport:v,background:'white'}).promise;
 g.save();transform(g,original.width,original.height,p.rotation,scale);for(const a of p.annotations){if(a.type==='image'||a.type==='zoneFlatten')await loadImage(a.src);drawAnnotation(g,a)}g.restore();
 const png=await out.embedPng(c.toDataURL('image/png')),page=out.addPage([dims.width,dims.height]);page.drawImage(png,{x:0,y:0,width:dims.width,height:dims.height});if(!p.annotations.some(a=>a.type==='erase'||a.type==='zoneErase'))await addRecognizedText(out,page,p,true);c.width=c.height=1;
}
async function appendPageToPDF(out,p,cache){if(p.annotations.some(a=>a.type==='replacement'||a.type==='zoneErase'||a.type==='zoneFlatten'||a.type==='erase')){await appendErasedPage(out,p);return}if(!cache.has(p.source))cache.set(p.source,await PDFDocument.load(sources[p.source].bytes));const [page]=await out.copyPages(cache.get(p.source),[p.num-1]);out.addPage(page);if(p.annotations.length){const original=await sources[p.source].pdf.getPage(p.num),v=original.getViewport({scale:1});const c=document.createElement('canvas');c.width=Math.ceil(v.width*2);c.height=Math.ceil(v.height*2);const g=c.getContext('2d');g.scale(2,2);for(const a of p.annotations){if(a.type==='image'||a.type==='zoneFlatten')await loadImage(a.src);drawAnnotation(g,a)}const png=await out.embedPng(c.toDataURL('image/png'));const [x,y]=v.convertToPdfPoint(0,v.height),[rightX,rightY]=v.convertToPdfPoint(v.width,v.height);page.drawImage(png,{x,y,width:v.width,height:v.height,rotate:degrees(Math.atan2(rightY-y,rightX-x)*180/Math.PI)})}await addRecognizedText(out,page,p);page.setRotation(degrees((page.getRotation().angle+p.rotation)%360))}
async function buildCurrentPDF(){const out=await PDFDocument.create(),cache=new Map();for(const p of pages)await appendPageToPDF(out,p,cache);return new Blob([await out.save()],{type:'application/pdf'})}
async function saveDesktopPDF(saveAs=false){
 if(busy||!pages.length)return;
 finishPdfEdit();finishCellEdit();
 await runBusy(async()=>{
  status('Enregistrement…');
  try{
   const blob=await buildCurrentPDF(),bytes=new Uint8Array(await blob.arrayBuffer());
   const d=activeDoc,name=saveAs?d.name.replace(/\.pdf$/i,'')+'-modifié.pdf':d.name;
   const result=await desktop.save(bytes,d?.handle?.token||null,name,d?.fingerprint||null,saveAs);
   if(!result){status('Prêt');return}
   if(d){Object.assign(d,{handle:desktopHandle(result),directory:null,name:result.name,diskName:result.name,fingerprint:fingerprint(result),watch:'active',demo:false,dirty:false});$('filename').textContent=result.name}
   dirty=false;$('dirty').hidden=true;renderTabs();status('PDF enregistré');toast('PDF enregistré.');
  }catch(e){console.error(e);status('Erreur');toast('Impossible d’enregistrer le PDF.')}
 });
}
async function exportPDF(){if(desktop)return saveDesktopPDF(false);if(busy||!pages.length)return;finishPdfEdit();finishCellEdit();return runBusy(async()=>{$('save').disabled=true;status('Exportation…');try{const blob=await buildCurrentPDF(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=$('filename').textContent.replace(/\.pdf$/i,'')+'-modifié.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);dirty=false;if(activeDoc)activeDoc.dirty=false;$('dirty').hidden=true;renderTabs();status('PDF exporté');toast('Votre PDF a été exporté.')}catch(e){console.error(e);toast('Export impossible. Ce document est peut-être protégé.');status('Erreur')}finally{$('save').disabled=false}})}
$('save').onclick=exportPDF;
function saveAsName(value){const name=value.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/\.+$/,'');return name?(name.toLowerCase().endsWith('.pdf')?name:name+'.pdf'):null}
function openSaveAs(){
 if(desktop)return saveDesktopPDF(true);
 if(busy||!pages.length)return;
 const dialog=$('saveAsDialog'),input=$('saveAsName');
 input.value=($('filename').textContent.replace(/\.pdf$/i,'')+'-modifié.pdf');
 $('saveAsLocation').hidden=typeof window.showSaveFilePicker!=='function';
 dialog.returnValue='cancel';dialog.showModal();input.select();
}
async function saveCopy(name,chooseLocation){
 if(busy||!pages.length)return;
 finishPdfEdit();finishCellEdit();
 await runBusy(async()=>{
  let handle=null;
  try{
   if(chooseLocation){
    try{handle=await window.showSaveFilePicker({suggestedName:name,types:[{description:'Document PDF',accept:{'application/pdf':['.pdf']}}]})}
    catch(e){if(e.name==='AbortError')return;toast('Choix du dossier indisponible : utilisez Télécharger.');openSaveAsAfterBusy=true;return}
   }
   status('Enregistrement…');
   const blob=await buildCurrentPDF();
   if(handle){const writable=await handle.createWritable();try{await writable.write(blob);await writable.close()}catch(e){try{await writable.abort()}catch{}throw e}}
   else{const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)}
   dirty=false;if(activeDoc)activeDoc.dirty=false;$('dirty').hidden=true;renderTabs();status(handle?'Copie enregistrée':'PDF téléchargé');toast(handle?'Copie PDF enregistrée.':'Téléchargement de la copie PDF lancé.');
  }catch(e){console.error(e);status('Erreur');toast('Impossible d’enregistrer la copie PDF.')}
 });
 if(openSaveAsAfterBusy){openSaveAsAfterBusy=false;openSaveAs();$('saveAsName').value=name}
}
let openSaveAsAfterBusy=false;
$('saveAs').onclick=openSaveAs;
$('saveAsForm').addEventListener('submit',e=>{
 const action=e.submitter?.value||'location';
 if(action==='cancel')return;
 e.preventDefault();const name=saveAsName($('saveAsName').value);
 if(!name){$('saveAsName').focus();return}
 $('saveAsDialog').close();saveCopy(name,action==='location'&&typeof window.showSaveFilePicker==='function');
});
document.addEventListener('keydown',e=>{
 if(!(e.ctrlKey||e.metaKey)||!e.shiftKey||e.key.toLowerCase()!=='s'||document.querySelector('dialog[open]'))return;
 e.preventDefault();e.stopImmediatePropagation();openSaveAs();
},true);

// Open a native PDF preview rather than printing the editor's canvas or chrome.
// This keeps original page dimensions and vector content, and does not mark edits saved.
async function printPDF(){
 if(busy||!pages.length)return;
 if(desktop){
  finishPdfEdit();finishCellEdit();
  return runBusy(async()=>{try{status('Préparation de l’impression…');const blob=await buildCurrentPDF();await desktop.print(new Uint8Array(await blob.arrayBuffer()),activeDoc?.name);status('PDF ouvert pour impression');toast('Dans le lecteur PDF, cliquez sur Imprimer.')}catch(e){console.error(e);status('Erreur');toast('Impossible d’ouvrir le lecteur PDF pour impression.')}})
 }
 const preview=window.open('','_blank');
 if(!preview){toast('Autorisez les fenêtres pop-up pour imprimer le PDF.');return}
 try{
  preview.document.title='Préparation de l’impression';
  preview.document.body.textContent='Préparation du PDF pour impression…';
  preview.opener=null;
  finishPdfEdit();finishCellEdit();
  await runBusy(async()=>{
   status('Préparation de l’impression…');
   const blob=await buildCurrentPDF();
   if(preview.closed){status('Prêt');return}
   const url=URL.createObjectURL(blob);
   try{preview.location.replace(url)}catch(e){URL.revokeObjectURL(url);throw e}
   const timer=setInterval(()=>{if(preview.closed){clearInterval(timer);URL.revokeObjectURL(url)}},3000);
   status('Aperçu avant impression ouvert');
   toast('Dans l’aperçu PDF, utilisez l’icône Imprimer ou Ctrl+P.');
  });
 }catch(e){console.error(e);if(!preview.closed)preview.close();status('Erreur');toast('Impossible de préparer le PDF pour impression.')}
}
$('print').onclick=printPDF;
document.addEventListener('keydown',e=>{
 if(!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='p'||document.querySelector('dialog[open]'))return;
 e.preventDefault();if(!busy&&pages.length)printPDF();
},true);

async function demo(){const d=await PDFDocument.create(),regular=await d.embedFont(StandardFonts.Helvetica),bold=await d.embedFont(StandardFonts.HelveticaBold),p=d.addPage([595,842]);const ink=rgb(.13,.19,.30),muted=rgb(.39,.45,.54),blue=rgb(.19,.32,.72);const draw=(t,x,y,size=13,font=regular,color=ink)=>p.drawText(t,{x,y,size,font,color});p.drawRectangle({x:0,y:826,width:595,height:16,color:blue});draw('LibrePDF Studio',48,782,12,bold,blue);draw('DOCUMENT DE BIENVENUE',48,746,10,bold,muted);draw('Vos PDF, en toute liberté.',48,699,31,bold);draw('Modifiez, annotez et organisez vos documents simplement.',48,669,13,regular,muted);p.drawLine({start:{x:48,y:641},end:{x:547,y:641},thickness:1,color:rgb(.87,.89,.92)});draw('Bienvenue dans votre espace de travail',48,604,19,bold);const lines=['Utilisez la barre d’outils pour ajouter du texte, surligner,','dessiner ou insérer une image. Vous pouvez aussi organiser','les pages depuis le panneau de gauche.'];lines.forEach((t,i)=>draw(t,48,575-i*21,13,regular,muted));p.drawRectangle({x:48,y:425,width:499,height:85,color:rgb(.94,.96,1),borderColor:rgb(.84,.88,.97),borderWidth:1});draw('Essayez par vous-même',65,484,13,bold,blue);draw('Sélectionnez Texte, puis cliquez dans le cadre ci-dessous.',65,458,12,regular,ink);draw('Votre espace d’essai',48,385,15,bold);p.drawRectangle({x:48,y:190,width:499,height:175,borderColor:rgb(.78,.82,.88),borderWidth:1});draw('Ajoutez ici une note, un dessin ou une signature.',65,335,12,regular,muted);p.drawLine({start:{x:48,y:91},end:{x:547,y:91},thickness:1,color:rgb(.87,.89,.92)});draw('LibrePDF Studio   |   Vos documents restent sur votre appareil.',48,68,10,regular,muted);draw('1',540,68,10,regular,muted);const loaded=await sourceFrom(await d.save());const doc=makeDoc('Document de bienvenue.pdf',loaded,{demo:true});session.docs.push(doc);syncStyle();await activateDocument(doc);status('Prêt')}

// Each open PDF owns its editable pages and undo/redo history. Source indexes
// remain stable across documents; no local PDF is sent to a server.
let sessions=[{id:uid(),name:'Session 1',docs:[],active:null}],session=sessions[0],activeDoc=null,sessionNumber=1,busy=false,watchScanning=false;
let restoringDesktop=!!desktop,lastPersisted='';
const watchingAvailable=!!desktop||typeof window.showOpenFilePicker==='function';
const folderAvailable=!desktop&&typeof window.showDirectoryPicker==='function';
function makeDoc(name,pages,options={}){return {id:uid(),name,pages,idx:0,zoom:.82,history:[],future:[],dirty:false,scrollTop:0,scrollLeft:0,...options}}
function saveActive(){
 if(!activeDoc)return;
 finishPdfEdit();finishCellEdit();
 Object.assign(activeDoc,{pages,idx,zoom,history,future,dirty,scrollTop:$('scroll').scrollTop,scrollLeft:$('scroll').scrollLeft});
}
function setBusy(value){
 if(value){closeDocumentMenu();closePageMenu();endPan();finishPdfEdit();}busy=value;
 document.querySelector('.workspace').inert=value;document.querySelector('.toolbar').inert=value;document.querySelector('.statusbar').inert=value;
 $('open').disabled=value;$('newDocument').disabled=value;$('openManual').disabled=value;$('newSession').disabled=value;$('renameSession').disabled=value;
 $('save').disabled=value||!pages.length;$('print').disabled=value||!pages.length;$('saveAs').disabled=value||!pages.length;renderTabs();syncZone();updateFindUI();if(!value&&!$('findBar').hidden&&findState.scanning)invalidateSearch();
}
async function runBusy(action){if(busy)return;setBusy(true);try{return await action()}finally{setBusy(false)}}
function tabIcon(name){const i=document.createElement('i');i.dataset.lucide=name;return i}
function tabButton(root,name,selected,activate,close,{dirty=false,alert=false,icon,rename,doc,targetSession}={}){
 const wrap=document.createElement('div'),b=document.createElement('button'),label=document.createElement('span');
 wrap.className='tab-wrapper'+(selected?' selected':'');b.className='tab-main';b.title=name;b.setAttribute('role','tab');b.setAttribute('aria-selected',String(selected));b.disabled=busy;
 if(icon)b.append(tabIcon(icon));label.className='tab-title';label.textContent=name;b.append(label);
 if(dirty||alert){const dot=document.createElement('span');dot.className=alert?'tab-alert':'tab-dirty';dot.textContent=alert?'!':'●';dot.title=alert?'Fichier source modifié ou inaccessible':'Modifications non exportées';b.append(dot)}
 b.onclick=activate;if(rename)b.ondblclick=rename;
 if(doc){b.title=name+' · Clic droit ou glisser vers une session pour déplacer';b.setAttribute('aria-haspopup','menu');b.addEventListener('contextmenu',e=>openDocumentMenu(e,doc));b.addEventListener('keydown',e=>{if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){e.preventDefault();openDocumentMenu(e,doc)}});b.draggable=!busy;
 b.ondragstart=e=>{if(busy){e.preventDefault();return}dragDocument=doc;closeDocumentMenu();e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-librepdf-document',doc.id);wrap.classList.add('document-dragging')};
 b.ondragend=()=>{dragDocument=null;wrap.classList.remove('document-dragging');clearSessionDropTargets()};
 }
 if(targetSession){
 wrap.ondragover=e=>{if(!busy&&dragDocument&&targetSession!==session&&session.docs.includes(dragDocument)){e.preventDefault();e.dataTransfer.dropEffect='move';wrap.classList.add('session-drop-target')}};
 wrap.ondragleave=e=>{if(!wrap.contains(e.relatedTarget))wrap.classList.remove('session-drop-target')};
 wrap.ondrop=e=>{if(!dragDocument||busy||targetSession===session||!session.docs.includes(dragDocument))return;e.preventDefault();const d=dragDocument;dragDocument=null;clearSessionDropTargets();moveDocument(d,targetSession)};
 }
 const x=document.createElement('button');x.className='tab-close';x.title='Fermer '+name;x.setAttribute('aria-label',x.title);x.disabled=busy;x.append(tabIcon('x'));x.onclick=close;wrap.append(b,x);root.append(wrap);
 if(selected)requestAnimationFrame(()=>{if(wrap.isConnected){const a=wrap.getBoundingClientRect(),r=root.getBoundingClientRect();if(a.right>r.right)root.scrollLeft+=a.right-r.right;else if(a.left<r.left)root.scrollLeft-=r.left-a.left}});
}
function persistDesktop(){if(!desktop||restoringDesktop)return;const list=sessions.map(s=>{const docs=s.docs.filter(d=>d.handle?.token);return {name:s.name,selected:s===session,active:Math.max(0,docs.indexOf(s.active)),docs:docs.map(d=>({token:d.handle.token,idx:d===activeDoc?idx:d.idx,zoom:d===activeDoc?zoom:d.zoom}))}}),json=JSON.stringify(list);if(json===lastPersisted)return;lastPersisted=json;desktop.storeSessions(list).catch(e=>{lastPersisted='';console.warn('Session non sauvegardée',e)})}
function renderTabs(){
 const sr=$('sessionTabs'),dr=$('documentTabs'),sl=sr.scrollLeft,dl=dr.scrollLeft;sr.replaceChildren();dr.replaceChildren();
 for(const s of sessions)tabButton(sr,s.name,s===session,()=>switchSession(s),()=>closeSession(s),{rename:()=>rename(s),targetSession:s,alert:s.docs.some(d=>['changed','missing','permission'].includes(d.watch))});
 for(const d of session.docs)tabButton(dr,d.name,d===activeDoc,()=>switchDocument(d),()=>closeDocument(d),{dirty:d===activeDoc?dirty:d.dirty,alert:['changed','missing','permission'].includes(d.watch),icon:'file-text',doc:d});
 sr.scrollLeft=sl;dr.scrollLeft=dl;
 const d=activeDoc;$('watchRow').hidden=!d||d.demo;
 if(d&&!d.demo){const labels={active:d.directory?'Surveillance du dossier active · modifications et remplacements':'Surveillance du fichier active',changed:'Le fichier source a changé. Actualisez pour charger sa nouvelle version.',missing:'Fichier supprimé, déplacé ou remplacé. Recherchez-le ou actualisez.',permission:'Accès au fichier perdu. Autorisez à nouveau son dossier.',manual:'Surveillance automatique indisponible pour ce fichier. Actualisation manuelle possible.'};const st=d.watch||'manual';$('watchStatus').textContent=labels[st];$('watchStatus').className='watch-status '+(st==='active'?'active':st==='manual'?'':'warn');$('watchRow').classList.toggle('attention',['changed','missing','permission'].includes(st));$('watchFolder').hidden=!folderAvailable;$('watchFolder').disabled=busy;$('reloadFile').disabled=busy;$('reloadFile').classList.toggle('primary',st==='changed');}
 icons();persistDesktop();
}
function resetTransient(){dismissSelectionProperties();clearZone();selectedRegion=null;hoverRegion=null;selection=-1;drag=null;ghost=null;erasePointer=null;hoverDivider=null;freePoints=null;imagePending=null;pendingSignature=false;pendingSignatureText=null;closeShapeMenu()}
async function activateDocument(d){
 activeDoc=d;invalidateSearch();session.active=d;pages=d?.pages||[];idx=d?.idx||0;zoom=d?.zoom||.82;history=d?.history||[];future=d?.future||[];dirty=d?.dirty||false;
 ++renderId;++thumbId;if(renderTask){try{renderTask.cancel()}catch{}}// leave task for render() to await
 viewport=null;canonical=null;resetTransient();$('filename').textContent=d?.name||'Aucun document';$('dirty').hidden=!dirty;
 setTool('select');renderTabs();status(d?'Prêt':'Aucun document');
 const target=d;await refresh();if(activeDoc===target){$('scroll').scrollTop=d?.scrollTop||0;$('scroll').scrollLeft=d?.scrollLeft||0}
}
const documentMenu=$('documentMenu');let dragDocument=null;
function closeDocumentMenu(){documentMenu.hidden=true}
function clearSessionDropTargets(){document.querySelectorAll('.session-drop-target').forEach(el=>el.classList.remove('session-drop-target'))}
function moveDocument(doc,destination){
 if(busy||!sessions.includes(destination)||destination===session||!session.docs.includes(doc))return;
 closeDocumentMenu();saveActive();const source=session;
 if(!moveDocumentBetweenSessions(source,destination,doc))return;
 session=destination;return runBusy(async()=>{await activateDocument(doc);toast('« '+doc.name+' » déplacé vers « '+destination.name+' ».')});
}
function openDocumentMenu(e,doc){
 if(busy||!session.docs.includes(doc))return;e.preventDefault();e.stopPropagation();closePageMenu();
 const root=$('documentMoveTargets');root.replaceChildren();
 for(const target of sessions.filter(s=>s!==session)){
  const b=document.createElement('button');b.type='button';b.setAttribute('role','menuitem');b.append(tabIcon('folder-input'),document.createTextNode(target.name));b.title=target.name+' ('+target.docs.length+' document(s))';b.onclick=()=>moveDocument(doc,target);root.append(b);
 }
 if(!root.children.length){const hint=document.createElement('div');hint.className='document-menu-empty';hint.textContent='Créez une autre session avec le bouton +.';root.append(hint)}
 icons();documentMenu.hidden=false;documentMenu.style.left='0px';documentMenu.style.top='0px';
 const r=documentMenu.getBoundingClientRect(),anchor=e.currentTarget.getBoundingClientRect(),keyboard=e.type==='keydown';
 documentMenu.style.left=Math.max(4,Math.min(keyboard?anchor.left:e.clientX,innerWidth-r.width-4))+'px';
 documentMenu.style.top=Math.max(4,Math.min(keyboard?anchor.bottom:e.clientY,innerHeight-r.height-4))+'px';
 if(keyboard)root.querySelector('button')?.focus();
}
document.addEventListener('pointerdown',e=>{if(!documentMenu.hidden&&!documentMenu.contains(e.target))closeDocumentMenu()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!documentMenu.hidden){closeDocumentMenu();e.stopImmediatePropagation();e.preventDefault()}},true);
window.addEventListener('resize',closeDocumentMenu);
function switchDocument(d){if(busy||d===activeDoc)return;saveActive();return runBusy(()=>activateDocument(d))}
function switchSession(s){if(busy||s===session)return;saveActive();session=s;return runBusy(()=>activateDocument(s.active||s.docs[0]||null))}
function rename(s){if(busy)return;const dialog=$('renameDialog'),input=$('sessionName');input.value=s.name;dialog.returnValue='cancel';dialog.onclose=()=>{if(dialog.returnValue==='ok'&&input.value.trim()){s.name=input.value.trim();renderTabs()}};dialog.showModal();input.select()}
function newSession(){if(busy)return;saveActive();const s={id:uid(),name:'Session '+(++sessionNumber),docs:[],active:null};sessions.push(s);session=s;return runBusy(()=>activateDocument(null))}
function closeDocument(d){if(busy)return;saveActive();if(d.dirty&&!confirm('Fermer « '+d.name+' » sans exporter ses modifications ?'))return;
 const i=session.docs.indexOf(d);if(i<0)return;session.docs.splice(i,1);if(d===activeDoc)return runBusy(()=>activateDocument(session.docs[Math.min(i,session.docs.length-1)]||null));renderTabs()}
function closeSession(s){if(busy)return;saveActive();if(s.docs.some(d=>d.dirty)&&!confirm('Fermer la session « '+s.name+' » et ses PDF sans exporter les modifications ?'))return;
 const i=sessions.indexOf(s);sessions.splice(i,1);if(!sessions.length)sessions.push({id:uid(),name:'Session '+(++sessionNumber),docs:[],active:null});if(s===session){session=sessions[Math.min(i,sessions.length-1)];return runBusy(()=>activateDocument(session.active||session.docs[0]||null))}renderTabs()}
async function openDocuments(entries){
 if(!entries.length)return;saveActive();status('Chargement…');let last=null,failed=0;
 for(const {file,handle=null} of entries){try{
  const loaded=await sourceFrom(await fileToPdf(file,window.PDFLib));last=makeDoc(pdfName(file.name),loaded,{diskName:file.name,handle,fingerprint:fingerprint(file),watch:handle?'active':'manual'});session.docs.push(last)
 }catch(e){console.error(e);failed++}}
 if(last){await activateDocument(last);toast(failed?'Certains PDF n’ont pas pu être ouverts.':entries.length>1?'PDF ouverts dans la session':'PDF ouvert')}
 else{status('Erreur');toast('Impossible d’ouvrir ce fichier. Format, compression ou protection non pris en charge.')}
}
async function chooseDocuments(){
 if(busy)return;
 if(!watchingAvailable){$('fileInput').click();return}
 await runBusy(async()=>{try{const handles=desktop?(await desktop.open()).map(desktopHandle):await window.showOpenFilePicker({multiple:true,types:[{description:'PDF et images',accept:{'application/pdf':['.pdf'],'image/jpeg':['.jpg','.jpeg'],'image/png':['.png'],'image/tiff':['.tif','.tiff']}}]});const entries=[];for(const handle of handles){try{entries.push({file:await handle.getFile(),handle})}catch{toast('Un fichier est inaccessible.')}}await openDocuments(entries)}
 catch(e){if(e.name!=='AbortError'){toast('Le navigateur ne permet pas la surveillance directe. Choisissez vos PDF.');$('fileInput').click()}}})
}
async function scanFiles(){
 if(watchScanning)return;watchScanning=true;
 try{let update=false;for(const d of sessions.flatMap(s=>s.docs)){if(!d.handle&&!d.directory)continue;const handle=d.handle,dir=d.directory,baseline=d.fingerprint;const next=await inspectFile(d);if(!sessions.some(s=>s.docs.includes(d))||d.handle!==handle||d.directory!==dir||d.fingerprint!==baseline)continue;if(d.watch!==next.state){d.watch=next.state;update=true;if(next.state==='changed')toast('Fichier modifié : '+d.name)}}
 if(update)renderTabs()}finally{watchScanning=false}
}
async function setWatchFolder(){
 if(!activeDoc||busy||!folderAvailable)return;
 await runBusy(async()=>{const d=activeDoc;try{const dir=await window.showDirectoryPicker({mode:'read'});const handle=await dir.getFileHandle(d.diskName);const file=await handle.getFile();
 // Keep the original fingerprint: an already modified file must still alert.
 d.directory=dir;d.handle=handle;d.watch=changedFingerprint(d.fingerprint,fingerprint(file))?'changed':'active';renderTabs();toast('Surveillance du dossier activée.')}
 catch(e){if(e.name!=='AbortError')toast('Choisissez le dossier contenant « '+d.diskName+' ».')}})
}
function confirmReload(d){saveActive();return !(d.dirty||d.history.length||d.pages.some(p=>p.annotations.length))||confirm('Actualiser « '+d.name+' » ? Les annotations, changements de pages et l’historique de cette version seront remplacés. Exportez-les d’abord si nécessaire.')}
async function replaceDocument(d,file,handle=d.handle,directory=d.directory){
 try{const newPages=await sourceFrom(await fileToPdf(file,window.PDFLib));Object.assign(d,{pages:newPages,idx:Math.min(d.idx,newPages.length-1),history:[],future:[],dirty:false,name:pdfName(file.name),diskName:file.name,fingerprint:fingerprint(file),handle,directory,watch:handle||directory?'active':'manual'});await activateDocument(d);toast('PDF actualisé.')}
 catch(e){console.error(e);toast('La nouvelle version est illisible. Le PDF précédent est conservé.')}
}
async function reloadDocument(){
 const d=activeDoc;if(!d||busy||d.demo)return;
 if(!d.handle&&!d.directory){$('reloadInput').click();return}
 await runBusy(async()=>{const result=await inspectFile(d);if(result.state==='active'){toast('Le fichier est déjà à jour.');return}if(!result.file){d.watch=result.state;renderTabs();$('reloadInput').click();return}
 if(result.state==='active'){toast('Le fichier est déjà à jour.');return}if(!confirmReload(d))return;await replaceDocument(d,result.file,result.handle)})
}
$('newSession').onclick=newSession;$('renameSession').onclick=()=>rename(session);$('newDocument').onclick=chooseDocuments;$('openManual').onclick=()=>$('fileInput').click();
$('reloadFile').onclick=reloadDocument;$('watchFolder').onclick=setWatchFolder;
$('reloadInput').onchange=e=>{const f=e.target.files[0];e.target.value='';const d=activeDoc;if(!f||!d||busy||!confirmReload(d))return;runBusy(async()=>{await replaceDocument(d,f,null,null)})};
setInterval(scanFiles,4000);window.addEventListener('focus',scanFiles);document.addEventListener('visibilitychange',()=>{if(!document.hidden)scanFiles()});
window.addEventListener('beforeunload',e=>{if(dirty||cellEditing||pdfEditing||sessions.some(s=>s.docs.some(d=>d.dirty))){e.preventDefault();e.returnValue=''}});

const textRegions=new Map();
let selectedRegion=null,hoverRegion=null,pdfEditing=null,ocrStop=false;
const pdfTextEditor=$('pdfTextEditor');
function pageRegions(p=current()){if(!p)return [];const masks=p.annotations.filter(a=>a.type==='zoneErase'||a.type==='zoneFlatten'||(a.type==='replacement'&&a.flattened)).map(a=>a.zone?zoneBounds(a.zone):annotationBounds(a));const strokes=p.annotations.filter(a=>a.type==='erase');return (textRegions.get(p.id)?.regions||[]).filter(r=>!masks.some(b=>intersects(b,r))&&!strokes.some(a=>eraserIntersectsRect(a,r)))}
function activeRegion(){return selectedRegion?.pageId===current()?.id?selectedRegion.region:null}
async function loadNativeText(p,page,v){
 if(textRegions.has(p.id))return;
 try{const content=await page.getTextContent();if(!textRegions.has(p.id))textRegions.set(p.id,{regions:nativeRegions(content,v),kind:'native'});if(current()?.id===p.id){paint();sync()}}catch(e){console.warn('Extraction du texte impossible',e)}
}
function drawRegionOutline(r,selected=false){if(!r)return;ctx.save();ctx.strokeStyle=selected?'#315ddd':'#6d93df';ctx.lineWidth=(selected?1.6:1)/zoom;ctx.setLineDash(selected?[]:[3/zoom,2/zoom]);ctx.strokeRect(r.x-1/zoom,r.y-1/zoom,r.w+2/zoom,r.h+2/zoom);ctx.restore()}
function syncPdfText(){const a=current()?.annotations[selection],r=activeRegion(),editable=tool==='select'&&(!!r||a?.type==='replacement');$('pdfTextActions').hidden=!editable;if(!editable)return;
 $('toolLabel').textContent='Texte du PDF';$('toolHint').textContent='Double-cliquez sur le texte pour le modifier sur place.';$('pdfTextInfo').textContent=(a?.type==='replacement'?'Texte modifié · ':textRegions.get(current().id)?.kind==='ocr'?'Texte reconnu par OCR · ':'Texte original · ')+(r?.confidence!=null?'Confiance : '+Math.round(r.confidence)+' %':'Double-clic ou Entrée pour éditer');
}
function sampleTextColors(r){
 const points=[pagePixel({x:r.x,y:r.y}),pagePixel({x:r.x+r.w,y:r.y+r.h})],sx=base.width/Math.max(1,viewport.width),sy=base.height/Math.max(1,viewport.height);
 const x=Math.max(0,Math.floor(Math.min(points[0].x,points[1].x)*sx)),y=Math.max(0,Math.floor(Math.min(points[0].y,points[1].y)*sy)),w=Math.max(1,Math.min(base.width-x,Math.ceil(Math.abs(points[1].x-points[0].x)*sx))),h=Math.max(1,Math.min(base.height-y,Math.ceil(Math.abs(points[1].y-points[0].y)*sy)));
 try{
  const {data}=base.getContext('2d').getImageData(x,y,w,h),samples=[],step=Math.max(1,Math.floor(w*h/1600));
  for(let i=0;i<w*h;i+=step){const j=i*4;samples.push([data[j],data[j+1],data[j+2]])}
  const bucket=new Map();for(const c of samples){const k=c.map(n=>Math.round(n/24)).join(',');const a=bucket.get(k)||{n:0,c:[0,0,0]};a.n++;c.forEach((v,i)=>a.c[i]+=v);bucket.set(k,a)}
  const mode=[...bucket.values()].sort((a,b)=>b.n-a.n)[0],bg=mode.c.map(v=>Math.round(v/mode.n)),hex=c=>'#'+c.map(v=>Math.round(v).toString(16).padStart(2,'0')).join(''),distance=c=>c.reduce((sum,v,i)=>sum+(v-bg[i])**2,0),ink=samples.sort((a,b)=>distance(b)-distance(a)).slice(0,Math.max(1,Math.floor(samples.length*.08))),fg=ink[0]&&distance(ink[0])>1500?ink[0]:bg.reduce((a,b)=>a+b)>400?[23,32,51]:[255,255,255];
  return {background:hex(bg),color:hex(fg)}
 }catch{return {background:'#ffffff',color:'#172033'}}
}
function positionPdfEditor(){if(!pdfEditing||!canonical||!viewport)return;const r=pdfEditing.region,p=pagePixel({x:r.x,y:r.y});pdfTextEditor.style.left=p.x+'px';pdfTextEditor.style.top=p.y+'px';pdfTextEditor.style.width=Math.max(r.w*zoom,80)+'px';pdfTextEditor.style.height=Math.max(r.h*zoom+8,24)+'px';pdfTextEditor.style.transform='rotate('+current().rotation+'deg)';pdfTextEditor.style.fontFamily=r.font||'Arial';pdfTextEditor.style.fontSize=Math.max(10,Math.min(r.size,r.h*1.1)*zoom)+'px'}
function startPdfEdit(){
 if(busy||tool!=='select'||!current())return;const old=current().annotations[selection],r=old?.type==='replacement'?old:activeRegion();if(!r)return;
 finishCellEdit();finishPdfEdit();pdfEditing={pageId:current().id,region:{...r},old:old?.type==='replacement'?old:null,colors:old?.type==='replacement'?{background:old.background,color:old.color}:sampleTextColors(r)};
 pdfTextEditor.value=r.text;pdfTextEditor.dir="auto";pdfTextEditor.hidden=false;pdfTextEditor.style.background=pdfEditing.colors.background;pdfTextEditor.style.color=pdfEditing.colors.color;positionPdfEditor();pdfTextEditor.focus({preventScroll:true});pdfTextEditor.select();
}
function finishPdfEdit(commit=true){
 if(!pdfEditing)return;const {region:r,old,pageId,colors}=pdfEditing,value=pdfTextEditor.value.replace(/[\r\n]+/g,' ');pdfEditing=null;pdfTextEditor.hidden=true;
 if(commit&&current()?.id===pageId&&value!==r.text){
  remember();const a={type:'replacement',...defaults,...r,...colors,text:value,regionId:r.regionId||r.id,font:r.font||'Arial',size:Math.round((r.size||r.h)*10)/10,opacity:1,stroke:1};
  if(old&&current().annotations.includes(old)){const i=current().annotations.indexOf(old);current().annotations[i]=a;selection=i}else{current().annotations.push(a);selection=current().annotations.length-1}
  selectedRegion=null;hoverRegion=null;style=appearance(a);syncStyle();sync();thumbs()
 }paint();
}
pdfTextEditor.onblur=()=>finishPdfEdit();
pdfTextEditor.addEventListener('keydown',e=>{if(e.key==='Escape'||e.key==='Enter'||e.key==='Tab'){e.preventDefault();e.stopPropagation();finishPdfEdit(e.key!=='Escape')}});
$('modifyPdfText').onclick=startPdfEdit;
let paddleAvailable=false;
function syncOcrEngine(){
 const paddle=$('ocrEngine').value==='paddle',arabic=$('ocrLang').querySelector('[value="ara"]');
 arabic.hidden=arabic.disabled=!paddle;
 if(!paddle&&$('ocrLang').value==='ara')$('ocrLang').value='fra+eng';
 $('ocrRun').disabled=paddle&&!paddleAvailable;
 $('ocrEngineStatus').textContent=paddle?(paddleAvailable?'Moteur local prêt · orientation des lignes · processeur (CPU).':'PaddleOCR nécessite la version Windows. Choisissez Tesseract dans cette version web.'):'Tesseract intégré · disponible immédiatement hors ligne.';
}
$('ocrEngine').onchange=syncOcrEngine;
$('ocrToggle').onclick=async()=>{if(busy||!current())return;finishPdfEdit();finishCellEdit();
 try{paddleAvailable=!!(await window.libreDesktop?.paddleReady?.())}catch{paddleAvailable=false}
 const d=$('ocrDialog');d.returnValue='cancel';syncOcrEngine();if(!d.open)d.showModal();
 d.onclose=()=>{if(d.returnValue==='ok')runOCR()}
};
$('ocrCancel').onclick=()=>{ocrStop=true;$('ocrCancel').disabled=true;$('ocrCancel').textContent='Arrêt après cette page…'};
async function runOCR(){
 const target=$('ocrScope').value==='all'?[...pages]:[current()],language=$('ocrLang').value,force=$('ocrForce').checked,engine=$('ocrEngine').value;
 await runBusy(async()=>{let worker=null,total=0,done=0,failed=0,scanned=0;ocrStop=false;$('ocrProgress').hidden=false;$('ocrCancel').disabled=false;$('ocrCancel').textContent='Arrêter après la page';$('ocrBar').value=0;
 try{for(let i=0;i<target.length&&!ocrStop;i++){
  const p=target[i];$('ocrMessage').textContent='Page '+(i+1)+' / '+target.length+' – analyse…';$('ocrBar').value=0;
  try{
   const hasMask=p.annotations.some(a=>['erase','zoneErase','zoneFlatten'].includes(a.type));if(!hasMask&&p.annotations.some(a=>a.type==='replacement')){total+=pageRegions(p).length;done++;continue}
   const page=await sources[p.source].pdf.getPage(p.num),v=page.getViewport({scale:1}),native=nativeRegions(await page.getTextContent(),v);
   if(native.length&&!force&&!hasMask){textRegions.set(p.id,{kind:'native',regions:native});total+=native.length;done++;continue}
   if(!worker){$('ocrMessage').textContent='Chargement du moteur OCR local…';worker=engine==='paddle'?await makePaddleWorker(language):await makeOcrWorker(language,m=>{if(m.status==='recognizing text')$('ocrBar').value=m.progress||0;else $('ocrMessage').textContent='Préparation du moteur OCR… '+Math.round((m.progress||0)*100)+' %'})}
   if(ocrStop)break;
   const scale=Math.min(2.5,3400/Math.max(v.width,v.height),Math.sqrt(10000000/(v.width*v.height))),view=page.getViewport({scale}),canvas=document.createElement('canvas');canvas.width=Math.ceil(view.width);canvas.height=Math.ceil(view.height);
   await page.render({canvas,canvasContext:canvas.getContext('2d'),viewport:view,background:'white'}).promise;
   if(hasMask){const g=canvas.getContext('2d');g.save();g.scale(scale,scale);for(const a of p.annotations){if(a.type==='image'||a.type==='zoneFlatten')await loadImage(a.src);drawAnnotation(g,a)}g.restore()}
   $('ocrMessage').textContent='Page '+(i+1)+' / '+target.length+' – reconnaissance…';let data;try{({data}=await worker.recognize(canvas))}finally{canvas.width=canvas.height=1} $('ocrBar').value=1;
   const regions=ocrRegions(data,scale);textRegions.set(p.id,{kind:'ocr',regions,hadNative:!!native.length});total+=pageRegions(p).length;scanned++;done++;
  }catch(e){console.error(e);failed++;if(!worker)throw e}
 }
 if(scanned){changed()}setTool('select');paint();sync();toast(total?'Texte détecté : '+total+' zone(s). Double-cliquez pour modifier.':failed?'OCR impossible sur certaines pages.':'Aucun texte détecté.');status((engine==='paddle'?'PaddleOCR':'Tesseract')+' : '+done+' page(s) analysée(s)'+(failed?' · '+failed+' en erreur':''));
 }catch(e){console.error(e);toast(engine==='paddle'?'PaddleOCR indisponible : relancez Installer-PaddleOCR.cmd ou choisissez Tesseract.':'OCR impossible : le moteur ou cette page n’a pas pu être traité.');status('Erreur OCR')}
 finally{if(worker)try{await worker.terminate()}catch{}$('ocrProgress').hidden=true}
 })
}

let pageClipboard=null,menuPageId=null,flattenContext=null;
const pageMenu=$('pageMenu'),copyDialog=$('copyPageDialog');
function closePageMenu(){pageMenu.hidden=true;menuPageId=null;flattenContext=null}
function openPageMenu(e,id){
 if(busy||!activeDoc||!id)return;closeDocumentMenu();e.preventDefault();e.stopPropagation();saveActive();menuPageId=id;
 const p=pages.find(p=>p.id===id),onPaper=$('paper').contains(e.target);
 const eraseAt=onPaper&&p===current()&&canonical&&p.annotations.some(a=>a.type==='erase'&&eraserCoversPoint(a,position(e)));
 if(onPaper&&p===current()&&canonical&&tool==='select'){
  const at=hit(position(e));
  if(at>=0&&at!==selection){selection=at;selectedRegion=null;hoverRegion=null;style=appearance(current().annotations[at]);syncStyle();paint();sync()}else if(at<0&&eraseAt){selection=-1;selectedRegion=null;hoverRegion=null;paint();sync()}
 }
 const zone=onPaper&&p===current()&&tool==='zone'&&zoneSelection&&!zoneDrag&&!zonePoints.length&&zoneBounds(zoneSelection).w>1&&zoneBounds(zoneSelection).h>1?clone(zoneSelection):null;
 const annotation=onPaper&&p===current()&&tool==='select'&&selection>=0&&!isFixed(p.annotations[selection])?selection:-1;
 const region=onPaper&&p===current()&&tool==='select'&&annotation<0?activeRegion():null;
 flattenContext={id,zone,annotation,region:region?clone(region):null,eraseAt};
 $('flattenSelection').disabled=!(zone||annotation>=0||region||eraseAt);
 const flatLabel=eraseAt&&!zone&&annotation<0&&!region?'Aplatir la gomme':'Aplatir la sélection';
 $('flattenSelection').lastChild.textContent=' '+flatLabel;
 $('flattenSelection').title=zone||region?'Figer la zone et les annotations qu’elle recouvre. La page sera enregistrée en image.':eraseAt?'Intégrer la gomme à la page et retirer le texte d’origine.':'Figer l’objet sélectionné sans changer son aspect.';
 $('flattenPage').disabled=!p?.annotations.length;
 $('flattenAll').disabled=!pages.some(p=>p.annotations.length);
 $('copyPageTo').disabled=!sessions.some(s=>s.docs.some(d=>d!==activeDoc));$('pastePage').disabled=!pageClipboard;
 pageMenu.hidden=false;pageMenu.style.left='0px';pageMenu.style.top='0px';const r=pageMenu.getBoundingClientRect();pageMenu.style.left=Math.max(4,Math.min(e.clientX,innerWidth-r.width-4))+'px';pageMenu.style.top=Math.max(4,Math.min(e.clientY,innerHeight-r.height-4))+'px';
}
function captureMenuPage(){const p=pages.find(p=>p.id===menuPageId);return p?makePageClipboard(p,textRegions.get(p.id),activeDoc.name,pages.indexOf(p)+1):null}
function insertCopiedPage(dest,clip,index){
 if(!dest||!clip||!sessions.some(s=>s.docs.includes(dest)))return;
 saveActive();
 const active=dest===activeDoc;
 if(active)remember();else{dest.history.push({pages:clone(dest.pages),idx:dest.idx});if(dest.history.length>50)dest.history.shift();dest.future=[];dest.dirty=true}
 const result=insertCopyIntoDocument(dest,clip,uid(),index);if(result.recognition)textRegions.set(result.page.id,result.recognition);
 if(active){idx=result.index;selection=-1;selectedRegion=null;hoverRegion=null;saveActive();refresh()}else{dest.idx=result.index;}
 renderTabs();toast('Page copiée dans « '+dest.name+' ». Enregistrez le PDF de destination.');
}
$('paper').addEventListener('contextmenu',e=>openPageMenu(e,current()?.id));
document.addEventListener('pointerdown',e=>{if(!pageMenu.hidden&&!pageMenu.contains(e.target))closePageMenu()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!pageMenu.hidden){closePageMenu();e.stopImmediatePropagation();e.preventDefault()}},true);
window.addEventListener('resize',closePageMenu);
$('copyPage').onclick=()=>{const clip=captureMenuPage();closePageMenu();if(clip){pageClipboard=clip;toast('Page copiée. Ouvrez un PDF puis faites un clic droit pour la coller.')}};
$('pastePage').onclick=()=>{const i=pages.findIndex(p=>p.id===menuPageId);closePageMenu();if(i>=0&&pageClipboard)insertCopiedPage(activeDoc,pageClipboard,i+1)};
$('copyPageTo').onclick=()=>{
 const clip=captureMenuPage();closePageMenu();if(!clip)return;const select=$('copyPageDestination');select.replaceChildren();
 for(const s of sessions){const group=document.createElement('optgroup');group.label=s.name;for(const d of s.docs){if(d===activeDoc)continue;const option=document.createElement('option');option.value=d.id;option.textContent=d.name+' ('+d.pages.length+' p.)';group.append(option)}if(group.children.length)select.append(group)}
 if(!select.options.length)return;$('copyPagePosition').value='after';copyDialog.returnValue='cancel';copyDialog.onclose=()=>{if(copyDialog.returnValue!=='ok')return;const dest=sessions.flatMap(s=>s.docs).find(d=>d.id===select.value);if(!dest)return;const pos=$('copyPagePosition').value;insertCopiedPage(dest,clip,pos==='start'?0:pos==='end'?dest.pages.length:dest.idx+1)};copyDialog.showModal();
};
function transformedAnnotationBounds(a){
 const b=annotationBounds(a),corners=[{x:b.x,y:b.y},{x:b.x+b.w,y:b.y},{x:b.x+b.w,y:b.y+b.h},{x:b.x,y:b.y+b.h}].map(p=>rotatePoint(p,centerOf(b),a.angle||0));
 const xs=corners.map(p=>p.x),ys=corners.map(p=>p.y),pad=(a.stroke||0)/2;
 return {x:Math.min(...xs)-pad,y:Math.min(...ys)-pad,w:Math.max(...xs)-Math.min(...xs)+pad*2,h:Math.max(...ys)-Math.min(...ys)+pad*2};
}
async function flattenSelectionAction(context){
 const p=current();if(busy||!context||p?.id!==context.id)return;
 finishPdfEdit();finishCellEdit();
 if(context.annotation>=0&&!isFixed(p.annotations[context.annotation])){
  remember();fixAnnotation(p,context.annotation);setTool('select');thumbs();toast('Objet aplati. Ctrl+Z pour annuler.');return;
 }
 if(context.eraseAt&&!context.zone&&!context.region){await flattenPagesAction([p.id]);return}
 const r=context.region,z=context.zone||(r?{kind:'rect',x:r.x,y:r.y,w:r.w,h:r.h}:null);
 if(!z)return;
 const b=zoneBounds(z);
 await runBusy(async()=>{try{
  const clip=await captureZone(p,z);remember();
  lockZoneAnnotations(p,b,transformedAnnotationBounds);
  p.annotations.push({type:'zoneFlatten',flattened:true,zone:clone(z),src:clip.src,x:b.x,y:b.y,w:b.w,h:b.h});
  setTool('select');thumbs();toast('Zone aplatie. Page enregistrée en image. Ctrl+Z pour annuler.');}
 catch(e){console.error(e);toast('Impossible d’aplatir cette zone.')}});
}
async function flattenPagesAction(ids){
 if(busy)return;finishPdfEdit();finishCellEdit();
 const target=pages.filter(p=>ids.includes(p.id)&&p.annotations.length);if(!target.length)return;
 await runBusy(async()=>{try{
  const out=await PDFDocument.create(),cache=new Map();
  for(let i=0;i<target.length;i++){status('Aplatissement '+(i+1)+' / '+target.length+'…');await appendPageToPDF(out,target[i],cache)}
  const flattened=await sourceFrom(await out.save());
  // Never partially replace pages if producing the new source failed.
  if(flattened.length!==target.length)throw Error('Nombre de pages aplaties incorrect');
  const replacements=new Map(target.map((p,i)=>[p.id,flattened[i]]));
  remember();pages=pages.map(p=>replacements.get(p.id)||p);
  setTool('select');saveActive();await refresh();status('Prêt');
  toast(target.length===1?'Page aplatie. Ctrl+Z pour annuler.':target.length+' pages aplaties. Ctrl+Z pour annuler.');
 }catch(e){console.error(e);status('Erreur');toast('Aplatissement impossible. Le document précédent est conservé.')}});
}
$('flattenSelection').onclick=()=>{const context=flattenContext;closePageMenu();flattenSelectionAction(context)};
$('flattenPage').onclick=()=>{const id=menuPageId;closePageMenu();if(id)flattenPagesAction([id])};
$('flattenAll').onclick=()=>{closePageMenu();flattenPagesAction(pages.map(p=>p.id))};
function clearZone(){zoneSelection=null;zoneDrag=null;zonePoints=[];zoneHover=null;syncZone();paint()}
function syncZone(){
 const ready=!!zoneSelection&&!zoneDrag&&!zonePoints.length&&zoneBounds(zoneSelection).w>1&&zoneBounds(zoneSelection).h>1;
 for(const id of ['zoneCut','zoneCopy','zoneDelete'])$(id).disabled=!ready||busy;
 $('zonePaste').disabled=!zoneClipboard||busy||!current();
 for(const [id,k] of [['zoneRect','rect'],['zoneCircle','circle'],['zonePolygon','polygon']])$(id).classList.toggle('active',zoneKind===k&&tool==='zone');
 $('zoneHint').textContent=tool==='zonePaste'?'Cliquez sur le PDF pour placer la zone copiée. Échap : annuler le placement.':ready?'Zone sélectionnée : couper, copier ou supprimer. Le contenu découpé est une image.':zoneKind==='polygon'?'Cliquez pour poser les sommets. Double-clic ou Entrée pour terminer.':'Cliquez et faites glisser pour sélectionner une zone.';
}
function openZone(kind=zoneKind){if(!current())return;clearZone();zoneKind=kind;setTool('zone');$('zoneMenu').hidden=false;$('zoneToggle').setAttribute('aria-expanded','true');syncZone()}
function clampZonePoint(p){return{x:Math.max(0,Math.min(canonical.width,p.x)),y:Math.max(0,Math.min(canonical.height,p.y))}}
function zoneDown(e,pt){
 if(busy)return;pt=clampZonePoint(pt);
 if(tool==='zonePaste'){placeZone(pt);return}
 if(zoneKind==='polygon'){if(!zonePoints.length)zoneSelection=null;if(e.detail!==2)zonePoints.push(pt);zoneSelection={kind:'polygon',points:[...zonePoints],closed:false};paint();syncZone();return}
 zoneDrag=pt;overlay.setPointerCapture(e.pointerId);zoneSelection=dragZone(zoneKind,pt,pt);paint();syncZone();
}
function zoneMove(e){if(!canonical)return;const pt=clampZonePoint(position(e));if(zoneDrag)zoneSelection=dragZone(zoneKind,zoneDrag,pt);else if(zonePoints.length)zoneSelection={kind:'polygon',points:[...zonePoints,pt],closed:false};else return;paint()}
function zoneUp(e){if(!zoneDrag)return;zoneSelection=dragZone(zoneKind,zoneDrag,clampZonePoint(position(e)));zoneDrag=null;const b=zoneBounds(zoneSelection);if(b.w<2||b.h<2)zoneSelection=null;paint();syncZone()}
function finishZonePolygon(){if(zonePoints.length<3){toast('Placez au moins trois sommets.');return}zoneSelection={kind:'polygon',points:[...zonePoints],closed:true};zonePoints=[];paint();syncZone()}
async function captureZone(p,z){
 const src=await sources[p.source].pdf.getPage(p.num),v0=src.getViewport({scale:1});
 const scale=Math.min(3,6500/Math.max(v0.width,v0.height),Math.sqrt(22000000/(v0.width*v0.height)));
 const v=src.getViewport({scale}),canvas=document.createElement('canvas');canvas.width=Math.ceil(v.width);canvas.height=Math.ceil(v.height);const g=canvas.getContext('2d');await src.render({canvas,canvasContext:g,viewport:v,background:'white'}).promise;
 g.save();g.scale(scale,scale);for(const a of p.annotations){if(a.type==='image'||a.type==='zoneFlatten')await loadImage(a.src);drawAnnotation(g,a)}g.restore();
 const b=zoneBounds(z),crop=document.createElement('canvas');crop.width=Math.max(1,Math.ceil(b.w*scale));crop.height=Math.max(1,Math.ceil(b.h*scale));const c=crop.getContext('2d');c.save();c.scale(scale,scale);c.translate(-b.x,-b.y);zonePath(c,z);c.clip();c.drawImage(canvas,0,0,canvas.width/scale,canvas.height/scale);c.restore();
 const data=crop.toDataURL('image/png');canvas.width=canvas.height=crop.width=crop.height=1;await loadImage(data);return {src:data,w:b.w,h:b.h};
}
function eraseZone(z){remember();current().annotations.push({type:'zoneErase',zone:clone(z)});clearZone();sync();thumbs()}
async function zoneAction(action){
 if(busy||!current()||!zoneSelection||zoneDrag||zonePoints.length)return;
 const z=clone(zoneSelection),b=zoneBounds(z);if(b.w<2||b.h<2)return;
 if(action==='delete'){eraseZone(z);toast('Zone supprimée. Ctrl+Z pour annuler.');return}
 const p=current();
 await runBusy(async()=>{try{zoneClipboard=await captureZone(p,z);writeZoneClipboard(zoneClipboard);if(action==='cut'){eraseZone(z);activateZonePaste();toast('Zone coupée. Cliquez à son nouvel emplacement.')}else toast('Zone copiée. Cliquez sur Coller pour la placer.')}catch(e){console.error(e);toast('Impossible de copier cette zone.')}});
 syncZone();
}
function activateZonePaste(){if(!zoneClipboard||!current())return;clearZone();setTool('zonePaste');$('zoneMenu').hidden=false;$('zoneToggle').setAttribute('aria-expanded','true');syncZone()}
function placeZone(pt){
 if(!zoneClipboard)return;const clip=zoneClipboard,w=Math.min(clip.w,canonical.width),h=clip.h*w/clip.w;const ratio=Math.min(1,canonical.height/h),ww=w*ratio,hh=h*ratio;
 addAnnotation({type:'image',...defaults,opacity:1,src:clip.src,x:Math.max(0,Math.min(pt.x,canonical.width-ww)),y:Math.max(0,Math.min(pt.y,canonical.height-hh)),w:ww,h:hh});
 toast('Zone collée. Déplacez-la avec l’outil Sélection.');
}
$('zoneToggle').onclick=()=>{$('zoneMenu').hidden?openZone():setTool('select')};
$('zoneRect').onclick=()=>openZone('rect');$('zoneCircle').onclick=()=>openZone('circle');$('zonePolygon').onclick=()=>openZone('polygon');$('zoneClose').onclick=()=>setTool('select');
$('zoneCut').onclick=()=>zoneAction('cut');$('zoneCopy').onclick=()=>zoneAction('copy');$('zoneDelete').onclick=()=>zoneAction('delete');$('zonePaste').onclick=activateZonePaste;
document.addEventListener('keydown',e=>{if(busy||!current()||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)||document.querySelector('dialog[open]'))return;
 const key=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey;
 if(tool==='zone'&&key==='enter'&&zonePoints.length){e.preventDefault();e.stopImmediatePropagation();finishZonePolygon()}
 else if(tool==='zone'&&zoneSelection&&(key==='delete'||mod&&(key==='c'||key==='x'))){e.preventDefault();e.stopImmediatePropagation();zoneAction(key==='delete'?'delete':key==='c'?'copy':'cut')}

},true);
function clearFindResults(){
 findState.results=[];findState.byPage.clear();findState.index=-1;findState.emptyPages=0;updateFindUI();paint()
}
function invalidateSearch(){
 if($('findBar').hidden)return;
 ++findState.generation;clearTimeout(findState.timer);findState.doc=activeDoc;findState.scanning=!!$('findInput').value.trim();clearFindResults();
 if(findState.scanning&&!busy)findState.timer=setTimeout(runTextSearch,150);
}
function openFind(){
 $('findBar').hidden=false;$('searchToggle').setAttribute('aria-expanded','true');$('findInput').focus();$('findInput').select();
 if(findState.doc!==activeDoc||!findState.results.length)invalidateSearch()
}
function closeFind(){
 clearTimeout(findState.timer);++findState.generation;findState.scanning=false;$('findBar').hidden=true;$('searchToggle').setAttribute('aria-expanded','false');clearFindResults();$('findInput').blur()
}
function updateFindUI(){
 const query=$('findInput').value.trim(),n=findState.results.length;
 $('findCount').textContent=!query?'':findState.scanning?'Recherche…':n?(findState.index+1)+' / '+n:'Aucun résultat'+(findState.emptyPages?' · OCR si scan':'');
 $('findCount').title=findState.emptyPages?findState.emptyPages+' page(s) sans texte détecté. Utilisez OCR si nécessaire.':'';
 $('findPrev').disabled=$('findNext').disabled=!n||findState.scanning||busy;
}
async function nativeForSearch(p){
 const key=p.source+':'+p.num;
 if(!searchSourceCache.has(key)){
  const pending=(async()=>{const src=await sources[p.source].pdf.getPage(p.num),v=src.getViewport({scale:1}),content=await src.getTextContent();return {native:nativeRegions(content,v),rotated:rotatedSearchRegions(content,v)}})();
  searchSourceCache.set(key,pending);pending.catch(()=>{if(searchSourceCache.get(key)===pending)searchSourceCache.delete(key)});
 }
 return searchSourceCache.get(key);
}
function searchMasksAfter(p,start=0){
 return p.annotations.slice(start).filter(a=>['erase','zoneErase','zoneFlatten','replacement'].includes(a.type))
}
function searchRegionVisible(region,masks){
 return !masks.some(a=>a.type==='erase'?eraserIntersectsRect(a,region):intersects(a.zone?zoneBounds(a.zone):annotationBounds(a),region))
}
function annotationSearchRegions(a){
 if(['text','signature','replacement'].includes(a.type)){
  if(a.type==='replacement')return [{...annotationBounds(a),text:a.text}];
  ctx.save();ctx.font=fontString(a);const list=String(a.text||'').split('\n').map((text,i)=>({text,x:a.x,y:a.y+i*a.size*1.25,w:Math.max(1,ctx.measureText(text).width),h:a.size*1.25}));ctx.restore();return list;
 }
 if(isTable(a)){
  const b=annotationBounds(a),m=centerOf(b),regions=[];
  for(const [key,text] of Object.entries(a.cells||{})){
   const [r,c]=key.split(':').map(Number),cell=cellBounds(a,b,r,c);if(!cell||!String(text).trim())continue;
   const q=rectQuad(cell).map(p=>rotatePoint({x:a.flipX?2*m.x-p.x:p.x,y:a.flipY?2*m.y-p.y:p.y},m,a.angle||0));regions.push({text,quad:q,...quadBounds(q)});
  }return regions;
 }
 return [];
}
async function searchPageRegions(p){
 const cached=textRegions.get(p.id);let baseText;if(cached?.kind==='ocr')baseText=cached.regions;else{const extracted=await nativeForSearch(p);baseText=[...extracted.native,...extracted.rotated]}
 const regions=baseText.filter(r=>searchRegionVisible(r,searchMasksAfter(p)));
 p.annotations.forEach((a,i)=>{for(const r of annotationSearchRegions(a))if(searchRegionVisible(r,searchMasksAfter(p,i+1)))regions.push(r)});
 return regions;
}
async function runTextSearch(){
 const generation=findState.generation,doc=activeDoc,query=$('findInput').value.trim(),caseSensitive=$('findCase').checked;
 if(!query||!doc||$('findBar').hidden){findState.scanning=false;updateFindUI();return}
 if(busy)return;
 const valid=()=>generation===findState.generation&&activeDoc===doc&&!$('findBar').hidden;
 const target=[...pages],results=[];let empty=0;
 for(let i=0;i<target.length;i++){
  if(!valid())return;try{
   const p=target[i],regions=await searchPageRegions(p);if(!valid())return;if(!regions.length)empty++;
   for(const r of regions)for(const hit of findRegionMatches(r,query,caseSensitive))results.push({...hit,pageId:p.id,pageIndex:i});
  }catch(e){console.warn('Recherche impossible sur une page',e);empty++}
  if(i%8===7)await new Promise(r=>setTimeout(r,0));
 }
 if(!valid())return;
 findState.results=results;findState.byPage=new Map();results.forEach((r,i)=>{if(!findState.byPage.has(r.pageId))findState.byPage.set(r.pageId,[]);findState.byPage.get(r.pageId).push({r,i})});findState.doc=doc;findState.scanning=false;findState.emptyPages=empty;
 findState.index=results.length?Math.max(0,results.findIndex(r=>r.pageIndex>=idx)):-1;
 updateFindUI();paint();if(results.length)revealSearchHit(findState.index);
}
function paintSearchHighlights(){
 if($('findBar').hidden||findState.doc!==activeDoc)return;
 const id=current()?.id;ctx.save();
 (findState.byPage.get(id)||[]).forEach(({r,i})=>{ctx.beginPath();r.quad.forEach((p,j)=>j?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();
 ctx.fillStyle=i===findState.index?'#ff8b29a0':'#ffe22480';ctx.fill();if(i===findState.index){ctx.strokeStyle='#e27400';ctx.lineWidth=1.5/zoom;ctx.stroke()}
 });ctx.restore()
}
async function revealSearchHit(index){
 const match=findState.results[index];if(!match||findState.doc!==activeDoc||busy)return;
 const generation=findState.generation,doc=activeDoc;findState.index=index;updateFindUI();
 const pageIndex=pages.findIndex(p=>p.id===match.pageId);if(pageIndex<0)return;
 if(idx!==pageIndex)await go(pageIndex);else paint();
 if(generation!==findState.generation||doc!==activeDoc||findState.index!==index||!canonical||current()?.id!==match.pageId)return;
 const points=match.quad.map(pagePixel),b=quadBounds(points),paper=$('paper').getBoundingClientRect(),scroll=$('scroll'),frame=scroll.getBoundingClientRect();
 const x=paper.left+b.x+b.w/2,y=paper.top+b.y+b.h/2;
 if(x<frame.left+25||x>frame.right-25)scroll.scrollLeft+=x-(frame.left+frame.width/2);
 if(y<frame.top+30||y>frame.bottom-30)scroll.scrollTop+=y-(frame.top+frame.height/2);
 paint()
}
function moveFind(step){
 const n=findState.results.length;if(!n||findState.scanning||busy)return;revealSearchHit((findState.index+step+n)%n)
}
$('searchToggle').onclick=()=>$('findBar').hidden?openFind():closeFind();
$('findClose').onclick=closeFind;$('findInput').oninput=invalidateSearch;$('findCase').onchange=invalidateSearch;$('findPrev').onclick=()=>moveFind(-1);$('findNext').onclick=()=>moveFind(1);
document.addEventListener('keydown',e=>{
 if(document.querySelector('dialog[open]'))return;
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();e.stopImmediatePropagation();openFind()}
 else if(!$('findBar').hidden&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();closeFind()}
 else if(!$('findBar').hidden&&e.key==='Enter'&&(document.activeElement===$('findInput'))){e.preventDefault();e.stopImmediatePropagation();moveFind(e.shiftKey?-1:1)}
},true);
function editableTarget(target){return !!target?.closest?.('input,textarea,select,[contenteditable="true"]')}
function readClipboardImage(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file)})}
async function writeZoneClipboard(clip){
 try{if(!navigator.clipboard?.write||typeof ClipboardItem==='undefined')return;const blob=await (await fetch(clip.src)).blob();await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);zoneSystemClipboard=clip}catch{}
}
// If a browser does not deliver a paste event for an empty or restricted
// clipboard, preserve the editor's original internal-zone paste shortcut.
document.addEventListener('keydown',e=>{
 if(!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='v'||editableTarget(e.target)||!zoneClipboard||busy||!current()||document.querySelector('dialog[open]'))return;
 const doc=activeDoc;clearTimeout(pasteFallbackTimer);pasteFallbackTimer=setTimeout(()=>{if(activeDoc===doc&&!busy)activateZonePaste()},180);
},true);
document.addEventListener('paste',async e=>{
 clearTimeout(pasteFallbackTimer);
 if(editableTarget(e.target)||document.querySelector('dialog[open]')||busy||!current())return;
 const data=e.clipboardData;if(!data)return;
 const image=Array.from(data.items||[]).find(i=>i.kind==='file'&&i.type.startsWith('image/'))?.getAsFile()||Array.from(data.files||[]).find(f=>f.type.startsWith('image/'));
 const text=data.getData('text/plain');
 if(!image&&!text){if(zoneClipboard){e.preventDefault();activateZonePaste()}return}
 e.preventDefault();const doc=activeDoc,pageId=current().id,seq=++clipboardSequence;
 try{
  let pending;
  if(image){const src=await readClipboardImage(image);if(zoneSystemClipboard?.src===src&&zoneClipboard===zoneSystemClipboard){if(seq===clipboardSequence&&activeDoc===doc&&current()?.id===pageId)activateZonePaste();return}
   const im=await loadImage(src);pending={type:'image',src,w:im.naturalWidth*.75,h:im.naturalHeight*.75};
  }else if(text.trim())pending={type:'text',text:text.replace(/\r\n?/g,'\n')};
  if(!pending||seq!==clipboardSequence||activeDoc!==doc||current()?.id!==pageId||busy)return;
  setTool('clipboardPaste');clipboardPending=pending;toast('Cliquez sur le PDF pour coller '+(pending.type==='image'?'l’image.':'le texte.')+' Échap : annuler.');
 }catch(e){console.error(e);toast('Le contenu du presse-papiers ne peut pas être collé.')}
});
function placeClipboard(pt){
 const a=clipboardPending;if(!a||!canonical)return;
 if(a.type==='image'){
  const ratio=Math.min(1,canonical.width*.95/a.w,canonical.height*.95/a.h),w=a.w*ratio,h=a.h*ratio;
  addAnnotation({type:'image',...defaults,src:a.src,w,h,x:Math.max(0,Math.min(pt.x,canonical.width-w)),y:Math.max(0,Math.min(pt.y,canonical.height-h))})
 }else addAnnotation({type:'text',...defaults,text:a.text,x:Math.max(0,Math.min(pt.x,canonical.width-10)),y:Math.max(0,Math.min(pt.y,canonical.height-defaults.size*1.25))});
 toast('Contenu collé. Ctrl+Z pour annuler.')
}

async function startDesktop(){
 if(!desktop)return demo();
 const records=await desktop.restoreSessions();
 if(!records.length){restoringDesktop=false;return demo()}
 sessions.splice(0,sessions.length);
 for(const record of records){const s={id:uid(),name:record.name||'Session',docs:[],active:null};sessions.push(s);
 for(const entry of record.docs||[]){try{const handle=desktopHandle(entry),file=await handle.getFile(),loaded=await sourceFrom(await fileToPdf(file,window.PDFLib));s.docs.push(makeDoc(pdfName(file.name),loaded,{diskName:file.name,handle,fingerprint:fingerprint(file),watch:'active',idx:Math.min(Math.max(0,entry.idx||0),loaded.length-1),zoom:entry.zoom||.82}))}catch(e){console.warn('PDF non restauré',e)}}
 s.active=s.docs[record.active]||s.docs[0]||null;
 }
 session=sessions[records.findIndex(r=>r.selected)]||sessions[0];sessionNumber=sessions.length;restoringDesktop=false;await activateDocument(session.active);if(!sessions.some(s=>s.docs.length))toast('Aucun PDF de la session précédente n’est accessible.');
}

runBusy(startDesktop).catch(e=>{console.error(e);sync();toast('Chargement du document de bienvenue impossible. Ouvrez votre PDF.')});

// Windows / Chromium PWA file association. Queue launches until the editor is ready.
if ('launchQueue' in window && typeof window.launchQueue.setConsumer === 'function') {
 let pendingLaunch = Promise.resolve();
 window.launchQueue.setConsumer(params => {
  const handles = Array.from(params.files || []);
  if (!handles.length) return;
  pendingLaunch = pendingLaunch.then(async () => {
   const entries = [];
   for (const handle of handles) {
    try { const file = await handle.getFile(); if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') entries.push({file,handle}); }
    catch (error) { console.error(error); toast('Un PDF transmis par Windows est inaccessible.'); }
   }
   if (!entries.length) return;
   while (busy || document.querySelector('dialog[open]')) await new Promise(resolve => setTimeout(resolve,150));
   await runBusy(() => openDocuments(entries));
  }).catch(error => { console.error(error); toast('Impossible d’ouvrir le PDF transmis par Windows.'); });
 });
}
