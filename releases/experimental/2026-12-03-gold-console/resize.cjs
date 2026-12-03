let resizeGesture=null;
function resizeCommand(action,data){
 if(action==='window-resize-stop'){resizeGesture=null;return {stopped:true};}
 if(window.isMaximized()||window.isFullScreen())return {ignored:true};
 const cursor=require('electron').screen.getCursorScreenPoint();
 if(action==='window-resize-start'){
  if(!['top','bottom','left','right'].includes(data.edge))throw Error('无效窗口边缘');
  resizeGesture={edge:data.edge,bounds:window.getBounds(),cursor};return {started:true};
 }
 if(!resizeGesture)return {ignored:true};
 const {edge,bounds:b,cursor:c}=resizeGesture,dx=cursor.x-c.x,dy=cursor.y-c.y,[minW,minH]=window.getMinimumSize();
 let {x,y,width,height}=b;
 if(edge==='right')width=Math.max(minW,Math.min(7680,b.width+dx));
 if(edge==='bottom')height=Math.max(minH,Math.min(4320,b.height+dy));
 if(edge==='left'){width=Math.max(minW,Math.min(7680,b.width-dx));x=b.x+b.width-width;}
 if(edge==='top'){height=Math.max(minH,Math.min(4320,b.height-dy));y=b.y+b.height-height;}
 window.setBounds({x,y,width,height});return {resized:true};
}
