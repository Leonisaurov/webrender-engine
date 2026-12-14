cmake_minimum_required(VERSION 3.22)
project(aurora_qjs_jni C)

if(NOT ANDROID)
  message(FATAL_ERROR "This target must be cross-compiled with the Android NDK")
endif()
if(NOT DEFINED QUICKJS_NG_SOURCE_DIR OR NOT EXISTS "${QUICKJS_NG_SOURCE_DIR}/CMakeLists.txt")
  message(FATAL_ERROR "Set QUICKJS_NG_SOURCE_DIR to the pinned QuickJS-NG checkout")
endif()

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)

# Build only the embedding library from the upstream project. Exclude its CLI,
# standard-library helpers and examples from the APK runtime dependency graph.
set(BUILD_SHARED_LIBS OFF CACHE BOOL "Build QuickJS-NG as a static library" FORCE)
set(QJS_BUILD_LIBC OFF CACHE BOOL "Do not expose QuickJS-NG host filesystem APIs" FORCE)
set(QJS_BUILD_EXAMPLES OFF CACHE BOOL "Disable QuickJS-NG examples" FORCE)
set(QJS_BUILD_WERROR OFF CACHE BOOL "Avoid upstream warning policy differences" FORCE)
set(QJS_ENABLE_INSTALL OFF CACHE BOOL "Do not install the vendored dependency" FORCE)
set(QJS_BUILD_CLI_STATIC OFF CACHE BOOL "Disable the host CLI" FORCE)
add_subdirectory("${QUICKJS_NG_SOURCE_DIR}" "${CMAKE_CURRENT_BINARY_DIR}/quickjs-ng" EXCLUDE_FROM_ALL)

set_target_properties(qjs PROPERTIES POSITION_INDEPENDENT_CODE ON)

add_library(aurora_qjs_jni SHARED quickjs_jni.c)
target_include_directories(aurora_qjs_jni PRIVATE "${QUICKJS_NG_SOURCE_DIR}")
target_compile_options(aurora_qjs_jni PRIVATE -Wall -Wextra -Werror=return-type)
target_link_libraries(aurora_qjs_jni PRIVATE qjs dl)
set_target_properties(aurora_qjs_jni PROPERTIES OUTPUT_NAME aurora_qjs_jni)
