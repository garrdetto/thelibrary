include(FetchContent)
set(FETCHCONTENT_QUIET ON)
set(FETCHCONTENT_UPDATES_DISCONNECTED ON)

# glTF 2.0 / .glb parser (MIT), header only.
FetchContent_Declare(cgltf
  GIT_REPOSITORY https://github.com/jkuhlmann/cgltf.git
  GIT_TAG v1.15
  GIT_SHALLOW TRUE
  SOURCE_SUBDIR no-cmake
  SYSTEM
)

# EXT_meshopt_compression decoding (MIT). Only the decoder sources are built.
FetchContent_Declare(meshoptimizer
  GIT_REPOSITORY https://github.com/zeux/meshoptimizer.git
  GIT_TAG v1.1.1
  GIT_SHALLOW TRUE
  SOURCE_SUBDIR no-cmake
  SYSTEM
)

# KHR_draco_mesh_compression decoding (Apache 2.0). Only the mesh decoder sources are built.
FetchContent_Declare(draco
  GIT_REPOSITORY https://github.com/google/draco.git
  GIT_TAG 1.5.7
  GIT_SHALLOW TRUE
  SOURCE_SUBDIR no-cmake
  SYSTEM
)

# KTX2 / Basis Universal transcoding (Apache 2.0) with Zstandard supercompression (BSD).
FetchContent_Declare(basisu
  GIT_REPOSITORY https://github.com/BinomialLLC/basis_universal.git
  GIT_TAG v2_1_0
  GIT_SHALLOW TRUE
  SOURCE_SUBDIR no-cmake
  SYSTEM
)

FetchContent_MakeAvailable(cgltf meshoptimizer draco basisu)

if(EMSCRIPTEN)
  set(FP_DEP_FLAGS -fno-exceptions -fno-rtti -msimd128 -w)
else()
  set(FP_DEP_FLAGS -fno-exceptions -fno-rtti -w)
endif()

add_library(fp_cgltf INTERFACE)
target_include_directories(fp_cgltf SYSTEM INTERFACE ${cgltf_SOURCE_DIR})

add_library(fp_meshopt STATIC
  ${meshoptimizer_SOURCE_DIR}/src/vertexcodec.cpp
  ${meshoptimizer_SOURCE_DIR}/src/indexcodec.cpp
  ${meshoptimizer_SOURCE_DIR}/src/vertexfilter.cpp
)
target_include_directories(fp_meshopt SYSTEM PUBLIC ${meshoptimizer_SOURCE_DIR}/src)
target_compile_options(fp_meshopt PRIVATE ${FP_DEP_FLAGS})

set(DRACO_DIR ${draco_SOURCE_DIR}/src/draco)
file(GLOB FP_DRACO_SOURCES
  ${DRACO_DIR}/core/*.cc
  ${DRACO_DIR}/attributes/*.cc
  ${DRACO_DIR}/metadata/geometry_metadata.cc
  ${DRACO_DIR}/metadata/metadata.cc
  ${DRACO_DIR}/metadata/metadata_decoder.cc
  ${DRACO_DIR}/point_cloud/point_cloud.cc
  ${DRACO_DIR}/mesh/mesh.cc
  ${DRACO_DIR}/mesh/corner_table.cc
  ${DRACO_DIR}/mesh/mesh_attribute_corner_table.cc
  ${DRACO_DIR}/mesh/mesh_misc_functions.cc
  ${DRACO_DIR}/compression/decode.cc
  ${DRACO_DIR}/compression/bit_coders/*decoder.cc
  ${DRACO_DIR}/compression/entropy/*.cc
  ${DRACO_DIR}/compression/attributes/*decoder*.cc
  ${DRACO_DIR}/compression/attributes/attributes_decoder.cc
  ${DRACO_DIR}/compression/mesh/mesh_decoder.cc
  ${DRACO_DIR}/compression/mesh/mesh_sequential_decoder.cc
  ${DRACO_DIR}/compression/mesh/mesh_edgebreaker_decoder.cc
  ${DRACO_DIR}/compression/mesh/mesh_edgebreaker_decoder_impl.cc
  ${DRACO_DIR}/compression/point_cloud/point_cloud_decoder.cc
  ${DRACO_DIR}/compression/point_cloud/point_cloud_sequential_decoder.cc
  ${DRACO_DIR}/compression/point_cloud/point_cloud_kd_tree_decoder.cc
  ${DRACO_DIR}/compression/point_cloud/algorithms/*decoder.cc
)
list(FILTER FP_DRACO_SOURCES EXCLUDE REGEX "(_test|_test_base|_test_utils|draco_tests)\\.cc$")
add_library(fp_draco STATIC ${FP_DRACO_SOURCES})
target_include_directories(fp_draco SYSTEM PUBLIC ${draco_SOURCE_DIR}/src ${CMAKE_CURRENT_SOURCE_DIR}/cmake/draco)
target_compile_options(fp_draco PRIVATE ${FP_DEP_FLAGS})

add_library(fp_basisu_transcoder STATIC
  ${basisu_SOURCE_DIR}/transcoder/basisu_transcoder.cpp
  ${basisu_SOURCE_DIR}/zstd/zstddeclib.c
)
target_include_directories(fp_basisu_transcoder SYSTEM PUBLIC ${basisu_SOURCE_DIR}/transcoder ${basisu_SOURCE_DIR}/zstd)
target_compile_definitions(fp_basisu_transcoder PUBLIC BASISD_SUPPORT_KTX2=1 BASISD_SUPPORT_KTX2_ZSTD=1 BASISD_SUPPORT_PVRTC1=0 BASISD_SUPPORT_PVRTC2=0 BASISD_SUPPORT_ATC=0 BASISD_SUPPORT_FXT1=0)
# basisu_containers_impl.h calls std::terminate without including <exception> (fine under exceptions, not without).
target_compile_options(fp_basisu_transcoder PRIVATE ${FP_DEP_FLAGS} $<$<COMPILE_LANGUAGE:CXX>:-include exception>)

if(FP_TARGET STREQUAL "tools")
  # The Basis Universal encoder and its basisu command-line tool bake the texture sets (host only).
  set(BASISU_EXAMPLES OFF CACHE BOOL "" FORCE)
  set(BASISU_OPENCL OFF CACHE BOOL "" FORCE)
  set(BASISU_ZSTD ON CACHE BOOL "" FORCE)
  add_subdirectory(${basisu_SOURCE_DIR} ${CMAKE_BINARY_DIR}/basisu EXCLUDE_FROM_ALL)
  add_custom_target(fp_tools ALL DEPENDS basisu)
endif()
