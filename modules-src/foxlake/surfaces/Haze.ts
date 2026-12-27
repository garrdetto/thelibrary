/**
 * One haze for the whole town. Babylon raises the fog amount of its physically based materials to the power 2.2 and mixes
 * it in linear light, while standard materials, the trees and the grass mix it in screen light: the town's houses went
 * white at a few hundred metres with clear trees beside them. This mixes it alike everywhere. Import it before any
 * material compiles.
 */
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore'
import '@babylonjs/core/Shaders/ShadersInclude/fogFragment'
import '@babylonjs/core/ShadersWGSL/ShadersInclude/fogFragment'

export const HAZE_GLSL = `#ifdef FOG
float fog=CalcFogFactor();
#ifdef PBR
color.rgb=pow(mix(pow(vFogColor,vec3(1.0/2.2)),pow(max(color.rgb,vec3(0.0)),vec3(1.0/2.2)),fog),vec3(2.2));
#else
color.rgb=mix(vFogColor,color.rgb,fog);
#endif
#endif
`
export const HAZE_WGSL = `#ifdef FOG
var fog: f32=CalcFogFactor();
#ifdef PBR
color=vec4f(pow(mix(pow(uniforms.vFogColor,vec3f(1.0/2.2)),pow(max(color.rgb,vec3f(0.0)),vec3f(1.0/2.2)),fog),vec3f(2.2)),color.a);
#else
color=vec4f(mix(uniforms.vFogColor,color.rgb,fog),color.a);
#endif
#endif
`

export function useEvenHaze(): void {
  ShaderStore.IncludesShadersStore.fogFragment = HAZE_GLSL
  ShaderStore.IncludesShadersStoreWGSL.fogFragment = HAZE_WGSL
}
