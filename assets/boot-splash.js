'use strict';
/**
 * Brief AI — Canvas Intro & Loading Splash (ported verbatim from Brief_AI.html)
 * Loops smoothly while assets & runtime load, ignores taps/clicks, then finishes the current loop,
 * stacks logos into the tower, reveals "Brief AI", the six-colour line, and "by Ibrahim", and fades out.
 */
(function () {
  if (typeof document === 'undefined' || document.getElementById('brief-boot-splash')) return;

  if (!document.querySelector('link[href*="family=Outfit"]')) {
    const fontLink = document.createElement('link');
    fontLink.rel = 'stylesheet';
    fontLink.href = 'https://fonts.googleapis.com/css2?family=Outfit:wght@500;600&display=swap';
    document.head.appendChild(fontLink);
  }

  const style = document.createElement('style');
  style.id = 'brief-boot-splash-style';
  style.textContent = `
    #brief-boot-splash{position:fixed;inset:0;z-index:99999;background:#1f1f24;display:flex;align-items:center;justify-content:center;color:#f4f4f7;--bg:#1f1f24;--fg:#f4f4f7;--mute:#a4a4b0;-webkit-tap-highlight-color:transparent;user-select:none;touch-action:manipulation;box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);transition:opacity .45s ease}
    #brief-boot-splash.is-fading{opacity:0;pointer-events:none}
    #brief-boot-splash .wrap{width:min(92vw,360px);display:flex;flex-direction:column;align-items:center}
    #brief-boot-splash canvas{width:100%;aspect-ratio:340/300;display:block}
    #brief-boot-splash .fx{opacity:0;transform:translate3d(0,14px,0);transition:opacity .7s ease,transform .8s cubic-bezier(.2,.8,.2,1);will-change:opacity,transform}
    #brief-boot-splash .on{opacity:1;transform:none}
    #brief-boot-splash #bs-ttl{margin:4px 0 0;font:600 46px/1 "Outfit","Helvetica Neue",Arial,sans-serif;letter-spacing:-.025em}
    #brief-boot-splash #bs-line{display:flex;width:86%;margin-top:18px;border-radius:3px;overflow:hidden}
    #brief-boot-splash #bs-line i{flex:1;height:5px;transform:scaleX(0);transform-origin:left;transition:transform .5s cubic-bezier(.2,.8,.2,1);will-change:transform}
    #brief-boot-splash #bs-line.on i{transform:none}
    #brief-boot-splash #bs-line i:nth-child(2){transition-delay:.08s}
    #brief-boot-splash #bs-line i:nth-child(3){transition-delay:.16s}
    #brief-boot-splash #bs-line i:nth-child(4){transition-delay:.24s}
    #brief-boot-splash #bs-line i:nth-child(5){transition-delay:.32s}
    #brief-boot-splash #bs-line i:nth-child(6){transition-delay:.4s}
    #brief-boot-splash #bs-by{margin-top:16px;font:italic 400 24px/1.2 Georgia,"Times New Roman",serif;letter-spacing:.03em;color:var(--mute)}
    #brief-boot-splash #bs-by b{font-weight:400;color:var(--fg)}
  `;
  document.head.appendChild(style);

  const overlay = document.createElement('div');
  overlay.id = 'brief-boot-splash';
  overlay.innerHTML = `<div class="wrap"><canvas id="bs-cv" aria-label="Brief AI intro animation"></canvas><h1 id="bs-ttl" class="fx">Brief AI</h1><div id="bs-line" aria-hidden="true"><i style="background:#fff"></i><i style="background:#D97757"></i><i style="background:#ee3e32"></i><i style="background:#3c7af6"></i><i style="background:#319f4a"></i><i style="background:#ffb305"></i></div><div id="bs-by" class="fx">by <b>Ibrahim</b></div></div>`;

  let appReady = false;
  window.__briefSplashReady = function () { appReady = true; };
  setTimeout(function () { appReady = true; }, 12000);

  function mountAndRun() {
    if (!document.body.contains(overlay)) document.body.appendChild(overlay);
    const P={claude:new Path2D("M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"),openai:new Path2D("M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"),router:new Path2D("M18.654 3.87a5.087 5.087 0 110 10.174L23.7 19.09c.64.641.187 1.737-.72 1.737H8.48a8.479 8.479 0 010-16.958h10.175zM8.479 7.26a5.087 5.087 0 100 10.176 5.087 5.087 0 000-10.175z"),gem:new Path2D("M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z")};
    const EO={openai:1,router:1};
    const cv=document.getElementById('bs-cv'),ctx=cv.getContext('2d',{alpha:false});
    const W=340,H=300,OX=170,OY=275,U=30.5,V=32.6,DIM='#383940',BG='#1f1f24';
    let dpr=1;
    function fit(){dpr=Math.min(window.devicePixelRatio||1,2.5);const w=cv.clientWidth||340;cv.width=Math.round(w*dpr);cv.height=Math.round(w*dpr*H/W)}
    fit();addEventListener('resize',fit);
    const rad=d=>d*Math.PI/180,cl=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
    const ss=x=>{x=cl(x);return x*x*(3-2*x)};
    const eb=t=>{t=cl(t);const c=1.70158;return 1+(c+1)*Math.pow(t-1,3)+c*Math.pow(t-1,2)};
    const L=520,wedge=new Path2D();wedge.moveTo(OX,OY);wedge.lineTo(OX+L,OY-L);wedge.lineTo(OX-L,OY-L);wedge.closePath();
    const outside=new Path2D();outside.rect(0,0,W,H);outside.addPath(wedge);
    const T={
      Y:[[1.62,32,5.4],[1.67,41,5.33],[1.70,48,5.24],[1.73,54,5.17],[1.77,57,5.14],[1.80,62,5.09],[1.87,69,5.02],[1.93,77,4.96],[2,82,4.92],[2.07,86,4.9],[2.13,90,4.87],[2.2,97,4.84],[2.27,104,4.81],[2.33,111,4.79],[2.4,124,4.78],[2.47,132,4.81],[2.52,140,4.85]],
      RD:[[1.62,36,5.3],[1.67,51,5.17],[1.7,64,5.04],[1.73,74,4.96],[1.77,79,4.93],[1.83,90,4.85],[1.9,100,4.8],[1.97,106,4.78],[2.03,114,4.76],[2.1,122,4.75],[2.17,129,4.75],[2.23,133,4.76],[2.28,140,4.75]],
      BL:[[1.57,142,2.45],[1.63,134,2.57],[1.67,127,2.64],[1.7,121,2.63],[1.77,109,2.62],[1.83,98,2.66],[1.9,85,2.73],[1.97,77,2.79],[2.03,68,2.87],[2.1,56,2.99],[2.17,46,3.13],[2.23,39,3.18],[2.28,31,3.2]],
      LG:[[1.88,34,5.26],[1.93,39,5.26],[2.03,41,5.3],[2.1,43,5.3],[2.17,45,5.28],[2.23,49,5.21],[2.3,60,5.09],[2.37,72,4.99],[2.43,87,4.87],[2.47,101,4.8],[2.5,118,4.76],[2.53,128,4.78],[2.57,140,4.8]],
      RS:[[2.62,138,4.8],[2.67,133,4.79],[2.73,122,4.78],[2.8,112,4.79],[2.87,105,4.81],[2.93,98,4.83],[3,91,4.87],[3.07,86,4.9],[3.13,80,4.94],[3.2,74,4.98],[3.27,68,5.03],[3.33,59,5.12],[3.4,50,5.22],[3.47,42,5.32],[3.53,34,5.4]],
      L2:[[2.8,142,4.66],[2.83,137,4.68],[2.9,135,4.74],[2.97,133,4.77],[3.03,130,4.79],[3.1,128,4.78],[3.17,124,4.76],[3.23,118,4.76],[3.3,106,4.79],[3.37,94,4.83],[3.43,74,4.97],[3.5,52,5.18],[3.57,36,5.3]],
      GR:[[2.6,30,3.2],[2.67,37,3.16],[2.73,47,3.11],[2.8,58,2.96],[2.87,69,2.86],[2.93,79,2.78],[3,91,2.7],[3.07,101,2.65],[3.13,118,2.62],[3.2,128,2.64],[3.27,137,2.46],[3.32,146,2.4]]
    };
    const TOK=[['Y','gem',1],['RD',null,.69],['BL','router',1],['LG','openai',1],['RS','claude',1],['L2','claude',1],['GR','openai',1]];
    const BANDS=[['Y',38,1,2],['BL',142,0,1],['RS',142,1,2],['GR',38,0,1]];
    function at(k,t){if(t<k[0][0]||t>k[k.length-1][0])return null;let i=1;while(k[i][0]<t)i++;const a=k[i-1],b=k[i],s=(t-a[0])/(b[0]-a[0]);return[a[1]+(b[1]-a[1])*s,a[2]+(b[2]-a[2])*s]}
    function alpha(k,t){return ss((t-k[0][0])/.09)*(1-ss((t-(k[k.length-1][0]-.07))/.07))}
    const GEM=[['#08B962',7,15.5,11,12,1],['#F94543',8,5.5,11.5,11,1],['#FABC12',3.5,13.5,17.5,12,.46]];
    function logo(id,x,y,s,col,a){
      ctx.save();ctx.globalAlpha=a;ctx.translate(x-s/2,y-s/2);ctx.scale(s/24,s/24);
      const f=EO[id]?'evenodd':'nonzero';
      if(col===0){ctx.fillStyle=DIM;ctx.fill(P[id],f)}
      else if(id==='gem'){ctx.fillStyle='#3186FF';ctx.fill(P.gem);
        for(const g of GEM){const gr=ctx.createLinearGradient(g[1],g[2],g[3],g[4]);const c=g[0];gr.addColorStop(0,c);gr.addColorStop(g[5],c+'00');ctx.fillStyle=gr;ctx.fill(P.gem)}}
      else{ctx.fillStyle={claude:'#D97757',openai:'#ffffff',router:'#6B9BFF'}[id];ctx.fill(P[id],f)}
      ctx.restore()
    }
    function dot(x,y,r,col,a){ctx.save();ctx.globalAlpha=a;ctx.fillStyle=col;ctx.beginPath();ctx.arc(x,y,r,0,7);ctx.fill();ctx.restore()}
    function token(id,x,y,k,a,sc){
      const s=84*k*sc;
      ctx.save();ctx.clip(outside,'evenodd');id?logo(id,x,y,s,0,a):dot(x,y,V*k*sc,DIM,a);ctx.restore();
      ctx.save();ctx.clip(wedge);id?logo(id,x,y,s,1,a):dot(x,y,V*k*sc,'#ee3e32',a);ctx.restore()
    }
    function band(a0,a1,r0,r1,col,al){if(Math.abs(a1-a0)<1)return;const lo=Math.min(a0,a1),hi=Math.max(a0,a1);
      ctx.save();ctx.globalAlpha=al;ctx.fillStyle=col;ctx.beginPath();
      ctx.arc(OX,OY,r1,-rad(hi),-rad(lo),false);ctx.arc(OX,OY,r0,-rad(lo),-rad(hi),true);ctx.closePath();ctx.fill();ctx.restore()}
    function core(sc,a){ctx.save();ctx.globalAlpha=a;ctx.translate(OX,OY);ctx.scale(sc,sc);ctx.translate(-OX,-OY);
      ctx.fillStyle='#37383e';ctx.beginPath();ctx.arc(OX,OY,2*U,Math.PI,0,false);ctx.closePath();ctx.fill();
      ctx.fillStyle='#55565e';ctx.beginPath();ctx.moveTo(OX,OY);ctx.arc(OX,OY,2*U,-rad(135),-rad(45),false);ctx.closePath();ctx.fill();ctx.restore()}
    const T0=.5;
    let TF=Infinity;
    const SLOTS=[[184,'openai'],[132,'claude'],[80,'router'],[28,'gem']],FROM=[[140,4.8],[40,5.3],[130,3],[45,3]];
    function frame(t){
      ctx.setTransform(cv.width/W,0,0,cv.width/W,0,0);
      ctx.fillStyle=BG;ctx.fillRect(0,0,W,H);
      const ci=ss(t/.45);core(.7+.3*eb(t/.5),ci);
      if(t>=T0&&t<TF+.15){
        const vt=1.55+((t-T0)%2);
        for(const[b,edge,ring]of BANDS){
          const k=T[b],p=at(k,vt);if(!p)continue;const al=alpha(k,vt);
          const r0=ring?4*U:2*U,r1=ring?6*U:4*U;band(edge,p[0],r0,r1,ring?'#37383e':'#27272c',al)}
        for(const[n,id,k]of TOK){const kk=T[n],p=at(kk,vt);if(!p)continue;const a=alpha(kk,vt);
          const ang=rad(p[0]);token(id,OX+p[1]*U*Math.cos(ang),OY-p[1]*U*Math.sin(ang),k,a,.75+.25*a)}
      }
      if(t>=TF){
        for(let i=0;i<4;i++){const q=(t-TF-.05-i*.14)/.85;if(q<=0)continue;const e=eb(q),a=ss(q*3);
          const[ang,r]=FROM[i],sx=OX+r*U*Math.cos(rad(ang)),sy=OY-r*U*Math.sin(rad(ang));
          const x=sx+(OX-sx)*e,y=sy+(SLOTS[i][0]-sy)*e,s=84+(50-84)*cl(e);
          ctx.save();logo(SLOTS[i][1],x,y,s,1,a);ctx.restore()}}
    }
    const ids=['bs-ttl','bs-line','bs-by'];
    function text(t){const when=[TF+1.35,TF+1.65,TF+2.2];ids.forEach((id,i)=>{const el=document.getElementById(id);if(el)el.classList.toggle('on',t>when[i])})}
    let s=performance.now(),stopped=false,fading=false;
    function f(n){
      if(stopped)return;
      const t=(n-s)/1000;
      if(appReady&&TF===Infinity&&t>=T0){
        TF=T0+2*Math.max(1,Math.ceil((t-T0)/2));
      }
      frame(t);
      text(t);
      if(!fading&&t>TF+2.2+1.3){
        fading=true;
        overlay.classList.add('is-fading');
        setTimeout(()=>{
          stopped=true;
          try{removeEventListener('resize',fit)}catch(_){}
          try{overlay.remove()}catch(_){}
          try{style.remove()}catch(_){}
        },480);
      }
      requestAnimationFrame(f);
    }
    requestAnimationFrame(f);
  }

  if (document.body) mountAndRun();
  else document.addEventListener('DOMContentLoaded', mountAndRun, { once: true });
})();
