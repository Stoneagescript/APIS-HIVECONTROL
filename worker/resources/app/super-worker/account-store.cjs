// Recovery index contains the same per-account DPAPI ciphertext as accounts.json.
// Only explicit deletion intents may remove IDs; a shorter file is not a deletion.
const fs=require('node:fs'),path=require('node:path');
function valid(rows){return Array.isArray(rows)&&rows.every(r=>r&&typeof r.id==='string'&&typeof r.secret==='string');}
function atomic(file,rows){fs.writeFileSync(file+'.tmp',JSON.stringify(rows,null,2));fs.renameSync(file+'.tmp',file);}
function deleted(file){const p=path.join(path.dirname(file),'account-deletions.json');if(!fs.existsSync(p))return [];const ids=JSON.parse(fs.readFileSync(p,'utf8'));if(!Array.isArray(ids)||ids.some(x=>typeof x!=='string'))throw Error('账号删除索引损坏');return ids;}
function load(file){
 const backup=path.join(path.dirname(file),'accounts-recovery.json');
 let rows=[],saved=[],broken=false;
 if(fs.existsSync(file))try{rows=JSON.parse(fs.readFileSync(file,'utf8'));if(!valid(rows))throw Error();}catch{broken=true;rows=[];}
 if(fs.existsSync(backup)){saved=JSON.parse(fs.readFileSync(backup,'utf8'));if(!valid(saved))throw Error('账号恢复索引损坏，请保留文件并检查备份');}
 if(broken&&!saved.length)throw Error('账号文件损坏且无恢复索引，请保留文件并检查备份');
 const removed=new Set(deleted(file)),hadRemoved=rows.some(r=>removed.has(r.id));rows=rows.filter(r=>!removed.has(r.id));saved=saved.filter(r=>!removed.has(r.id));
 const ids=new Set(rows.map(r=>r.id)),missing=saved.filter(r=>!ids.has(r.id));
 if(broken||missing.length||hadRemoved){
  if(fs.existsSync(file))fs.copyFileSync(file,file+'.before-recovery-'+Date.now());
  rows.push(...missing);atomic(file,rows);
  fs.appendFileSync(path.join(path.dirname(file),'account-recovery-events.jsonl'),JSON.stringify({at:new Date().toISOString(),restored:missing.length,corruptPrimary:broken})+'\n');
 }
 atomic(backup,rows);
 return rows;
}
function save(file,rows){
 if(!valid(rows))throw Error('账号数据无效，未保存');
 const removed=new Set(deleted(file));if(rows.some(r=>removed.has(r.id)))throw Error('已删除账号不可被旧写入恢复');
 const backup=path.join(path.dirname(file),'accounts-recovery.json');
 if(fs.existsSync(backup)){
  const previous=JSON.parse(fs.readFileSync(backup,'utf8'));if(!valid(previous))throw Error('账号恢复索引损坏，未覆盖');
  const ids=new Set(rows.map(r=>r.id));if(previous.some(r=>!removed.has(r.id)&&!ids.has(r.id)))throw Error('账号列表存在缺失，已阻止覆盖；请重启恢复账号');
 }
 atomic(backup,rows);atomic(file,rows);
}
function remove(file,ids){
 const rows=load(file),selected=new Set(ids);if(!ids.length||ids.some(id=>!rows.some(r=>r.id===id)))throw Error('账号删除目标无效');
 // Write deletion intent first so interrupted writes cannot resurrect a removed ID.
 atomic(path.join(path.dirname(file),'account-deletions.json'),[...new Set([...deleted(file),...ids])]);
 const kept=rows.filter(r=>!selected.has(r.id));save(file,kept);return kept;
}
module.exports={load,save,remove};
