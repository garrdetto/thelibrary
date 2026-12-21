cmake_minimum_required(VERSION 3.20)
project(quarry CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

# ---- Jolt Physics (deterministic so browser + native server agree) ----
set(TARGET_UNIT_TESTS OFF CACHE BOOL "" FORCE)
set(TARGET_HELLO_WORLD OFF CACHE BOOL "" FORCE)
set(TARGET_PERFORMANCE_TEST OFF CACHE BOOL "" FORCE)
set(TARGET_SAMPLES OFF CACHE BOOL "" FORCE)
set(TARGET_VIEWER OFF CACHE BOOL "" FORCE)
set(CROSS_PLATFORM_DETERMINISTIC ON CACHE BOOL "" FORCE)
set(INTERPROCEDURAL_OPTIMIZATION OFF CACHE BOOL "" FORCE)
set(USE_WASM_SIMD ON CACHE BOOL "" FORCE)
set(ENABLE_ALL_WARNINGS OFF CACHE BOOL "" FORCE)
add_subdirectory(third_party/JoltPhysics/Build ${CMAKE_BINARY_DIR}/jolt)

# ---- WGSL shaders embedded into the binary ----
file(GLOB SHADERS ${CMAKE_SOURCE_DIR}/engine/shaders/*.wgsl)
add_custom_command(
  OUTPUT ${CMAKE_BINARY_DIR}/shaders.gen.h
  COMMAND python3 ${CMAKE_SOURCE_DIR}/tools/embed_shaders.py ${CMAKE_BINARY_DIR}/shaders.gen.h ${SHADERS}
  DEPENDS ${SHADERS} ${CMAKE_SOURCE_DIR}/tools/embed_shaders.py)

file(GLOB SRC ${CMAKE_SOURCE_DIR}/engine/src/*.cpp)
add_executable(quarry ${SRC} ${CMAKE_BINARY_DIR}/shaders.gen.h)
target_include_directories(quarry PRIVATE engine/src third_party/glm third_party/JoltPhysics ${CMAKE_BINARY_DIR})
target_compile_definitions(quarry PRIVATE GLM_FORCE_DEPTH_ZERO_TO_ONE GLM_FORCE_RADIANS GLM_ENABLE_EXPERIMENTAL)
target_link_libraries(quarry PRIVATE Jolt)
target_compile_options(quarry PRIVATE --use-port=emdawnwebgpu -msimd128 -Wno-deprecated-declarations)
target_link_options(quarry PRIVATE
  --use-port=emdawnwebgpu -msimd128
  -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB -sSTACK_SIZE=8MB -sENVIRONMENT=web
  -sEXPORTED_FUNCTIONS=_main,_malloc,_free,_qc_command,_qc_bg_tick,_qc_minimap,_qc_net_state,_qc_net_apply,_qc_bricks_take,_qc_bricks_buf,_qc_bricks_put,_qc_imprints_take,_qc_imprints_buf,_qc_imprints_put,_qc_tags -sEXPORTED_RUNTIME_METHODS=ccall,UTF8ToString,HEAPU8
  --js-library ${CMAKE_SOURCE_DIR}/engine/src/lib_quarry.js)
set_property(TARGET quarry APPEND PROPERTY LINK_DEPENDS ${CMAKE_SOURCE_DIR}/engine/src/lib_quarry.js)
set_target_properties(quarry PROPERTIES SUFFIX ".js" RUNTIME_OUTPUT_DIRECTORY ${CMAKE_SOURCE_DIR}/web)
