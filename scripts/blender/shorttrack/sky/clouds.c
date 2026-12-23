#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <pthread.h>
#define N 128
#define THREADS 2
static float low[N * N * N], high[N * N * N], cover[1024 * 1024];
static int W, H, night;
static float vbot, *base, *out, sun[3];
static float fr(float x) { return x - floorf(x); }
static float clamp(float x, float a, float b) { return x < a ? a : x > b ? b : x; }
static float smooth(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
static unsigned hash(int x, int y, int z, int s) { unsigned h = x * 374761393u + y * 668265263u + z * 2147483647u + s * 1274126177u; h = (h ^ (h >> 13)) * 1274126177u; h ^= h >> 16; h *= 2246822519u; return h ^ (h >> 13); }
static float rnd(int x, int y, int z, int s) { return hash(x, y, z, s) / 4294967296.f; }
static int wrap(int a, int n) { a %= n; return a < 0 ? a + n : a; }
static float worley(float x, float y, float z, int f, int s) {
  x *= f; y *= f; z *= f; int ix = floorf(x), iy = floorf(y), iz = floorf(z); float best = 9;
  for (int k = -1; k < 2; k++) for (int j = -1; j < 2; j++) for (int i = -1; i < 2; i++) {
    int a = wrap(ix + i, f), b = wrap(iy + j, f), c = wrap(iz + k, f);
    float dx = ix + i + rnd(a, b, c, s) - x, dy = iy + j + rnd(a, b, c, s + 1) - y, dz = iz + k + rnd(a, b, c, s + 2) - z, d = dx * dx + dy * dy + dz * dz;
    if (d < best) best = d; }
  return 1 - clamp(sqrtf(best), 0, 1); }
static float value(float x, float y, float z, int f, int s) {
  x *= f; y *= f; z *= f; int ix = floorf(x), iy = floorf(y), iz = floorf(z); float u = x - ix, v = y - iy, w = z - iz, r = 0;
  u = u * u * u * (u * (u * 6 - 15) + 10); v = v * v * v * (v * (v * 6 - 15) + 10); w = w * w * w * (w * (w * 6 - 15) + 10);
  for (int k = 0; k < 2; k++) for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++)
    r += rnd(wrap(ix + i, f), wrap(iy + j, f), wrap(iz + k, f), s) * (i ? u : 1 - u) * (j ? v : 1 - v) * (k ? w : 1 - w);
  return r; }
static float tex3(const float *t, float x, float y, float z) {
  x = fr(x) * N; y = fr(y) * N; z = fr(z) * N; int a = (int)x & (N - 1), b = (int)y & (N - 1), c = (int)z & (N - 1), a1 = (a + 1) & (N - 1), b1 = (b + 1) & (N - 1), c1 = (c + 1) & (N - 1);
  float u = x - (int)x, v = y - (int)y, w = z - (int)z;
#define T(i, j, k) t[((k) * N + (j)) * N + (i)]
  float p = (T(a, b, c) * (1 - u) + T(a1, b, c) * u) * (1 - v) + (T(a, b1, c) * (1 - u) + T(a1, b1, c) * u) * v;
  float q = (T(a, b, c1) * (1 - u) + T(a1, b, c1) * u) * (1 - v) + (T(a, b1, c1) * (1 - u) + T(a1, b1, c1) * u) * v;
  return p * (1 - w) + q * w; }
static float cov(float x, float z) { x = fr(x) * 1024; z = fr(z) * 1024; int a = (int)x & 1023, b = (int)z & 1023, a1 = (a + 1) & 1023, b1 = (b + 1) & 1023; float u = x - (int)x, v = z - (int)z;
  return (cover[b * 1024 + a] * (1 - u) + cover[b * 1024 + a1] * u) * (1 - v) + (cover[b1 * 1024 + a] * (1 - u) + cover[b1 * 1024 + a1] * u) * v; }
static const float R = 640000, C0 = 1500, C1 = 2700;
static float density(float x, float alt, float z, int fine) {
  float h = (alt - C0) / (C1 - C0); if (h <= 0 || h >= 1) return 0;
  float c = cov(x / 26000 + .71f, z / 26000 + .13f), top = clamp(.25f + c * .85f, .1f, 1);
  float shape = smooth(0, .06f, h) * (1 - smooth(top * .45f, top, h));
  float n = tex3(low, x / 3600, alt / 3600, z / 3600) * .68f + tex3(low, x / 1300 + .3f, alt / 1300, z / 1300) * .32f;
  float d = clamp((n * shape - (1 - c * .92f)) / (c * .92f + .02f), 0, 1); if (d <= 0) return 0;
  if (fine) { float e = tex3(high, x / 620, alt / 620, z / 620) * .7f + tex3(high, x / 210, alt / 210, z / 210) * .3f; e = h < .25f ? e * (h * 4) + (1 - e) * (1 - h * 4) : e; d = clamp((d - (1 - e) * .42f) / .58f, 0, 1); }
  return d * (.5f + h); }
static float hg(float c, float g) { return (1 - g * g) / (12.566f * powf(1 + g * g - 2 * g * c, 1.5f)); }
static float shell(float dy, float a) { float b = R * dy; return -b + sqrtf(b * b + 2 * R * a + a * a); }
static void *work(void *arg) {
  int id = (int)(long)arg;
  for (int y = id; y < H; y += THREADS) for (int x = 0; x < W; x++) {
    float phi = (x + .5f) / W * 6.2831853f, th = (y + .5f) / H * vbot * 3.14159265f, dy = cosf(th), dx = sinf(th) * cosf(phi), dz = sinf(th) * sinf(phi);
    float *o = out + (y * W + x) * 3, *b = base + (y * W + x) * 3; float el = dy < .012f ? .012f : dy;
    float cs = dx * sun[0] + dy * sun[1] + dz * sun[2], Tr = 1, L[3] = {0, 0, 0}, dist = 0, wsum = 0;
    float t0 = shell(el, C0), t1 = shell(el, C1); if (t1 > 90000) t1 = 90000;
    float sc[3] = {8.6f, 7.7f, 6.4f}, amb[3] = {1.0f, 1.18f, 1.45f};
    if (night) { sc[0] = .012f; sc[1] = .015f; sc[2] = .022f; amb[0] = .017f; amb[1] = .015f; amb[2] = .018f; }
    if (t0 < 90000) {
      int steps = 150; float dt = (t1 - t0) / steps, t = t0 + dt * (dy < .012f ? .5f : rnd(x, y, 0, 5)), ph = .7f * hg(cs, .62f) + .3f * hg(cs, -.18f) + .02f;
      for (int i = 0; i < steps && Tr > .01f; i++, t += dt) {
        float px = dx * t, pz = dz * t, py = el * t, alt = sqrtf((R + py) * (R + py) + px * px + pz * pz) - R, d = density(px, alt, pz, 1);
        if (d <= 0) continue;
        float od = 0, s = 45, l = 0; for (int k = 0; k < 6; k++) { l += s; od += density(px + sun[0] * l, alt + sun[1] * l, pz + sun[2] * l, k < 3) * s; s *= 1.8f; }
        float sig = d * .032f, h = (alt - C0) / (C1 - C0), be = expf(-od * .02f) * .62f + expf(-od * .0035f) * .38f, pw = 1 - expf(-od * .05f - d * 3) * .55f;
        float a = 1 - expf(-sig * dt);
        for (int c = 0; c < 3; c++) L[c] += Tr * a * (sc[c] * be * pw * (ph * 2.2f + .16f) + amb[c] * (night ? 1.15f - h : .52f + .6f * h));
        wsum += Tr * a; dist += Tr * a * t; Tr *= 1 - a; } }
    float ci = 0; if (dy > .02f) { float t = shell(dy, 9000), px = dx * t, pz = dz * t; float q = tex3(low, px / 60000, .3f, pz / 17000) * .5f + tex3(high, px / 21000 + pz / 40000, .7f, pz / 6000) * .3f + tex3(high, px / 7000, .2f, pz / 2100) * .2f; ci = smooth(.45f, .9f, q) * smooth(.02f, .25f, dy) * .5f; }
    float fade = wsum > 0 ? expf(-dist / wsum / 34000) : 1;
    for (int c = 0; c < 3; c++) { float sky = b[c] * (1 - ci) + ci * (night ? .02f : 1.5f + 3.f * hg(cs, .7f)) * (c == 2 && !night ? 1.04f : 1);
      o[c] = sky * Tr + (L[c] * fade + sky * (1 - Tr) * (1 - fade)); } }
  return 0; }
int main(int c, char **v) {
  W = atoi(v[1]); H = atoi(v[2]); vbot = atof(v[3]); sun[0] = atof(v[4]); sun[1] = atof(v[5]); sun[2] = atof(v[6]); night = atoi(v[7]); float amount = atof(v[8]);
  base = malloc(sizeof(float) * W * H * 3); out = malloc(sizeof(float) * W * H * 3); FILE *f = fopen(v[9], "rb"); if (!f || fread(base, 12, W * H, f) != (size_t)(W * H)) return 1; fclose(f);
  for (int k = 0; k < N; k++) for (int j = 0; j < N; j++) for (int i = 0; i < N; i++) { float x = i / (float)N, y = j / (float)N, z = k / (float)N;
    float p = value(x, y, z, 4, 1) * .5f + value(x, y, z, 8, 2) * .3f + value(x, y, z, 16, 3) * .2f, w = worley(x, y, z, 5, 7) * .6f + worley(x, y, z, 10, 11) * .28f + worley(x, y, z, 20, 17) * .12f;
    low[(k * N + j) * N + i] = clamp(w * .62f + p * .62f - .02f, 0, 1); high[(k * N + j) * N + i] = worley(x, y, z, 6, 21) * .6f + worley(x, y, z, 12, 25) * .28f + worley(x, y, z, 24, 31) * .12f; }
  for (int j = 0; j < 1024; j++) for (int i = 0; i < 1024; i++) { float x = i / 1024.f, z = j / 1024.f, n = value(x, .5f, z, 9, 41) * .42f + value(x, .5f, z, 21, 42) * .38f + value(x, .5f, z, 43, 43) * .2f; cover[j * 1024 + i] = clamp(smooth(.43f, .78f, n) * amount, 0, .97f); }
  pthread_t t[THREADS]; for (long i = 0; i < THREADS; i++) pthread_create(t + i, 0, work, (void *)i); for (int i = 0; i < THREADS; i++) pthread_join(t[i], 0);
  f = fopen(v[10], "wb"); fwrite(out, 12, W * H, f); fclose(f); return 0; }
