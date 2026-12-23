cmake_minimum_required(VERSION 3.24)
project(homebuilder LANGUAGES C CXX)

option(HB_TESTS "Build the engine unit tests (Node) instead of the page" OFF)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(NOT EMSCRIPTEN)
  message(FATAL_ERROR "Home Builder's engine targets WebAssembly. Configure it with the web-release or web-debug preset (Emscripten toolchain).")
endif()

include(cmake/Dependencies.cmake)
include(cmake/Shaders.cmake)

set(HB_DEFINES GLM_FORCE_DEPTH_ZERO_TO_ONE GLM_FORCE_INTRINSICS ENTT_NO_ETO)
set(HB_COMMON_FLAGS -fno-exceptions -fno-rtti -msimd128)

add_library(hb_doc STATIC
  src/doc/Document.cpp
  src/doc/Editor.cpp
  src/doc/Pick.cpp
  src/doc/Polygon.cpp
  src/doc/Arch.cpp
  src/doc/Catalog.cpp
  src/doc/Terrain.cpp
  src/doc/Deck.cpp
  src/doc/Path.cpp
  src/doc/Pool.cpp
  src/doc/Roof.cpp
  src/doc/Area.cpp
  src/doc/Kit.cpp
  src/doc/Placed.cpp
  src/doc/OpeningMesh.cpp
  src/doc/Doors.cpp
  src/doc/Windows.cpp
  src/doc/Stairs.cpp
  src/doc/Fence.cpp
  src/doc/Garden.cpp
  src/doc/Structures.cpp
  src/doc/Lamps.cpp
  src/core/Bvh.cpp
  src/light/ProbeGrid.cpp
  src/walk/Person.cpp
  src/walk/Walker.cpp
  src/walk/World.cpp
)
target_include_directories(hb_doc PUBLIC src)
target_link_libraries(hb_doc PUBLIC glm::glm yyjson PRIVATE hb_clipper2 hb_earcut)
target_compile_definitions(hb_doc PUBLIC ${HB_DEFINES})
target_compile_options(hb_doc PRIVATE ${HB_COMMON_FLAGS} -Wall -Wextra -Wno-unused-parameter)

if(HB_TESTS)
  add_executable(homebuilder_tests tests/doc_tests.cpp tests/roof_tests.cpp tests/placed_tests.cpp tests/walk_tests.cpp tests/light_tests.cpp)
  target_link_libraries(homebuilder_tests PRIVATE hb_doc doctest::doctest)
  target_compile_options(homebuilder_tests PRIVATE ${HB_COMMON_FLAGS} -O1)
  target_link_options(homebuilder_tests PRIVATE ${HB_COMMON_FLAGS} -O1 -sENVIRONMENT=node -sEXIT_RUNTIME=1 -sALLOW_MEMORY_GROWTH=1 -sASSERTIONS=1 -sNODERAWFS=0)
  set_target_properties(homebuilder_tests PROPERTIES SUFFIX ".cjs")
  return()
endif()

add_executable(homebuilder
  src/core/Ring.cpp
  src/gpu/Device.cpp
  src/gpu/Gpu.cpp
  src/render/IndoorLight.cpp
  src/render/Material.cpp
  src/render/Mesh.cpp
  src/render/Renderer.cpp
  src/render/SkyIbl.cpp
  src/render/TextureSets.cpp
  src/scene/Scene.cpp
  src/platform/web/App.cpp
  src/platform/web/exports.cpp
)

hb_embed_shaders(homebuilder)

target_include_directories(homebuilder PRIVATE src)
target_link_libraries(homebuilder PRIVATE hb_doc glm::glm EnTT::EnTT)

set(HB_PAGE_FLAGS ${HB_COMMON_FLAGS} --use-port=emdawnwebgpu)
target_compile_options(homebuilder PRIVATE ${HB_PAGE_FLAGS} -Wall -Wextra -Wno-unused-parameter)

set(HB_EXPORTS
  _hb_init _hb_resize _hb_frame _hb_shutdown
  _hb_command_ring _hb_event_ring _hb_input_block _hb_query_block _hb_protocol_version
  _hb_flush _hb_restart _hb_pick _hb_pick_plane _hb_view_proj _hb_rooms _hb_auto_roof _hb_auto_roof_data _hb_ceiling _hb_ground _hb_room_at _hb_room_data _hb_doc_serialize _hb_doc_text _hb_doc_load _hb_doc_new _hb_doc_set_name _hb_message _hb_history
  _hb_capture_release _hb_debug_lose_device _hb_alloc _hb_free
  _hb_texture_define _hb_texture_upload _hb_texture_wanted _hb_model_wanted _hb_model_upload _hb_sky_define _hb_sky_upload _hb_sky_clear _hb_set_camera
  _hb_walk_start _hb_walk_stop _hb_walk_input _hb_walk_place _hb_walk_state _hb_person_wanted _hb_person_upload
)
list(JOIN HB_EXPORTS "," HB_EXPORTS_JOINED)

target_link_options(homebuilder PRIVATE
  ${HB_PAGE_FLAGS}
  -sMODULARIZE=1
  -sEXPORT_ES6=1
  -sEXPORT_NAME=createHomeBuilder
  -sENVIRONMENT=web
  -sALLOW_MEMORY_GROWTH=1
  -sINITIAL_MEMORY=64MB
  -sMAXIMUM_MEMORY=2GB
  -sSTACK_SIZE=2MB
  -sFILESYSTEM=0
  -sEXPORTED_FUNCTIONS=${HB_EXPORTS_JOINED}
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPU32,HEAPF32
  -sINCOMING_MODULE_JS_API=locateFile,print,printErr
)

if(CMAKE_BUILD_TYPE STREQUAL "Release")
  target_compile_options(hb_doc PRIVATE -O3 -flto)
  target_compile_options(homebuilder PRIVATE -O3 -flto)
  target_link_options(homebuilder PRIVATE -O3 -flto --closure=0 -sASSERTIONS=0)
else()
  target_compile_options(hb_doc PRIVATE -O1 -g)
  target_compile_options(homebuilder PRIVATE -O1 -g)
  target_link_options(homebuilder PRIVATE -O1 -g -sASSERTIONS=1)
endif()

set_target_properties(homebuilder PROPERTIES SUFFIX ".mjs")
