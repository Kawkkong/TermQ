export function createTermQVisuals({ state, isDesktopDevice, detectTrackProfile, applyTrackArtworkPalette }) {
        function updateAmbientFxMode(track, profile) {
            const root=document.documentElement;
            const active=Boolean(isDesktopDevice && state.perfMode==="normal" && track && track.isPlaying);
            const genre=String(profile&&profile.genre||"").toLowerCase();
            const title=String(track&&track.title||"").toLowerCase();
            let mode="clouds";
            if(/metal|hardcore|punk|rock/.test(genre+" "+title)) mode="fire";
            else if(/indie|folk|lukthung|ลูกทุ่ง/.test(genre+" "+title)) mode="leaves";
            else if(/sad|ballad|lofi|lo-fi|เศร้า/.test(genre+" "+title)) mode="rain";
            else if(/chill|acoustic|relax|ambient/.test(genre+" "+title)) mode="meadow";
            root.classList.toggle("ambient-fx-active",active);
            root.classList.remove("ambient-fx-pop","ambient-fx-rock","ambient-fx-rain","ambient-fx-dance","ambient-fx-bokeh","ambient-fx-fire","ambient-fx-leaves","ambient-fx-meadow","ambient-fx-clouds");
            if(active) root.classList.add("ambient-fx-"+mode);
            const palettes={fire:["#ff8a3d","#e84b35","#ffc45c"],leaves:["#c8793d","#e4a84d","#8d6545"],rain:["#426fbd","#6878c9","#91b7d8"],meadow:["#319b70","#8abf70","#e5c879"],clouds:["#8b83d8","#e59cbe","#78b9df"]};
            const colors=palettes[mode];
            root.style.setProperty("--ambient-tint-a",colors[0]);root.style.setProperty("--ambient-tint-b",colors[1]);root.style.setProperty("--ambient-tint-c",colors[2]);
            if(typeof setAmbientCanvasMode==="function") setAmbientCanvasMode(active?mode:"");
            const eq=document.getElementById("np-mini-eq");
            if(eq) eq.classList.toggle("is-active",Boolean(track&&track.isPlaying&&state.perfMode==="normal"));
        }

        let ambientCanvasMode="", ambientCanvasFrame=0, ambientCanvasLastTime=0, ambientCanvasParticles=[], ambientCanvasResizeHandler=null;
        function setAmbientCanvasMode(mode) {
            const canvas=document.getElementById("termq-ambient-canvas");
            if(!canvas||!isDesktopDevice||state.perfMode!=="normal"||!state.nowPlaying?.isPlaying||!mode){
                if(ambientCanvasFrame)cancelAnimationFrame(ambientCanvasFrame);
                ambientCanvasFrame=0;ambientCanvasMode="";ambientCanvasParticles=[];
                const c=canvas?.getContext("2d");if(c)c.clearRect(0,0,canvas.width,canvas.height);
                if(ambientCanvasResizeHandler){window.removeEventListener("resize",ambientCanvasResizeHandler);ambientCanvasResizeHandler=null;}
                return;
            }
            if(ambientCanvasMode===mode&&ambientCanvasFrame)return;
            if(ambientCanvasFrame)cancelAnimationFrame(ambientCanvasFrame);
            ambientCanvasMode=mode;ambientCanvasLastTime=0;ambientCanvasParticles=[];
            const ctx=canvas.getContext("2d");if(!ctx)return;
            const resize=()=>{const dpr=Math.min(window.devicePixelRatio||1,1.25);canvas.width=Math.max(1,Math.round(innerWidth*dpr));canvas.height=Math.max(1,Math.round(innerHeight*dpr));ctx.setTransform(dpr,0,0,dpr,0,0);};
            resize();ambientCanvasResizeHandler=resize;window.addEventListener("resize",resize,{passive:true});
            const palettes={fire:["rgba(255,125,45,.55)","rgba(255,195,95,.45)"],leaves:["rgba(202,125,62,.55)","rgba(236,184,93,.45)"],rain:["rgba(115,160,220,.42)","rgba(170,195,230,.28)"],meadow:["rgba(120,195,125,.45)","rgba(240,210,125,.48)"],clouds:["rgba(180,160,225,.36)","rgba(240,170,205,.32)"]};
            const colors=palettes[mode]||palettes.clouds,count=mode==="rain"?95:mode==="leaves"?28:mode==="fire"?38:mode==="meadow"?32:18;
            const seed=()=>({x:Math.random()*innerWidth,y:Math.random()*innerHeight,vx:(Math.random()-.5)*(mode==="rain"?38:16),vy:mode==="rain"?180+Math.random()*130:-(8+Math.random()*25),size:mode==="leaves"?4+Math.random()*7:1.2+Math.random()*3,rot:Math.random()*6.28,spin:(Math.random()-.5)*1.3,alpha:.12+Math.random()*.28});
            for(let i=0;i<count;i++)ambientCanvasParticles.push(seed());
            const draw=(time)=>{
                if(!ambientCanvasMode||document.hidden||state.perfMode!=="normal"||!state.nowPlaying?.isPlaying){ambientCanvasFrame=0;return;}
                const dt=Math.min(.04,ambientCanvasLastTime?(time-ambientCanvasLastTime)/1000:1/60);ambientCanvasLastTime=time;
                const w=innerWidth,h=innerHeight;ctx.clearRect(0,0,w,h);
                if(mode==="fire"){const g=ctx.createLinearGradient(0,h,0,h*.58);g.addColorStop(0,"rgba(245,95,35,.10)");g.addColorStop(1,"rgba(245,95,35,0)");ctx.fillStyle=g;ctx.fillRect(0,h*.58,w,h*.42);}
                if(mode==="meadow"){ctx.fillStyle="rgba(40,120,75,.07)";ctx.fillRect(0,h*.88,w,h*.12);}
                if(mode==="meadow"){
                    ctx.strokeStyle="rgba(110,170,105,.20)";ctx.lineWidth=1;
                    for(let x=0;x<w;x+=18){const sway=Math.sin(time*.0015+x*.035)*7;ctx.beginPath();ctx.moveTo(x,h);ctx.quadraticCurveTo(x+sway,h-24,x+sway*1.6,h-52-Math.abs(sway));ctx.stroke();}
                }
                for(const p of ambientCanvasParticles){
                    p.x+=p.vx*dt;p.y+=p.vy*dt;p.rot+=p.spin*dt;
                    if(mode==="rain"){if(p.y>h+12){p.y=-12;p.x=Math.random()*w;}}
                    else if(mode==="leaves"){if(p.y>h+20){p.y=-20;p.x=Math.random()*w;}if(p.x<-20)p.x=w+20;if(p.x>w+20)p.x=-20;}
                    else if(mode==="fire"){if(p.y<h*.55){p.y=h+Math.random()*25;p.x=Math.random()*w;}}
                    else{if(p.y<-20){p.y=h+20;p.x=Math.random()*w;}if(p.x<-20)p.x=w+20;if(p.x>w+20)p.x=-20;}
                    ctx.save();ctx.globalAlpha=p.alpha;ctx.translate(p.x,p.y);ctx.rotate(p.rot);ctx.fillStyle=colors[Math.random()<.5?0:1];
                    if(mode==="rain"){ctx.strokeStyle=colors[0];ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(-3,10);ctx.stroke();}
                    else if(mode==="leaves"){ctx.beginPath();ctx.ellipse(0,0,p.size,p.size*.48,0,0,Math.PI*2);ctx.fill();}
                    else if(mode==="fire"||mode==="meadow"){ctx.beginPath();ctx.arc(0,0,p.size,0,Math.PI*2);ctx.fill();}
                    else{ctx.beginPath();ctx.ellipse(0,0,p.size*2.4,p.size,0,0,Math.PI*2);ctx.fill();}
                    ctx.restore();
                }
                ambientCanvasFrame=requestAnimationFrame(draw);
            };
            ambientCanvasFrame=requestAnimationFrame(draw);
        }

        function updatePulseState() {
            const wrap = document.getElementById("player-stage-wrap");
            const track = state.nowPlaying;
            const root = document.documentElement;
            const aura = document.querySelector(".bg-music-aura");
            if (!track) {
                if (wrap) wrap.classList.remove("is-pulsing");
                if (aura) aura.classList.remove("is-active");
                root.classList.remove("music-playing");
                root.style.setProperty("--music-aura-opacity", "0");
                updateAmbientFxMode(null, null);
                return;
            }
            const profile = detectTrackProfile(track.title, track.channel);
            updateAmbientFxMode(track, profile);
            root.style.setProperty("--pulse-duration", profile.pulseSec);
            root.style.setProperty("--pulse-c1", profile.pulseColors[0]);
            root.style.setProperty("--pulse-c2", profile.pulseColors[1]);

            applyTrackArtworkPalette(track);

            const active = state.perfMode === "normal" && Boolean(track.isPlaying);
            root.classList.toggle("music-playing", active);
            root.style.setProperty("--music-aura-opacity", active ? "1" : "0");
            if (aura) aura.classList.toggle("is-active", active);
            if (wrap) wrap.classList.toggle("is-pulsing", active);
        }


return { updatePulseState, updateAmbientFxMode, setAmbientCanvasMode };
}
