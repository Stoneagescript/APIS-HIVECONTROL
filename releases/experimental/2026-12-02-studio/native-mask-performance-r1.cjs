// Cache native bezel geometry; unchanged layouts must not hide/show or reshape it.
const {BrowserWindow}=require('electron');
module.exports=function makeMask(window,page){
 let enabled=true,active=false,bounds=null,frame=null,shapeKey='',screenKey='';const pieces=[];
 const hide=()=>{if(frame&&!frame.isDestroyed()&&frame.isVisible())frame.hide()};
 window.on('hide',hide);window.on('minimize',hide);
 for(const event of ['move','show','restore'])window.on(event,()=>{if(active&&enabled)render()});
 window.on('closed',()=>{if(frame&&!frame.isDestroyed())frame.destroy()});
 function clear(){active=false;hide();}
 function ensureFrame(){
  if(frame)return;
  frame=new BrowserWindow({parent:window,show:false,frame:false,transparent:true,hasShadow:false,focusable:false,skipTaskbar:true,resizable:false,movable:false,backgroundColor:'#00000000',webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
  frame.loadURL('data:text/html,'+encodeURIComponent('<html><head><title>APIS frame bezel</title><style>html,body{margin:0;width:100%;height:100%;background:#080a0b}</style></head><body></body></html>'));
 }
 function block(x,y,width,height){
  if(width<=0||height<=0)return;
  pieces.push({x:Math.round(x),y:Math.round(y),width:Math.ceil(width),height:Math.ceil(height)});
 }
 function render(){
  if(!enabled||!active||!bounds||!window.isVisible()||window.isMinimized()){hide();return;}
  ensureFrame();if(frame.isDestroyed())return;
  const {x,y,width:w,height:h}=bounds,screen=window.getContentBounds();
  const nextScreen=[screen.x+x,screen.y+y,w,h].join(':');
  if(nextScreen!==screenKey){frame.setBounds({x:screen.x+x,y:screen.y+y,width:w,height:h});screenKey=nextScreen;}
  const nextShape=[w,h].join(':');
  if(nextShape!==shapeKey){
   pieces.length=0;const step=2;
   for(let row=0;row<38;row+=step)block(0,row,Math.max(0,90*(1-row/38)),step);
   for(let row=0;row<27;row+=step){const width=94*(1-row/27);block(w-width,row,width,step);}
   for(let row=0;row<32;row+=step)block(0,h-32+row,81*row/32,step);
   for(let row=0;row<43;row+=step){const width=108*row/43;block(w-width,h-43+row,width,step);}
   const at=Math.round(h*.47);
   for(let row=0;row<46;row+=step)block(0,at+row,22*(1-Math.abs(row-23)/23),step);
   block(6,h-4,32,3);block(w-37,5,29,3);
   frame.setShape(pieces);shapeKey=nextShape;
  }
  if(!frame.isVisible())frame.showInactive();
 }
 const status=()=>({enabled,pieces:active&&enabled?pieces.length:0});
 return {layout(r){bounds=r;active=true;render()},toggle(value){enabled=!!value;render();return status()},status,clear};
};
