// Move the actual object rather than copying pages or recreating a document.
// Its history, source indexes and file-watch handles remain unchanged.
export function moveDocumentBetweenSessions(source,destination,doc){
 if(!source||!destination||source===destination||destination.docs.includes(doc))return false;
 const index=source.docs.indexOf(doc);if(index<0)return false;
 source.docs.splice(index,1);
 if(source.active===doc)source.active=source.docs[Math.min(index,source.docs.length-1)]||null;
 destination.docs.push(doc);
 destination.active=doc;
 return true;
}
