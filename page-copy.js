const clone=value=>JSON.parse(JSON.stringify(value));
export function makePageClipboard(page,recognition,name,number){
 return {page:clone(page),recognition:recognition?clone(recognition):null,name,number};
}
export function insertCopyIntoDocument(doc,clipboard,id,index=doc.idx+1){
 const page=clone(clipboard.page);page.id=id;
 const position=Math.max(0,Math.min(index,doc.pages.length));doc.pages.splice(position,0,page);
 return {index:position,page,recognition:clipboard.recognition?clone(clipboard.recognition):null};
}
