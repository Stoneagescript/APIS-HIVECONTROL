'use strict';
const {createHash}=require('node:crypto');
const sha=s=>createHash('sha256').update(s,'utf8').digest('hex');
const source='https://creator.douyin.com/creator-micro/content/manage';
const date=/^(\d{4})年(\d{2})月(\d{2})日 (\d{2}):(\d{2})$/;
const duration=/^(?:\d{1,2}:)?\d{1,2}:[0-5]\d$/;
function timestamp(line){
  const match=date.exec(line);
  if(!match)return null;
  const [,year,month,day,hour,minute]=match;
  const utc=new Date(Date.UTC(+year,+month-1,+day,+hour,+minute));
  if(utc.getUTCFullYear()!==+year || utc.getUTCMonth()+1!==+month || utc.getUTCDate()!==+day ||
      utc.getUTCHours()!==+hour || utc.getUTCMinutes()!==+minute)return null;
  return year+'-'+month+'-'+day+'T'+hour+':'+minute+':00+08:00';
}
const defaultProjection={schema:1,action_labels:['编辑作品'],metrics:{
  views:['播放'],likes:['点赞'],comments:['评论'],shares:['分享'],saves:['收藏']}};
function metric(lines,labels){
  const indexes=lines.flatMap((line,i)=>labels.includes(line)?[i]:[]);
  if(indexes.length!==1)return {value:null,raw:null};
  const raw=lines[indexes[0]+1]||'';
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw))return {value:null,raw:/^\d+(?:\.\d+)?[万亿]$/.test(raw)?raw:null};
  const n=Number(raw.replaceAll(',',''));return {value:Number.isSafeInteger(n)?n:null,raw};
}
function collectReceipt(receipt,projection=defaultProjection){
  if(receipt?.status!=='completed'||typeof receipt.request_id!=='string')throw Error('collection_receipt_required');
  const page=receipt.result;
  let location;
  try{location=new URL(page?.url);}catch{throw Error('collection_management_page_required');}
  if(location.origin+location.pathname!==source||location.username||location.password)throw Error('collection_management_page_required');
  if(typeof page.text!=='string'||page.text.length>256000)throw Error('collection_text_unavailable');
  const lines=page.text.split(/\r?\n/).map(s=>s.trim());
  // Use the work-card boundaries and label/value pairs observed by douyin_merge_current_metrics.py.
  const starts=lines.flatMap((line,index)=>duration.test(line)?[index]:[]);
  const rows=[],excluded=[];
  const kernel=projection.schema===2?require('../../metric-engine.cjs'):null;
  const inline=kernel?.compile(projection.parser);
  const count=kernel?(lines,labels)=>kernel.metric(lines,labels,inline):metric;
  for(let i=0;i<starts.length;i++){
    const begin=starts[i],end=starts[i+1]??lines.length;
    const card=lines.slice(begin,end);
    const action=card.findIndex(line=>projection.action_labels.includes(line));
    const dates=card.flatMap((s,j)=>date.test(s)?[j]:[]);
    const time=dates.length===1?timestamp(card[dates[0]]):null;
    if(action<2||dates.length!==1||action>=dates[0]||!time){
      excluded.push({first_line:begin+1,reason:'card_layout_or_date_ambiguous'});continue;
    }
    const display=card.slice(1,action).filter(Boolean).join('\n');
    if(!display||display.length>3000){excluded.push({first_line:begin+1,reason:'card_copy_unavailable'});continue;}
    const observed=card.slice(dates[0]+1);
    const metrics=Object.fromEntries(['views','likes','comments','shares','saves']
      .map(k=>[k,count(observed,projection.metrics[k]||[])]));
    rows.push({work_id:null,displayed_copy:display,published_at:time,views:metrics.views.value,
      likes:metrics.likes.value,comments:metrics.comments.value,shares:metrics.shares.value,saves:metrics.saves.value,
      displayed_counts:Object.fromEntries(Object.entries(metrics).map(([k,v])=>[k,v.raw])),
      evidence:{first_line:begin+1,last_line:end,card_sha256:sha(card.join('\n')),published_text:card[dates[0]]}});
  }
  return {status:'completed',request_id:receipt.request_id,result:{
    ...(kernel?{parser_sha256:projection.parser.sha256}:{}),
    schema:'douyin-visible-work-cards.v1',projection_sha256:sha(JSON.stringify(projection)),source_url:source,page_text_sha256:sha(page.text),
    observed_at:receipt.completed_at||null,truncated:page.truncated===true,coverage:'visible_cards_only',
    state:rows.length?'cards_observed':'no_supported_cards_observed',rows,excluded}};
}
module.exports={collectReceipt};
if(require.main===module){
  let input='';process.stdin.setEncoding('utf8');
  process.stdin.on('data',chunk=>{input+=chunk;if(input.length>360000)process.exit(2);});
  process.stdin.on('end',()=>{try{
    const {receipt,projection}=JSON.parse(input);
    process.stdout.write(JSON.stringify(collectReceipt(receipt,projection)));
  }catch{process.exitCode=2;}});
}
