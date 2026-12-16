'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {execFile} = require('node:child_process');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const files = ['add-topics.py', 'copy_stage_common.py', 'dom_confirmation.py',
  'douyin-sql-batch.py', 'slot_lock.py', 'topic_entry.py', 'window_continuation.py'];

function verifyBundle(store, digest) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw Error('sdk_digest_required');
  const dir = path.join(fs.realpathSync(store), digest);
  const file = path.join(dir, 'files.json');
  if (fs.realpathSync(dir) !== dir || fs.realpathSync(file) !== file) throw Error('sdk_link');
  const raw = fs.readFileSync(file);
  if (hash(raw) !== digest) throw Error('sdk_index_changed');
  const manifest = JSON.parse(raw);
  if (Object.keys(manifest).sort().join() !== files.join() ||
      fs.readdirSync(dir).sort().join() !== [...files, 'files.json'].sort().join()) throw Error('sdk_files_changed');
  for (const name of files) {
    const f = path.join(dir, name);
    if (fs.realpathSync(f) !== f || hash(fs.readFileSync(f)) !== manifest[name]) throw Error('sdk_changed');
  }
  return dir;
}

// Configuration and registrations are provided by the local host, never by the caller.
function createFillTopics({store, python, locateSlot}) {
  return async function fillTopics(step, session) {
    const dir = verifyBundle(store, step.args.sdk_sha256);
    const trusted = locateSlot(session);
    if (!trusted || !/^DY\d{3}$/.test(trusted.accountCode)) throw Error('registered_slot_required');
    const data = {requestId:step.requestId, slot:trusted.slot, accountCode:trusted.accountCode,
      apisRoot:trusted.apisRoot,agentPort:trusted.agentPort,dataRoot:trusted.dataRoot,
      credential:trusted.credential,credentialSha:trusted.credentialSha,business:session.business===true};
    for (const key of ['publication','principal','grant','task','account','revision','epoch']) data[key]=session[key];
    return new Promise((resolve,reject) => {
      const child = execFile(python, ['-I','-B',path.join(dir,'topic_entry.py')], {
        cwd:dir, windowsHide:true, encoding:'utf8', maxBuffer:512*1024,
      }, (err,stdout) => {
        if (err) return reject(Error('inspect_original_topic_checkpoint'));
        try {
          const receipt=JSON.parse(stdout.trim());
          if (receipt.request_id!==step.requestId || receipt.status!=='completed' ||
              receipt.result?.publication_state!=='not_started') throw Error();
          resolve(receipt);
        } catch { reject(Error('topic_receipt_unconfirmed')); }
      });
      child.stdin.on('error',()=>reject(Error('topic_child_input_failed')));
      child.stdin.end(JSON.stringify(data));
    });
  };
}
module.exports = {createFillTopics,verifyBundle,files};
