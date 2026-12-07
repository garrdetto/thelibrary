// The engine sound from a recording. `public/modules/shorttrack-engine.mp3` holds loops cut from an in-car recording of
// a V8 stock car lapping an oval (tools/engine-loops.py): four on the throttle and two off it, each with its pitch held
// at one engine speed (`engine-loops.js`). A voice plays every loop at rpm / the loop's own rpm, so all of them stay in
// tune with the engine, and mixes them at equal power: between the two loops nearest the engine speed, so the tone at
// every rpm is the recording's tone at that rpm, and between the throttle and overrun sets as the driver's foot moves.
// Until the recording has loaded nothing plays; if it can't be loaded or decoded, the synthesized voice
// (engine-voice.js) takes over.
import { ENGINE_LOOPS, ENGINE_LOOPS_FILE } from './engine-loops.js';
import { createEngineVoice } from './engine-voice.js';

export const ENGINE_IDLE_RPM=2400;
export const ENGINE_LAUNCH_RPM=3600;
export const ENGINE_TOP_RPM=7100;
export const ENGINE_LIMIT_RPM=7700;
const SAMPLE_GAIN=2.5;
const clamp01=v=>Math.max(0,Math.min(1,v));

// loopWeights(rpms, rpm): how loud each loop of a set plays at an engine speed. `rpms` ascends; the two loops either
// side of `rpm` share it at equal power (the squares add to 1), and the end loops carry on alone past the ends.
export function loopWeights(rpms,rpm){
  const w=rpms.map(()=>0),last=rpms.length-1;
  if(!(rpm>rpms[0])){w[0]=1;return w;}
  if(rpm>=rpms[last]){w[last]=1;return w;}
  let i=0;while(rpm>=rpms[i+1])i++;
  const u=Math.log(rpm/rpms[i])/Math.log(rpms[i+1]/rpms[i]),s=u*u*(3-2*u);
  w[i]=Math.cos(s*Math.PI/2);w[i+1]=Math.sin(s*Math.PI/2);
  return w;
}

// engineGearing(cfg): engine rpm per m/s for a track. Like a real short-track car the gear is picked for the track,
// so the engine reaches `ENGINE_TOP_RPM` where the straight ends. That speed is estimated from the track: leaving the
// turn at the speed its grip and banking allow and pulling flat out down the straight, of which drivers reach
// `REACH` (they lift and brake before the straight ends; measured with the AI field on every track).
const REACH=0.86;
export function engineGearing(cfg){
  const tan=Math.tan(cfg.turnBank*Math.PI/180);
  let v=Math.sqrt(cfg.g*cfg.R*(cfg.grip+tan)/Math.max(0.2,1-cfg.grip*tan));
  for(let s=0,end=cfg.L+cfg.R*Math.PI*0.35;s<end;s++)v+=Math.max(0,Math.min(cfg.maxAccel,cfg.power/v)-cfg.drag*v*v-cfg.roll)/v;
  return ENGINE_TOP_RPM/(v*REACH);
}

// engineRpm(gearing, speed, throttle): the engine speed of a car in its one gear, never under idle (or the launch
// revs while the driver is on the throttle) and never over the limiter.
export function engineRpm(gearing,speed,throttle){
  return Math.min(ENGINE_LIMIT_RPM,Math.max(throttle?ENGINE_LAUNCH_RPM:ENGINE_IDLE_RPM,Math.abs(speed)*gearing));
}

// fetchEngineLoops(ctx): the decoded recording, or null when it can't be had.
export function fetchEngineLoops(ctx){
  return fetch(new URL(ENGINE_LOOPS_FILE,location.href)).then(r=>{if(!r.ok)throw new Error('engine loops '+r.status);return r.arrayBuffer();})
    .then(data=>new Promise((done,fail)=>{const p=ctx.decodeAudioData(data,done,fail);if(p&&p.catch)p.catch(fail);})).catch(()=>null);
}

// createSampleVoice(ctx, out, buffer): one engine playing the loops in `buffer`. Same interface as the synthesized voice:
//   set(rpm, throttle 0..1, volume, t, shift): where the engine is at context time t (shift scales the pitch, for Doppler)
//   fade(t): fades the voice out
export function createSampleVoice(ctx,out,buffer,loops=ENGINE_LOOPS){
  const level=ctx.createGain();level.gain.value=0;level.connect(out);
  const sets=['on','off'].map(load=>{
    const rows=loops.filter(l=>l.load===load).sort((a,b)=>a.rpm-b.rpm);
    return {load,rpms:rows.map(l=>l.rpm),voices:rows.map(l=>{
      const src=ctx.createBufferSource(),g=ctx.createGain();
      src.buffer=buffer;src.loop=true;src.loopStart=l.start;src.loopEnd=l.start+l.length;g.gain.value=0;
      src.connect(g).connect(level);src.start(0,l.start+Math.random()*l.length);
      return {rpm:l.rpm,src,g,live:false};
    })};
  });
  return {
    set(rpm,throttle,volume,t,shift=1){
      const th=clamp01(throttle);
      for(const set of sets){
        const share=Math.sqrt(set.load==='on'?th:1-th),w=loopWeights(set.rpms,rpm);
        set.voices.forEach((v,i)=>{
          if(w[i]>0){
            const rate=rpm/v.rpm*shift;
            if(v.live)v.src.playbackRate.setTargetAtTime(rate,t,0.04);
            else{v.src.playbackRate.cancelScheduledValues(t);v.src.playbackRate.setValueAtTime(rate,t);v.live=true;}
            v.g.gain.setTargetAtTime(w[i]*share,t,0.05);
          }else if(v.live){v.g.gain.setTargetAtTime(0,t,0.05);v.live=false;}
        });
      }
      level.gain.setTargetAtTime(volume*SAMPLE_GAIN,t,0.08);
    },
    fade(t){level.gain.setTargetAtTime(0,t,0.1);}
  };
}

// createEngine(ctx, out, noise, loops): a voice on the recording once `loops` (the promise from `fetchEngineLoops`)
// resolves, on the synthesized engine if it resolves to null. Silent until then.
export function createEngine(ctx,out,noise,loops){
  let voice=null;
  loops.then(buffer=>{voice=buffer?createSampleVoice(ctx,out,buffer):createEngineVoice(ctx,out,noise);});
  return {
    set(rpm,throttle,volume,t,shift){if(voice)voice.set(rpm,throttle,volume,t,shift);},
    fade(t){if(voice)voice.fade(t);}
  };
}
