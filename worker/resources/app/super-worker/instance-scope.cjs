'use strict';
const fs=require('node:fs'), path=require('node:path'), os=require('node:os'), crypto=require('node:crypto');
// Site-local opt-in for foreground workers. The source package contains no site hashes.
const file=path.join(__dirname,'worker-bindings.json');
const {workers}=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{workers:[]};
if(!Array.isArray(workers)||!workers.every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)))throw Error('invalid_worker_bindings');
const lower=p=>path.win32.normalize(p).toLowerCase();
const real=p=>lower(fs.realpathSync.native(p));
const seal=(...parts)=>crypto.createHash('sha256').update(parts.join('\0').toLowerCase()).digest('hex');
const workerKey=(host,exe,data)=>seal(host,lower(exe),lower(data),8791);
const role=(root,exe=process.execPath)=>workerKey(os.hostname(),real(exe),real(root));
const isWorker=key=>workers.includes(key);
// No known independent installation or legacy image is approved in the public source.
function matches(){return false;}
function checkResolved(){return false;}
function independentInstall(){return false;}
module.exports={workerKey,role,isWorker,matches,checkResolved,independentInstall};
