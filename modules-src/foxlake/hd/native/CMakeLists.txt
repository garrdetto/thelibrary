cmake_minimum_required(VERSION 3.24)
project(lifesim_hd LANGUAGES C CXX)

# FP_TARGET: web (the page, Emscripten + WebGPU), tests (world and asset unit tests, host or Emscripten/Node),
# tools (host tools that bake the KTX2 texture sets).
set(FP_TARGET "web" CACHE STRING "web, tests, tools or native")

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_C_STANDARD 11)

include(cmake/Dependencies.cmake)

if(EMSCRIPTEN)
  set(FP_SIMD -msimd128)
else()
  set(FP_SIMD)
endif()
set(FP_COMMON_FLAGS -fno-exceptions -fno-rtti ${FP_SIMD})

# GPU-free engine core: world generation, streaming, binary asset decoding. Built for the page and for the tests.
add_library(fp_core STATIC
  src/core/Noise.cpp
  src/world/Spline.cpp
  src/world/MeshBuilder.cpp
  src/world/Architecture.cpp
  src/world/Props.cpp
  src/montello/MontelloMap.cpp
  src/montello/Ground.cpp
  src/montello/RoadMesh.cpp
  src/montello/BuildingMesh.cpp
  src/montello/MontelloWorld.cpp
  src/asset/Glb.cpp
  src/asset/Ktx2.cpp
)
target_include_directories(fp_core PUBLIC src)
target_link_libraries(fp_core PUBLIC fp_cgltf fp_meshopt fp_draco fp_basisu_transcoder)
target_compile_options(fp_core PRIVATE ${FP_COMMON_FLAGS} -Wall -Wextra -Wno-unused-parameter -Wno-missing-field-initializers)

if(FP_TARGET STREQUAL "tests")
  add_executable(lifesim_tests tests/main.cpp tests/montello_tests.cpp tests/asset_tests.cpp)
  target_link_libraries(lifesim_tests PRIVATE fp_core)
  target_include_directories(lifesim_tests PRIVATE tests)
  target_compile_options(lifesim_tests PRIVATE ${FP_COMMON_FLAGS})
  get_filename_component(FP_REPO_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../.." ABSOLUTE)
  target_compile_definitions(lifesim_tests PRIVATE FP_TEST_DATA_DIR="${CMAKE_CURRENT_SOURCE_DIR}/tests/data" FP_REPO_DIR="${FP_REPO_DIR}" FP_DRACO_TESTDATA="${draco_SOURCE_DIR}/testdata")
  if(EMSCRIPTEN)
    target_link_options(lifesim_tests PRIVATE ${FP_COMMON_FLAGS} -O1 -sENVIRONMENT=node -sEXIT_RUNTIME=1 -sALLOW_MEMORY_GROWTH=1 -sASSERTIONS=1 -sNODERAWFS=1)
    set_target_properties(lifesim_tests PROPERTIES SUFFIX ".cjs")
  endif()
  return()
endif()

if(FP_TARGET STREQUAL "tools")
  # fp_texgen bakes the tiling texture sets as PNGs; basisu (from Dependencies.cmake) encodes them to KTX2.
  add_executable(fp_texgen tools/texgen.cpp)
  target_include_directories(fp_texgen PRIVATE src)
  target_link_libraries(fp_texgen PRIVATE fp_core)
  target_compile_options(fp_texgen PRIVATE ${FP_COMMON_FLAGS})
  return()
endif()

if(FP_TARGET STREQUAL "native")
  # Native desktop build of the renderer (headless; see src/platform/native/headless.cpp). FP_WEBGPU_INCLUDE holds
  # webgpu/webgpu.h and webgpu/webgpu_cpp.h (the emdawnwebgpu package Emscripten downloads has both),
  # FP_WEBGPU_LIB the wgpu-native or Dawn shared library.
  set(FP_WEBGPU_INCLUDE "" CACHE STRING "Directories with webgpu/webgpu.h and webgpu/webgpu_cpp.h")
  set(FP_WEBGPU_LIB "" CACHE FILEPATH "wgpu-native or Dawn shared library")
  include(cmake/Shaders.cmake)
  add_executable(lifesim_headless
    src/gpu/Device.cpp src/gpu/Gpu.cpp src/render/Sky.cpp src/render/Materials.cpp src/render/Renderer.cpp src/platform/native/headless.cpp)
  fp_embed_shaders(lifesim_headless)
  target_include_directories(lifesim_headless PRIVATE src ${FP_WEBGPU_INCLUDE})
  target_include_directories(fp_core PRIVATE ${FP_WEBGPU_INCLUDE})
  target_link_libraries(lifesim_headless PRIVATE fp_core ${FP_WEBGPU_LIB})
  target_compile_options(lifesim_headless PRIVATE ${FP_COMMON_FLAGS} -Wall -Wextra -Wno-unused-parameter -Wno-missing-field-initializers)
  return()
endif()

if(NOT EMSCRIPTEN)
  message(FATAL_ERROR "The page target needs Emscripten. Use the web-release or web-debug preset, or FP_TARGET=tests for the host unit tests.")
endif()

include(cmake/Shaders.cmake)

add_executable(lifesim_hd
  src/gpu/Device.cpp
  src/gpu/Gpu.cpp
  src/render/Sky.cpp
  src/render/Materials.cpp
  src/render/Renderer.cpp
  src/platform/web/main.cpp
)
fp_embed_shaders(lifesim_hd)
target_include_directories(lifesim_hd PRIVATE src)
target_link_libraries(lifesim_hd PRIVATE fp_core)

set(FP_PAGE_FLAGS ${FP_COMMON_FLAGS} --use-port=emdawnwebgpu)
target_compile_options(lifesim_hd PRIVATE ${FP_PAGE_FLAGS} -Wall -Wextra -Wno-unused-parameter -Wno-missing-field-initializers)

set(FP_EXPORTS
  _fp_version _fp_alloc _fp_free
  _fp_init _fp_resize _fp_frame _fp_set_quality _fp_set_camera _fp_set_sun _fp_set_hour
  _fp_montello_load _fp_spawn _fp_ground_at _fp_texture_upload _fp_model_upload _fp_glb_images _fp_stats _fp_message _fp_state
)
list(JOIN FP_EXPORTS "," FP_EXPORTS_JOINED)

target_link_options(lifesim_hd PRIVATE
  ${FP_PAGE_FLAGS}
  -sMODULARIZE=1
  -sEXPORT_ES6=1
  -sEXPORT_NAME=createLifeSimHd
  -sENVIRONMENT=web
  -sALLOW_MEMORY_GROWTH=1
  -sINITIAL_MEMORY=64MB
  -sMAXIMUM_MEMORY=2GB
  -sSTACK_SIZE=1MB
  -sFILESYSTEM=0
  -sEXPORTED_FUNCTIONS=${FP_EXPORTS_JOINED}
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32,HEAPU32
  -sINCOMING_MODULE_JS_API=locateFile,print,printErr
)

if(CMAKE_BUILD_TYPE STREQUAL "Release")
  target_compile_options(fp_core PRIVATE -O3 -flto)
  target_compile_options(lifesim_hd PRIVATE -O3 -flto)
  target_link_options(lifesim_hd PRIVATE -O3 -flto --closure=0 -sASSERTIONS=0)
else()
  target_compile_options(fp_core PRIVATE -O1 -g)
  target_compile_options(lifesim_hd PRIVATE -O1 -g)
  target_link_options(lifesim_hd PRIVATE -O1 -g -sASSERTIONS=1)
endif()

set_target_properties(lifesim_hd PROPERTIES SUFFIX ".mjs")
