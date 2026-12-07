#include "base.h"

extern "C" unsigned char __heap_base;

extern "C" void* memcpy(void* dst, const void* src, size_t n) { __builtin_memcpy(dst, src, n); return dst; }
extern "C" void* memmove(void* dst, const void* src, size_t n) { __builtin_memmove(dst, src, n); return dst; }
extern "C" void* memset(void* dst, int value, size_t n) { __builtin_memset(dst, value, n); return dst; }

Rng rng = {0x1234567u};

namespace {
constexpr int CLASSES = 25;
constexpr size_t HEADER = 16;
uintptr_t heapTop = 0;
uintptr_t heapEnd = 0;
void* freeLists[CLASSES] = {};

void* bump(size_t n) {
  n = (n + 15) & ~(size_t)15;
  if (!heapTop) {
    heapTop = ((uintptr_t)&__heap_base + 15) & ~(uintptr_t)15;
    heapEnd = (uintptr_t)__builtin_wasm_memory_size(0) * 65536u;
  }
  if (heapTop + n > heapEnd) {
    size_t need = (heapTop + n - heapEnd + 65535u) / 65536u;
    if (__builtin_wasm_memory_grow(0, need) == (size_t)-1) __builtin_trap();
    heapEnd += need * 65536u;
  }
  void* p = (void*)heapTop;
  heapTop += n;
  return p;
}

int classFor(size_t n) {
  int c = 0;
  size_t size = 16;
  while (size < n && c < CLASSES - 1) { size <<= 1; c++; }
  return size >= n ? c : -1;
}
}

extern "C" void* malloc(size_t n) {
  if (n == 0) n = 1;
  int c = classFor(n);
  if (c < 0) {
    u8* raw = (u8*)bump(n + HEADER);
    *(u32*)raw = 0xFFFFFFFFu;
    return raw + HEADER;
  }
  if (freeLists[c]) {
    void* p = freeLists[c];
    freeLists[c] = *(void**)p;
    return p;
  }
  u8* raw = (u8*)bump(((size_t)16 << c) + HEADER);
  *(u32*)raw = (u32)c;
  return raw + HEADER;
}

extern "C" void free(void* p) {
  if (!p) return;
  u32 c = *(u32*)((u8*)p - HEADER);
  if (c >= (u32)CLASSES) return;
  *(void**)p = freeLists[c];
  freeLists[c] = p;
}

void* zalloc(size_t n) {
  void* p = malloc(n);
  memset(p, 0, n);
  return p;
}

void* operator new(size_t n) { return zalloc(n); }
void* operator new[](size_t n) { return zalloc(n); }
void operator delete(void* p) noexcept { free(p); }
void operator delete[](void* p) noexcept { free(p); }
void operator delete(void* p, size_t) noexcept { free(p); }
void operator delete[](void* p, size_t) noexcept { free(p); }

extern "C" void __cxa_pure_virtual() { __builtin_trap(); }

Mat4 inverse(const Mat4& a) {
  const float* m = a.m;
  float inv[16];
  inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
  inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
  inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
  inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
  inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
  inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
  inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
  inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
  inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
  inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
  inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
  inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
  inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
  inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
  inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
  inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
  float det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
  Mat4 r;
  float s = det != 0.0f ? 1.0f / det : 0.0f;
  for (int i = 0; i < 16; i++) r.m[i] = inv[i] * s;
  return r;
}

u32 hashString(const char* s, int len) {
  u32 h = 2166136261u;
  for (int i = 0; i < len; i++) { h ^= (u8)s[i]; h *= 16777619u; }
  return h;
}

int textLength(const char* s) {
  int n = 0;
  while (s[n]) n++;
  return n;
}
