const desktop=window.libreDesktop;
const DB='librepdf-signatures', STORE='preferences', KEY='default';
function dbTask(mode,action){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open(DB,1);
  request.onupgradeneeded=()=>request.result.createObjectStore(STORE);
  request.onerror=()=>reject(request.error);
  request.onblocked=()=>reject(Error('Stockage local bloqué'));
  request.onsuccess=()=>{
   const db=request.result;
   try{const tx=db.transaction(STORE,mode),op=action(tx.objectStore(STORE));let result;op.onsuccess=()=>{result=op.result};tx.oncomplete=()=>{db.close();resolve(result)};tx.onabort=tx.onerror=()=>{db.close();reject(tx.error||Error('Stockage impossible'))}}catch(e){db.close();reject(e)}
  };
 });
}
export function readDefaultSignature(){return desktop?.readSignature?desktop.readSignature():dbTask('readonly',s=>s.get(KEY))}
export function writeDefaultSignature(value){return desktop?.writeSignature?desktop.writeSignature(value):dbTask('readwrite',s=>value===null?s.delete(KEY):s.put(value,KEY))}
