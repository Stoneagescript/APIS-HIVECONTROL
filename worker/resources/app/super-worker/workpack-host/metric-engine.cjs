'use strict';
// WebAssembly ABI: step(state, UTF-16 unit, offset) -> i32. A parser sees
// separators and the first digit, never titles, identifiers or page handles.
// Enforce one straight-line integer function. No imports, calls, branches,
// variables other than parameters, memories, tables, startup or state.
const crypto=require('node:crypto');
const check=(ok,reason='metric_program_invalid')=>{if(!ok)throw Error(reason);};
const FORMAT='apis-metric-step-v1';
const prefix=Buffer.from('0061736d0100000001080160037f7f7f017f03020100070801047374657000000a','hex');
const opcodes=new Set([0x1b,0x45,0x46,0x47,0x49,0x4b,0x4d,0x4f,0x6a,0x6b,0x71,0x72,0x73]);
const leb=n=>n<128?[n]:[128|(n&127),n>>>7];
function moduleBytes(code){
  const body=Buffer.from([0,...code,0x0b]);
  const section=Buffer.from([1,...leb(body.length),...body]);
  return Buffer.concat([prefix,Buffer.from(leb(section.length)),section]);
}
function program(parser){
  check(parser?.format===FORMAT&&typeof parser.bytes==='string'&&parser.bytes.length<=800);
  const bytes=Buffer.from(parser.bytes,'base64');
  check(bytes.toString('base64')===parser.bytes&&bytes.subarray(0,prefix.length).equals(prefix));
  check(crypto.hash('sha256',bytes)===parser.sha256,'metric_digest_mismatch');
  let i=prefix.length;
  const skipSize=()=>{if(bytes[i++]&128)i++;};
  skipSize();i++;skipSize();i++;
  const code=bytes.subarray(i,-1);
  check(code.length>0&&code.length<=512&&moduleBytes(code).equals(bytes));
  for(let k=0;k<code.length;){
    const op=code[k++];
    if(op===0x20){check(code[k++]<=2);continue;}
    if(op===0x41){
      let width=0;
      do{check(k<code.length&&++width<=5);}while(code[k++]&128);
    }else check(opcodes.has(op));
  }
  return bytes;
}
// Called only by the disposable collection process, including preflight.
function compile(parser){
  const bytes=program(parser);
  check(WebAssembly.validate(bytes));
  const {step}=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
  function inline(tail){
    let state=1;
    for(let i=0;i<tail.length&&i<=12;i++){
      const unit=tail.charCodeAt(i),digit=unit>=48&&unit<=57;
      // Once a separator matched, a missing or unreadable value is still
      // a candidate. Never hide a duplicate label behind a placeholder.
      if(!digit&&!/^[ \t\u00a0\u3000:：·|｜]$/u.test(tail[i]))return i?'':null;
      const next=step(state,unit,i);
      if(digit)return i>0&&next===-1?tail.slice(i):null;
      if(next<1||next>255)return i?'':null;
      state=next;
    }
    return tail.length?'':null;
  }
  // Baseline ABI requires the unambiguous full-width colon form.
  for(const n of ['0','1','2','3','4','5','6','7','8','9','1,234','2.5万'])
    check(inline('：'+n)===n,'metric_self_test_failed');
  return inline;
}
function metric(lines,labels,inline){
  let raw=null,matches=0;
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    for(const label of labels){
      if(!line.startsWith(label))continue;
      const value=line===label?(lines[i+1]??''):inline(line.slice(label.length));
      if(value===null)continue;
      raw=value;
      if(++matches>1)return {value:null,raw:null};
    }
  }
  if(!matches)return {value:null,raw:null};
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw))return {value:null,raw:/^\d+(?:\.\d+)?[万亿]$/.test(raw)?raw:null};
  const n=Number(raw.replaceAll(',',''));
  return {value:Number.isSafeInteger(n)?n:null,raw};
}
module.exports={FORMAT,program,compile,metric,moduleBytes};
