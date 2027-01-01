'use strict';
const $=id=>document.getElementById(id), all=q=>document.querySelectorAll(q);
const KEY=new URLSearchParams(location.search).get('k')||'';
const pad=$('pad'), ctx=pad.getContext('2d');
// layers: [width factor, alpha factor, offset x, offset y, dash] - same table as the C# overlay
const BRUSH={pen:[[1,1]],pencil:[[.7,.65],[.55,.5,.3,.25,[.5,1.6]]],marker:[[1.6,.95]],highlighter:[[3,.35]],
 brush:[[2,.12],[1.4,.2],[.8,.6]],chalk:[[.9,.55,0,0,[.3,1.2]],[.6,.55,.4,-.3,[.2,1.6]],[.5,.5,-.4,.35,[.4,1.5]]],eraser:[[1,1]]};
const DEF={pen:[5,100,35],pencil:[5,90,20],marker:[9,100,40],highlighter:[8,100,50],brush:[14,80,60],chalk:[9,100,15]};
const settings={};
let tool='pen', shape='', ops=[], cur=null, rev=0, desk={w:1920,h:1040}, mode='transparent';
let queue=Promise.resolve(), start, smooth, lastSend=0, ptrBusy=false, pos={x:.5,y:.5}, hover=null, finger=null;

async function api(path,data){
 const r=await fetch(path,{method:data?'POST':'GET',headers:{'Content-Type':'application/json','X-Key':KEY},body:data&&JSON.stringify(data)});
 if(!r.ok){const e=Error(r.status);e.code=r.status;throw e}
 return r.json();
}
const status=t=>$('status').textContent=t;
const fail=e=>status(e.code===403?'کد اتصال اشتباه است؛ آدرس داخل CMD را باز کن':e.code?'خطای سرور '+e.code:'○ قطع است، تلاش مجدد...');
// ordered delivery; final messages are retried until the laptop answers
function send(path,data,retry){queue=queue.then(async()=>{for(;;){try{await api(path,data);return}catch(e){fail(e);if(!retry||e.code)return;await new Promise(r=>setTimeout(r,1000))}}});return queue}

function paint(c,op,W,H){
 if(op.tool==='clear'){c.clearRect(0,0,W,H);return}
 const k=W/desk.w;
 for(const [wf,af,dx=0,dy=0,dash] of BRUSH[op.tool]){
  const w=op.width*wf*k;
  c.save();c.globalCompositeOperation=op.tool==='eraser'?'destination-out':'source-over';
  c.globalAlpha=op.tool==='eraser'?1:op.alpha*af;c.strokeStyle=op.color;c.lineWidth=w;c.lineCap=c.lineJoin='round';
  if(dash)c.setLineDash(dash.map(d=>d*w));
  c.beginPath();
  op.points.forEach((p,i)=>{const x=p[0]*W+dx*op.width*k,y=p[1]*H+dy*op.width*k;i?c.lineTo(x,y):c.moveTo(x,y)});
  if(op.points.length===1)c.lineTo(op.points[0][0]*W+.1,op.points[0][1]*H);
  c.stroke();c.restore();
 }
}
const base=document.createElement('canvas');
function rebuild(){base.width=pad.width;base.height=pad.height;const c=base.getContext('2d');ops.forEach(o=>paint(c,o,base.width,base.height));render()}
function render(){
 ctx.clearRect(0,0,pad.width,pad.height);ctx.drawImage(base,0,0);
 if(cur){ // eraser preview must cut the existing drawing
  paint(ctx,cur,pad.width,pad.height);
 }
 if(hover&&tool==='eraser'){ctx.beginPath();ctx.arc(hover[0]*pad.width,hover[1]*pad.height,eraserSize()/2*pad.width/desk.w,0,7);ctx.strokeStyle='#ff8a24';ctx.stroke()}
}
function fit(){
 const b=$('board'),s=Math.min(b.clientWidth/desk.w,b.clientHeight/desk.h),d=Math.min(devicePixelRatio||1,2);
 pad.style.width=desk.w*s+'px';pad.style.height=desk.h*s+'px';pad.width=desk.w*s*d;pad.height=desk.h*s*d;
 pad.style.background={transparent:'#555 repeating-conic-gradient(#666 0 25%,#555 0 50%) 0 0/20px 20px',black:'#1f3d2f',white:'#fff'}[mode];
 rebuild();
}
const eraserSize=()=>$('eauto').checked?Math.max(10,Math.min(120,(settings.last||5)*4)):+$('esize').value;

function load(t){const s=settings[t]||(settings[t]={width:DEF[t][0],alpha:DEF[t][1],smooth:DEF[t][2],sens:7});for(const k in s)$(k).value=s[k]}
for(const k of ['width','alpha','smooth','sens'])$(k).oninput=()=>{if(tool!=='eraser'){settings[tool][k]=+$(k).value;if(k==='width')settings.last=+$(k).value}};
function choose(sel,el){all(sel).forEach(b=>b.classList.toggle('on',b===el))}
all('[data-t]').forEach(b=>b.onclick=()=>{choose('[data-t]',b);all('section').forEach(s=>s.hidden=s.id!==b.dataset.t);fit()});
all('[data-tool]').forEach(b=>b.onclick=()=>{tool=b.dataset.tool;choose('[data-tool]',b);if(tool!=='eraser'){load(tool);settings.last=settings[tool].width}
 if(tool==='chalk'&&$('color').value==='#ff8a24')$('color').value='#f4f4e8'});
all('[data-shape]').forEach(b=>b.onclick=()=>{shape=b.dataset.shape;choose('[data-shape]',b)});

function shapePoints(a,b,kind){
 const W=desk.w,H=desk.h;let ax=a[0]*W,ay=a[1]*H,bx=b[0]*W,by=b[1]*H,dx=bx-ax,dy=by-ay;
 if(kind==='square'||kind==='circle'){const s=Math.min(Math.abs(dx),Math.abs(dy));dx=Math.sign(dx)*s;dy=Math.sign(dy)*s;bx=ax+dx;by=ay+dy}
 if((kind==='line'||kind==='arrow')&&$('ruler').checked){
  const len=Math.hypot(dx,dy),step=Math.PI/12,g=Math.round(Math.atan2(dy,dx)/step)*step;bx=ax+len*Math.cos(g);by=ay+len*Math.sin(g);
 }
 if($('ruler').checked)$('info').textContent=Math.round(Math.hypot(bx-ax,by-ay))+' px  '+Math.round(Math.atan2(ay-by,bx-ax)*180/Math.PI)+'°';
 let p;
 if(kind==='line')p=[[ax,ay],[bx,by]];
 else if(kind==='arrow'){const g=Math.atan2(by-ay,bx-ax),L=Math.max(18,+$('width').value*4),h=o=>[bx-L*Math.cos(g+o),by-L*Math.sin(g+o)];p=[[ax,ay],[bx,by],h(.5),[bx,by],h(-.5)]}
 else if(kind==='rect'||kind==='square')p=[[ax,ay],[bx,ay],[bx,by],[ax,by],[ax,ay]];
 else p=Array.from({length:73},(_,i)=>{const g=i*Math.PI/36;return[(ax+bx)/2+(bx-ax)/2*Math.cos(g),(ay+by)/2+(by-ay)/2*Math.sin(g)]});
 return p.map(q=>[Math.max(0,Math.min(1,q[0]/W)),Math.max(0,Math.min(1,q[1]/H))]);
}
function xy(e){const r=pad.getBoundingClientRect();return[Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))]}
function pointer(force){
 if(ptrBusy&&!force)return;ptrBusy=true;
 const d={on:$('pon').checked,laser:$('laser').checked,color:$('pcolor').value,size:+$('psize').value,x:pos.x,y:pos.y};
 api('/api/pointer',d).catch(fail).finally(()=>ptrBusy=false);
}
for(const id of ['pon','laser','pcolor','psize'])$(id).onchange=()=>{if(id==='laser'&&$('laser').checked)$('pon').checked=true;pointer(true)};
function push(done){
 if(!done){if(Date.now()-lastSend<40||cur.busy)return;lastSend=Date.now();const c=cur;c.busy=true;send('/api/stroke',{...c,busy:undefined}).then(()=>c.busy=false)}
 else send('/api/stroke',{...cur,busy:undefined,done:true},true);
}
const newId=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
pad.onpointerdown=e=>{
 e.preventDefault();if(finger!==null)return;finger=e.pointerId;pad.setPointerCapture(finger);
 const p=xy(e);pos={x:p[0],y:p[1]};hover=p;pointer(true);
 if($('only').checked)return;
 start=smooth=p;const er=tool==='eraser';
 cur={id:newId(),tool,color:$('color').value,width:er?eraserSize():+$('width').value,alpha:er?1:$('alpha').value/100,points:[p]};
 render();push();
};
pad.onpointermove=e=>{
 if(e.pointerId!==finger)return;const p=xy(e);pos={x:p[0],y:p[1]};hover=p;if($('pon').checked)pointer();
 if(!cur)return;
 if(shape&&cur.tool!=='eraser')cur.points=shapePoints(start,p,shape);
 else{
  const f=cur.tool==='eraser'?0:$('smooth').value/100;smooth=[smooth[0]*f+p[0]*(1-f),smooth[1]*f+p[1]*(1-f)];
  const l=cur.points[cur.points.length-1];
  if(Math.hypot((smooth[0]-l[0])*desk.w,(smooth[1]-l[1])*desk.h)<11-$('sens').value||cur.points.length>=4000)return;
  cur.points.push(smooth);
 }
 render();push();
};
pad.onpointerup=pad.onpointercancel=e=>{
 if(e.pointerId!==finger)return;finger=null;hover=null;
 if(cur){push(true);ops.push(cur);cur=null;rebuild()}
};
const cmd=(c,value)=>send('/api/cmd',{cmd:c,value},true).then(()=>{rev=0;poll()});
$('undo').onclick=()=>cmd('undo');$('redo').onclick=()=>cmd('redo');
all('[data-cmd]').forEach(b=>b.onclick=()=>cmd(b.dataset.cmd));
all('[data-mode]').forEach(b=>b.onclick=()=>{cmd('mode',b.dataset.mode);if(b.dataset.mode==='white'&&$('color').value==='#f4f4e8')$('color').value='#111111'});
$('clear').onclick=()=>{const o={id:newId(),tool:'clear',done:true};ops.push(o);rebuild();send('/api/stroke',o,true)};
$('save').onclick=async()=>{
 await queue;
 const c=document.createElement('canvas'),o=document.createElement('canvas');c.width=o.width=desk.w;c.height=o.height=desk.h;
 const ink=c.getContext('2d');ops.forEach(s=>paint(ink,s,c.width,c.height));
 const g=o.getContext('2d');if($('bg').value){g.fillStyle=$('bg').value;g.fillRect(0,0,o.width,o.height)}g.drawImage(c,0,0);
 try{const r=await api('/api/export',{png:o.toDataURL('image/png')});$('info').textContent='exports/'+r.name}catch(e){fail(e)}
};
async function poll(){
 try{
  const s=await api('/api/state');
  status(s.overlay?'● متصل':'● سرور وصل است؛ پنجره دسکتاپ هنوز باز نیست');
  if(cur||s.rev===rev)return;
  rev=s.rev;ops=s.ops;
  const resize=s.w!==desk.w||s.h!==desk.h||s.mode!==mode;desk={w:s.w,h:s.h};mode=s.mode;
  choose('[data-mode]',document.querySelector(`[data-mode="${mode}"]`));
  resize?fit():rebuild();
 }catch(e){fail(e)}
}
onresize=fit;load('pen');fit();poll();setInterval(poll,2000);
