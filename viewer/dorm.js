import * as T from 'three';
import {SparkRenderer,SplatMesh} from '@sparkjsdev/spark';
const el=id=>document.getElementById(id), load=el('loading');
async function main(){
const data=await (await fetch('scene.json',{cache:'no-store'})).json();
const scene=new T.Scene(), cam=new T.PerspectiveCamera(data.fov,1,.003,60),renderer=new T.WebGLRenderer({antialias:false});
const canvas=renderer.domElement;
document.body.prepend(canvas);
function resize(){
 renderer.setPixelRatio(Math.min(1.5,devicePixelRatio));renderer.setSize(innerWidth,innerHeight);
 cam.aspect=innerWidth/innerHeight;cam.updateProjectionMatrix();
}
window.onresize=resize;resize();
scene.add(new SparkRenderer({renderer}));
const mesh=new SplatMesh({url:'dorm.ply?step='+data.steps,onProgress:e=>{if(e.total)load.textContent='正在加载场景　'+Math.round(100*e.loaded/e.total)+'%'}});
scene.add(mesh);
const buttons=[...document.querySelectorAll('button')].slice(0,4);
const presets=data.presets;
const up=new T.Vector3(0,0,1),delta=new T.Vector3();
let selected=0;
function go(i){
 selected=i;
 const mat=new T.Matrix4().set(...data.views[presets[i]].mat.flat());
 cam.position.setFromMatrixPosition(mat);cam.quaternion.setFromRotationMatrix(mat).normalize();
 buttons.forEach((b,j)=>b.classList.toggle('active',i===j));
}
buttons.forEach((b,i)=>b.onclick=()=>go(i));go(0);
el('reset').onclick=()=>go(selected);
el('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen();
document.onfullscreenchange=()=>el('full').textContent=document.fullscreenElement?'退出':'全屏';
let drag=false;
canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=true};
canvas.onlostpointercapture=()=>drag=false;
canvas.onpointermove=e=>{if(drag){cam.rotateOnWorldAxis(up,-e.movementX*.002);cam.rotateX(-e.movementY*.002)}};
canvas.onwheel=e=>cam.translateZ(T.MathUtils.clamp(e.deltaY,-160,160)*.00035);
const keys=new Set();
window.onkeydown=e=>{keys.add(e.code);if(e.code==='KeyR')go(selected);if(+e.key>=1&&+e.key<=4)go(+e.key-1)};
window.onkeyup=e=>keys.delete(e.code);window.onblur=()=>keys.clear();
await mesh.initialized;
el('stats').textContent=data.steps.toLocaleString()+' 步　·　'+data.count.toLocaleString()+' 个高斯点';
let last=0,frames=0;
const key=k=>Number(keys.has('Key'+k));
renderer.setAnimationLoop(t=>{
 let speed=Math.min((t-last)/1000,.05)*.16;last=t;
 delta.set(key('D')-key('A'),0,key('S')-key('W')).applyQuaternion(cam.quaternion);
 delta.z+=key('E')-key('Q');cam.position.addScaledVector(delta,speed);
 renderer.render(scene,cam);
 if(++frames===5){load.remove();document.body.dataset.ready='true'}
});
}
main().catch(e=>{console.error(e);load.textContent='加载失败，请检查 WebGL 2 和本地服务。'+e.message});

