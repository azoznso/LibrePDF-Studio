export const fingerprint = file => ({size:file.size,modified:file.lastModified,identity:file.identity});
export const changedFingerprint = (a,b) => !a||!b||a.size!==b.size||a.modified!==b.modified||(a.identity&&b.identity&&a.identity!==b.identity);
export async function inspectFile(doc){
 if(!doc.handle&&!doc.directory)return {state:'manual'};
 try{
  const handle=doc.directory?await doc.directory.getFileHandle(doc.diskName):doc.handle;
  if(handle.getMetadata){const m=await handle.getMetadata(),changed=changedFingerprint(doc.fingerprint,fingerprint(m));return {state:changed?'changed':'active',file:changed?await handle.getFile():null,handle}}
  const file=await handle.getFile();
  let replaced=false;
  if(doc.handle&&doc.directory&&typeof handle.isSameEntry==='function'){
   try{replaced=!(await handle.isSameEntry(doc.handle))}catch{replaced=true}
  }
  return {state:replaced||changedFingerprint(doc.fingerprint,fingerprint(file))?'changed':'active',file,handle};
 }catch(e){return {state:e.name==='NotAllowedError'||e.name==='SecurityError'?'permission':'missing'}}
}
