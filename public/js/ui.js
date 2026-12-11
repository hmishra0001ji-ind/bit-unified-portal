(() => {
  const c = document.querySelector('[data-ambient]');
  if (!c) return;
  // keep real campus photo heroes (inline background-image)
  const hero = c.closest('.hero2');
  if (hero && hero.style && hero.style.backgroundImage) { c.remove(); return; }
  const ctx = c.getContext('2d');
  let w=0,h=0,t=0,raf;
  const dots = Array.from({length: 28}, (_,i)=>({
    x: Math.random(), y: Math.random(), r: 120+Math.random()*220,
    vx:(Math.random()-.5)*0.0008, vy:(Math.random()-.5)*0.0008,
    c: i%3===0?'rgba(255,180,120,.22)':i%3===1?'rgba(122,31,43,.28)':'rgba(255,255,255,.10)'
  }));
  function resize(){ const r=c.parentElement.getBoundingClientRect(); w=c.width=r.width; h=c.height=Math.max(420,r.height); }
  function draw(){
    t+=0.006; ctx.clearRect(0,0,w,h);
    const g=ctx.createLinearGradient(0,0,w,h); g.addColorStop(0,'#4a1018'); g.addColorStop(.5,'#7a1f2b'); g.addColorStop(1,'#b65a45');
    ctx.fillStyle=g; ctx.fillRect(0,0,w,h);
    dots.forEach(d=>{
      d.x+=d.vx; d.y+=d.vy; if(d.x<-.2||d.x>1.2) d.vx*=-1; if(d.y<-.2||d.y>1.2) d.vy*=-1;
      const x=d.x*w + Math.sin(t+d.r)*30; const y=d.y*h + Math.cos(t+d.r)*30;
      const rg=ctx.createRadialGradient(x,y,0,x,y,d.r); rg.addColorStop(0,d.c); rg.addColorStop(1,'rgba(0,0,0,0)');
      ctx.fillStyle=rg; ctx.fillRect(x-d.r,y-d.r,d.r*2,d.r*2);
    });
    ctx.globalAlpha=0.08; ctx.strokeStyle='#fff';
    for(let i=0;i<8;i++){ ctx.beginPath(); ctx.arc(w*0.8,h*0.25,90+i*38,0,Math.PI*2); ctx.stroke(); }
    ctx.globalAlpha=1;
    raf=requestAnimationFrame(draw);
  }
  window.addEventListener('resize', resize,{passive:true});
  resize(); draw();
})();


  // loader
  const hideLoader = ()=>{ const l=document.getElementById('bit-loader'); if(l) l.classList.add('hide'); setTimeout(()=>l&&l.remove(),400); };
  if(document.readyState==='complete') hideLoader(); else window.addEventListener('load', hideLoader, {once:true});
  setTimeout(hideLoader, 2500);
