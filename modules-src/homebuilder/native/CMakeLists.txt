cmake_minimum_required(VERSION 3.24)
project(homebuilder LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(NOT EMSCRIPTEN)
  message(FATAL_ERROR "Home Builder's engine targets WebAssembly. Configure it with the web-release or web-debug preset (Emscripten toolchain).")
endif()

include(cmake/Dependencies.cmake)
include(cmake/Shaders.cmake)

add_executable(homebuilder
  src/core/Ring.cpp
  src/gpu/Device.cpp
  src/gpu/Gpu.cpp
  src/render/Material.cpp
  src/render/Mesh.cpp
  src/render/Renderer.cpp
  src/render/SkyIbl.cpp
  src/scene/Scene.cpp
  src/platform/web/App.cpp
  src/platform/web/exports.cpp
)

hb_embed_shaders(homebuilder)

target_include_directories(homebuilder PRIVATE src)
target_link_libraries(homebuilder PRIVATE glm::glm EnTT::EnTT)
target_compile_definitions(homebuilder PRIVATE GLM_FORCE_DEPTH_ZERO_TO_ONE GLM_FORCE_INTRINSICS ENTT_NO_ETO)

set(HB_COMMON_FLAGS -fno-exceptions -fno-rtti -msimd128 --use-port=emdawnwebgpu)
target_compile_options(homebuilder PRIVATE ${HB_COMMON_FLAGS} -Wall -Wextra -Wno-unused-parameter)

set(HB_EXPORTS
  _hb_init _hb_resize _hb_frame _hb_shutdown
  _hb_command_ring _hb_event_ring _hb_input_block
)
list(JOIN HB_EXPORTS "," HB_EXPORTS_JOINED)

target_link_options(homebuilder PRIVATE
  ${HB_COMMON_FLAGS}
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
  target_compile_options(homebuilder PRIVATE -O3 -flto)
  target_link_options(homebuilder PRIVATE -O3 -flto --closure=0 -sASSERTIONS=0)
else()
  target_compile_options(homebuilder PRIVATE -O1 -g)
  target_link_options(homebuilder PRIVATE -O1 -g -sASSERTIONS=1)
endif()

set_target_properties(homebuilder PROPERTIES SUFFIX ".mjs")
