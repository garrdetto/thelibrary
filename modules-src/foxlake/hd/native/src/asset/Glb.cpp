#define CGLTF_IMPLEMENTATION
#include "asset/Glb.h"

#include <cgltf.h>
#include <meshoptimizer.h>

#include <cstring>
#include <memory>

#include "draco/compression/decode.h"

namespace fp {

namespace {

struct Freer { void operator()(cgltf_data* d) const { cgltf_free(d); } };

bool decodeMeshopt(cgltf_data* data, uint32_t& views, std::string& error) {
  for (cgltf_size i = 0; i < data->buffer_views_count; ++i) {
    cgltf_buffer_view& view = data->buffer_views[i];
    if (!view.has_meshopt_compression) continue;
    const cgltf_meshopt_compression& mc = view.meshopt_compression;
    if (!mc.buffer || !mc.buffer->data) { error = "A compressed buffer view has no data."; return false; }
    const uint8_t* source = static_cast<const uint8_t*>(mc.buffer->data) + mc.offset;
    void* result = std::malloc(mc.count * mc.stride);
    if (!result) { error = "Out of memory decoding a model."; return false; }
    int rc = -1;
    switch (mc.mode) {
      case cgltf_meshopt_compression_mode_attributes: rc = meshopt_decodeVertexBuffer(result, mc.count, mc.stride, source, mc.size); break;
      case cgltf_meshopt_compression_mode_triangles: rc = meshopt_decodeIndexBuffer(result, mc.count, mc.stride, source, mc.size); break;
      case cgltf_meshopt_compression_mode_indices: rc = meshopt_decodeIndexSequence(result, mc.count, mc.stride, source, mc.size); break;
      default: break;
    }
    if (rc != 0) { std::free(result); error = "A model's meshopt data is damaged."; return false; }
    switch (mc.filter) {
      case cgltf_meshopt_compression_filter_octahedral: meshopt_decodeFilterOct(result, mc.count, mc.stride); break;
      case cgltf_meshopt_compression_filter_quaternion: meshopt_decodeFilterQuat(result, mc.count, mc.stride); break;
      case cgltf_meshopt_compression_filter_exponential: meshopt_decodeFilterExp(result, mc.count, mc.stride); break;
      default: break;
    }
    view.data = result;  // cgltf frees view.data in cgltf_free
    ++views;
  }
  return true;
}

Mat mapMaterial(const cgltf_material* m) {
  if (!m) return MatPlastic;
  float emissive = m->emissive_factor[0] + m->emissive_factor[1] + m->emissive_factor[2];
  if (m->has_emissive_strength) emissive *= m->emissive_strength.emissive_strength;
  if (emissive > 0.05f) return MatLampGlow;
  if (m->alpha_mode == cgltf_alpha_mode_blend || m->has_transmission) return MatGlassDark;
  if (m->has_clearcoat) return MatCarPaint;
  if (m->has_pbr_metallic_roughness && m->pbr_metallic_roughness.metallic_factor > 0.6f &&
      !m->pbr_metallic_roughness.metallic_roughness_texture.texture) return MatChrome;
  return MatPlastic;
}

Vec3 linearToSrgb(Vec3 c) {
  auto f = [](float v) { v = clamp(v, 0.0f, 1.0f); return v <= 0.0031308f ? v * 12.92f : 1.055f * std::pow(v, 1 / 2.4f) - 0.055f; };
  return {f(c.x), f(c.y), f(c.z)};
}

const DecodedImage* imageFor(const cgltf_data* data, const cgltf_texture* tex, const std::vector<DecodedImage>& images) {
  if (!tex) return nullptr;
  const cgltf_image* img = tex->image ? tex->image : tex->webp_image ? tex->webp_image : tex->basisu_image;
  if (!img) return nullptr;
  const size_t index = size_t(img - data->images);
  return index < images.size() && !images[index].rgba.empty() ? &images[index] : nullptr;
}

Vec3 samplePalette(const DecodedImage& img, float u, float v) {
  u -= std::floor(u);
  v -= std::floor(v);
  const uint32_t x = std::min(img.width - 1, uint32_t(u * img.width)), y = std::min(img.height - 1, uint32_t(v * img.height));
  const uint8_t* p = &img.rgba[(size_t(y) * img.width + x) * 4];
  return {p[0] / 255.0f, p[1] / 255.0f, p[2] / 255.0f};
}

struct Attribs {
  std::vector<Vec3> pos, nrm;
  std::vector<Vec2> uv;
  std::vector<Vec3> col;
  std::vector<uint32_t> idx;
};

bool readAccessors(const cgltf_primitive& prim, Attribs& a) {
  const cgltf_accessor* posAcc = nullptr;
  for (cgltf_size k = 0; k < prim.attributes_count; ++k) if (prim.attributes[k].type == cgltf_attribute_type_position) posAcc = prim.attributes[k].data;
  if (!posAcc) return false;
  const size_t n = posAcc->count;
  a.pos.resize(n);
  for (size_t i = 0; i < n; ++i) cgltf_accessor_read_float(posAcc, i, &a.pos[i].x, 3);
  for (cgltf_size k = 0; k < prim.attributes_count; ++k) {
    const cgltf_attribute& at = prim.attributes[k];
    if (at.type == cgltf_attribute_type_normal) {
      a.nrm.resize(n);
      for (size_t i = 0; i < n; ++i) cgltf_accessor_read_float(at.data, i, &a.nrm[i].x, 3);
    } else if (at.type == cgltf_attribute_type_texcoord && at.index == 0) {
      a.uv.resize(n);
      for (size_t i = 0; i < n; ++i) cgltf_accessor_read_float(at.data, i, &a.uv[i].x, 2);
    } else if (at.type == cgltf_attribute_type_color && at.index == 0) {
      a.col.resize(n);
      float c[4] = {1, 1, 1, 1};
      for (size_t i = 0; i < n; ++i) { cgltf_accessor_read_float(at.data, i, c, cgltf_num_components(at.data->type)); a.col[i] = {c[0], c[1], c[2]}; }
    }
  }
  if (prim.indices) {
    a.idx.resize(prim.indices->count);
    for (size_t i = 0; i < a.idx.size(); ++i) a.idx[i] = uint32_t(cgltf_accessor_read_index(prim.indices, i));
  } else {
    a.idx.resize(n);
    for (size_t i = 0; i < n; ++i) a.idx[i] = uint32_t(i);
  }
  return true;
}

bool readDraco(const cgltf_primitive& prim, const cgltf_accessor* accessors, Attribs& a, std::string& error) {
  const cgltf_draco_mesh_compression& dc = prim.draco_mesh_compression;
  if (!dc.buffer_view || !dc.buffer_view->buffer || !dc.buffer_view->buffer->data) { error = "A Draco primitive has no data."; return false; }
  draco::DecoderBuffer buffer;
  buffer.Init(static_cast<const char*>(dc.buffer_view->buffer->data) + dc.buffer_view->offset, dc.buffer_view->size);
  draco::Decoder decoder;
  auto result = decoder.DecodeMeshFromBuffer(&buffer);
  if (!result.ok()) { error = "A model's Draco data could not be decoded."; return false; }
  const std::unique_ptr<draco::Mesh> mesh = std::move(result).value();
  // cgltf resolves each Draco attribute id as if it were an accessor index, so the id is the offset from the first accessor.
  auto byName = [&](cgltf_attribute_type type, int index) -> const draco::PointAttribute* {
    for (cgltf_size k = 0; k < dc.attributes_count; ++k) {
      const cgltf_attribute& at = dc.attributes[k];
      if (at.type != type || at.index != index || !at.data) continue;
      return mesh->GetAttributeByUniqueId(uint32_t(at.data - accessors));
    }
    return nullptr;
  };
  const draco::PointAttribute* pos = byName(cgltf_attribute_type_position, 0);
  if (!pos) { error = "A Draco primitive has no positions."; return false; }
  const draco::PointAttribute* nrm = byName(cgltf_attribute_type_normal, 0);
  const draco::PointAttribute* uv = byName(cgltf_attribute_type_texcoord, 0);
  const size_t n = mesh->num_points();
  a.pos.resize(n);
  if (nrm) a.nrm.resize(n);
  if (uv) a.uv.resize(n);
  for (draco::PointIndex i(0); i < uint32_t(n); ++i) {
    pos->ConvertValue<float, 3>(pos->mapped_index(i), &a.pos[i.value()].x);
    if (nrm) nrm->ConvertValue<float, 3>(nrm->mapped_index(i), &a.nrm[i.value()].x);
    if (uv) uv->ConvertValue<float, 2>(uv->mapped_index(i), &a.uv[i.value()].x);
  }
  a.idx.reserve(size_t(mesh->num_faces()) * 3);
  for (draco::FaceIndex f(0); f < mesh->num_faces(); ++f) {
    const draco::Mesh::Face& face = mesh->face(f);
    for (int k = 0; k < 3; ++k) a.idx.push_back(face[k].value());
  }
  return true;
}

}

bool glbImages(const uint8_t* bytes, size_t size, std::vector<GlbImageRef>& out, std::string& error) {
  out.clear();
  cgltf_options options{};
  cgltf_data* raw = nullptr;
  if (cgltf_parse(&options, bytes, size, &raw) != cgltf_result_success) { error = "The model is not a valid glTF binary."; return false; }
  std::unique_ptr<cgltf_data, Freer> data(raw);
  for (cgltf_size i = 0; i < data->images_count; ++i) {
    const cgltf_image& img = data->images[i];
    GlbImageRef ref{0, 0, img.mime_type ? img.mime_type : ""};
    if (img.buffer_view && data->bin) {
      ref.offset = uint32_t(static_cast<const uint8_t*>(data->bin) - bytes + img.buffer_view->offset);
      ref.length = uint32_t(img.buffer_view->size);
    }
    out.push_back(ref);
  }
  return true;
}

bool loadGlb(const uint8_t* bytes, size_t size, const std::vector<DecodedImage>& images, Mesh& out, GlbInfo& info, std::string& error) {
  info = GlbInfo{};
  cgltf_options options{};
  cgltf_data* raw = nullptr;
  if (cgltf_parse(&options, bytes, size, &raw) != cgltf_result_success) { error = "The model is not a valid glTF binary."; return false; }
  std::unique_ptr<cgltf_data, Freer> data(raw);
  if (cgltf_load_buffers(&options, data.get(), nullptr) != cgltf_result_success) { error = "The model's buffers could not be read."; return false; }
  if (!decodeMeshopt(data.get(), info.meshoptViews, error)) return false;
  if (cgltf_validate(data.get()) != cgltf_result_success) { error = "The model failed glTF validation."; return false; }

  const cgltf_scene* scene = data->scene ? data->scene : data->scenes_count ? &data->scenes[0] : nullptr;
  std::vector<const cgltf_node*> stack;
  if (scene) for (cgltf_size i = 0; i < scene->nodes_count; ++i) stack.push_back(scene->nodes[i]);
  else for (cgltf_size i = 0; i < data->nodes_count; ++i) if (!data->nodes[i].parent) stack.push_back(&data->nodes[i]);
  while (!stack.empty()) {
    const cgltf_node* node = stack.back();
    stack.pop_back();
    for (cgltf_size i = 0; i < node->children_count; ++i) stack.push_back(node->children[i]);
    if (!node->mesh) continue;
    float world[16];
    cgltf_node_transform_world(node, world);
    Mat4 m;
    std::memcpy(&m.m[0][0], world, sizeof world);
    for (cgltf_size p = 0; p < node->mesh->primitives_count; ++p) {
      const cgltf_primitive& prim = node->mesh->primitives[p];
      if (prim.type != cgltf_primitive_type_triangles) continue;
      Attribs a;
      if (prim.has_draco_mesh_compression) {
        if (!readDraco(prim, data->accessors, a, error)) return false;
        ++info.dracoPrimitives;
      } else if (!readAccessors(prim, a)) continue;
      ++info.primitives;
      const Mat material = mapMaterial(prim.material);
      Vec3 factor{1, 1, 1};
      const DecodedImage* palette = nullptr;
      if (prim.material && prim.material->has_pbr_metallic_roughness) {
        const float* f = prim.material->pbr_metallic_roughness.base_color_factor;
        factor = {f[0], f[1], f[2]};
        palette = imageFor(data.get(), prim.material->pbr_metallic_roughness.base_color_texture.texture, images);
      }
      const bool tintable = material == MatCarPaint;
      const uint32_t base = uint32_t(out.vertices.size());
      for (size_t i = 0; i < a.pos.size(); ++i) {
        const Vec3 p = m.point(a.pos[i]);
        const Vec3 n = a.nrm.empty() ? Vec3{0, 1, 0} : normalize(m.dir(a.nrm[i]));
        Vec3 c = factor;
        if (palette && !a.uv.empty()) c = c * srgbToLinear(samplePalette(*palette, a.uv[i].x, a.uv[i].y));
        if (!a.col.empty()) c = c * a.col[i];
        const Vec2 uv = a.uv.empty() ? Vec2{p.x, p.z} : a.uv[i];
        out.vertex(p, n, uv, packColor(linearToSrgb(c), tintable ? 0.5f : 1.0f), material);
        info.bounds.add(p);
      }
      const bool flip = (m.m[0][0] * (m.m[1][1] * m.m[2][2] - m.m[2][1] * m.m[1][2]) - m.m[1][0] * (m.m[0][1] * m.m[2][2] - m.m[2][1] * m.m[0][2]) +
                         m.m[2][0] * (m.m[0][1] * m.m[1][2] - m.m[1][1] * m.m[0][2])) < 0;
      for (size_t i = 0; i + 2 < a.idx.size(); i += 3) {
        if (a.idx[i] >= a.pos.size() || a.idx[i + 1] >= a.pos.size() || a.idx[i + 2] >= a.pos.size()) { error = "A model's indices are out of range."; return false; }
        if (flip) out.tri(base + a.idx[i], base + a.idx[i + 2], base + a.idx[i + 1]);
        else out.tri(base + a.idx[i], base + a.idx[i + 1], base + a.idx[i + 2]);
        ++info.triangles;
      }
    }
  }
  if (out.empty()) { error = "The model has no triangles."; return false; }
  return true;
}

}
