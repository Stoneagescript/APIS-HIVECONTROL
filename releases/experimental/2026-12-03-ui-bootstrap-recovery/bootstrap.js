async function waitForStudioBootstrap(){
 for(let attempt=0;;attempt++){
  try{return await window.apis.call('studio.status');}
  catch(error){
   if(attempt>=40||!/正在应用补丁/.test(String(error?.message||error)))throw error;
   await new Promise(resolve=>setTimeout(resolve,125));
  }
 }
}
