#include "engine.h"

Array<GpuMesh> meshes;
Array<Material> materials;
Model models[MAX_MODELS];

float ruledRoughness(float rough) { return 1.0f - 0.15f * (1.0f - clampf(rough, 0.0f, 1.0f)); }

static Vertex makeVertex(const Vec3& p, const Vec3& n, float u, float v) {
  Vertex vertex;
  vertex.px = p.x; vertex.py = p.y; vertex.pz = p.z;
  vertex.nx = n.x; vertex.ny = n.y; vertex.nz = n.z;
  vertex.u = u; vertex.v = v;
  vertex.tx = 1; vertex.ty = 0; vertex.tz = 0; vertex.tw = 1;
  return vertex;
}

void MeshBuilder::quad(const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d, const Vec3& n, const Vec3&, float u0, float v0, float u1, float v1) {
  u32 base = (u32)vertices.count;
  vertices.push(makeVertex(a, n, u0, v0));
  vertices.push(makeVertex(b, n, u1, v0));
  vertices.push(makeVertex(c, n, u1, v1));
  vertices.push(makeVertex(d, n, u0, v1));
  bool flip = dot(cross(b - a, c - a), n) < 0.0f;
  if (flip) {
    indices.push(base); indices.push(base + 2); indices.push(base + 1);
    indices.push(base); indices.push(base + 3); indices.push(base + 2);
  } else {
    indices.push(base); indices.push(base + 1); indices.push(base + 2);
    indices.push(base); indices.push(base + 2); indices.push(base + 3);
  }
}

static float axisOf(const Vec3& v, int i) { return i == 0 ? v.x : (i == 1 ? v.y : v.z); }
static Vec3 withAxes(int i, float vi, int j, float vj, int k, float vk) {
  float c[3];
  c[i] = vi; c[j] = vj; c[k] = vk;
  return {c[0], c[1], c[2]};
}
static Vec3 unitAxis(int i, float s) { return withAxes(i, s, (i + 1) % 3, 0.0f, (i + 2) % 3, 0.0f); }

void MeshBuilder::box(const Mat4& m, const Vec3& size, float tile, float bevel) {
  Vec3 h = size * 0.5f;
  float minHalf = minf(h.x, minf(h.y, h.z));
  float b = minf(bevel, minHalf * 0.45f);
  if (b < 0.004f) b = 0.0f;
  Vec3 hi = {h.x - b, h.y - b, h.z - b};
  int start = vertices.count;
  for (int axis = 0; axis < 3; axis++) {
    int ua = axis == 0 ? 2 : 0;
    int va = axis == 1 ? 2 : 1;
    for (int s = -1; s <= 1; s += 2) {
      float f = s * axisOf(h, axis);
      float uh = axisOf(hi, ua), vh = axisOf(hi, va);
      Vec3 p0 = withAxes(axis, f, ua, -uh, va, -vh);
      Vec3 p1 = withAxes(axis, f, ua, uh, va, -vh);
      Vec3 p2 = withAxes(axis, f, ua, uh, va, vh);
      Vec3 p3 = withAxes(axis, f, ua, -uh, va, vh);
      float ou = axisOf(h, ua), ov = axisOf(h, va);
      float u0 = (-uh + ou) / tile, u1 = (uh + ou) / tile, v0 = (-vh + ov) / tile, v1 = (vh + ov) / tile;
      if (axis == 1 && s < 0) { u0 = -u0; u1 = -u1; }
      quad(p0, p1, p2, p3, unitAxis(axis, (float)s), {}, u0, v0, u1, v1);
    }
  }
  if (b > 0.0f) {
    for (int i = 0; i < 3; i++) {
      for (int j = i + 1; j < 3; j++) {
        int k = 3 - i - j;
        for (int si = -1; si <= 1; si += 2) {
          for (int sj = -1; sj <= 1; sj += 2) {
            float kh = axisOf(hi, k);
            Vec3 a = withAxes(i, si * axisOf(h, i), j, sj * axisOf(hi, j), k, -kh);
            Vec3 bb = withAxes(i, si * axisOf(hi, i), j, sj * axisOf(h, j), k, -kh);
            Vec3 c = withAxes(i, si * axisOf(hi, i), j, sj * axisOf(h, j), k, kh);
            Vec3 d = withAxes(i, si * axisOf(h, i), j, sj * axisOf(hi, j), k, kh);
            Vec3 n = normalize(unitAxis(i, (float)si) + unitAxis(j, (float)sj));
            float ok = axisOf(h, k);
            quad(a, bb, c, d, n, {}, 0.0f, (-kh + ok) / tile, b * 1.41f / tile, (kh + ok) / tile);
          }
        }
      }
    }
    for (int sx = -1; sx <= 1; sx += 2) {
      for (int sy = -1; sy <= 1; sy += 2) {
        for (int sz = -1; sz <= 1; sz += 2) {
          Vec3 a = {sx * h.x, sy * hi.y, sz * hi.z};
          Vec3 bb = {sx * hi.x, sy * h.y, sz * hi.z};
          Vec3 c = {sx * hi.x, sy * hi.y, sz * h.z};
          Vec3 n = normalize(v3((float)sx, (float)sy, (float)sz));
          u32 base = (u32)vertices.count;
          vertices.push(makeVertex(a, n, 0, 0));
          vertices.push(makeVertex(bb, n, 0.01f, 0));
          vertices.push(makeVertex(c, n, 0, 0.01f));
          if (dot(cross(bb - a, c - a), n) < 0.0f) { indices.push(base); indices.push(base + 2); indices.push(base + 1); }
          else { indices.push(base); indices.push(base + 1); indices.push(base + 2); }
        }
      }
    }
  }
  for (int i = start; i < vertices.count; i++) {
    Vertex& v = vertices[i];
    Vec3 p = m.point(v3(v.px, v.py, v.pz));
    Vec3 n = normalize(m.dir(v3(v.nx, v.ny, v.nz)));
    v.px = p.x; v.py = p.y; v.pz = p.z;
    v.nx = n.x; v.ny = n.y; v.nz = n.z;
  }
}

void MeshBuilder::cylinder(const Mat4& m, float radius, float height, int segments, float tile, bool caps) {
  int start = vertices.count;
  float half = height * 0.5f;
  u32 base = (u32)vertices.count;
  for (int i = 0; i <= segments; i++) {
    float a = TWO_PI * (float)i / (float)segments;
    Vec3 n = {m_cos(a), 0.0f, m_sin(a)};
    float u = a * radius / tile;
    vertices.push(makeVertex(v3(n.x * radius, -half, n.z * radius), n, u, 0.0f));
    vertices.push(makeVertex(v3(n.x * radius, half, n.z * radius), n, u, height / tile));
  }
  for (int i = 0; i < segments; i++) {
    u32 a = base + (u32)i * 2;
    indices.push(a); indices.push(a + 1); indices.push(a + 3);
    indices.push(a); indices.push(a + 3); indices.push(a + 2);
  }
  if (caps) {
    for (int s = -1; s <= 1; s += 2) {
      u32 center = (u32)vertices.count;
      Vec3 n = {0.0f, (float)s, 0.0f};
      vertices.push(makeVertex(v3(0, s * half, 0), n, 0.5f, 0.5f));
      for (int i = 0; i <= segments; i++) {
        float a = TWO_PI * (float)i / (float)segments;
        vertices.push(makeVertex(v3(m_cos(a) * radius, s * half, m_sin(a) * radius), n, 0.5f + m_cos(a) * radius / tile, 0.5f + m_sin(a) * radius / tile));
      }
      for (int i = 0; i < segments; i++) {
        if (s > 0) { indices.push(center); indices.push(center + 2 + i); indices.push(center + 1 + i); }
        else { indices.push(center); indices.push(center + 1 + i); indices.push(center + 2 + i); }
      }
    }
  }
  for (int i = start; i < vertices.count; i++) {
    Vertex& v = vertices[i];
    Vec3 p = m.point(v3(v.px, v.py, v.pz));
    Vec3 n = normalize(m.dir(v3(v.nx, v.ny, v.nz)));
    v.px = p.x; v.py = p.y; v.pz = p.z; v.nx = n.x; v.ny = n.y; v.nz = n.z;
  }
}

static void latLong(MeshBuilder& b, const Mat4& m, float radius, float stretch, int segments, int rings) {
  int start = b.vertices.count;
  u32 base = (u32)b.vertices.count;
  for (int r = 0; r <= rings; r++) {
    float t = (float)r / (float)rings;
    float phi = PI * t;
    float y = m_cos(phi);
    float ring = m_sin(phi);
    float offset = stretch > 0.0f ? (r <= rings / 2 ? stretch * 0.5f : -stretch * 0.5f) : 0.0f;
    for (int s = 0; s <= segments; s++) {
      float a = TWO_PI * (float)s / (float)segments;
      Vec3 n = {m_cos(a) * ring, y, m_sin(a) * ring};
      b.vertices.push(makeVertex(v3(n.x * radius, n.y * radius + offset, n.z * radius), n, (float)s / (float)segments, t));
    }
  }
  int row = segments + 1;
  for (int r = 0; r < rings; r++) {
    for (int s = 0; s < segments; s++) {
      u32 a = base + (u32)(r * row + s);
      u32 c = a + (u32)row;
      b.indices.push(a); b.indices.push(a + 1); b.indices.push(c + 1);
      b.indices.push(a); b.indices.push(c + 1); b.indices.push(c);
    }
  }
  for (int i = start; i < b.vertices.count; i++) {
    Vertex& v = b.vertices[i];
    Vec3 p = m.point(v3(v.px, v.py, v.pz));
    Vec3 n = normalize(m.dir(v3(v.nx, v.ny, v.nz)));
    v.px = p.x; v.py = p.y; v.pz = p.z; v.nx = n.x; v.ny = n.y; v.nz = n.z;
  }
}

void MeshBuilder::sphere(const Mat4& m, float radius, int segments, int rings) { latLong(*this, m, radius, 0.0f, segments, rings); }
void MeshBuilder::capsule(const Mat4& m, float radius, float height, int segments) {
  int rings = segments / 2;
  if (rings % 2) rings++;
  latLong(*this, m, radius, maxf(0.0f, height - 2.0f * radius), segments, rings);
}

void MeshBuilder::torus(const Mat4& m, float radius, float tube, int segments, int sides) {
  int start = vertices.count;
  u32 base = (u32)vertices.count;
  for (int i = 0; i <= segments; i++) {
    float a = TWO_PI * (float)i / (float)segments;
    Vec3 dir = {m_cos(a), 0.0f, m_sin(a)};
    for (int j = 0; j <= sides; j++) {
      float b = TWO_PI * (float)j / (float)sides;
      Vec3 n = dir * m_cos(b) + v3(0, m_sin(b), 0);
      Vec3 p = dir * radius + n * tube;
      vertices.push(makeVertex(p, n, (float)i / (float)segments * 8.0f, (float)j / (float)sides));
    }
  }
  int row = sides + 1;
  for (int i = 0; i < segments; i++) {
    for (int j = 0; j < sides; j++) {
      u32 a = base + (u32)(i * row + j);
      u32 c = a + (u32)row;
      indices.push(a); indices.push(c); indices.push(c + 1);
      indices.push(a); indices.push(c + 1); indices.push(a + 1);
    }
  }
  for (int i = start; i < vertices.count; i++) {
    Vertex& v = vertices[i];
    Vec3 p = m.point(v3(v.px, v.py, v.pz));
    Vec3 n = normalize(m.dir(v3(v.nx, v.ny, v.nz)));
    v.px = p.x; v.py = p.y; v.pz = p.z; v.nx = n.x; v.ny = n.y; v.nz = n.z;
  }
}

void MeshBuilder::disc(const Mat4& m, float radius, int segments, float wobble) {
  int start = vertices.count;
  u32 base = (u32)vertices.count;
  Vec3 up = {0, 1, 0};
  vertices.push(makeVertex(v3(0, 0.008f, 0), up, 0.5f, 0.5f));
  for (int ring = 1; ring <= 2; ring++) {
    for (int i = 0; i < segments; i++) {
      float a = TWO_PI * (float)i / (float)segments;
      float w = 1.0f + wobble * (m_sin(a * 3.0f + 0.7f) * 0.16f + m_sin(a * 7.0f + 2.1f) * 0.09f + m_sin(a * 13.0f) * 0.04f);
      float r = (ring == 1 ? 0.62f : 1.0f) * w * radius;
      vertices.push(makeVertex(v3(m_cos(a) * r, ring == 1 ? 0.006f : 0.0f, m_sin(a) * r), up, 0.5f + m_cos(a) * 0.5f, 0.5f + m_sin(a) * 0.5f));
    }
  }
  for (int i = 0; i < segments; i++) {
    u32 next = (u32)((i + 1) % segments);
    u32 ci = (u32)i;
    indices.push(base); indices.push(base + 1 + next); indices.push(base + 1 + ci);
    indices.push(base + 1 + ci); indices.push(base + 1 + next); indices.push(base + 1 + segments + ci);
    indices.push(base + 1 + next); indices.push(base + 1 + segments + next); indices.push(base + 1 + segments + ci);
  }
  for (int i = start; i < vertices.count; i++) {
    Vertex& v = vertices[i];
    Vec3 p = m.point(v3(v.px, v.py, v.pz));
    v.px = p.x; v.py = p.y; v.pz = p.z;
  }
}

void MeshBuilder::append(const MeshBuilder& other, const Mat4& m) {
  u32 base = (u32)vertices.count;
  for (int i = 0; i < other.vertices.count; i++) {
    Vertex v = other.vertices[i];
    Vec3 p = m.point(v3(v.px, v.py, v.pz));
    Vec3 n = normalize(m.dir(v3(v.nx, v.ny, v.nz)));
    v.px = p.x; v.py = p.y; v.pz = p.z; v.nx = n.x; v.ny = n.y; v.nz = n.z;
    vertices.push(v);
  }
  for (int i = 0; i < other.indices.count; i++) indices.push(base + other.indices[i]);
}

void MeshBuilder::computeTangents() {
  int n = vertices.count;
  Vec3* tan = makeArray<Vec3>((size_t)n);
  Vec3* bit = makeArray<Vec3>((size_t)n);
  for (int i = 0; i + 2 < indices.count; i += 3) {
    u32 ia = indices[i], ib = indices[i + 1], ic = indices[i + 2];
    const Vertex& a = vertices[ia];
    const Vertex& b = vertices[ib];
    const Vertex& c = vertices[ic];
    Vec3 e1 = {b.px - a.px, b.py - a.py, b.pz - a.pz};
    Vec3 e2 = {c.px - a.px, c.py - a.py, c.pz - a.pz};
    float du1 = b.u - a.u, dv1 = b.v - a.v, du2 = c.u - a.u, dv2 = c.v - a.v;
    float det = du1 * dv2 - du2 * dv1;
    if (absf(det) < 1e-12f) continue;
    float r = 1.0f / det;
    Vec3 t = (e1 * dv2 - e2 * dv1) * r;
    Vec3 bt = (e2 * du1 - e1 * du2) * r;
    tan[ia] += t; tan[ib] += t; tan[ic] += t;
    bit[ia] += bt; bit[ib] += bt; bit[ic] += bt;
  }
  for (int i = 0; i < n; i++) {
    Vertex& v = vertices[i];
    Vec3 nn = {v.nx, v.ny, v.nz};
    Vec3 t = tan[i] - nn * dot(nn, tan[i]);
    if (lengthSq(t) < 1e-12f) {
      Vec3 ref = absf(nn.y) < 0.99f ? v3(0, 1, 0) : v3(1, 0, 0);
      t = cross(ref, nn);
    }
    t = normalize(t);
    float w = dot(cross(nn, t), bit[i]) < 0.0f ? -1.0f : 1.0f;
    v.tx = t.x; v.ty = t.y; v.tz = t.z; v.tw = w;
  }
  free(tan);
  free(bit);
}

int uploadMeshRaw(const Vertex* vertices, int vertexCount, const u32* indices, int indexCount) {
  GpuMesh mesh = {};
  mesh.vao = glCreateVertexArray();
  glBindVertexArray(mesh.vao);
  mesh.vbo = glCreateBuffer();
  glBindBuffer(GL_ARRAY_BUFFER, mesh.vbo);
  glBufferData(GL_ARRAY_BUFFER, vertexCount * (int)sizeof(Vertex), vertices, GL_STATIC_DRAW);
  mesh.ibo = glCreateBuffer();
  glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, mesh.ibo);
  glBufferData(GL_ELEMENT_ARRAY_BUFFER, indexCount * 4, indices, GL_STATIC_DRAW);
  int stride = (int)sizeof(Vertex);
  glEnableVertexAttribArray(0); glVertexAttribPointer(0, 3, GL_FLOAT, 0, stride, 0);
  glEnableVertexAttribArray(1); glVertexAttribPointer(1, 3, GL_FLOAT, 0, stride, 12);
  glEnableVertexAttribArray(2); glVertexAttribPointer(2, 2, GL_FLOAT, 0, stride, 24);
  glEnableVertexAttribArray(3); glVertexAttribPointer(3, 4, GL_FLOAT, 0, stride, 32);
  glBindVertexArray(0);
  mesh.indexCount = indexCount;
  Vec3 lo = {1e9f, 1e9f, 1e9f}, hi = {-1e9f, -1e9f, -1e9f};
  for (int i = 0; i < vertexCount; i++) {
    Vec3 p = {vertices[i].px, vertices[i].py, vertices[i].pz};
    lo = min3(lo, p);
    hi = max3(hi, p);
  }
  mesh.min = lo;
  mesh.max = hi;
  float slab = lo.x + (hi.x - lo.x) * 0.025f;
  Vec3 sum = {0, 0, 0};
  int tipCount = 0;
  for (int i = 0; i < vertexCount; i++) {
    if (vertices[i].px > slab) continue;
    sum += v3(vertices[i].px, vertices[i].py, vertices[i].pz);
    tipCount++;
  }
  mesh.tip = tipCount ? sum * (1.0f / (float)tipCount) : v3(lo.x, (lo.y + hi.y) * 0.5f, (lo.z + hi.z) * 0.5f);
  meshes.push(mesh);
  return meshes.count - 1;
}

int MeshBuilder::upload() {
  computeTangents();
  return uploadMeshRaw(vertices.data, vertices.count, indices.data, indices.count);
}

Mat4 nodeLocalTRS(const ModelNode& node) { return node.local; }

void drawModel(int slot, const Mat4& root, const Vec4& param, u32 flags, const NodePose* poses, int poseCount, int materialOverride) {
  Model& model = models[slot];
  if (!model.ready) return;
  Mat4 world[64];
  int count = mini(model.nodes.count, 64);
  for (int i = 0; i < count; i++) {
    const ModelNode& node = model.nodes[i];
    Mat4 local = node.local;
    for (int p = 0; p < poseCount; p++) if (poses[p].name == node.name) local = poses[p].local;
    world[i] = (node.parent >= 0 && node.parent < i ? world[node.parent] : root) * local;
    for (int k = 0; k < node.primCount; k++) {
      const ModelPrim& prim = model.prims[node.primStart + k];
      submit(prim.mesh, materialOverride >= 0 ? materialOverride : prim.material, world[i], param, flags);
    }
  }
}

void modelBounds(int slot, Vec3& lo, Vec3& hi) {
  lo = models[slot].min;
  hi = models[slot].max;
}

EXPORT(model_reset) void model_reset(int slot) {
  Model& m = models[slot];
  m.nodes.clear();
  m.prims.clear();
  m.ready = 0;
}

EXPORT(model_node) int model_node(int slot, int parent, const float* trs, const char* name, int nameLength) {
  Model& m = models[slot];
  ModelNode node = {};
  node.parent = parent;
  node.t = {trs[0], trs[1], trs[2]};
  node.q = {trs[3], trs[4], trs[5], trs[6]};
  node.s = {trs[7], trs[8], trs[9]};
  node.local = translation(node.t) * quatMatrix(node.q.x, node.q.y, node.q.z, node.q.w) * scaling(node.s);
  node.name = nameLength > 0 ? hashString(name, nameLength) : 0;
  node.primStart = m.prims.count;
  node.primCount = 0;
  m.nodes.push(node);
  return m.nodes.count - 1;
}

EXPORT(mesh_upload) int mesh_upload(Vertex* vertices, int vertexCount, const u32* indices, int indexCount, int needTangents) {
  if (needTangents) {
    MeshBuilder b;
    b.vertices.data = vertices;
    b.vertices.count = b.vertices.capacity = vertexCount;
    b.indices.data = (u32*)indices;
    b.indices.count = b.indices.capacity = indexCount;
    b.computeTangents();
  }
  return uploadMeshRaw(vertices, vertexCount, indices, indexCount);
}

EXPORT(material_model) int material_model(u32 albedo, u32 normal, u32 orm, float r, float g, float b, float rough, float metal, int doubleSided, float emissive) {
  Material mat = {};
  mat.kind = MK_MODEL;
  mat.tint = {r, g, b};
  mat.roughness = rough;
  mat.metallic = metal;
  mat.specular = 1.0f;
  mat.emissive = {emissive, emissive, emissive};
  mat.normalScale = 1.0f;
  mat.uvScale = 1.0f;
  mat.albedoTex = albedo;
  mat.normalTex = normal;
  mat.ormTex = orm;
  mat.doubleSided = doubleSided;
  mat.glossShare = 0.15f;
  materials.push(mat);
  return materials.count - 1;
}

EXPORT(model_prim) void model_prim(int slot, int nodeIndex, int mesh, int material) {
  Model& m = models[slot];
  ModelNode& node = m.nodes[nodeIndex];
  if (node.primCount == 0) node.primStart = m.prims.count;
  ModelPrim prim = {mesh, material};
  m.prims.push(prim);
  node.primCount++;
}

EXPORT(model_finish) void model_finish(int slot) {
  Model& m = models[slot];
  Mat4 world[64];
  Vec3 lo = {1e9f, 1e9f, 1e9f}, hi = {-1e9f, -1e9f, -1e9f};
  m.muzzle = {1e9f, 0, 0};
  for (int i = 0; i < m.nodes.count && i < 64; i++) {
    const ModelNode& node = m.nodes[i];
    world[i] = (node.parent >= 0 && node.parent < i ? world[node.parent] : Mat4::identity()) * node.local;
    for (int k = 0; k < node.primCount; k++) {
      const GpuMesh& mesh = meshes[m.prims[node.primStart + k].mesh];
      Vec3 tip = world[i].point(mesh.tip);
      if (tip.x < m.muzzle.x) m.muzzle = tip;
      for (int c = 0; c < 8; c++) {
        Vec3 p = {(c & 1) ? mesh.max.x : mesh.min.x, (c & 2) ? mesh.max.y : mesh.min.y, (c & 4) ? mesh.max.z : mesh.min.z};
        Vec3 w = world[i].point(p);
        lo = min3(lo, w);
        hi = max3(hi, w);
      }
    }
  }
  m.min = lo;
  m.max = hi;
  m.ready = 1;
}
