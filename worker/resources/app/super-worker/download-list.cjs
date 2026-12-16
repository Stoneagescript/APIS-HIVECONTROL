'use strict';
// Only the trusted desktop shell can inspect or control manual downloads.
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const views = new WeakMap();

function watch(ctx) {
  if (views.has(ctx)) return;
  const entries = new Map();
  views.set(ctx,entries);
  function observe(event,item,wc) {
    if (!ctx.pages().some(page=>page.wc===wc)) return;
    const id=crypto.randomUUID();
    const row={id,name:item.getFilename().slice(0,256),state:'progressing',bytes:0,total:0,speed:0};
    const entry={row,item};
    const update=()=>{
      try {
        row.bytes=item.getReceivedBytes();
        row.total=item.getTotalBytes();
        row.speed=item.getCurrentBytesPerSecond?.()||0;
        row.state=item.isPaused()?'paused':'progressing';
      } catch { row.state='unknown'; }
    };
    const done=(_event,state)=>{
      update();
      row.state=state;
      row.speed=0;
      try {
        const file = item.getSavePath();
        if(state==='completed' && /^[a-z]:[\\/]/i.test(file)) {
          entry.file=file;
          row.name=path.basename(file);
          row.saved=true;
        }
      } catch {}
      detach();
      while(entries.size>50) {
        const terminal=[...entries].find(([,e])=>!e.item);
        if(!terminal)break;
        entries.delete(terminal[0]);
      }
    };
    function detach(){
      item.removeListener('updated',update);
      item.removeListener('done',done);
      delete entry.item;
      delete entry.detach;
    }
    entry.detach=detach;
    entries.set(id,entry);
    item.on('updated',update);
    item.once('done',done);
    update();
    queueMicrotask(()=>{
      if(event.defaultPrevented && entry.item){ detach(); entries.delete(id); }
    });
  }
  ctx.ses.on('will-download',observe);
  ctx.once('close',()=>{
    ctx.ses.removeListener('will-download',observe);
    for (const entry of entries.values()) entry.detach?.();
    entries.clear();
    views.delete(ctx);
  });
}

function command(ctx,{op='list',key},reveal) {
  const entries=views.get(ctx);
  if(!entries)throw Error('当前窗口没有下载记录');
  if(op==='list')return [...entries.values()].reverse().map(e=>({...e.row}));
  const entry=entries.get(key);
  if(!entry)throw Error('下载记录已过期');
  if(op==='reveal'){
    if(!entry.file || !fs.existsSync(entry.file))throw Error('文件已经移走或删除');
    reveal(entry.file);
  }else{
    if(!entry.item)throw Error('下载已结束');
    if(op==='pause')entry.item.pause();
    else if(op==='resume')entry.item.resume();
    else if(op==='cancel')entry.item.cancel();
    else throw Error('不支持的下载操作');
  }
}
module.exports={watch,command,busy:ctx=>[...(views.get(ctx)?.values()||[])].some(e=>e.item)};
