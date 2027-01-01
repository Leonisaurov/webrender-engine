#pragma once
/* Linux's update release sequence is independent from Android's APK. */
#define AURORA_LINUX_VERSION_CODE 12
#define AURORA_LINUX_VERSION_NAME "0.1.12"
#if defined(AURORA_UPDATE_TESTING) && defined(AURORA_TEST_NEXT_VERSION)
#undef AURORA_LINUX_VERSION_CODE
#undef AURORA_LINUX_VERSION_NAME
#define AURORA_LINUX_VERSION_CODE 13
#define AURORA_LINUX_VERSION_NAME "0.1.13"
#endif
#if defined(__x86_64__)
#define AURORA_LINUX_ARCH "x86_64"
#else
#define AURORA_LINUX_ARCH "unsupported"
#endif
#ifndef AURORA_SOURCE_SHA
#define AURORA_SOURCE_SHA "unversioned"
#endif
#define AURORA_LINUX_UPDATE_ORIGIN "https://leonisaurov.github.io"
#define AURORA_LINUX_UPDATE_PATH "/webrender-engine/linux/update.json"
#define AURORA_LINUX_ARCHIVE_PREFIX "/webrender-engine/linux/aurora-linux-x86_64-"

#define AURORA_STRINGIFY1(x) #x
#define AURORA_STRINGIFY(x) AURORA_STRINGIFY1(x)
#define AURORA_BINARY_IDENTITY "AURORA-LINUX-ID-V1|" AURORA_STRINGIFY(AURORA_LINUX_VERSION_CODE) "|" AURORA_LINUX_VERSION_NAME "|" AURORA_LINUX_ARCH "|" AURORA_SOURCE_SHA "|END"
