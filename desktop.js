export const desktop=window.libreDesktop||null;
export function desktopHandle(entry){
 const token=entry.token;
 return {kind:'file',token,name:entry.name,getMetadata:()=>desktop.stat(token),async getFile(){const f=await desktop.read(token),file=new File([f.bytes],f.name,{type:/\.pdf$/i.test(f.name)?'application/pdf':/\.png$/i.test(f.name)?'image/png':/\.tiff?$/i.test(f.name)?'image/tiff':'image/jpeg',lastModified:f.lastModified});Object.defineProperty(file,'identity',{value:f.identity});return file}};
}
