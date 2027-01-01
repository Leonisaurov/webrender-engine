#pragma once
/* Linux's update release sequence is independent from Android's APK. */
#define AURORA_LINUX_VERSION_CODE 5
#define AURORA_LINUX_VERSION_NAME "0.1.5"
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
