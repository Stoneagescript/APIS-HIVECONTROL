function installWindowShape(win){
 let key='';
 function update(){
  if(win.isDestroyed())return;
  const [w,h]=win.getSize(),full=win.isMaximized()||win.isFullScreen(),next=[w,h,full].join(':');
  if(next===key)return;key=next;
  if(full){win.setShape([]);return;}
  const pieces=[];
  // Full-width centre preserves native resize edges. Only peripheral corners are removed.
  for(let y=0;y<18;y++){
   const left=18-y,right=Math.max(0,10-y);
   pieces.push({x:left,y,width:w-left-right,height:1});
  }
  pieces.push({x:0,y:18,width:w,height:h-66});
  for(let row=0;row<48;row++){
   const left=row+1,right=Math.max(0,row-24);
   pieces.push({x:left,y:h-48+row,width:w-left-right,height:1});
  }
  win.setShape(pieces);
 }
 for(const event of ['resize','maximize','unmaximize','enter-full-screen','leave-full-screen'])win.on(event,update);
 update();return {update};
}
