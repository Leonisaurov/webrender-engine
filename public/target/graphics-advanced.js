var advancedChecks = null;
var advancedFailure = null;
(async function(){
 const canvas=document.getElementById('scene'), image=document.getElementById('tile');
 for(let n=0;!image.complete&&n<200;n++) await new Promise(resolve=>setTimeout(resolve,25));if(!image.complete||!image.naturalWidth)throw new Error('Image failed to load');
 const g=canvas.getContext('2d');
 const pixel=(x,y)=>Array.from(g.getImageData(x,y,1,1).data);
 g.fillStyle='#182b42';g.fillRect(0,0,400,240);
 const shape=new Path2D('M 0 0 L 40 0 L 40 40 L 0 40 Z');
 const path=new Path2D();path.addPath(shape,{e:20,f:20});path.addPath(shape,{e:80,f:20});
 g.fillStyle='#e95d70';g.fill(path);
 const pathPixel=pixel(30,30), hit=g.isPointInPath(path,30,30)&&!g.isPointInPath(path,70,30);
 const off=new OffscreenCanvas(32,32), t=off.getContext('2d');
 t.fillStyle='#f5c45a';t.fillRect(0,0,32,32);t.fillStyle='#1d3248';t.fillRect(0,0,16,16);t.fillRect(16,16,16,16);
 const pat=g.createPattern(off,'repeat');pat.setTransform({e:4,f:4});g.fillStyle=pat;g.fillRect(20,80,120,100);
 const patternIdentity=g.fillStyle===pat, patternPixel=pixel(25,85);
 g.drawImage(image,160,20,80,80);const imagePixel=pixel(170,30);
 const bitmap=await createImageBitmap(off,0,0,16,16);t.fillStyle='#ff0000';t.fillRect(0,0,32,32);
 g.drawImage(bitmap,260,20,100,100);const snapshotPixel=pixel(270,30);
 bitmap.close();let closed=false;try{g.drawImage(bitmap,0,0)}catch(e){closed=true;}
 const transferred=off.transferToImageBitmap();g.drawImage(transferred,260,140,100,60);transferred.close();
 const offReset=Array.from(t.getImageData(0,0,1,1).data);
 const data=new ImageData(new Uint8ClampedArray([0,255,0,255]),1,1);g.putImageData(data,150,200);
 const imageData=g.getImageData(150,200,1,1);
 g.fillStyle='white';g.font='18px Arial';g.fillText('Graphics E1b',20,225);
 advancedChecks={pathPixel,hit,patternIdentity,patternPixel,imagePixel,snapshotPixel,closed,closedWidth:bitmap.width,offReset,offOwner:t.canvas===off,dataPixel:Array.from(imageData.data),dataType:imageData instanceof ImageData};
})().catch(e=>{advancedFailure=String(e&&e.stack||e);});
