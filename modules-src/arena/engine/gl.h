#pragma once
#include "base.h"

enum : u32 {
  GL_DEPTH_BUFFER_BIT = 0x0100, GL_COLOR_BUFFER_BIT = 0x4000,
  GL_POINTS = 0, GL_LINES = 1, GL_TRIANGLES = 4, GL_TRIANGLE_STRIP = 5,
  GL_ZERO = 0, GL_ONE = 1, GL_SRC_ALPHA = 0x0302, GL_ONE_MINUS_SRC_ALPHA = 0x0303, GL_DST_COLOR = 0x0306,
  GL_FUNC_ADD = 0x8006, GL_MAX = 0x8008,
  GL_ARRAY_BUFFER = 0x8892, GL_ELEMENT_ARRAY_BUFFER = 0x8893, GL_STATIC_DRAW = 0x88E4, GL_DYNAMIC_DRAW = 0x88E8, GL_STREAM_DRAW = 0x88E0,
  GL_FRONT = 0x0404, GL_BACK = 0x0405, GL_CULL_FACE = 0x0B44, GL_BLEND = 0x0BE2, GL_DEPTH_TEST = 0x0B71, GL_SCISSOR_TEST = 0x0C11,
  GL_POLYGON_OFFSET_FILL = 0x8037,
  GL_NEVER = 0x0200, GL_LESS = 0x0201, GL_EQUAL = 0x0202, GL_LEQUAL = 0x0203, GL_GREATER = 0x0204, GL_ALWAYS = 0x0207,
  GL_BYTE = 0x1400, GL_UNSIGNED_BYTE = 0x1401, GL_SHORT = 0x1402, GL_UNSIGNED_SHORT = 0x1403, GL_INT = 0x1404, GL_UNSIGNED_INT = 0x1405, GL_FLOAT = 0x1406, GL_HALF_FLOAT = 0x140B,
  GL_DEPTH_COMPONENT = 0x1902, GL_RED = 0x1903, GL_RG = 0x8227, GL_RGB = 0x1907, GL_RGBA = 0x1908,
  GL_TEXTURE_2D = 0x0DE1, GL_TEXTURE_CUBE_MAP = 0x8513, GL_TEXTURE_CUBE_MAP_POSITIVE_X = 0x8515, GL_TEXTURE_2D_ARRAY = 0x8C1A,
  GL_TEXTURE_MAG_FILTER = 0x2800, GL_TEXTURE_MIN_FILTER = 0x2801, GL_TEXTURE_WRAP_S = 0x2802, GL_TEXTURE_WRAP_T = 0x2803, GL_TEXTURE_WRAP_R = 0x8072,
  GL_TEXTURE_COMPARE_MODE = 0x884C, GL_TEXTURE_COMPARE_FUNC = 0x884D, GL_COMPARE_REF_TO_TEXTURE = 0x884E,
  GL_TEXTURE_MAX_LEVEL = 0x813D, GL_TEXTURE_BASE_LEVEL = 0x813C,
  GL_NEAREST = 0x2600, GL_LINEAR = 0x2601, GL_LINEAR_MIPMAP_LINEAR = 0x2703, GL_LINEAR_MIPMAP_NEAREST = 0x2701,
  GL_REPEAT = 0x2901, GL_CLAMP_TO_EDGE = 0x812F, GL_MIRRORED_REPEAT = 0x8370,
  GL_RGBA8 = 0x8058, GL_SRGB8_ALPHA8 = 0x8C43, GL_RGBA16F = 0x881A, GL_RGB16F = 0x881B, GL_R11F_G11F_B10F = 0x8C3A, GL_R8 = 0x8229, GL_RG8 = 0x822B, GL_R16F = 0x822D, GL_RG16F = 0x822F,
  GL_DEPTH_COMPONENT24 = 0x81A6, GL_DEPTH_COMPONENT32F = 0x8CAC,
  GL_FRAMEBUFFER = 0x8D40, GL_READ_FRAMEBUFFER = 0x8CA8, GL_DRAW_FRAMEBUFFER = 0x8CA9,
  GL_COLOR_ATTACHMENT0 = 0x8CE0, GL_DEPTH_ATTACHMENT = 0x8D00, GL_NONE = 0,
  GL_VERTEX_SHADER = 0x8B31, GL_FRAGMENT_SHADER = 0x8B30,
};

IMPORT(glCreateShader) u32 glCreateShader(u32 type);
IMPORT(glShaderSource) void glShaderSource(u32 shader, const char* text, int length);
IMPORT(glCompileShader) int glCompileShader(u32 shader);
IMPORT(glCreateProgram) u32 glCreateProgram();
IMPORT(glAttachShader) void glAttachShader(u32 program, u32 shader);
IMPORT(glBindAttribLocation) void glBindAttribLocation(u32 program, u32 index, const char* name, int length);
IMPORT(glLinkProgram) int glLinkProgram(u32 program, const char* label, int length);
IMPORT(glUseProgram) void glUseProgram(u32 program);
IMPORT(glGetUniformLocation) u32 glGetUniformLocation(u32 program, const char* name, int length);
IMPORT(glUniform1i) void glUniform1i(u32 location, int v);
IMPORT(glUniform1f) void glUniform1f(u32 location, float v);
IMPORT(glUniform2f) void glUniform2f(u32 location, float x, float y);
IMPORT(glUniform3f) void glUniform3f(u32 location, float x, float y, float z);
IMPORT(glUniform4f) void glUniform4f(u32 location, float x, float y, float z, float w);
IMPORT(glUniform3fv) void glUniform3fv(u32 location, int count, const float* v);
IMPORT(glUniform4fv) void glUniform4fv(u32 location, int count, const float* v);
IMPORT(glUniformMatrix4fv) void glUniformMatrix4fv(u32 location, int count, const float* v);
IMPORT(glCreateBuffer) u32 glCreateBuffer();
IMPORT(glBindBuffer) void glBindBuffer(u32 target, u32 buffer);
IMPORT(glBufferData) void glBufferData(u32 target, int size, const void* data, u32 usage);
IMPORT(glBufferSubData) void glBufferSubData(u32 target, int offset, const void* data, int size);
IMPORT(glCreateVertexArray) u32 glCreateVertexArray();
IMPORT(glBindVertexArray) void glBindVertexArray(u32 vao);
IMPORT(glEnableVertexAttribArray) void glEnableVertexAttribArray(u32 index);
IMPORT(glDisableVertexAttribArray) void glDisableVertexAttribArray(u32 index);
IMPORT(glVertexAttribPointer) void glVertexAttribPointer(u32 index, int size, u32 type, int normalized, int stride, int offset);
IMPORT(glVertexAttribDivisor) void glVertexAttribDivisor(u32 index, u32 divisor);
IMPORT(glVertexAttrib4f) void glVertexAttrib4f(u32 index, float x, float y, float z, float w);
IMPORT(glDrawElementsInstanced) void glDrawElementsInstanced(u32 mode, int count, u32 type, int offset, int instances);
IMPORT(glDrawArrays) void glDrawArrays(u32 mode, int first, int count);
IMPORT(glDrawArraysInstanced) void glDrawArraysInstanced(u32 mode, int first, int count, int instances);
IMPORT(glCreateTexture) u32 glCreateTexture();
IMPORT(glDeleteTexture) void glDeleteTexture(u32 texture);
IMPORT(glActiveTexture) void glActiveTexture(u32 unit);
IMPORT(glBindTexture) void glBindTexture(u32 target, u32 texture);
IMPORT(glTexStorage2D) void glTexStorage2D(u32 target, int levels, u32 internalFormat, int width, int height);
IMPORT(glTexStorage3D) void glTexStorage3D(u32 target, int levels, u32 internalFormat, int width, int height, int depth);
IMPORT(glTexSubImage2D) void glTexSubImage2D(u32 target, int level, int x, int y, int width, int height, u32 format, u32 type, const void* data, int bytes);
IMPORT(glTexParameteri) void glTexParameteri(u32 target, u32 name, int value);
IMPORT(glTexAnisotropy) void glTexAnisotropy(u32 target, float amount);
IMPORT(glGenerateMipmap) void glGenerateMipmap(u32 target);
IMPORT(glCreateFramebuffer) u32 glCreateFramebuffer();
IMPORT(glBindFramebuffer) void glBindFramebuffer(u32 target, u32 framebuffer);
IMPORT(glFramebufferTexture2D) void glFramebufferTexture2D(u32 target, u32 attachment, u32 textarget, u32 texture, int level);
IMPORT(glFramebufferTextureLayer) void glFramebufferTextureLayer(u32 target, u32 attachment, u32 texture, int level, int layer);
IMPORT(glDrawBuffers) void glDrawBuffers(int count);
IMPORT(glBlitFramebuffer) void glBlitFramebuffer(int sx0, int sy0, int sx1, int sy1, int dx0, int dy0, int dx1, int dy1, u32 mask, u32 filter);
IMPORT(glCheckFramebuffer) int glCheckFramebuffer(const char* label, int length);
IMPORT(glViewport) void glViewport(int x, int y, int width, int height);
IMPORT(glClearColor) void glClearColor(float r, float g, float b, float a);
IMPORT(glClearDepth) void glClearDepth(float depth);
IMPORT(glClear) void glClear(u32 mask);
IMPORT(glEnable) void glEnable(u32 cap);
IMPORT(glDisable) void glDisable(u32 cap);
IMPORT(glBlendFunc) void glBlendFunc(u32 src, u32 dst);
IMPORT(glBlendFuncSeparate) void glBlendFuncSeparate(u32 srcRgb, u32 dstRgb, u32 srcAlpha, u32 dstAlpha);
IMPORT(glBlendEquation) void glBlendEquation(u32 mode);
IMPORT(glDepthFunc) void glDepthFunc(u32 func);
IMPORT(glDepthMask) void glDepthMask(int flag);
IMPORT(glColorMask) void glColorMask(int r, int g, int b, int a);
IMPORT(glCullFace) void glCullFace(u32 mode);
IMPORT(glPolygonOffset) void glPolygonOffset(float factor, float units);

inline void glUniformMat4(u32 location, const Mat4& m) { glUniformMatrix4fv(location, 1, m.m); }
