#pragma once

#define GLSL_HEADER "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler2DArray;\nprecision highp sampler2DArrayShadow;\nprecision highp samplerCube;\n"

extern const char* SHADER_COMMON;
extern const char* ATMOSPHERE;
extern const char* MESH_VS;
extern const char* DEPTH_FS;
extern const char* PREPASS_FS;
extern const char* LIT_FS_BODY;
extern const char* SKY_VS;
extern const char* SKYCUBE_FS;
extern const char* PREFILTER_FS;
extern const char* SKY_FS;
extern const char* BAKE_VS;
extern const char* BAKE_FS;
extern const char* CLOUD_FS;
extern const char* FULL_VS;
extern const char* SSAO_FS;
extern const char* BLUR_FS;
extern const char* DOWN_FS;
extern const char* UP_FS;
extern const char* SHAFT_MASK_FS;
extern const char* SHAFT_FS;
extern const char* COMPOSITE_FS;
extern const char* FXAA_FS;
extern const char* PARTICLE_VS;
extern const char* PARTICLE_FS;
extern const char* RIBBON_VS;
extern const char* RIBBON_FS;
extern const char* DECAL_VS;
extern const char* DECAL_FS;
extern const char* MARK_VS;
extern const char* MARK_FS;
