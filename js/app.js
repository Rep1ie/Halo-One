import * as THREE from 'three';
import { GLTFLoader } from './lib/GLTFLoader.js';
import { OrbitControls } from './lib/OrbitControls.js';
import { RoomEnvironment } from './lib/RoomEnvironment.js';

const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const sub=(p,a,b)=>clamp((p-a)/(b-a),0,1);
const ease=t=>t<0.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
const lerp=(a,b,t)=>a+(b-a)*t;

const canvas=document.getElementById('gl');
const stage=document.getElementById('stage');
const showcase=document.getElementById('showcase');
const glError=document.getElementById('glError');
const loaderEl=document.getElementById('loader');
const progressBar=document.getElementById('progressBar');
const colorName=document.getElementById('colorName');
const swatches=document.getElementById('swatches');
const scrollHint=document.getElementById('scrollHint');
const captions=Array.prototype.slice.call(document.querySelectorAll('.caption'));
const labelsEl=document.getElementById('labels');
const root2=document.documentElement;

let renderer;
try{
  renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:'high-performance'});
}catch(e){ if(glError) glError.style.display='flex'; if(loaderEl) loaderEl.style.display='none'; throw e; }
renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.08;

const scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(35,1,0.1,1000);
camera.position.set(0,0,10);

// --- окружение (HDRI без файла) ---
const pmrem=new THREE.PMREMGenerator(renderer);
scene.environment=pmrem.fromScene(new RoomEnvironment(),0.04).texture;

// --- доп. свет для блеска ---
const key=new THREE.DirectionalLight(0xffffff,1.6); key.position.set(4,6,5); scene.add(key);
const rim=new THREE.DirectionalLight(0x88aaff,1.1); rim.position.set(-5,-1,-4); scene.add(rim);
scene.add(new THREE.AmbientLight(0xffffff,0.15));

// --- иерархия: turnGroup(rotation.y) -> tiltGroup(rotation.x) -> root ---
const turnGroup=new THREE.Group();
const tiltGroup=new THREE.Group();
turnGroup.add(tiltGroup); scene.add(turnGroup);

// --- управление ---
const controls=new OrbitControls(camera,canvas);
controls.enableZoom=false; controls.enablePan=false;
controls.enableDamping=true; controls.dampingFactor=0.09; controls.rotateSpeed=0.75;
controls.minPolarAngle=0.35; controls.maxPolarAngle=Math.PI-0.35;
let userActive=false, idleT=null;
controls.addEventListener('start',()=>{ userActive=true; if(idleT)clearTimeout(idleT); });
controls.addEventListener('end',()=>{ if(idleT)clearTimeout(idleT); idleT=setTimeout(()=>userActive=false,2500); });

const PARTS=['case','glass','back','crown','button','strap_top','strap_bottom'];
const DIR={ case:[0,0,0], glass:[0,1,0], back:[0,-1,0], crown:[1,0,0], button:[1,0,0], strap_top:[0,0,-1], strap_bottom:[0,0,1] };
const MULT={ case:0, glass:1.0, back:0.85, crown:1.35, button:1.35, strap_top:1.15, strap_bottom:1.15 };
const parts={};
let boundingRadius=3, localExplode=1, ready=false;
let screenMesh=null;
let bodyMat, strapMat, glassMat, backMat, originalMap=null, originalRough=0.5;
const originalColor=new THREE.Color(1,1,1);

// отделки для фазы цвета (без текстуры, чистый металл)
const FIN=[
  {n:'Jet Black', c:[0.045,0.045,0.05], m:1.0, r:0.34, glow:[120,140,175]},
  {n:'Серебро',   c:[0.80,0.83,0.88], m:1.0, r:0.26, glow:[150,175,215]},
  {n:'Золото',    c:[0.92,0.72,0.44], m:1.0, r:0.32, glow:[232,182,120]},
  {n:'Синий',     c:[0.09,0.32,0.95], m:1.0, r:0.28, glow:[60,120,255]}
];
let mapState=1; // 1=текстурный Jet Black, 0=плоская отделка

// процедурная текстура экрана с виджетами
function makeScreenTexture(){
  const c=document.createElement('canvas'); c.width=512; c.height=640; const x=c.getContext('2d');
  x.clearRect(0,0,512,640);
  const R=118; x.beginPath(); x.roundRect(4,4,504,632,R); x.save(); x.clip(); // скруглённый экран, углы прозрачные
  x.fillStyle='#000'; x.fillRect(0,0,512,640);
  x.textAlign='center';
  x.fillStyle='#7fe7c4'; x.font='34px -apple-system,Segoe UI,Roboto,sans-serif';
  x.fillText('Понедельник, 12',256,118);
  x.fillStyle='#ffffff'; x.font='700 150px -apple-system,Segoe UI,Roboto,sans-serif';
  x.fillText('10:09',256,250);
  x.font='30px -apple-system,Segoe UI,Roboto,sans-serif';
  x.textAlign='left';  x.fillStyle='#ff9f0a'; x.fillText('23°',56,352);
  x.fillStyle='#ff375f'; x.fillText('♥ 72',56,402);
  x.textAlign='right'; x.fillStyle='#64d2ff'; x.fillText('8452 шаг',456,352);
  x.fillStyle='#a6ff00'; x.fillText('420 ккал',456,402);
  const cx=256,cy=506, rings=[[88,'#ff375f',0.8],[64,'#a6ff00',0.62],[40,'#22d3ee',0.72]];
  x.lineCap='round'; x.lineWidth=20;
  for(const r of rings){ x.strokeStyle='rgba(255,255,255,0.1)'; x.beginPath(); x.arc(cx,cy,r[0],0,Math.PI*2); x.stroke();
    x.strokeStyle=r[1]; x.beginPath(); x.arc(cx,cy,r[0],-Math.PI/2,-Math.PI/2+Math.PI*2*r[2]); x.stroke(); }
  x.restore();
  const t=new THREE.CanvasTexture(c); t.colorSpace=THREE.SRGBColorSpace; t.anisotropy=4; return t;
}

const loader=new GLTFLoader();
loader.load('models/watch.glb', (gltf)=>{
  const root=gltf.scene;
  tiltGroup.add(root);

  // собрать именованные детали
  PARTS.forEach(n=>{ const o=root.getObjectByName(n); if(o) parts[n]={obj:o}; });

  // светящийся экран поверх циферблата (по габаритам детали glass)
  const gObj=parts.glass&&parts.glass.obj;
  if(gObj){
    const gbox=new THREE.Box3().setFromObject(gObj);
    const gsize=gbox.getSize(new THREE.Vector3());
    const gcenter=gbox.getCenter(new THREE.Vector3());
    const geo=new THREE.PlaneGeometry(gsize.x*0.9, gsize.z*0.9);
    const smat=new THREE.MeshBasicMaterial({ map:makeScreenTexture(), transparent:true, opacity:0, depthWrite:false, depthTest:false, toneMapped:false, side:THREE.FrontSide });
    screenMesh=new THREE.Mesh(geo,smat);
    screenMesh.renderOrder=5; // рисуем поверх стекла
    screenMesh.rotation.x=-Math.PI/2;
    screenMesh.position.set(gcenter.x, gbox.max.y+gsize.y*0.15, gcenter.z);
    root.add(screenMesh);
    scene.updateMatrixWorld(true);
    gObj.attach(screenMesh); // экран едет вместе со стеклом ("экран" выезжает вперёд)
  }

  // центрование (tiltGroup ещё без поворота)
  const box=new THREE.Box3().setFromObject(root);
  const center=box.getCenter(new THREE.Vector3());
  root.position.sub(center);
  const sph=box.getBoundingSphere(new THREE.Sphere());
  boundingRadius=sph.radius;
  localExplode=boundingRadius*0.34;

  // базовые позиции деталей
  PARTS.forEach(n=>{ if(parts[n]) parts[n].base=parts[n].obj.position.clone(); });

  // материалы: клонируем по группам
  let src=null; root.traverse(o=>{ if(o.isMesh && !src) src=o.material; });
  bodyMat=src.clone(); strapMat=src.clone(); glassMat=src.clone(); backMat=src.clone();
  [bodyMat,strapMat,glassMat,backMat].forEach(m=>{ m.envMapIntensity=1.25; });
  glassMat.roughness=Math.min(glassMat.roughness!=null?glassMat.roughness*0.4:0.1,0.15);
  glassMat.envMapIntensity=1.6;
  originalMap=bodyMat.map; originalRough=(bodyMat.roughness!=null?bodyMat.roughness:0.5);
  if(bodyMat.color) originalColor.copy(bodyMat.color);
  function assign(name,mat){ const o=parts[name]&&parts[name].obj; if(!o)return; o.traverse(m=>{ if(m.isMesh && m!==screenMesh) m.material=mat; }); }
  ['case','crown','button'].forEach(n=>assign(n,bodyMat));
  ['strap_top','strap_bottom'].forEach(n=>assign(n,strapMat));
  assign('glass',glassMat); assign('back',backMat);

  // поднять часы вертикально, лицом к камере
  tiltGroup.rotation.x=Math.PI/2;

  ready=true;
  resize();
  if(loaderEl) loaderEl.style.display='none';
}, (xhr)=>{
  if(loaderEl && xhr.total){ const pct=Math.round(xhr.loaded/xhr.total*100); loaderEl.querySelector('span').textContent=pct+'%'; }
}, (err)=>{
  console.error('GLB load error',err); if(glError) glError.style.display='flex'; if(loaderEl) loaderEl.style.display='none';
});

// --- кадрирование / resize ---
let aspect=1;
function resize(){
  const w=stage.clientWidth, h=stage.clientHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  renderer.setSize(w,h,false);
  aspect=w/h; camera.aspect=aspect;
  const fov=THREE.MathUtils.degToRad(camera.fov);
  let dist=boundingRadius/Math.sin(fov/2);
  if(aspect<1) dist/=Math.max(aspect*1.05,0.55); // портрет
  dist*=1.15;
  camera.position.setLength(dist>0?dist:10);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize',resize); resize();

// --- прогресс скролла ---
let target=0,cur=0;
function measure(){ const r=showcase.getBoundingClientRect(); const tot=showcase.offsetHeight-window.innerHeight; target=clamp(-r.top/tot,0,1); }
window.addEventListener('scroll',measure,{passive:true}); window.addEventListener('resize',measure); measure();
// тестовые хуки (безвредны в проде)
window.__settle=function(){ cur=target; };
window.__isReady=function(){ return ready; };
window.__dbg=function(){ if(!screenMesh) return {noScreen:true}; const wp=new THREE.Vector3(); screenMesh.getWorldPosition(wp); return {pos:wp.toArray().map(n=>+n.toFixed(2)), op:+screenMesh.material.opacity.toFixed(2), vis:screenMesh.visible, mapW:(screenMesh.material.map&&screenMesh.material.map.image)?screenMesh.material.map.image.width:null, ro:screenMesh.renderOrder}; };

// --- видимость (пауза вне экрана) ---
let visible=true;
new IntersectionObserver(es=>{ visible=es[0].isIntersecting; },{threshold:0}).observe(stage);

let autoYaw=0;
function render(){
  requestAnimationFrame(render);
  if(!ready){ return; }
  cur+=(target-cur)*0.09; if(Math.abs(target-cur)<0.0003)cur=target;
  const p=cur;

  const intro=ease(sub(p,0,0.12));
  const eIn=ease(sub(p,0.16,0.42)), eOut=ease(sub(p,0.5,0.68));
  const explode=eIn*(1-eOut);

  // разлёт деталей
  for(let i=0;i<PARTS.length;i++){ const n=PARTS[i], pt=parts[n]; if(!pt||!pt.base)continue;
    const d=DIR[n], amt=localExplode*MULT[n]*explode;
    pt.obj.position.set(pt.base.x+d[0]*amt, pt.base.y+d[1]*amt, pt.base.z+d[2]*amt);
  }

  // экран: загорается в начале, гаснет в конце
  if(screenMesh){ screenMesh.material.opacity=ease(sub(p,0.02,0.12))*(1-ease(sub(p,0.965,1.0))); }
  // боковые подписи при разборке
  if(labelsEl){ labelsEl.style.opacity=(explode*0.95).toFixed(3); }

  // поворот: база по скроллу + автоповорот в простое
  const baseTurn=0.5*ease(sub(p,0.08,0.42)) + Math.PI*2*ease(sub(p,0.5,0.7));
  if(!userActive && visible) autoYaw+=0.0022;
  turnGroup.rotation.y=baseTurn+autoYaw;
  tiltGroup.scale.setScalar(lerp(0.86,1,intro));

  // цвет / отделка
  const colorP=sub(p,0.72,0.99);
  if(bodyMat){
    if(colorP<=0){
      if(mapState!==1){ bodyMat.map=originalMap; bodyMat.color.copy(originalColor); bodyMat.roughness=originalRough; bodyMat.needsUpdate=true; mapState=1; }
      root2.style.setProperty('--glow','120,140,175');
      if(colorName) colorName.textContent='Jet Black';
      if(swatches) swatches.style.opacity=0;
    } else {
      if(mapState!==0){ bodyMat.map=null; bodyMat.needsUpdate=true; mapState=0; }
      const seg=colorP*(FIN.length-1), idx=Math.min(Math.floor(seg),FIN.length-2), ft=seg-idx;
      const A=FIN[idx], B=FIN[idx+1];
      bodyMat.color.setRGB(lerp(A.c[0],B.c[0],ft),lerp(A.c[1],B.c[1],ft),lerp(A.c[2],B.c[2],ft));
      bodyMat.metalness=lerp(A.m,B.m,ft); bodyMat.roughness=lerp(A.r,B.r,ft);
      const gl=[Math.round(lerp(A.glow[0],B.glow[0],ft)),Math.round(lerp(A.glow[1],B.glow[1],ft)),Math.round(lerp(A.glow[2],B.glow[2],ft))];
      root2.style.setProperty('--glow',gl[0]+','+gl[1]+','+gl[2]);
      const act=ft<0.5?idx:idx+1;
      if(colorName) colorName.textContent=FIN[act].n;
      if(swatches){ swatches.style.opacity=1; for(let s=0;s<swatches.children.length;s++) swatches.children[s].classList.toggle('on',s===act); }
    }
  }

  // подписи
  const capO=[1-sub(p,0.12,0.18), Math.min(sub(p,0.2,0.26),1-sub(p,0.42,0.48)),
              Math.min(sub(p,0.5,0.56),1-sub(p,0.66,0.72)), sub(p,0.72,0.78)];
  for(let c=0;c<captions.length;c++){ const o=clamp(capO[c],0,1); captions[c].style.opacity=o.toFixed(3); captions[c].style.transform='translateY('+lerp(18,0,o).toFixed(1)+'px)'; }
  if(progressBar){ const dp=window.scrollY/(document.documentElement.scrollHeight-window.innerHeight); progressBar.style.width=(clamp(dp,0,1)*100).toFixed(2)+'%'; }
  if(scrollHint) scrollHint.style.opacity=window.scrollY>60?'0':'1';

  controls.update();
  renderer.render(scene,camera);
}
render();

// reveal для обычных секций
const io=new IntersectionObserver(en=>{ en.forEach(e=>{ if(e.isIntersecting){ e.target.classList.add('in'); io.unobserve(e.target); } }); },{threshold:0.15});
document.querySelectorAll('.reveal').forEach((el,i)=>{ el.style.transitionDelay=(Math.min(i%4,3)*0.08)+'s'; io.observe(el); });
