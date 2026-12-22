const statusEl=document.getElementById('pwaStatus'), install=document.getElementById('pwaInstall');
let promptEvent;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();promptEvent=e;install.hidden=false;});
install.addEventListener('click',async()=>{if(!promptEvent)return;await promptEvent.prompt();promptEvent=null;install.hidden=true;});
window.addEventListener('appinstalled',()=>{install.hidden=true;});
if('serviceWorker' in navigator && window.isSecureContext){navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(()=>{statusEl.textContent='Mode hors connexion prêt';}).catch(e=>{statusEl.textContent='Cache indisponible : '+e.message;});}else{statusEl.textContent='Ouvrir via HTTPS ou localhost pour installer.';}
