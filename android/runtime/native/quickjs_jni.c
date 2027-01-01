#include <jni.h>
#include <dlfcn.h>
#include <malloc.h>
#include <pthread.h>
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <math.h>

#include "quickjs.h"

#define AURORA_MAX_JAVA_RESULT_BYTES (1024 * 1024)
#define AURORA_MAX_TEXT_REQUEST_BYTES (16 * 1024)
#define AURORA_MAX_TEXT_RESPONSE_BYTES 512
#define AURORA_MAX_CRYPTO_RANDOM_BYTES 24576
#define AURORA_MAX_CRYPTO_DIGEST_INPUT_BYTES (512 * 1024)
#define AURORA_MAX_CRYPTO_DIGEST_BASE64_BYTES 699052
#define AURORA_MAX_TEXT_MEASURE_CALLS_PER_EVALUATION 8192
#define AURORA_MAX_CANVAS_READ_REQUEST_BYTES (1024 * 1024)
#define AURORA_MAX_CANVAS_READ_RESPONSE_BYTES (60 * 1024)
#define AURORA_MAX_CANVAS_READ_PIXELS 8192
#define AURORA_MAX_CANVAS_READ_CALLS_PER_EVALUATION 64
#define AURORA_MAX_GUEST_SOURCE_BYTES (256 * 1024)
#define AURORA_MAX_GUEST_BOOTSTRAP_SOURCE_BYTES (384 * 1024)
#define AURORA_MAX_GUEST_FILENAME_BYTES 2048
#define AURORA_MAX_GUEST_RPC_BYTES (16 * 1024)
#define AURORA_MAX_GUEST_RPC_RESPONSE_BYTES (64 * 1024)
#define AURORA_MAX_GUEST_RUNTIME_MEMORY_BYTES (16 * 1024 * 1024)
#define AURORA_MAX_GUEST_RUNTIME_STACK_BYTES (512 * 1024)
#define AURORA_MAX_GUEST_EVALUATION_MS 250
#define AURORA_GUEST_BOOTSTRAP_TIME_BUDGET_MS 2000
#define AURORA_MAX_GUEST_JOBS_PER_EVALUATION 10000
#define AURORA_MAX_HOST_JOBS_PER_EVALUATION 10000
#define AURORA_MAX_GUEST_MODULES 32
#define AURORA_MAX_GUEST_MODULE_SOURCE_BYTES (1024 * 1024)
#define AURORA_MAX_GUEST_MODULE_NETWORK_MS 5000

typedef struct AuroraRuntime AuroraRuntime;

typedef struct {
    JSRuntime *runtime;
    JSContext *context;
    AuroraRuntime *host;
    pthread_t owner_thread;
    int64_t deadline_ns;
    int interrupt_enabled;
    int interrupted;
    int host_interrupted;
    int eval_active;
    int dispose_requested;
    char module_page_origin[AURORA_MAX_GUEST_FILENAME_BYTES];
    unsigned int module_count;
    size_t module_source_bytes;
    uint64_t module_network_time_ns;
} AuroraGuestRuntime;

struct AuroraRuntime {
    JSRuntime *runtime;
    JSContext *context;
    JNIEnv *current_env;
    jclass runtime_class;
    jmethodID resource_request_method;
    jmethodID module_resolve_method;
    jmethodID module_load_method;
    jmethodID resource_start_method;
    jmethodID resource_poll_method;
    jmethodID resource_cancel_method;
    jmethodID text_measure_method;
    jmethodID crypto_random_method;
    jmethodID crypto_digest_method;
    jmethodID text_decoder_canonicalize_method;
    jmethodID text_decoder_decode_method;
    jmethodID text_decoder_release_method;
    jmethodID canvas_read_method;
    jmethodID request_frame_method;
    jmethodID cancel_frame_method;
    jmethodID schedule_timer_method;
    jmethodID cancel_timer_method;
    unsigned int text_measure_calls;
    unsigned int canvas_read_calls;
    pthread_t owner_thread;
    int64_t deadline_ns;
    int interrupt_enabled;
    size_t guest_memory_limit_bytes;
    size_t guest_stack_limit_bytes;
    int64_t guest_time_budget_ms;
    int64_t last_full_heap_purge_ns;
    int64_t last_malloc_trim_ns;
    size_t last_gc_malloc_size;
    size_t last_gc_unaccounted_bytes;
    AuroraGuestRuntime *guest;
    int guest_eval_active;
    int qualification_active;
    uint64_t qualification_generation;
    uint64_t qualification_guest_host_rpc;
    uint64_t qualification_request_bytes;
    uint64_t qualification_response_bytes;
    uint64_t qualification_copy_operations;
    uint64_t qualification_copied_bytes;
    uint64_t qualification_java_to_native_entries;
    uint64_t qualification_native_to_java_entries;
    uint64_t qualification_guest_execution_ns;
    uint64_t qualification_start_mono_ns;
    uint64_t qualification_start_cpu_ns;
    JSMemoryUsage qualification_engine_before;
    JSMemoryUsage qualification_guest_before;
};

static int64_t monotonic_now_ns(void) {
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) return 0;
    return ((int64_t)now.tv_sec * 1000000000LL) + now.tv_nsec;
}

static uint64_t thread_cpu_now_ns(void) {
    struct timespec now;
    if (clock_gettime(CLOCK_THREAD_CPUTIME_ID, &now) != 0) return 0;
    return (uint64_t)now.tv_sec * 1000000000ULL + (uint64_t)now.tv_nsec;
}

static void qualification_add(uint64_t *counter, uint64_t amount) {
    if (UINT64_MAX - *counter < amount) *counter = UINT64_MAX;
    else *counter += amount;
}

static void qualification_jni_callback(AuroraRuntime *state) {
    if (state != NULL && state->qualification_active)
        qualification_add(&state->qualification_native_to_java_entries, 1);
}

/* Prefer prompt page release on Android versions that expose Bionic decay tuning. */
static void configure_android_allocator(void) {
    typedef int (*AuroraMallopt)(int, int);
    typedef int (*AuroraGetApiLevel)(void);
    AuroraMallopt mallopt_function = (AuroraMallopt)dlsym(RTLD_DEFAULT, "mallopt");
    AuroraGetApiLevel api_level_function = (AuroraGetApiLevel)dlsym(RTLD_DEFAULT, "android_get_device_api_level");
    if (mallopt_function == NULL || api_level_function == NULL) return;
#ifdef M_DECAY_TIME
    if (api_level_function() >= 27) (void)mallopt_function(M_DECAY_TIME, 0);
#endif
}

static int interrupt_at_deadline(JSContext *context, void *opaque) {
    (void)context;
    const AuroraRuntime *state = (const AuroraRuntime *)opaque;
    return state->interrupt_enabled && monotonic_now_ns() >= state->deadline_ns;
}

/* Ask Android's allocator to return freed pages after a large QuickJS collection. */
static void purge_released_heap_pages(AuroraRuntime *state) {
    typedef int (*AuroraMallopt)(int, int);
    typedef int (*AuroraGetApiLevel)(void);
    AuroraMallopt mallopt_function = (AuroraMallopt)dlsym(RTLD_DEFAULT, "mallopt");
    AuroraGetApiLevel api_level_function = (AuroraGetApiLevel)dlsym(RTLD_DEFAULT, "android_get_device_api_level");
    if (mallopt_function == NULL || api_level_function == NULL) return;
    const int api_level = api_level_function();
    if (api_level < 28) return;
#ifdef M_PURGE_ALL
    if (api_level >= 34) {
        const int64_t now_ns = monotonic_now_ns();
        /* The full allocator sweep is expensive; rate-limit it during repeated page evaluations. */
        if (state->last_full_heap_purge_ns == 0 || now_ns - state->last_full_heap_purge_ns >= 5000000000LL) {
            (void)mallopt_function(M_PURGE_ALL, 0);
            state->last_full_heap_purge_ns = now_ns;
        }
    }
#endif
#ifdef M_PURGE
    (void)mallopt_function(M_PURGE, 0);
#else
    (void)mallopt_function(-101, 0);
#endif
#if defined(__ANDROID__)
    /* Bionic keeps freed allocator pages resident unless the process trims them. */
    if (api_level >= 28) {
        typedef int (*AuroraMallocTrim)(size_t);
        AuroraMallocTrim trim_function = (AuroraMallocTrim)dlsym(RTLD_DEFAULT, "malloc_trim");
        const int64_t now_ns = monotonic_now_ns();
        if (trim_function != NULL && (state->last_malloc_trim_ns == 0 ||
                now_ns - state->last_malloc_trim_ns >= 2000000000LL)) {
            (void)trim_function(0);
            state->last_malloc_trim_ns = now_ns;
        }
    }
#endif
}

static int guest_interrupt_at_deadline(JSContext *context, void *opaque) {
    (void)context;
    AuroraGuestRuntime *guest = (AuroraGuestRuntime *)opaque;
    if (!guest->interrupt_enabled) return 0;
    const int64_t now_ns = monotonic_now_ns();
    if (now_ns < guest->deadline_ns && now_ns < guest->host->deadline_ns) return 0;
    if (now_ns >= guest->deadline_ns) guest->interrupted = 1;
    if (now_ns >= guest->host->deadline_ns) guest->host_interrupted = 1;
    return 1;
}

static size_t encode_utf8(uint32_t codepoint, char *out) {
    if (codepoint <= 0x7f) {
        out[0] = (char)codepoint;
        return 1;
    }
    if (codepoint <= 0x7ff) {
        out[0] = (char)(0xc0 | (codepoint >> 6));
        out[1] = (char)(0x80 | (codepoint & 0x3f));
        return 2;
    }
    if (codepoint <= 0xffff) {
        out[0] = (char)(0xe0 | (codepoint >> 12));
        out[1] = (char)(0x80 | ((codepoint >> 6) & 0x3f));
        out[2] = (char)(0x80 | (codepoint & 0x3f));
        return 3;
    }
    out[0] = (char)(0xf0 | (codepoint >> 18));
    out[1] = (char)(0x80 | ((codepoint >> 12) & 0x3f));
    out[2] = (char)(0x80 | ((codepoint >> 6) & 0x3f));
    out[3] = (char)(0x80 | (codepoint & 0x3f));
    return 4;
}

static char *java_string_to_utf8(JNIEnv *env, jstring value, size_t *out_length) {
    if (value == NULL) return NULL;
    const jsize input_length = (*env)->GetStringLength(env, value);
    const jchar *input = (*env)->GetStringChars(env, value, NULL);
    if (input == NULL) return NULL;

    const size_t capacity = ((size_t)input_length * 4) + 1;
    char *output = (char *)malloc(capacity);
    if (output == NULL) {
        (*env)->ReleaseStringChars(env, value, input);
        return NULL;
    }

    size_t cursor = 0;
    for (jsize index = 0; index < input_length; index++) {
        uint32_t codepoint = input[index];
        if (codepoint >= 0xd800 && codepoint <= 0xdbff && index + 1 < input_length &&
            input[index + 1] >= 0xdc00 && input[index + 1] <= 0xdfff) {
            codepoint = 0x10000 + (((codepoint - 0xd800) << 10) | (input[++index] - 0xdc00));
        } else if (codepoint >= 0xd800 && codepoint <= 0xdfff) {
            codepoint = 0xfffd;
        }
        cursor += encode_utf8(codepoint, output + cursor);
    }
    output[cursor] = '\0';
    (*env)->ReleaseStringChars(env, value, input);
    *out_length = cursor;
    return output;
}

static jstring utf8_to_java_string(JNIEnv *env, const char *input, size_t input_length) {
    if (input == NULL) return NULL;
    jchar *output = (jchar *)malloc((input_length + 1) * sizeof(jchar));
    if (output == NULL) return NULL;

    size_t source = 0;
    jsize written = 0;
    while (source < input_length) {
        const unsigned char first = (unsigned char)input[source++];
        uint32_t codepoint = 0xfffd;
        size_t continuation_count = 0;
        if (first <= 0x7f) {
            codepoint = first;
        } else if ((first & 0xe0) == 0xc0) {
            codepoint = first & 0x1f;
            continuation_count = 1;
        } else if ((first & 0xf0) == 0xe0) {
            codepoint = first & 0x0f;
            continuation_count = 2;
        } else if ((first & 0xf8) == 0xf0) {
            codepoint = first & 0x07;
            continuation_count = 3;
        }

        size_t consumed = 0;
        while (consumed < continuation_count && source < input_length) {
            const unsigned char next = (unsigned char)input[source];
            if ((next & 0xc0) != 0x80) break;
            codepoint = (codepoint << 6) | (next & 0x3f);
            source++;
            consumed++;
        }
        if (consumed != continuation_count || codepoint > 0x10ffff ||
            (codepoint >= 0xd800 && codepoint <= 0xdfff)) {
            codepoint = 0xfffd;
        }
        if (codepoint <= 0xffff) {
            output[written++] = (jchar)codepoint;
        } else {
            codepoint -= 0x10000;
            output[written++] = (jchar)(0xd800 + (codepoint >> 10));
            output[written++] = (jchar)(0xdc00 + (codepoint & 0x3ff));
        }
    }

    jstring result = (*env)->NewString(env, output, written);
    free(output);
    return result;
}

static void throw_java(JNIEnv *env, const char *class_name, const char *message) {
    jclass exception_class = (*env)->FindClass(env, class_name);
    if (exception_class == NULL) return;
    jmethodID constructor = (*env)->GetMethodID(env, exception_class, "<init>", "(Ljava/lang/String;)V");
    if (constructor == NULL) return;
    const size_t message_length = message == NULL ? 0 : __builtin_strlen(message);
    jstring java_message = utf8_to_java_string(env, message == NULL ? "" : message, message_length);
    if (java_message == NULL) return;
    jobject exception = (*env)->NewObject(env, exception_class, constructor, java_message);
    if (exception != NULL) (*env)->Throw(env, (jthrowable)exception);
}

static void throw_native_state(JNIEnv *env, const char *message) {
    throw_java(env, "java/lang/IllegalStateException", message);
}

static JSValue native_resource_request(JSContext *context, JSValueConst this_value,
                                       int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->runtime_class == NULL ||
        state->resource_request_method == NULL) {
        return JS_ThrowInternalError(context, "Native network bridge is unavailable");
    }
    if (argc != 3 || !JS_IsString(argv[0]) || !JS_IsString(argv[1]) || !JS_IsString(argv[2])) {
        return JS_ThrowTypeError(context, "Native network request expects URL, destination, and method strings");
    }

    size_t url_length = 0;
    size_t destination_length = 0;
    size_t method_length = 0;
    const char *url = JS_ToCStringLen2(context, &url_length, argv[0], 0);
    const char *destination = JS_ToCStringLen2(context, &destination_length, argv[1], 0);
    const char *method = JS_ToCStringLen2(context, &method_length, argv[2], 0);
    if (url == NULL || destination == NULL || method == NULL) {
        if (url != NULL) JS_FreeCString(context, url);
        if (destination != NULL) JS_FreeCString(context, destination);
        if (method != NULL) JS_FreeCString(context, method);
        return JS_EXCEPTION;
    }

    JNIEnv *env = state->current_env;
    jstring java_url = utf8_to_java_string(env, url, url_length);
    jstring java_destination = utf8_to_java_string(env, destination, destination_length);
    jstring java_method = utf8_to_java_string(env, method, method_length);
    JS_FreeCString(context, url);
    JS_FreeCString(context, destination);
    JS_FreeCString(context, method);
    if (java_url == NULL || java_destination == NULL || java_method == NULL) {
        if (java_url != NULL) (*env)->DeleteLocalRef(env, java_url);
        if (java_destination != NULL) (*env)->DeleteLocalRef(env, java_destination);
        if (java_method != NULL) (*env)->DeleteLocalRef(env, java_method);
        return JS_ThrowInternalError(context, "Unable to pass request metadata to Android");
    }

    qualification_jni_callback(state);
    jstring java_response = (jstring)(*env)->CallStaticObjectMethod(
        env, state->runtime_class, state->resource_request_method,
        java_url, java_destination, java_method);
    (*env)->DeleteLocalRef(env, java_url);
    (*env)->DeleteLocalRef(env, java_destination);
    (*env)->DeleteLocalRef(env, java_method);
    if ((*env)->ExceptionCheck(env)) {
        jthrowable throwable = (*env)->ExceptionOccurred(env);
        (*env)->ExceptionClear(env);
        if (java_response != NULL) (*env)->DeleteLocalRef(env, java_response);
        const char *exception_type = "unknown";
        char exception_detail[161] = {0};
        jclass throwable_class = throwable == NULL ? NULL : (*env)->GetObjectClass(env, throwable);
        jclass class_class = (*env)->FindClass(env, "java/lang/Class");
        jmethodID get_name = class_class == NULL ? NULL : (*env)->GetMethodID(
            env, class_class, "getName", "()Ljava/lang/String;");
        jstring java_exception_type = throwable_class == NULL || get_name == NULL ? NULL
            : (jstring)(*env)->CallObjectMethod(env, throwable_class, get_name);
        const char *exception_type_chars = java_exception_type == NULL ? NULL
            : (*env)->GetStringUTFChars(env, java_exception_type, NULL);
        if (exception_type_chars != NULL) exception_type = exception_type_chars;
        if ((*env)->ExceptionCheck(env)) (*env)->ExceptionClear(env);
        jclass throwable_base = (*env)->FindClass(env, "java/lang/Throwable");
        jmethodID get_message = throwable_base == NULL ? NULL : (*env)->GetMethodID(
            env, throwable_base, "getMessage", "()Ljava/lang/String;");
        jstring java_exception_message = throwable == NULL || get_message == NULL ? NULL
            : (jstring)(*env)->CallObjectMethod(env, throwable, get_message);
        const char *exception_message_chars = java_exception_message == NULL ? NULL
            : (*env)->GetStringUTFChars(env, java_exception_message, NULL);
        if (exception_message_chars != NULL) {
            size_t detail_length = strlen(exception_message_chars);
            if (detail_length > sizeof(exception_detail) - 1) detail_length = sizeof(exception_detail) - 1;
            for (size_t index = 0; index < detail_length; index++) {
                unsigned char character = (unsigned char)exception_message_chars[index];
                exception_detail[index] = character < 32 || character == 127 ? ' ' : (char)character;
            }
        }
        if ((*env)->ExceptionCheck(env)) (*env)->ExceptionClear(env);
        JSValue error = JS_ThrowInternalError(context,
            "Android native network request failed (%s: %s)", exception_type,
            exception_detail[0] == '\0' ? "no detail" : exception_detail);
        if (exception_message_chars != NULL) (*env)->ReleaseStringUTFChars(env, java_exception_message, exception_message_chars);
        if (java_exception_message != NULL) (*env)->DeleteLocalRef(env, java_exception_message);
        if (throwable_base != NULL) (*env)->DeleteLocalRef(env, throwable_base);
        if (exception_type_chars != NULL) (*env)->ReleaseStringUTFChars(env, java_exception_type, exception_type_chars);
        if (java_exception_type != NULL) (*env)->DeleteLocalRef(env, java_exception_type);
        if (throwable_class != NULL) (*env)->DeleteLocalRef(env, throwable_class);
        if (class_class != NULL) (*env)->DeleteLocalRef(env, class_class);
        if (throwable != NULL) (*env)->DeleteLocalRef(env, throwable);
        return error;
    }
    if (java_response == NULL) {
        return JS_ThrowInternalError(context, "Android native network request returned no response");
    }

    size_t response_length = 0;
    char *response_json = java_string_to_utf8(env, java_response, &response_length);
    (*env)->DeleteLocalRef(env, java_response);
    if (response_json == NULL) {
        return JS_ThrowInternalError(context, "Unable to read Android network response");
    }
    JSValue response = JS_ParseJSON(context, response_json, response_length, "network-response.json");
    free(response_json);
    return response;
}

static JSValue native_resource_start(JSContext *context, JSValueConst this_value,
                                     int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->resource_start_method == NULL ||
        !pthread_equal(state->owner_thread, pthread_self())) {
        return JS_ThrowInternalError(context, "Native asynchronous network bridge is unavailable");
    }
    if (argc != 4 || !JS_IsString(argv[0]) || !JS_IsString(argv[1]) ||
        !JS_IsString(argv[2]) || !JS_IsString(argv[3])) {
        return JS_ThrowTypeError(context, "Native asynchronous resource request expects URL, destination, method and options strings");
    }
    size_t url_length = 0, destination_length = 0, method_length = 0, options_length = 0;
    const char *url = JS_ToCStringLen2(context, &url_length, argv[0], 0);
    const char *destination = JS_ToCStringLen2(context, &destination_length, argv[1], 0);
    const char *method = JS_ToCStringLen2(context, &method_length, argv[2], 0);
    const char *options = JS_ToCStringLen2(context, &options_length, argv[3], 0);
    if (url == NULL || destination == NULL || method == NULL || options == NULL) {
        if (url != NULL) JS_FreeCString(context, url);
        if (destination != NULL) JS_FreeCString(context, destination);
        if (method != NULL) JS_FreeCString(context, method);
        if (options != NULL) JS_FreeCString(context, options);
        return JS_EXCEPTION;
    }
    JNIEnv *env = state->current_env;
    jstring java_url = utf8_to_java_string(env, url, url_length);
    jstring java_destination = utf8_to_java_string(env, destination, destination_length);
    jstring java_method = utf8_to_java_string(env, method, method_length);
    jstring java_options = utf8_to_java_string(env, options, options_length);
    JS_FreeCString(context, url);
    JS_FreeCString(context, destination);
    JS_FreeCString(context, method);
    JS_FreeCString(context, options);
    if (java_url == NULL || java_destination == NULL || java_method == NULL || java_options == NULL) {
        if (java_url != NULL) (*env)->DeleteLocalRef(env, java_url);
        if (java_destination != NULL) (*env)->DeleteLocalRef(env, java_destination);
        if (java_method != NULL) (*env)->DeleteLocalRef(env, java_method);
        if (java_options != NULL) (*env)->DeleteLocalRef(env, java_options);
        return JS_ThrowInternalError(context, "Unable to pass asynchronous request metadata to Android");
    }
    qualification_jni_callback(state);
    jlong id = (*env)->CallStaticLongMethod(env, state->runtime_class, state->resource_start_method,
        (jlong)(intptr_t)state, java_url, java_destination, java_method, java_options);
    (*env)->DeleteLocalRef(env, java_url);
    (*env)->DeleteLocalRef(env, java_destination);
    (*env)->DeleteLocalRef(env, java_method);
    (*env)->DeleteLocalRef(env, java_options);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        return JS_ThrowInternalError(context, "Android rejected the asynchronous page request");
    }
    return JS_NewInt64(context, (int64_t)id);
}

static JSValue native_resource_poll(JSContext *context, JSValueConst this_value,
                                    int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->resource_poll_method == NULL ||
        !pthread_equal(state->owner_thread, pthread_self())) {
        return JS_ThrowInternalError(context, "Native asynchronous network bridge is unavailable");
    }
    if (argc != 1 || !JS_IsNumber(argv[0])) return JS_ThrowTypeError(context, "Resource poll expects an identifier");
    int64_t id = 0;
    if (JS_ToInt64(context, &id, argv[0]) < 0 || id <= 0) return JS_ThrowRangeError(context, "Invalid resource identifier");
    JNIEnv *env = state->current_env;
    qualification_jni_callback(state);
    jstring java_response = (jstring)(*env)->CallStaticObjectMethod(
        env, state->runtime_class, state->resource_poll_method, (jlong)id);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        if (java_response != NULL) (*env)->DeleteLocalRef(env, java_response);
        return JS_ThrowInternalError(context, "Android could not read the asynchronous page response");
    }
    if (java_response == NULL) return JS_NULL;
    size_t length = 0;
    char *response_json = java_string_to_utf8(env, java_response, &length);
    (*env)->DeleteLocalRef(env, java_response);
    if (response_json == NULL) return JS_ThrowInternalError(context, "Unable to decode the asynchronous page response");
    JSValue response = JS_ParseJSON(context, response_json, length, "page-fetch-response.json");
    free(response_json);
    return response;
}

static JSValue native_resource_cancel(JSContext *context, JSValueConst this_value,
                                     int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->resource_cancel_method == NULL ||
        !pthread_equal(state->owner_thread, pthread_self())) {
        return JS_ThrowInternalError(context, "Native asynchronous network bridge is unavailable");
    }
    if (argc != 1 || !JS_IsNumber(argv[0])) return JS_ThrowTypeError(context, "Resource cancellation expects an identifier");
    int64_t id = 0;
    if (JS_ToInt64(context, &id, argv[0]) < 0 || id <= 0) return JS_ThrowRangeError(context, "Invalid resource identifier");
    qualification_jni_callback(state);
    (*state->current_env)->CallStaticVoidMethod(state->current_env, state->runtime_class,
        state->resource_cancel_method, (jlong)id);
    if ((*state->current_env)->ExceptionCheck(state->current_env)) {
        (*state->current_env)->ExceptionClear(state->current_env);
        return JS_ThrowInternalError(context, "Android could not cancel the page request");
    }
    return JS_UNDEFINED;
}

/* One bounded, synchronous measurement from the QuickJS owner thread. */
static JSValue native_text_measure(JSContext *context, JSValueConst this_value,
                                   int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->runtime_class == NULL ||
        state->text_measure_method == NULL) {
        return JS_ThrowInternalError(context, "Native text measurement bridge is unavailable");
    }
    if (argc != 1 || !JS_IsString(argv[0])) {
        return JS_ThrowTypeError(context, "Native text measurement expects one JSON string");
    }
    if (state->text_measure_calls >= AURORA_MAX_TEXT_MEASURE_CALLS_PER_EVALUATION) {
        return JS_NewString(context, "null");
    }

    size_t request_length = 0;
    const char *request = JS_ToCStringLen2(context, &request_length, argv[0], 0);
    if (request == NULL) return JS_EXCEPTION;
    if (request_length > AURORA_MAX_TEXT_REQUEST_BYTES) {
        JS_FreeCString(context, request);
        return JS_NewString(context, "null");
    }
    state->text_measure_calls++;
    JNIEnv *env = state->current_env;
    jstring java_request = utf8_to_java_string(env, request, request_length);
    JS_FreeCString(context, request);
    if (java_request == NULL) return JS_NewString(context, "null");

    qualification_jni_callback(state);
    jstring java_response = (jstring)(*env)->CallStaticObjectMethod(
        env, state->runtime_class, state->text_measure_method, java_request);
    (*env)->DeleteLocalRef(env, java_request);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        if (java_response != NULL) (*env)->DeleteLocalRef(env, java_response);
        return JS_NewString(context, "null");
    }
    if (java_response == NULL) return JS_NewString(context, "null");

    size_t response_length = 0;
    char *response = java_string_to_utf8(env, java_response, &response_length);
    (*env)->DeleteLocalRef(env, java_response);
    if (response == NULL) return JS_NewString(context, "null");
    if (response_length > AURORA_MAX_TEXT_RESPONSE_BYTES) {
        free(response);
        return JS_NewString(context, "null");
    }
    JSValue result = JS_NewStringLen(context, response, response_length);
    free(response);
    return result;
}

/* Secure random bytes are supplied only by Android's SecureRandom provider. */
static JSValue native_crypto_random(JSContext *context, JSValueConst this_value,
                                    int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->runtime_class == NULL ||
        state->crypto_random_method == NULL || !pthread_equal(state->owner_thread, pthread_self())) {
        return JS_ThrowInternalError(context, "Android secure random bridge is unavailable");
    }
    double requested = 0.0;
    if (argc != 1 || !JS_IsNumber(argv[0]) || JS_ToFloat64(context, &requested, argv[0]) < 0 ||
        !isfinite(requested) || floor(requested) != requested || requested < 1 ||
        requested > AURORA_MAX_CRYPTO_RANDOM_BYTES) {
        return JS_ThrowRangeError(context, "Android secure random request is outside the supported range");
    }

    JNIEnv *env = state->current_env;
    qualification_jni_callback(state);
    jstring java_response = (jstring)(*env)->CallStaticObjectMethod(
        env, state->runtime_class, state->crypto_random_method, (jint)requested);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        if (java_response != NULL) (*env)->DeleteLocalRef(env, java_response);
        return JS_ThrowInternalError(context, "Android secure random provider failed");
    }
    if (java_response == NULL) return JS_ThrowInternalError(context, "Android secure random provider returned no bytes");

    size_t response_length = 0;
    char *response = java_string_to_utf8(env, java_response, &response_length);
    (*env)->DeleteLocalRef(env, java_response);
    if (response == NULL) return JS_ThrowInternalError(context, "Unable to read Android secure random bytes");
    const size_t expected_length = ((size_t)requested + 2) / 3 * 4;
    if (response_length != expected_length || response_length > 32768) {
        free(response);
        return JS_ThrowInternalError(context, "Android secure random provider returned an invalid byte count");
    }
    JSValue result = JS_NewStringLen(context, response, response_length);
    free(response);
    return result;
}

/* Web Crypto digest input is bounded and decoded by Android's MessageDigest provider. */
static JSValue native_crypto_digest(JSContext *context, JSValueConst this_value,
                                    int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->runtime_class == NULL ||
        state->crypto_digest_method == NULL || !pthread_equal(state->owner_thread, pthread_self())) {
        return JS_ThrowInternalError(context, "Android secure digest bridge is unavailable");
    }
    if (argc != 2 || !JS_IsString(argv[0]) || !JS_IsString(argv[1])) {
        return JS_ThrowTypeError(context, "Android secure digest expects an algorithm and base64 input");
    }
    size_t algorithm_length = 0;
    size_t input_length = 0;
    const char *algorithm = JS_ToCStringLen2(context, &algorithm_length, argv[0], 0);
    const char *input = JS_ToCStringLen2(context, &input_length, argv[1], 0);
    if (algorithm == NULL || input == NULL) {
        if (algorithm != NULL) JS_FreeCString(context, algorithm);
        if (input != NULL) JS_FreeCString(context, input);
        return JS_EXCEPTION;
    }
    if (algorithm_length == 0 || algorithm_length > 16 || input_length > AURORA_MAX_CRYPTO_DIGEST_BASE64_BYTES) {
        JS_FreeCString(context, algorithm);
        JS_FreeCString(context, input);
        return JS_ThrowRangeError(context, "Android secure digest input exceeds the 512 KiB limit");
    }
    JNIEnv *env = state->current_env;
    jstring java_algorithm = utf8_to_java_string(env, algorithm, algorithm_length);
    jstring java_input = utf8_to_java_string(env, input, input_length);
    JS_FreeCString(context, algorithm);
    JS_FreeCString(context, input);
    if (java_algorithm == NULL || java_input == NULL) {
        if (java_algorithm != NULL) (*env)->DeleteLocalRef(env, java_algorithm);
        if (java_input != NULL) (*env)->DeleteLocalRef(env, java_input);
        return JS_ThrowInternalError(context, "Unable to pass secure digest data to Android");
    }
    qualification_jni_callback(state);
    jstring java_response = (jstring)(*env)->CallStaticObjectMethod(
        env, state->runtime_class, state->crypto_digest_method, java_algorithm, java_input);
    (*env)->DeleteLocalRef(env, java_algorithm);
    (*env)->DeleteLocalRef(env, java_input);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        if (java_response != NULL) (*env)->DeleteLocalRef(env, java_response);
        return JS_ThrowInternalError(context, "Android MessageDigest provider failed");
    }
    if (java_response == NULL) return JS_ThrowInternalError(context, "Android MessageDigest provider returned no digest");
    size_t response_length = 0;
    char *response = java_string_to_utf8(env, java_response, &response_length);
    (*env)->DeleteLocalRef(env, java_response);
    if (response == NULL || response_length > 128) {
        free(response);
        return JS_ThrowInternalError(context, "Android MessageDigest provider returned an invalid digest");
    }
    JSValue result = JS_NewStringLen(context, response, response_length);
    free(response);
    return result;
}

/* Android's charset providers are the source of TextDecoder labels and streaming decode state. */
static JSValue native_text_decoder_canonicalize(JSContext *context, JSValueConst this_value,
                                                int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->runtime_class == NULL ||
        state->text_decoder_canonicalize_method == NULL || !pthread_equal(state->owner_thread, pthread_self())) {
        return JS_ThrowInternalError(context, "Android TextDecoder bridge is unavailable");
    }
    if (argc != 3 || !JS_IsString(argv[0]) || !JS_IsBool(argv[1]) || !JS_IsBool(argv[2])) {
        return JS_ThrowTypeError(context, "TextDecoder expects a label and boolean options");
    }
    size_t label_length = 0;
    const char *label = JS_ToCStringLen2(context, &label_length, argv[0], 0);
    if (label == NULL) return JS_EXCEPTION;
    if (label_length == 0 || label_length > 128) {
        JS_FreeCString(context, label);
        return JS_ThrowRangeError(context, "Unsupported TextDecoder encoding label");
    }
    jstring java_label = utf8_to_java_string(state->current_env, label, label_length);
    JS_FreeCString(context, label);
    if (java_label == NULL) return JS_ThrowInternalError(context, "Unable to pass TextDecoder label to Android");
    qualification_jni_callback(state);
    jstring java_response = (jstring)(*state->current_env)->CallStaticObjectMethod(
        state->current_env, state->runtime_class, state->text_decoder_canonicalize_method,
        java_label, (jboolean)JS_ToBool(context, argv[1]), (jboolean)JS_ToBool(context, argv[2]));
    (*state->current_env)->DeleteLocalRef(state->current_env, java_label);
    if ((*state->current_env)->ExceptionCheck(state->current_env)) {
        (*state->current_env)->ExceptionClear(state->current_env);
        if (java_response != NULL) (*state->current_env)->DeleteLocalRef(state->current_env, java_response);
        return JS_ThrowRangeError(context, "Unsupported TextDecoder encoding label");
    }
    if (java_response == NULL) return JS_ThrowRangeError(context, "Unsupported TextDecoder encoding label");
    size_t response_length = 0;
    char *response = java_string_to_utf8(state->current_env, java_response, &response_length);
    (*state->current_env)->DeleteLocalRef(state->current_env, java_response);
    if (response == NULL || response_length == 0 || response_length > 32) {
        free(response);
        return JS_ThrowInternalError(context, "Android returned an invalid TextDecoder encoding");
    }
    JSValue result = JS_NewStringLen(context, response, response_length);
    free(response);
    return result;
}

static JSValue native_text_decoder_decode(JSContext *context, JSValueConst this_value,
                                          int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->runtime_class == NULL ||
        state->text_decoder_decode_method == NULL || !pthread_equal(state->owner_thread, pthread_self())) {
        return JS_ThrowInternalError(context, "Android TextDecoder bridge is unavailable");
    }
    if (argc != 7 || !JS_IsNumber(argv[0]) || !JS_IsString(argv[1]) || !JS_IsBool(argv[2]) ||
        !JS_IsBool(argv[3]) || !JS_IsString(argv[4]) || !JS_IsNumber(argv[5]) || !JS_IsBool(argv[6])) {
        return JS_ThrowTypeError(context, "Android TextDecoder decode arguments are invalid");
    }
    int32_t decoder_id = 0;
    int32_t expected_bytes = -1;
    if (JS_ToInt32(context, &decoder_id, argv[0]) < 0 || JS_ToInt32(context, &expected_bytes, argv[5]) < 0 ||
        decoder_id <= 0 || expected_bytes < 0 || expected_bytes > 8190) {
        return JS_ThrowRangeError(context, "Android TextDecoder input exceeds the supported chunk size");
    }
    size_t label_length = 0;
    size_t encoded_length = 0;
    const char *label = JS_ToCStringLen2(context, &label_length, argv[1], 0);
    const char *encoded = JS_ToCStringLen2(context, &encoded_length, argv[4], 0);
    if (label == NULL || encoded == NULL) {
        if (label != NULL) JS_FreeCString(context, label);
        if (encoded != NULL) JS_FreeCString(context, encoded);
        return JS_EXCEPTION;
    }
    if (label_length == 0 || label_length > 128 || encoded_length > 10920) {
        JS_FreeCString(context, label);
        JS_FreeCString(context, encoded);
        return JS_ThrowRangeError(context, "Android TextDecoder input exceeds its transfer limit");
    }
    JNIEnv *env = state->current_env;
    jstring java_label = utf8_to_java_string(env, label, label_length);
    jstring java_encoded = utf8_to_java_string(env, encoded, encoded_length);
    JS_FreeCString(context, label);
    JS_FreeCString(context, encoded);
    if (java_label == NULL || java_encoded == NULL) {
        if (java_label != NULL) (*env)->DeleteLocalRef(env, java_label);
        if (java_encoded != NULL) (*env)->DeleteLocalRef(env, java_encoded);
        return JS_ThrowInternalError(context, "Unable to pass TextDecoder bytes to Android");
    }
    qualification_jni_callback(state);
    jstring java_response = (jstring)(*env)->CallStaticObjectMethod(
        env, state->runtime_class, state->text_decoder_decode_method, (jint)decoder_id, java_label,
        (jboolean)JS_ToBool(context, argv[2]), (jboolean)JS_ToBool(context, argv[3]),
        java_encoded, (jint)expected_bytes, (jboolean)JS_ToBool(context, argv[6]));
    (*env)->DeleteLocalRef(env, java_label);
    (*env)->DeleteLocalRef(env, java_encoded);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        if (java_response != NULL) (*env)->DeleteLocalRef(env, java_response);
        return JS_ThrowTypeError(context, "Android TextDecoder could not decode the input chunk");
    }
    if (java_response == NULL) return JS_ThrowInternalError(context, "Android TextDecoder returned no decoded text");
    size_t response_length = 0;
    char *response = java_string_to_utf8(env, java_response, &response_length);
    (*env)->DeleteLocalRef(env, java_response);
    if (response == NULL || response_length > AURORA_MAX_GUEST_RPC_RESPONSE_BYTES) {
        free(response);
        return JS_ThrowInternalError(context, "Android TextDecoder returned an oversized result");
    }
    JSValue result = JS_NewStringLen(context, response, response_length);
    free(response);
    return result;
}

static JSValue native_text_decoder_release(JSContext *context, JSValueConst this_value,
                                           int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->runtime_class == NULL ||
        state->text_decoder_release_method == NULL || !pthread_equal(state->owner_thread, pthread_self())) {
        return JS_ThrowInternalError(context, "Android TextDecoder bridge is unavailable");
    }
    int32_t decoder_id = 0;
    if (argc != 1 || !JS_IsNumber(argv[0]) || JS_ToInt32(context, &decoder_id, argv[0]) < 0 || decoder_id <= 0) {
        return JS_ThrowTypeError(context, "Android TextDecoder release expects an identifier");
    }
    qualification_jni_callback(state);
    (*state->current_env)->CallStaticVoidMethod(state->current_env, state->runtime_class,
        state->text_decoder_release_method, (jint)decoder_id);
    if ((*state->current_env)->ExceptionCheck(state->current_env)) {
        (*state->current_env)->ExceptionClear(state->current_env);
        return JS_ThrowInternalError(context, "Android TextDecoder state could not be released");
    }
    return JS_UNDEFINED;
}

/* Synchronously rasterizes a small Canvas region for getImageData. */
static JSValue native_canvas_read(JSContext *context, JSValueConst this_value,
                                  int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->runtime_class == NULL ||
        state->canvas_read_method == NULL || !pthread_equal(state->owner_thread, pthread_self())) {
        return JS_ThrowInternalError(context, "Native Canvas pixel readback is unavailable");
    }
    if (argc != 7 || !JS_IsString(argv[0])) {
        return JS_ThrowTypeError(context, "Canvas pixel readback expects a display list and six numbers");
    }
    if (state->canvas_read_calls >= AURORA_MAX_CANVAS_READ_CALLS_PER_EVALUATION) {
        return JS_ThrowRangeError(context, "Android Canvas readback call limit reached");
    }

    size_t request_length = 0;
    const char *request = JS_ToCStringLen2(context, &request_length, argv[0], 0);
    if (request == NULL) return JS_EXCEPTION;
    if (request_length > AURORA_MAX_CANVAS_READ_REQUEST_BYTES) {
        JS_FreeCString(context, request);
        return JS_ThrowRangeError(context, "Android Canvas display list exceeds the readback limit");
    }

    double x = 0.0, y = 0.0, width_number = 0.0, height_number = 0.0;
    double canvas_width = 0.0, canvas_height = 0.0;
    if (JS_ToFloat64(context, &x, argv[1]) < 0 || JS_ToFloat64(context, &y, argv[2]) < 0 ||
        JS_ToFloat64(context, &width_number, argv[3]) < 0 ||
        JS_ToFloat64(context, &height_number, argv[4]) < 0 ||
        JS_ToFloat64(context, &canvas_width, argv[5]) < 0 ||
        JS_ToFloat64(context, &canvas_height, argv[6]) < 0 ||
        !isfinite(x) || !isfinite(y) || !isfinite(width_number) || !isfinite(height_number) ||
        !isfinite(canvas_width) || !isfinite(canvas_height) ||
        width_number < 1 || height_number < 1 || width_number > 4096 || height_number > 4096 ||
        floor(width_number) != width_number || floor(height_number) != height_number ||
        width_number * height_number > AURORA_MAX_CANVAS_READ_PIXELS ||
        canvas_width < 0 || canvas_height < 0 || canvas_width > 16384 || canvas_height > 16384) {
        JS_FreeCString(context, request);
        return JS_ThrowRangeError(context, "Android Canvas readback dimensions are outside the supported range");
    }

    state->canvas_read_calls++;
    JNIEnv *env = state->current_env;
    jstring java_request = utf8_to_java_string(env, request, request_length);
    JS_FreeCString(context, request);
    if (java_request == NULL) return JS_ThrowInternalError(context, "Unable to transfer the Canvas display list");
    qualification_jni_callback(state);
    jstring java_response = (jstring)(*env)->CallStaticObjectMethod(
        env, state->runtime_class, state->canvas_read_method, java_request,
        (jdouble)x, (jdouble)y, (jint)width_number, (jint)height_number,
        (jdouble)canvas_width, (jdouble)canvas_height);
    (*env)->DeleteLocalRef(env, java_request);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        if (java_response != NULL) (*env)->DeleteLocalRef(env, java_response);
        return JS_ThrowInternalError(context, "Android could not rasterize the Canvas readback region");
    }
    if (java_response == NULL) return JS_ThrowInternalError(context, "Android Canvas readback returned no pixels");

    size_t response_length = 0;
    char *response = java_string_to_utf8(env, java_response, &response_length);
    (*env)->DeleteLocalRef(env, java_response);
    const size_t expected_length = ((((size_t)width_number * (size_t)height_number * 4) + 2) / 3) * 4;
    if (response == NULL) return JS_ThrowInternalError(context, "Unable to decode Android Canvas pixels");
    if (response_length != expected_length || response_length > AURORA_MAX_CANVAS_READ_RESPONSE_BYTES) {
        free(response);
        return JS_ThrowInternalError(context, "Android Canvas readback returned an invalid pixel buffer");
    }
    JSValue result = JS_NewStringLen(context, response, response_length);
    free(response);
    return result;
}

static JSValue native_request_frame(JSContext *context, JSValueConst this_value,
                                    int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->runtime_class == NULL ||
        state->request_frame_method == NULL) {
        return JS_ThrowInternalError(context, "Android frame scheduler is unavailable");
    }
    jint id = 0;
    if (argc != 1 || JS_ToInt32(context, &id, argv[0]) < 0 || id <= 0) {
        return JS_ThrowTypeError(context, "Android frame scheduling expects a positive integer ID");
    }
    JNIEnv *env = state->current_env;
    qualification_jni_callback(state);
    (*env)->CallStaticVoidMethod(env, state->runtime_class, state->request_frame_method,
                                 (jlong)(intptr_t)state, id);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        return JS_ThrowInternalError(context, "Android could not schedule a frame callback");
    }
    return JS_UNDEFINED;
}

static JSValue native_cancel_frame(JSContext *context, JSValueConst this_value,
                                   int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->runtime_class == NULL ||
        state->cancel_frame_method == NULL) {
        return JS_ThrowInternalError(context, "Android frame scheduler is unavailable");
    }
    jint id = 0;
    if (argc != 1 || JS_ToInt32(context, &id, argv[0]) < 0 || id <= 0) {
        return JS_ThrowTypeError(context, "Android frame cancellation expects a positive integer ID");
    }
    JNIEnv *env = state->current_env;
    qualification_jni_callback(state);
    (*env)->CallStaticVoidMethod(env, state->runtime_class, state->cancel_frame_method,
                                 (jlong)(intptr_t)state, id);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        return JS_ThrowInternalError(context, "Android could not cancel a frame callback");
    }
    return JS_UNDEFINED;
}

static JSValue native_schedule_timer(JSContext *context, JSValueConst this_value,
                                     int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->runtime_class == NULL ||
        state->schedule_timer_method == NULL) {
        return JS_ThrowInternalError(context, "Android timer scheduler is unavailable");
    }
    jint id = 0;
    double delay = 0;
    if (argc != 3 || JS_ToInt32(context, &id, argv[0]) < 0 || id <= 0 ||
        JS_ToFloat64(context, &delay, argv[1]) < 0 || !isfinite(delay) || delay < 0 || delay > 86400000) {
        return JS_ThrowTypeError(context, "Android timer scheduling expects a valid ID and bounded delay");
    }
    jboolean repeat = JS_ToBool(context, argv[2]);
    JNIEnv *env = state->current_env;
    qualification_jni_callback(state);
    (*env)->CallStaticVoidMethod(env, state->runtime_class, state->schedule_timer_method,
                                 (jlong)(intptr_t)state, id, (jlong)delay, repeat);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        return JS_ThrowInternalError(context, "Android could not schedule a timer");
    }
    return JS_UNDEFINED;
}

static JSValue native_cancel_timer(JSContext *context, JSValueConst this_value,
                                   int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (state == NULL || state->current_env == NULL || state->runtime_class == NULL ||
        state->cancel_timer_method == NULL) {
        return JS_ThrowInternalError(context, "Android timer scheduler is unavailable");
    }
    jint id = 0;
    if (argc != 1 || JS_ToInt32(context, &id, argv[0]) < 0 || id <= 0) {
        return JS_ThrowTypeError(context, "Android timer cancellation expects a positive integer ID");
    }
    JNIEnv *env = state->current_env;
    qualification_jni_callback(state);
    (*env)->CallStaticVoidMethod(env, state->runtime_class, state->cancel_timer_method,
                                 (jlong)(intptr_t)state, id);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        return JS_ThrowInternalError(context, "Android could not cancel a timer");
    }
    return JS_UNDEFINED;
}

static void destroy_guest_runtime(AuroraRuntime *host) {
    if (host == NULL || host->guest == NULL) return;
    AuroraGuestRuntime *guest = host->guest;
    if (guest->eval_active) {
        guest->dispose_requested = 1;
        return;
    }
    host->guest = NULL;
    guest->interrupt_enabled = 0;
    if (guest->runtime != NULL) JS_SetInterruptHandler(guest->runtime, NULL, NULL);
    if (guest->context != NULL) JS_FreeContext(guest->context);
    if (guest->runtime != NULL) JS_FreeRuntime(guest->runtime);
    free(guest);
}

static JSValue native_guest_rpc(JSContext *context, JSValueConst this_value,
                                int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraGuestRuntime *guest = (AuroraGuestRuntime *)JS_GetContextOpaque(context);
    if (guest == NULL || guest->host == NULL || guest->context != context ||
        guest->host->guest != guest || !guest->eval_active || guest->dispose_requested ||
        !pthread_equal(guest->owner_thread, pthread_self()) ||
        guest->host->current_env == NULL || !guest->host->interrupt_enabled) {
        return JS_ThrowInternalError(context, "Aurora guest RPC is unavailable");
    }
    const int64_t call_started_ns = monotonic_now_ns();
    if (guest->host->qualification_active)
        qualification_add(&guest->host->qualification_guest_host_rpc, 1);
    if (call_started_ns >= guest->deadline_ns) {
        guest->interrupted = 1;
        return JS_ThrowInternalError(context, "Aurora guest execution budget was exceeded");
    }
    if (call_started_ns >= guest->host->deadline_ns) {
        guest->host_interrupted = 1;
        return JS_ThrowInternalError(context, "Aurora host execution budget was exceeded");
    }
    if (argc != 1 || !JS_IsString(argv[0])) {
        return JS_ThrowTypeError(context, "Aurora guest RPC expects one JSON string");
    }

    size_t request_length = 0;
    const char *request = JS_ToCStringLen2(context, &request_length, argv[0], 0);
    if (request == NULL) return JS_EXCEPTION;
    if (request_length == 0 || request_length > AURORA_MAX_GUEST_RPC_BYTES) {
        JS_FreeCString(context, request);
        return JS_ThrowRangeError(context, "Aurora guest RPC request exceeds its size limit");
    }
    if (guest->host->qualification_active) {
        qualification_add(&guest->host->qualification_request_bytes, request_length);
        qualification_add(&guest->host->qualification_copy_operations, 1);
        qualification_add(&guest->host->qualification_copied_bytes, request_length);
    }

    JSContext *host_context = guest->host->context;
    JSValue host_global = JS_GetGlobalObject(host_context);
    JSValue android = JS_IsException(host_global) ? JS_EXCEPTION
        : JS_GetPropertyStr(host_context, host_global, "AuroraAndroid");
    JSValue dispatch = JS_IsException(android) ? JS_EXCEPTION
        : JS_GetPropertyStr(host_context, android, "dispatchGuestRpc");
    if (JS_IsException(host_global) || JS_IsException(android) || JS_IsException(dispatch) ||
        !JS_IsFunction(host_context, dispatch)) {
        if (JS_IsException(host_global) || JS_IsException(android) || JS_IsException(dispatch)) {
            JSValue host_exception = JS_GetException(host_context);
            JS_FreeValue(host_context, host_exception);
        }
        if (!JS_IsException(dispatch)) JS_FreeValue(host_context, dispatch);
        if (!JS_IsException(android)) JS_FreeValue(host_context, android);
        if (!JS_IsException(host_global)) JS_FreeValue(host_context, host_global);
        JS_FreeCString(context, request);
        return JS_ThrowInternalError(context, "Aurora guest RPC dispatcher is unavailable");
    }

    JSValue host_request = JS_NewStringLen(host_context, request, request_length);
    if (guest->host->qualification_active && !JS_IsException(host_request)) {
        qualification_add(&guest->host->qualification_copy_operations, 1);
        qualification_add(&guest->host->qualification_copied_bytes, request_length);
    }
    JS_FreeCString(context, request);
    if (JS_IsException(host_request)) {
        JSValue host_exception = JS_GetException(host_context);
        JS_FreeValue(host_context, host_exception);
        JS_FreeValue(host_context, dispatch);
        JS_FreeValue(host_context, android);
        JS_FreeValue(host_context, host_global);
        return JS_ThrowInternalError(context, "Unable to pass an Aurora guest RPC request");
    }

    JSValue response = JS_Call(host_context, dispatch, android, 1, &host_request);
    JS_FreeValue(host_context, host_request);
    JS_FreeValue(host_context, dispatch);
    JS_FreeValue(host_context, android);
    JS_FreeValue(host_context, host_global);
    if (JS_IsException(response)) {
        JSValue host_exception = JS_GetException(host_context);
        JS_FreeValue(host_context, host_exception);
        return JS_ThrowInternalError(context, "Aurora guest RPC was rejected by the host");
    }
    const int64_t now_ns = monotonic_now_ns();
    if (guest->dispose_requested || now_ns >= guest->deadline_ns ||
        now_ns >= guest->host->deadline_ns) {
        if (now_ns >= guest->deadline_ns) guest->interrupted = 1;
        if (now_ns >= guest->host->deadline_ns) guest->host_interrupted = 1;
        JS_FreeValue(host_context, response);
        return JS_ThrowInternalError(context, "Aurora guest execution budget was exceeded");
    }
    if (!JS_IsString(response)) {
        JS_FreeValue(host_context, response);
        return JS_ThrowTypeError(context, "Aurora guest RPC dispatcher must return a JSON string");
    }

    size_t response_length = 0;
    const char *response_utf8 = JS_ToCStringLen2(host_context, &response_length, response, 0);
    JS_FreeValue(host_context, response);
    if (response_utf8 == NULL) {
        JSValue host_exception = JS_GetException(host_context);
        JS_FreeValue(host_context, host_exception);
        return JS_ThrowInternalError(context, "Unable to read an Aurora guest RPC response");
    }
    if (response_length > AURORA_MAX_GUEST_RPC_RESPONSE_BYTES) {
        JS_FreeCString(host_context, response_utf8);
        return JS_ThrowRangeError(context, "Aurora guest RPC response exceeds its size limit");
    }
    if (guest->host->qualification_active) {
        qualification_add(&guest->host->qualification_response_bytes, response_length);
        qualification_add(&guest->host->qualification_copy_operations, 1);
        qualification_add(&guest->host->qualification_copied_bytes, response_length);
    }
    JSValue guest_response = JS_NewStringLen(context, response_utf8, response_length);
    if (guest->host->qualification_active && !JS_IsException(guest_response)) {
        qualification_add(&guest->host->qualification_copy_operations, 1);
        qualification_add(&guest->host->qualification_copied_bytes, response_length);
    }
    JS_FreeCString(host_context, response_utf8);
    if (JS_IsException(guest_response)) return JS_EXCEPTION;
    return guest_response;
}

static char *android_module_normalize(JSContext *context, const char *base_name,
                                      const char *module_name, void *opaque) {
    AuroraGuestRuntime *guest = (AuroraGuestRuntime *)opaque;
    if (guest == NULL || guest->host == NULL || guest->host->current_env == NULL ||
        guest->host->module_resolve_method == NULL || guest->module_page_origin[0] == '\0') {
        JS_ThrowInternalError(context, "Android module URL resolver is unavailable");
        return NULL;
    }
    JNIEnv *env = guest->host->current_env;
    jstring java_base = utf8_to_java_string(env, base_name, strlen(base_name));
    jstring java_specifier = utf8_to_java_string(env, module_name, strlen(module_name));
    jstring java_origin = utf8_to_java_string(env, guest->module_page_origin,
                                               strlen(guest->module_page_origin));
    if (java_base == NULL || java_specifier == NULL || java_origin == NULL) {
        if (java_base != NULL) (*env)->DeleteLocalRef(env, java_base);
        if (java_specifier != NULL) (*env)->DeleteLocalRef(env, java_specifier);
        if (java_origin != NULL) (*env)->DeleteLocalRef(env, java_origin);
        JS_ThrowOutOfMemory(context);
        return NULL;
    }
    qualification_jni_callback(guest->host);
    jstring java_resolved = (jstring)(*env)->CallStaticObjectMethod(
        env, guest->host->runtime_class, guest->host->module_resolve_method,
        java_base, java_specifier, java_origin);
    (*env)->DeleteLocalRef(env, java_base);
    (*env)->DeleteLocalRef(env, java_specifier);
    (*env)->DeleteLocalRef(env, java_origin);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        if (java_resolved != NULL) (*env)->DeleteLocalRef(env, java_resolved);
        JS_ThrowReferenceError(context, "Android module import is invalid or cross-origin");
        return NULL;
    }
    if (java_resolved == NULL) {
        JS_ThrowReferenceError(context, "Android module resolver returned no URL");
        return NULL;
    }
    size_t resolved_length = 0;
    char *resolved_utf8 = java_string_to_utf8(env, java_resolved, &resolved_length);
    (*env)->DeleteLocalRef(env, java_resolved);
    if (resolved_utf8 == NULL || resolved_length == 0 ||
        resolved_length >= AURORA_MAX_GUEST_FILENAME_BYTES) {
        free(resolved_utf8);
        JS_ThrowRangeError(context, "Android module URL exceeds its limit");
        return NULL;
    }
    char *normalized = js_malloc(context, resolved_length + 1);
    if (normalized == NULL) {
        free(resolved_utf8);
        return NULL;
    }
    memcpy(normalized, resolved_utf8, resolved_length);
    normalized[resolved_length] = '\0';
    free(resolved_utf8);
    return normalized;
}

static int android_module_set_import_meta_url(JSContext *context, JSValueConst module_value) {
    if (!JS_IsModule(module_value)) {
        JS_ThrowInternalError(context, "Android module bytecode is invalid");
        return -1;
    }
    JSModuleDef *module = JS_VALUE_GET_PTR(module_value);
    JSValue import_meta = JS_GetImportMeta(context, module);
    if (JS_IsException(import_meta)) return -1;
    JSAtom import_name = JS_GetModuleName(context, module);
    if (import_name == JS_ATOM_NULL) {
        JS_FreeValue(context, import_meta);
        JS_ThrowInternalError(context, "Android module has no canonical URL");
        return -1;
    }
    JSValue import_url = JS_AtomToValue(context, import_name);
    JS_FreeAtom(context, import_name);
    if (JS_IsException(import_url)) {
        JS_FreeValue(context, import_meta);
        return -1;
    }
    int result = JS_SetPropertyStr(context, import_meta, "url", import_url);
    JS_FreeValue(context, import_meta);
    return result < 0 ? -1 : 0;
}

static JSModuleDef *android_module_load(JSContext *context, const char *module_name,
                                       void *opaque) {
    AuroraGuestRuntime *guest = (AuroraGuestRuntime *)opaque;
    if (guest == NULL || guest->host == NULL || guest->host->current_env == NULL ||
        guest->host->module_load_method == NULL || guest->module_page_origin[0] == '\0') {
        JS_ThrowInternalError(context, "Android module loader is unavailable");
        return NULL;
    }
    if (++guest->module_count > AURORA_MAX_GUEST_MODULES) {
        JS_ThrowRangeError(context, "Android module graph exceeds 32 files");
        return NULL;
    }
    JNIEnv *env = guest->host->current_env;
    jstring java_url = utf8_to_java_string(env, module_name, strlen(module_name));
    jstring java_origin = utf8_to_java_string(env, guest->module_page_origin,
                                               strlen(guest->module_page_origin));
    if (java_url == NULL || java_origin == NULL) {
        if (java_url != NULL) (*env)->DeleteLocalRef(env, java_url);
        if (java_origin != NULL) (*env)->DeleteLocalRef(env, java_origin);
        JS_ThrowOutOfMemory(context);
        return NULL;
    }
    const uint64_t network_started_ns = monotonic_now_ns();
    qualification_jni_callback(guest->host);
    jstring java_source = (jstring)(*env)->CallStaticObjectMethod(
        env, guest->host->runtime_class, guest->host->module_load_method,
        java_url, java_origin);
    const uint64_t network_elapsed_ns = monotonic_now_ns() - network_started_ns;
    guest->module_network_time_ns += network_elapsed_ns;
    if (guest->eval_active) guest->deadline_ns += (int64_t)network_elapsed_ns;
    (*env)->DeleteLocalRef(env, java_url);
    (*env)->DeleteLocalRef(env, java_origin);
    if (guest->module_network_time_ns > (uint64_t)AURORA_MAX_GUEST_MODULE_NETWORK_MS * 1000000ULL) {
        if ((*env)->ExceptionCheck(env)) (*env)->ExceptionClear(env);
        if (java_source != NULL) (*env)->DeleteLocalRef(env, java_source);
        JS_ThrowRangeError(context, "Android module graph exceeded its network-time limit");
        return NULL;
    }
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        if (java_source != NULL) (*env)->DeleteLocalRef(env, java_source);
        JS_ThrowReferenceError(context, "Android could not load the same-origin module");
        return NULL;
    }
    if (java_source == NULL) {
        JS_ThrowReferenceError(context, "Android module response was empty");
        return NULL;
    }
    size_t source_length = 0;
    char *source = java_string_to_utf8(env, java_source, &source_length);
    (*env)->DeleteLocalRef(env, java_source);
    if (source == NULL) {
        JS_ThrowOutOfMemory(context);
        return NULL;
    }
    if (source_length > AURORA_MAX_GUEST_SOURCE_BYTES ||
        source_length > AURORA_MAX_GUEST_MODULE_SOURCE_BYTES - guest->module_source_bytes) {
        free(source);
        JS_ThrowRangeError(context, "Android module graph exceeds its source-size limit");
        return NULL;
    }
    guest->module_source_bytes += source_length;
    JSValue compiled = JS_Eval(context, source, source_length, module_name,
                               JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
    free(source);
    if (JS_IsException(compiled)) return NULL;
    if (android_module_set_import_meta_url(context, compiled) < 0) {
        JS_FreeValue(context, compiled);
        return NULL;
    }
    JSModuleDef *module = JS_VALUE_GET_PTR(compiled);
    JS_FreeValue(context, compiled);
    return module;
}

static void android_finish_dynamic_import_error(JSContext *context, JSValue token,
                                               const char *message) {
    JS_ThrowTypeError(context, "%s", message);
    JSValue exception = JS_GetException(context);
    JS_FinishDynamicImport(context, token, JS_EXCEPTION, exception);
}

static void android_dynamic_import(JSContext *context, const char *base_name,
                                   const char *module_name, JSValue token,
                                   JSValueConst attributes, void *opaque) {
    AuroraGuestRuntime *guest = (AuroraGuestRuntime *)opaque;
    if (guest == NULL || guest->host == NULL || guest->host->current_env == NULL ||
        guest->host->module_load_method == NULL || guest->module_page_origin[0] == '\0') {
        android_finish_dynamic_import_error(context, token,
                                             "Android dynamic module loader is unavailable");
        return;
    }
    if (!JS_IsUndefined(attributes)) {
        android_finish_dynamic_import_error(context, token,
                                             "Android dynamic import attributes are not supported");
        return;
    }
    JSValue promise = JS_LoadModule(context, base_name, module_name, JS_UNDEFINED);
    if (JS_IsException(promise)) {
        JSValue exception = JS_GetException(context);
        JS_FinishDynamicImport(context, token, JS_EXCEPTION, exception);
        return;
    }
    JS_FinishDynamicImport(context, token, promise, JS_UNDEFINED);
}

static AuroraGuestRuntime *create_guest_runtime(AuroraRuntime *host) {
    AuroraGuestRuntime *guest = (AuroraGuestRuntime *)calloc(1, sizeof(AuroraGuestRuntime));
    if (guest == NULL) return NULL;
    guest->host = host;
    guest->owner_thread = host->owner_thread;
    guest->runtime = JS_NewRuntime();
    if (guest->runtime == NULL) {
        free(guest);
        return NULL;
    }
    JS_SetModuleLoaderFunc(guest->runtime, android_module_normalize,
                           android_module_load, guest);
    JS_SetDynamicImportFunc(guest->runtime, android_dynamic_import, guest);
    JS_SetMemoryLimit(guest->runtime, host->guest_memory_limit_bytes);
    JS_SetMaxStackSize(guest->runtime, host->guest_stack_limit_bytes);
    JS_SetInterruptHandler(guest->runtime, guest_interrupt_at_deadline, guest);
    guest->context = JS_NewContext(guest->runtime);
    if (guest->context == NULL) {
        JS_FreeRuntime(guest->runtime);
        free(guest);
        return NULL;
    }
    JS_SetContextOpaque(guest->context, guest);
    JSValue global = JS_GetGlobalObject(guest->context);
    JSValue rpc = JS_NewCFunction(guest->context, native_guest_rpc, "__auroraGuestRpc", 1);
    int rpc_install_attempted = 0;
    int install_failed = JS_IsException(global) || JS_IsException(rpc);
    if (!install_failed) {
        rpc_install_attempted = 1;
        install_failed = JS_DefinePropertyValueStr(guest->context, global, "__auroraGuestRpc", rpc,
                                                   JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0;
    }
    if (install_failed) {
        if (JS_IsException(global) || JS_IsException(rpc)) {
            JSValue exception = JS_GetException(guest->context);
            JS_FreeValue(guest->context, exception);
        }
        if (!rpc_install_attempted && !JS_IsException(rpc)) JS_FreeValue(guest->context, rpc);
        if (!JS_IsException(global)) JS_FreeValue(guest->context, global);
        JS_FreeContext(guest->context);
        JS_FreeRuntime(guest->runtime);
        free(guest);
        return NULL;
    }
    JS_FreeValue(guest->context, global);
    host->guest = guest;
    return guest;
}

/*
 * Guest errors cross two independent QuickJS runtimes. Return a generic,
 * tagged failure and (when available) one allowlisted standard error category;
 * exception message text from an untrusted page never reaches the host context.
 */
static JSValue guest_eval_error_result(JSContext *context, const char *message) {
    JSValue result = JS_NewObject(context);
    if (JS_IsException(result)) return result;
    JSValue error = JS_NewString(context, message);
    if (JS_IsException(error)) {
        JS_FreeValue(context, result);
        return error;
    }
    if (JS_DefinePropertyValueStr(context, result, "__auroraGuestError", error,
                                  JS_PROP_CONFIGURABLE) < 0) {
        JS_FreeValue(context, result);
        return JS_EXCEPTION;
    }
    return result;
}

static const char *safe_guest_missing_global(JSContext *context, JSValueConst exception) {
    JSAtom message_atom = JS_NewAtom(context, "message");
    if (message_atom == JS_ATOM_NULL) return NULL;
    JSPropertyDescriptor descriptor;
    memset(&descriptor, 0, sizeof(descriptor));
    int has_message = JS_GetOwnProperty(context, &descriptor, exception, message_atom);
    JS_FreeAtom(context, message_atom);
    if (has_message <= 0) {
        if (has_message < 0 && JS_HasException(context)) {
            JSValue getter_exception = JS_GetException(context);
            JS_FreeValue(context, getter_exception);
        }
        return NULL;
    }
    if ((descriptor.flags & JS_PROP_GETSET) != 0 || !JS_IsString(descriptor.value)) {
        JS_FreeValue(context, descriptor.value);
        JS_FreeValue(context, descriptor.getter);
        JS_FreeValue(context, descriptor.setter);
        return NULL;
    }
    const char *message_text = JS_ToCString(context, descriptor.value);
    JS_FreeValue(context, descriptor.value);
    JS_FreeValue(context, descriptor.getter);
    JS_FreeValue(context, descriptor.setter);
    if (message_text == NULL) {
        if (JS_HasException(context)) {
            JSValue conversion_exception = JS_GetException(context);
            JS_FreeValue(context, conversion_exception);
        }
        return NULL;
    }
    static const char *const allowed_globals[] = {
        "AbortController", "AbortSignal", "Blob", "DOMException", "DOMParser",
        "File", "FileReader", "FormData", "FontFace", "Headers", "Image",
        "ImageData", "IntersectionObserver", "IntersectionObserverEntry", "MutationObserver",
        "OffscreenCanvas", "Request", "Response", "ResizeObserver", "TextDecoder",
        "TextEncoder", "URL", "URLSearchParams", "XMLHttpRequest", "cancelAnimationFrame",
        "clearInterval", "clearTimeout", "console", "crypto", "document", "fetch",
        "getComputedStyle", "history", "localStorage", "location", "navigator",
        "performance", "requestAnimationFrame", "self", "sessionStorage", "setInterval",
        "setTimeout", "window"
    };
    const char *missing_global = NULL;
    for (size_t index = 0; index < sizeof(allowed_globals) / sizeof(allowed_globals[0]); index++) {
        char expected[96];
        snprintf(expected, sizeof(expected), "%s is not defined", allowed_globals[index]);
        if (strcmp(message_text, expected) == 0) {
            missing_global = allowed_globals[index];
            break;
        }
    }
    JS_FreeCString(context, message_text);
    return missing_global;
}

/* Return only a fixed Error category and a vetted global name; never guest message text. */
static const char *safe_guest_error_category(JSContext *context, JSValueConst exception,
                                             const char **missing_global) {
    if (missing_global != NULL) *missing_global = NULL;
    if (!JS_IsError(exception)) return NULL;
    JSValue name = JS_GetPropertyStr(context, exception, "name");
    if (JS_IsException(name)) {
        JSValue getter_exception = JS_GetException(context);
        JS_FreeValue(context, getter_exception);
        return "Error";
    }
    if (!JS_IsString(name)) {
        JS_FreeValue(context, name);
        return "Error";
    }
    const char *name_text = JS_ToCString(context, name);
    JS_FreeValue(context, name);
    if (name_text == NULL) {
        if (JS_HasException(context)) {
            JSValue conversion_exception = JS_GetException(context);
            JS_FreeValue(context, conversion_exception);
        }
        return "Error";
    }
    static const char *const allowed[] = {
        "Error", "EvalError", "RangeError", "ReferenceError", "SyntaxError",
        "TypeError", "URIError", "AggregateError", "InternalError"
    };
    const char *category = "Error";
    for (size_t index = 0; index < sizeof(allowed) / sizeof(allowed[0]); index++) {
        if (strcmp(name_text, allowed[index]) == 0) {
            category = allowed[index];
            break;
        }
    }
    JS_FreeCString(context, name_text);
    if (missing_global != NULL && strcmp(category, "ReferenceError") == 0) {
        *missing_global = safe_guest_missing_global(context, exception);
    }
    return category;
}

/* This C global exists only in the privileged engine context. */
static JSValue native_guest_eval(JSContext *context, JSValueConst this_value,
                                 int argc, JSValueConst *argv) {
    (void)this_value;
    AuroraRuntime *host = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (host == NULL || host->context != context || host->current_env == NULL ||
        !host->interrupt_enabled || !pthread_equal(host->owner_thread, pthread_self())) {
        return JS_ThrowInternalError(context, "Android guest evaluation is unavailable");
    }
    if (host->guest_eval_active) {
        return JS_ThrowInternalError(context, "Nested Android guest evaluation is blocked");
    }
    if ((argc != 2 && argc != 4) || !JS_IsString(argv[0]) || !JS_IsString(argv[1]) ||
        (argc == 4 && (!JS_IsBool(argv[2]) || !JS_IsString(argv[3])))) {
        return JS_ThrowTypeError(context, "Android guest evaluation expects source, filename, module mode and origin");
    }
    const int module_mode = argc == 4 && JS_ToBool(context, argv[2]) > 0;
    static const char bootstrap_filename[] = "<aurora-android-bootstrap>";

    size_t source_length = 0;
    size_t filename_length = 0;
    size_t origin_length = 0;
    const char *source = JS_ToCStringLen2(context, &source_length, argv[0], 0);
    const char *filename = JS_ToCStringLen2(context, &filename_length, argv[1], 0);
    const char *module_origin = argc == 4 ? JS_ToCStringLen2(context, &origin_length, argv[3], 0) : NULL;
    if (source == NULL || filename == NULL || (argc == 4 && module_origin == NULL)) {
        if (source != NULL) JS_FreeCString(context, source);
        if (filename != NULL) JS_FreeCString(context, filename);
        if (module_origin != NULL) JS_FreeCString(context, module_origin);
        return JS_EXCEPTION;
    }
    const int bootstrap_mode = !module_mode &&
        filename_length == sizeof(bootstrap_filename) - 1 &&
        memcmp(filename, bootstrap_filename, sizeof(bootstrap_filename) - 1) == 0;
    const size_t source_limit = bootstrap_mode
        ? AURORA_MAX_GUEST_BOOTSTRAP_SOURCE_BYTES : AURORA_MAX_GUEST_SOURCE_BYTES;
    if (source_length > source_limit ||
        filename_length == 0 || filename_length > AURORA_MAX_GUEST_FILENAME_BYTES ||
        memchr(filename, '\0', filename_length) != NULL ||
        (argc == 4 && (origin_length == 0 || origin_length >= AURORA_MAX_GUEST_FILENAME_BYTES ||
                       memchr(module_origin, '\0', origin_length) != NULL))) {
        JS_FreeCString(context, source);
        JS_FreeCString(context, filename);
        if (module_origin != NULL) JS_FreeCString(context, module_origin);
        return JS_ThrowRangeError(context, "Android guest script exceeds its source or filename limit");
    }

    AuroraGuestRuntime *guest = host->guest;
    if (guest != NULL && guest->dispose_requested) {
        destroy_guest_runtime(host);
        guest = NULL;
    }
    if (guest == NULL) guest = create_guest_runtime(host);
    if (guest == NULL) {
        JS_FreeCString(context, source);
        JS_FreeCString(context, filename);
        if (module_origin != NULL) JS_FreeCString(context, module_origin);
        return JS_ThrowOutOfMemory(context);
    }

    if (argc == 4) {
        memcpy(guest->module_page_origin, module_origin, origin_length);
        guest->module_page_origin[origin_length] = '\0';
        guest->module_count = module_mode ? 1 : 0;
        guest->module_source_bytes = module_mode ? source_length : 0;
        guest->module_network_time_ns = 0;
    } else {
        guest->module_page_origin[0] = '\0';
    }
    if (module_mode) {
        if (guest->module_count > AURORA_MAX_GUEST_MODULES ||
            guest->module_source_bytes > AURORA_MAX_GUEST_MODULE_SOURCE_BYTES) {
            JS_FreeCString(context, source);
            JS_FreeCString(context, filename);
            JS_FreeCString(context, module_origin);
            return JS_ThrowRangeError(context, "Android module entry exceeds its graph-size limit");
        }
    }

    host->guest_eval_active = 1;
    guest->eval_active = 1;
    guest->interrupted = 0;
    guest->host_interrupted = 0;
    guest->dispose_requested = 0;
    int64_t guest_time_budget_ms = host->guest_time_budget_ms;
    if (bootstrap_mode && guest_time_budget_ms < AURORA_GUEST_BOOTSTRAP_TIME_BUDGET_MS) {
        guest_time_budget_ms = AURORA_GUEST_BOOTSTRAP_TIME_BUDGET_MS;
    }
    guest->deadline_ns = monotonic_now_ns() + guest_time_budget_ms * 1000000LL;
    guest->interrupt_enabled = 1;
    const uint64_t guest_eval_started_ns = host->qualification_active ? (uint64_t)monotonic_now_ns() : 0;
    JSValue result;
    if (module_mode) {
        result = JS_Eval(guest->context, source, source_length, filename,
                         JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
        if (!JS_IsException(result)) {
            if (android_module_set_import_meta_url(guest->context, result) < 0) {
                JS_FreeValue(guest->context, result);
                result = JS_EXCEPTION;
            } else {
                result = JS_EvalFunction(guest->context, result);
            }
        }
    } else {
        result = JS_Eval(guest->context, source, source_length, filename, JS_EVAL_TYPE_GLOBAL);
    }
    int failed = JS_IsException(result);
    const char *guest_error_category = NULL;
    const char *guest_missing_global = NULL;
    if (failed) {
        JSValue guest_exception = JS_GetException(guest->context);
        guest_error_category = safe_guest_error_category(guest->context, guest_exception,
                                                         &guest_missing_global);
        JS_FreeValue(guest->context, guest_exception);
    }
    int jobs = 0;
    int job_limit_exceeded = 0;
    /* A script exception does not cancel Promise jobs queued by that script.
       Drain this task's jobs under the same deadline, while preserving the
       original exception as the reported failure. */
    while (JS_IsJobPending(guest->runtime) && jobs < AURORA_MAX_GUEST_JOBS_PER_EVALUATION) {
        if (monotonic_now_ns() >= guest->deadline_ns) {
            guest->interrupted = 1;
            failed = 1;
            break;
        }
        jobs++;
        JSContext *job_context = NULL;
        if (JS_ExecutePendingJob(guest->runtime, &job_context) < 0) {
            failed = 1;
            if (job_context != NULL) {
                JSValue exception = JS_GetException(job_context);
                if (guest_error_category == NULL) {
                    guest_error_category = safe_guest_error_category(job_context, exception,
                                                                     &guest_missing_global);
                }
                JS_FreeValue(job_context, exception);
            }
        }
    }
    job_limit_exceeded = JS_IsJobPending(guest->runtime);
    if (job_limit_exceeded) failed = 1;
    if (host->qualification_active)
        qualification_add(&host->qualification_guest_execution_ns,
                          (uint64_t)monotonic_now_ns() - guest_eval_started_ns);
    guest->interrupt_enabled = 0;
    guest->eval_active = 0;
    host->guest_eval_active = 0;
    JS_FreeValue(guest->context, result);
    JS_FreeCString(context, source);
    JS_FreeCString(context, filename);
    if (module_origin != NULL) JS_FreeCString(context, module_origin);

    const int interrupted = guest->interrupted;
    const int host_interrupted = guest->host_interrupted;
    const int disposed = guest->dispose_requested;
    if (disposed || interrupted || host_interrupted || job_limit_exceeded) {
        destroy_guest_runtime(host);
    }
    if (failed) {
        if (host_interrupted) {
            return guest_eval_error_result(context, "Android host execution budget expired during guest evaluation");
        }
        if (interrupted) {
            return guest_eval_error_result(context, "Android guest script exceeded its execution budget");
        }
        if (disposed) return guest_eval_error_result(context, "Android guest runtime was disposed");
        if (job_limit_exceeded) {
            return guest_eval_error_result(context, "Android guest script exceeded its job limit");
        }
        if (guest_error_category != NULL) {
            char error_message[128];
            if (guest_missing_global != NULL) {
                snprintf(error_message, sizeof(error_message),
                         "Android guest script threw an exception (%s: %s is not defined)",
                         guest_error_category, guest_missing_global);
            } else {
                snprintf(error_message, sizeof(error_message),
                         "Android guest script threw an exception (%s)", guest_error_category);
            }
            return guest_eval_error_result(context, error_message);
        }
        return guest_eval_error_result(context, "Android guest script threw an exception");
    }
    return JS_UNDEFINED;
}

/* Disposal during guest-to-host RPC is deferred until the guest stack unwinds. */
static JSValue native_guest_dispose(JSContext *context, JSValueConst this_value,
                                    int argc, JSValueConst *argv) {
    (void)this_value;
    (void)argv;
    AuroraRuntime *host = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (host == NULL || host->context != context || !pthread_equal(host->owner_thread, pthread_self())) {
        return JS_ThrowInternalError(context, "Android guest disposal is unavailable");
    }
    if (argc != 0) return JS_ThrowTypeError(context, "Android guest disposal takes no arguments");
    destroy_guest_runtime(host);
    return JS_UNDEFINED;
}

static AuroraRuntime *runtime_for_owner_thread(JNIEnv *env, jlong handle) {
    AuroraRuntime *state = (AuroraRuntime *)(intptr_t)handle;
    if (state == NULL) {
        throw_native_state(env, "QuickJS runtime is closed");
        return NULL;
    }
    if (!pthread_equal(state->owner_thread, pthread_self())) {
        throw_native_state(env, "QuickJS runtime must stay on its creating thread");
        return NULL;
    }
    return state;
}

static jstring quickjs_value_to_java(JNIEnv *env, JSContext *context, JSValue value) {
    size_t length = 0;
    const char *utf8 = JS_ToCStringLen2(context, &length, value, 0);
    if (utf8 == NULL) return NULL;
    if (length > AURORA_MAX_JAVA_RESULT_BYTES) {
        JS_FreeCString(context, utf8);
        throw_java(env, "java/lang/IllegalStateException",
                   "QuickJS result exceeds the 1 MiB Android bridge limit");
        return NULL;
    }
    jstring result = utf8_to_java_string(env, utf8, length);
    JS_FreeCString(context, utf8);
    return result;
}

static void throw_quickjs_exception(JNIEnv *env, AuroraRuntime *state) {
    JSValue exception = JS_GetException(state->context);
    jstring message = quickjs_value_to_java(env, state->context, exception);
    if (message == NULL) {
        throw_native_state(env, "QuickJS evaluation failed");
    } else {
        jclass exception_class = (*env)->FindClass(env, "java/lang/IllegalStateException");
        if (exception_class != NULL) {
            jmethodID constructor = (*env)->GetMethodID(env, exception_class, "<init>", "(Ljava/lang/String;)V");
            if (constructor != NULL) {
                jobject java_exception = (*env)->NewObject(env, exception_class, constructor, message);
                if (java_exception != NULL) (*env)->Throw(env, (jthrowable)java_exception);
            }
        }
    }
    JS_FreeValue(state->context, exception);
}

/*
 * QuickJS raises its next automatic-GC threshold to 1.5x the post-GC heap
 * size. With a hard allocator limit, that threshold can end up above the
 * limit, so later allocations fail without another collection. Re-arm a
 * bounded threshold at each top-level evaluation and collect first when the
 * allocator is already close to the cap.
 */
static void prepare_runtime_evaluation(AuroraRuntime *state) {
    JSRuntime *runtime = state->runtime;
    JSMemoryUsage usage;
    JS_ComputeMemoryUsage(runtime, &usage);
    if (usage.malloc_limit <= 0) return;

    const size_t limit = (size_t)usage.malloc_limit;
    const size_t threshold = (limit * 3) / 5; /* keep a 40% allocator reserve for native rendering */
    const size_t malloc_size = (size_t)usage.malloc_size;
    const size_t memory_used = (size_t)usage.memory_used_size;
    const size_t unaccounted = malloc_size > memory_used ? malloc_size - memory_used : 0;
    const size_t one_mebibyte = (size_t)1024 * 1024;
    /* Large QuickJS allocator slack can be reclaimable even while total
     * malloc_size remains below the hard-cap threshold. Revisit it only when
     * slack/allocations have grown since the previous safe evaluation entry,
     * so input-event bursts do not trigger a futile GC on every event. */
    const int unaccounted_pressure = unaccounted >= (size_t)8 * one_mebibyte &&
        (state->last_gc_malloc_size == 0 ||
         malloc_size > state->last_gc_malloc_size + one_mebibyte ||
         unaccounted > state->last_gc_unaccounted_bytes + one_mebibyte);
    if (malloc_size >= threshold || unaccounted_pressure) {
        JS_RunGC(runtime);
        purge_released_heap_pages(state);
        JS_ComputeMemoryUsage(runtime, &usage);
        state->last_gc_malloc_size = usage.malloc_size > 0 ? (size_t)usage.malloc_size : 0;
        const size_t after_used = usage.memory_used_size > 0 ? (size_t)usage.memory_used_size : 0;
        state->last_gc_unaccounted_bytes = state->last_gc_malloc_size > after_used
            ? state->last_gc_malloc_size - after_used : 0;
    }
    JS_SetGCThreshold(runtime, threshold);
}

/* Called only by the privileged Android engine after a completed style
 * element, never from a page guest callback. A long synchronous cascade can
 * cross QuickJS's automatic threshold once and then inherit its 1.5x
 * post-GC threshold above the hard allocator limit. Re-arm the same bounded
 * 60% reserve at these explicit engine-safe boundaries. */
static JSValue native_runtime_style_gc_boundary(JSContext *context, JSValueConst this_value,
                                                int argc, JSValueConst *argv) {
    (void)this_value;
    (void)argv;
    AuroraRuntime *state = (AuroraRuntime *)JS_GetContextOpaque(context);
    if (argc != 0 || state == NULL || state->runtime == NULL || state->context != context ||
        state->current_env == NULL || !pthread_equal(state->owner_thread, pthread_self())) {
        return JS_ThrowInternalError(context, "Android style GC boundary is unavailable");
    }

    JSMemoryUsage before;
    JS_ComputeMemoryUsage(state->runtime, &before);
    if (before.malloc_limit <= 0) return JS_NULL;
    const size_t limit = (size_t)before.malloc_limit;
    const size_t threshold = (limit * 3) / 5;
    int collected = 0;
    if ((size_t)before.malloc_size >= threshold) {
        JS_RunGC(state->runtime);
        purge_released_heap_pages(state);
        collected = 1;
    }
    JS_SetGCThreshold(state->runtime, threshold);
    if (!collected) return JS_NULL;

    JSMemoryUsage after;
    JS_ComputeMemoryUsage(state->runtime, &after);
    state->last_gc_malloc_size = after.malloc_size > 0 ? (size_t)after.malloc_size : 0;
    const size_t after_used = after.memory_used_size > 0 ? (size_t)after.memory_used_size : 0;
    state->last_gc_unaccounted_bytes = state->last_gc_malloc_size > after_used
        ? state->last_gc_malloc_size - after_used : 0;
    char summary[112];
    const int length = snprintf(summary, sizeof(summary), "%lld>%lld/%lld",
                                (long long)before.malloc_size,
                                (long long)after.malloc_size,
                                (long long)after.malloc_limit);
    if (length < 0) return JS_NULL;
    return JS_NewStringLen(context, summary, (size_t)length < sizeof(summary)
        ? (size_t)length : sizeof(summary) - 1);
}

JNIEXPORT jstring JNICALL
Java_com_aurora_runtime_NativeQuickJsRuntime_nativeMemoryUsage(JNIEnv *env, jclass type, jlong handle) {
    (void)type;
    AuroraRuntime *state = runtime_for_owner_thread(env, handle);
    if (state == NULL) return NULL;
    JSMemoryUsage engine_usage;
    JS_ComputeMemoryUsage(state->runtime, &engine_usage);
    char summary[768];
    int length;
    if (state->guest != NULL && state->guest->runtime != NULL) {
        JSMemoryUsage guest_usage;
        JS_ComputeMemoryUsage(state->guest->runtime, &guest_usage);
        length = snprintf(summary, sizeof(summary),
                          "engine=%lld/%lld bytes (allocated=%lld, atoms=%lld, strings=%lld, objects=%lld, props=%lld, shapes=%lld, funcs=%lld, binary=%lld); page-script=%lld/%lld bytes (allocated=%lld, atoms=%lld, strings=%lld, objects=%lld, props=%lld, shapes=%lld, funcs=%lld, binary=%lld)",
                          (long long)engine_usage.memory_used_size, (long long)engine_usage.malloc_limit,
                          (long long)engine_usage.malloc_size,
                          (long long)engine_usage.atom_size, (long long)engine_usage.str_size,
                          (long long)engine_usage.obj_size, (long long)engine_usage.prop_size,
                          (long long)engine_usage.shape_size,
                          (long long)(engine_usage.js_func_size + engine_usage.js_func_code_size),
                          (long long)engine_usage.binary_object_size,
                          (long long)guest_usage.memory_used_size, (long long)guest_usage.malloc_limit,
                          (long long)guest_usage.malloc_size,
                          (long long)guest_usage.atom_size, (long long)guest_usage.str_size,
                          (long long)guest_usage.obj_size, (long long)guest_usage.prop_size,
                          (long long)guest_usage.shape_size,
                          (long long)(guest_usage.js_func_size + guest_usage.js_func_code_size),
                          (long long)guest_usage.binary_object_size);
    } else {
        length = snprintf(summary, sizeof(summary),
                          "engine=%lld/%lld bytes (allocated=%lld, atoms=%lld, strings=%lld, objects=%lld, props=%lld, shapes=%lld, funcs=%lld, binary=%lld); page-script=inactive",
                          (long long)engine_usage.memory_used_size, (long long)engine_usage.malloc_limit,
                          (long long)engine_usage.malloc_size,
                          (long long)engine_usage.atom_size, (long long)engine_usage.str_size,
                          (long long)engine_usage.obj_size, (long long)engine_usage.prop_size,
                          (long long)engine_usage.shape_size,
                          (long long)(engine_usage.js_func_size + engine_usage.js_func_code_size),
                          (long long)engine_usage.binary_object_size);
    }
    if (length < 0 || (size_t)length >= sizeof(summary)) {
        throw_native_state(env, "Unable to format QuickJS memory diagnostics");
        return NULL;
    }
    return (*env)->NewStringUTF(env, summary);
}

JNIEXPORT jstring JNICALL
Java_com_aurora_runtime_NativeQuickJsRuntime_nativePendingJobDiagnostics(JNIEnv *env, jclass type, jlong handle) {
    (void)type;
    AuroraRuntime *state = runtime_for_owner_thread(env, handle);
    if (state == NULL) return NULL;
    const int engine_pending = JS_IsJobPending(state->runtime);
    const int guest_pending = state->guest != NULL && state->guest->runtime != NULL
        ? JS_IsJobPending(state->guest->runtime) : 0;
    char summary[128];
    (void)snprintf(summary, sizeof(summary),
                   "{\"enginePending\":%s,\"pageGuestPending\":%s}",
                   engine_pending ? "true" : "false", guest_pending ? "true" : "false");
    return (*env)->NewStringUTF(env, summary);
}

JNIEXPORT void JNICALL
Java_com_aurora_runtime_NativeQuickJsRuntime_nativeBeginQualification(JNIEnv *env, jclass type,
                                                                       jlong handle, jlong generation) {
    (void)type;
    AuroraRuntime *state = runtime_for_owner_thread(env, handle);
    if (state == NULL) return;
    if (generation < 0 || state->guest_eval_active) {
        throw_native_state(env, "Qualification measurement requires an idle runtime and valid generation");
        return;
    }
    state->qualification_active = 0;
    state->qualification_generation = (uint64_t)generation;
    state->qualification_guest_host_rpc = 0;
    state->qualification_request_bytes = 0;
    state->qualification_response_bytes = 0;
    state->qualification_copy_operations = 0;
    state->qualification_copied_bytes = 0;
    state->qualification_java_to_native_entries = 0;
    state->qualification_native_to_java_entries = 0;
    state->qualification_guest_execution_ns = 0;
    JS_ComputeMemoryUsage(state->runtime, &state->qualification_engine_before);
    if (state->guest != NULL && state->guest->runtime != NULL)
        JS_ComputeMemoryUsage(state->guest->runtime, &state->qualification_guest_before);
    else memset(&state->qualification_guest_before, 0, sizeof(state->qualification_guest_before));
    state->qualification_start_mono_ns = monotonic_now_ns();
    state->qualification_start_cpu_ns = thread_cpu_now_ns();
    state->qualification_active = 1;
}

JNIEXPORT jstring JNICALL
Java_com_aurora_runtime_NativeQuickJsRuntime_nativeEndQualification(JNIEnv *env, jclass type, jlong handle) {
    (void)type;
    AuroraRuntime *state = runtime_for_owner_thread(env, handle);
    if (state == NULL) return NULL;
    if (!state->qualification_active || state->guest_eval_active) {
        throw_native_state(env, "Qualification measurement is not active or runtime is busy");
        return NULL;
    }
    JSMemoryUsage engine_after;
    JSMemoryUsage guest_after;
    JS_ComputeMemoryUsage(state->runtime, &engine_after);
    if (state->guest != NULL && state->guest->runtime != NULL)
        JS_ComputeMemoryUsage(state->guest->runtime, &guest_after);
    else memset(&guest_after, 0, sizeof(guest_after));
    const uint64_t end_mono = (uint64_t)monotonic_now_ns();
    const uint64_t end_cpu = thread_cpu_now_ns();
    const uint64_t wall_ns = end_mono >= (uint64_t)state->qualification_start_mono_ns
        ? end_mono - (uint64_t)state->qualification_start_mono_ns : 0;
    const uint64_t cpu_ns = end_cpu >= state->qualification_start_cpu_ns
        ? end_cpu - state->qualification_start_cpu_ns : 0;
    state->qualification_active = 0;
    char summary[2048];
    const int length = snprintf(summary, sizeof(summary),
        "{\"generation\":%llu,\"hostWallNs\":%llu,\"runtimeThreadCpuNs\":%llu,\"javaToNativeEntries\":%llu,\"nativeToJavaEntries\":%llu,\"guestHostRpcCrossings\":%llu,\"requestBytes\":%llu,\"responseBytes\":%llu,\"bridgeCopyOperations\":%llu,\"bridgeCopiedBytes\":%llu,\"guestExecutionNs\":%llu,\"engineMemoryBefore\":%llu,\"engineMemoryAfter\":%llu,\"engineAllocatedBefore\":%llu,\"engineAllocatedAfter\":%llu,\"guestMemoryBefore\":%llu,\"guestMemoryAfter\":%llu,\"guestAllocatedBefore\":%llu,\"guestAllocatedAfter\":%llu}",
        (unsigned long long)state->qualification_generation,
        (unsigned long long)wall_ns, (unsigned long long)cpu_ns,
        (unsigned long long)state->qualification_java_to_native_entries,
        (unsigned long long)state->qualification_native_to_java_entries,
        (unsigned long long)state->qualification_guest_host_rpc,
        (unsigned long long)state->qualification_request_bytes,
        (unsigned long long)state->qualification_response_bytes,
        (unsigned long long)state->qualification_copy_operations,
        (unsigned long long)state->qualification_copied_bytes,
        (unsigned long long)state->qualification_guest_execution_ns,
        (unsigned long long)state->qualification_engine_before.memory_used_size,
        (unsigned long long)engine_after.memory_used_size,
        (unsigned long long)state->qualification_engine_before.malloc_size,
        (unsigned long long)engine_after.malloc_size,
        (unsigned long long)state->qualification_guest_before.memory_used_size,
        (unsigned long long)guest_after.memory_used_size,
        (unsigned long long)state->qualification_guest_before.malloc_size,
        (unsigned long long)guest_after.malloc_size);
    if (length < 0 || (size_t)length >= sizeof(summary)) {
        throw_native_state(env, "Qualification counter snapshot exceeded its fixed bound");
        return NULL;
    }
    return (*env)->NewStringUTF(env, summary);
}

JNIEXPORT jlong JNICALL
Java_com_aurora_runtime_NativeQuickJsRuntime_nativeCreate(JNIEnv *env, jclass type,
                                                           jlong memory_limit, jlong stack_limit,
                                                           jlong guest_memory_limit,
                                                           jlong guest_stack_limit,
                                                           jlong guest_time_budget_ms) {
    jmethodID resource_request_method = (*env)->GetStaticMethodID(
        env, type, "requestResource", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;");
    jmethodID module_resolve_method = (*env)->GetStaticMethodID(
        env, type, "resolvePageModuleUrl", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;");
    jmethodID module_load_method = (*env)->GetStaticMethodID(
        env, type, "loadPageModuleSource", "(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;");
    jmethodID resource_start_method = (*env)->GetStaticMethodID(
        env, type, "startPageResourceRequest", "(JLjava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)J");
    jmethodID resource_poll_method = (*env)->GetStaticMethodID(
        env, type, "pollPageResourceRequest", "(J)Ljava/lang/String;");
    jmethodID resource_cancel_method = (*env)->GetStaticMethodID(
        env, type, "cancelPageResourceRequest", "(J)V");
    jmethodID text_measure_method = (*env)->GetStaticMethodID(
        env, type, "measureTextMetrics", "(Ljava/lang/String;)Ljava/lang/String;");
    jmethodID crypto_random_method = (*env)->GetStaticMethodID(
        env, type, "randomBytesBase64", "(I)Ljava/lang/String;");
    jmethodID crypto_digest_method = (*env)->GetStaticMethodID(
        env, type, "digestBase64", "(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;");
    jmethodID text_decoder_canonicalize_method = (*env)->GetStaticMethodID(
        env, type, "canonicalizeTextDecoderLabel", "(Ljava/lang/String;ZZ)Ljava/lang/String;");
    jmethodID text_decoder_decode_method = (*env)->GetStaticMethodID(
        env, type, "decodeTextDecoderChunk", "(ILjava/lang/String;ZZLjava/lang/String;IZ)Ljava/lang/String;");
    jmethodID text_decoder_release_method = (*env)->GetStaticMethodID(
        env, type, "releaseTextDecoder", "(I)V");
    jmethodID canvas_read_method = (*env)->GetStaticMethodID(
        env, type, "readCanvasPixels", "(Ljava/lang/String;DDIIDD)Ljava/lang/String;");
    jmethodID request_frame_method = (*env)->GetStaticMethodID(
        env, type, "requestFrameFromNative", "(JI)V");
    jmethodID cancel_frame_method = (*env)->GetStaticMethodID(
        env, type, "cancelFrameFromNative", "(JI)V");
    jmethodID schedule_timer_method = (*env)->GetStaticMethodID(
        env, type, "scheduleTimerFromNative", "(JIJZ)V");
    jmethodID cancel_timer_method = (*env)->GetStaticMethodID(
        env, type, "cancelTimerFromNative", "(JI)V");
    if (resource_request_method == NULL || module_resolve_method == NULL || module_load_method == NULL ||
        resource_start_method == NULL || resource_poll_method == NULL ||
        resource_cancel_method == NULL || text_measure_method == NULL || crypto_random_method == NULL || crypto_digest_method == NULL ||
        text_decoder_canonicalize_method == NULL || text_decoder_decode_method == NULL || text_decoder_release_method == NULL ||
        canvas_read_method == NULL || request_frame_method == NULL ||
        cancel_frame_method == NULL || schedule_timer_method == NULL || cancel_timer_method == NULL) return 0;
    jclass runtime_class = (jclass)(*env)->NewGlobalRef(env, type);
    if (runtime_class == NULL) {
        throw_java(env, "java/lang/OutOfMemoryError", "Unable to retain QuickJS runtime class");
        return 0;
    }

    AuroraRuntime *state = (AuroraRuntime *)calloc(1, sizeof(AuroraRuntime));
    if (state == NULL) {
        (*env)->DeleteGlobalRef(env, runtime_class);
        throw_java(env, "java/lang/OutOfMemoryError", "Unable to allocate QuickJS runtime state");
        return 0;
    }
    state->runtime_class = runtime_class;
    state->resource_request_method = resource_request_method;
    state->module_resolve_method = module_resolve_method;
    state->module_load_method = module_load_method;
    state->resource_start_method = resource_start_method;
    state->resource_poll_method = resource_poll_method;
    state->resource_cancel_method = resource_cancel_method;
    state->text_measure_method = text_measure_method;
    state->crypto_random_method = crypto_random_method;
    state->crypto_digest_method = crypto_digest_method;
    state->text_decoder_canonicalize_method = text_decoder_canonicalize_method;
    state->text_decoder_decode_method = text_decoder_decode_method;
    state->text_decoder_release_method = text_decoder_release_method;
    state->canvas_read_method = canvas_read_method;
    state->request_frame_method = request_frame_method;
    state->cancel_frame_method = cancel_frame_method;
    state->schedule_timer_method = schedule_timer_method;
    state->cancel_timer_method = cancel_timer_method;
    state->owner_thread = pthread_self();
    state->guest_memory_limit_bytes = guest_memory_limit > 0 &&
            (uint64_t)guest_memory_limit < AURORA_MAX_GUEST_RUNTIME_MEMORY_BYTES
        ? (size_t)guest_memory_limit : AURORA_MAX_GUEST_RUNTIME_MEMORY_BYTES;
    state->guest_stack_limit_bytes = guest_stack_limit > 0 &&
            (uint64_t)guest_stack_limit < AURORA_MAX_GUEST_RUNTIME_STACK_BYTES
        ? (size_t)guest_stack_limit : AURORA_MAX_GUEST_RUNTIME_STACK_BYTES;
    state->guest_time_budget_ms = guest_time_budget_ms > 0 &&
            guest_time_budget_ms < AURORA_MAX_GUEST_EVALUATION_MS
        ? guest_time_budget_ms : AURORA_MAX_GUEST_EVALUATION_MS;
    configure_android_allocator();
    state->runtime = JS_NewRuntime();
    if (state->runtime == NULL) {
        (*env)->DeleteGlobalRef(env, state->runtime_class);
        free(state);
        throw_java(env, "java/lang/OutOfMemoryError", "Unable to create QuickJS runtime");
        return 0;
    }
    if (memory_limit > 0) JS_SetMemoryLimit(state->runtime, (size_t)memory_limit);
    if (stack_limit > 0) JS_SetMaxStackSize(state->runtime, (size_t)stack_limit);
    JS_SetInterruptHandler(state->runtime, interrupt_at_deadline, state);
    state->context = JS_NewContext(state->runtime);
    if (state->context == NULL) {
        JS_FreeRuntime(state->runtime);
        (*env)->DeleteGlobalRef(env, state->runtime_class);
        free(state);
        throw_java(env, "java/lang/OutOfMemoryError", "Unable to create QuickJS context");
        return 0;
    }
    JS_SetContextOpaque(state->context, state);
    JSValue global = JS_GetGlobalObject(state->context);
    JSValue request_function = JS_NewCFunction(state->context, native_resource_request,
                                                "__auroraNativeResourceRequest", 3);
    JSValue request_start_function = JS_NewCFunction(state->context, native_resource_start,
                                                      "__auroraNativeResourceStart", 4);
    JSValue request_poll_function = JS_NewCFunction(state->context, native_resource_poll,
                                                     "__auroraNativeResourcePoll", 1);
    JSValue request_cancel_function = JS_NewCFunction(state->context, native_resource_cancel,
                                                       "__auroraNativeResourceCancel", 1);
    JSValue text_measure_function = JS_NewCFunction(state->context, native_text_measure,
                                                     "__auroraNativeTextMeasure", 1);
    JSValue style_gc_boundary_function = JS_NewCFunction(state->context, native_runtime_style_gc_boundary,
                                                          "__auroraNativeStyleGcBoundary", 0);
    JSValue crypto_random_function = JS_NewCFunction(state->context, native_crypto_random,
                                                       "__auroraNativeCryptoRandom", 1);
    JSValue crypto_digest_function = JS_NewCFunction(state->context, native_crypto_digest,
                                                       "__auroraNativeCryptoDigest", 2);
    JSValue text_decoder_canonicalize_function = JS_NewCFunction(state->context, native_text_decoder_canonicalize,
                                                                  "__auroraNativeTextDecoderCanonicalize", 3);
    JSValue text_decoder_decode_function = JS_NewCFunction(state->context, native_text_decoder_decode,
                                                            "__auroraNativeTextDecoderDecode", 7);
    JSValue text_decoder_release_function = JS_NewCFunction(state->context, native_text_decoder_release,
                                                             "__auroraNativeTextDecoderRelease", 1);
    JSValue canvas_read_function = JS_NewCFunction(state->context, native_canvas_read,
                                                    "__auroraNativeCanvasRead", 7);
    JSValue request_frame_function = JS_NewCFunction(state->context, native_request_frame,
                                                      "__auroraNativeRequestFrame", 1);
    JSValue cancel_frame_function = JS_NewCFunction(state->context, native_cancel_frame,
                                                     "__auroraNativeCancelFrame", 1);
    JSValue schedule_timer_function = JS_NewCFunction(state->context, native_schedule_timer,
                                                       "__auroraNativeScheduleTimer", 3);
    JSValue cancel_timer_function = JS_NewCFunction(state->context, native_cancel_timer,
                                                      "__auroraNativeCancelTimer", 1);
    if (JS_IsException(request_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeResourceRequest",
                                  request_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(request_start_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeResourceStart",
                                  request_start_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(request_poll_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeResourcePoll",
                                  request_poll_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(request_cancel_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeResourceCancel",
                                  request_cancel_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(text_measure_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeTextMeasure",
                                  text_measure_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(style_gc_boundary_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeStyleGcBoundary",
                                  style_gc_boundary_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(crypto_random_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeCryptoRandom",
                                  crypto_random_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(crypto_digest_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeCryptoDigest",
                                  crypto_digest_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(text_decoder_canonicalize_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeTextDecoderCanonicalize",
                                  text_decoder_canonicalize_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(text_decoder_decode_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeTextDecoderDecode",
                                  text_decoder_decode_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(text_decoder_release_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeTextDecoderRelease",
                                  text_decoder_release_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(canvas_read_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeCanvasRead",
                                  canvas_read_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(request_frame_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeRequestFrame",
                                  request_frame_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(cancel_frame_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeCancelFrame",
                                  cancel_frame_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(schedule_timer_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeScheduleTimer",
                                  schedule_timer_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
        JS_IsException(cancel_timer_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeCancelTimer",
                                  cancel_timer_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0) {
        JS_FreeValue(state->context, global);
        JS_FreeContext(state->context);
        JS_FreeRuntime(state->runtime);
        (*env)->DeleteGlobalRef(env, state->runtime_class);
        free(state);
        throw_java(env, "java/lang/IllegalStateException", "Unable to install Android host bridges");
        return 0;
    }
    JSValue guest_eval_function = JS_NewCFunction(state->context, native_guest_eval,
                                                   "__auroraNativeGuestEval", 2);
    if (JS_IsException(guest_eval_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeGuestEval",
                                  guest_eval_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0) {
        if (JS_IsException(guest_eval_function)) {
            JSValue exception = JS_GetException(state->context);
            JS_FreeValue(state->context, exception);
        }
        JS_FreeValue(state->context, global);
        JS_FreeContext(state->context);
        JS_FreeRuntime(state->runtime);
        (*env)->DeleteGlobalRef(env, state->runtime_class);
        free(state);
        throw_java(env, "java/lang/IllegalStateException", "Unable to install Android guest evaluation bridge");
        return 0;
    }
    JSValue guest_dispose_function = JS_NewCFunction(state->context, native_guest_dispose,
                                                      "__auroraNativeGuestDispose", 0);
    if (JS_IsException(guest_dispose_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeGuestDispose",
                                  guest_dispose_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0) {
        if (JS_IsException(guest_dispose_function)) {
            JSValue exception = JS_GetException(state->context);
            JS_FreeValue(state->context, exception);
        }
        JS_FreeValue(state->context, global);
        JS_FreeContext(state->context);
        JS_FreeRuntime(state->runtime);
        (*env)->DeleteGlobalRef(env, state->runtime_class);
        free(state);
        throw_java(env, "java/lang/IllegalStateException", "Unable to install Android guest disposal bridge");
        return 0;
    }
    JS_FreeValue(state->context, global);
    return (jlong)(intptr_t)state;
}

JNIEXPORT jstring JNICALL
Java_com_aurora_runtime_NativeQuickJsRuntime_nativeEvaluate(JNIEnv *env, jclass type, jlong handle,
                                                             jstring source, jstring filename,
                                                             jlong time_budget_ms,
                                                             jboolean await_promise) {
    (void)type;
    AuroraRuntime *state = runtime_for_owner_thread(env, handle);
    if (state == NULL) return NULL;
    if (state->qualification_active)
        qualification_add(&state->qualification_java_to_native_entries, 1);
    if (source == NULL) {
        throw_java(env, "java/lang/NullPointerException", "source");
        return NULL;
    }

    size_t source_length = 0;
    char *source_utf8 = java_string_to_utf8(env, source, &source_length);
    if (source_utf8 == NULL) {
        throw_java(env, "java/lang/OutOfMemoryError", "Unable to encode JavaScript source");
        return NULL;
    }
    size_t filename_length = 0;
    char *filename_utf8 = java_string_to_utf8(env, filename, &filename_length);
    if (filename_utf8 == NULL) {
        filename_utf8 = (char *)malloc(sizeof("<native>"));
        if (filename_utf8 != NULL) {
            __builtin_memcpy(filename_utf8, "<native>", sizeof("<native>"));
            filename_length = sizeof("<native>") - 1;
        }
    }
    if (filename_utf8 == NULL) {
        free(source_utf8);
        throw_java(env, "java/lang/OutOfMemoryError", "Unable to allocate JavaScript filename");
        return NULL;
    }

    int64_t budget = time_budget_ms <= 0 ? 50 : (int64_t)time_budget_ms;
    if (budget > 60000) budget = 60000;
    prepare_runtime_evaluation(state);
    state->deadline_ns = monotonic_now_ns() + (budget * 1000000LL);
    state->interrupt_enabled = 1;
    state->current_env = env;
    state->text_measure_calls = 0;
    state->canvas_read_calls = 0;
    JSValue result = JS_Eval(state->context, source_utf8, source_length, filename_utf8, JS_EVAL_TYPE_GLOBAL);
    const int evaluation_failed = JS_IsException(result);
    JSValue evaluation_exception = JS_UNDEFINED;
    if (evaluation_failed) {
        evaluation_exception = JS_GetException(state->context);
        result = JS_UNDEFINED;
    }
    int jobs = 0;
    JSContext *failed_job_context = NULL;
    while (JS_IsJobPending(state->runtime) && jobs < AURORA_MAX_HOST_JOBS_PER_EVALUATION &&
           (evaluation_failed || !await_promise || !JS_IsPromise(result) ||
            JS_PromiseState(state->context, result) == JS_PROMISE_PENDING)) {
        JSContext *job_context = NULL;
        if (JS_ExecutePendingJob(state->runtime, &job_context) < 0) {
            failed_job_context = job_context;
            break;
        }
        jobs++;
    }
    while (failed_job_context == NULL && JS_IsJobPending(state->runtime) &&
           jobs < AURORA_MAX_HOST_JOBS_PER_EVALUATION) {
        JSContext *job_context = NULL;
        if (JS_ExecutePendingJob(state->runtime, &job_context) < 0) {
            failed_job_context = job_context;
            break;
        }
        jobs++;
    }
    if (failed_job_context != NULL) {
        state->interrupt_enabled = 0;
        state->current_env = NULL;
        free(filename_utf8);
        free(source_utf8);
        if (failed_job_context == state->context) {
            throw_quickjs_exception(env, state);
        } else {
            JSValue job_exception = JS_GetException(failed_job_context);
            JS_FreeValue(failed_job_context, job_exception);
            throw_native_state(env, "QuickJS promise job failed");
        }
        JS_FreeValue(state->context, result);
        if (evaluation_failed) JS_FreeValue(state->context, evaluation_exception);
        return NULL;
    }
    if (JS_IsJobPending(state->runtime) && jobs >= AURORA_MAX_HOST_JOBS_PER_EVALUATION) {
        state->interrupt_enabled = 0;
        state->current_env = NULL;
        free(filename_utf8);
        free(source_utf8);
        throw_native_state(env, "QuickJS promise job limit exceeded");
        JS_FreeValue(state->context, result);
        if (evaluation_failed) JS_FreeValue(state->context, evaluation_exception);
        return NULL;
    }
    if (evaluation_failed) result = JS_Throw(state->context, evaluation_exception);
    state->interrupt_enabled = 0;
    state->current_env = NULL;
    free(filename_utf8);
    free(source_utf8);

    if (JS_IsException(result)) {
        throw_quickjs_exception(env, state);
        JS_FreeValue(state->context, result);
        return NULL;
    }
    if (await_promise && JS_IsPromise(result)) {
        const JSPromiseStateEnum promise_state = JS_PromiseState(state->context, result);
        if (promise_state == JS_PROMISE_FULFILLED) {
            JSValue settled = JS_PromiseResult(state->context, result);
            JS_FreeValue(state->context, result);
            result = settled;
        } else if (promise_state == JS_PROMISE_REJECTED) {
            JSValue rejection = JS_PromiseResult(state->context, result);
            jstring message = quickjs_value_to_java(env, state->context, rejection);
            if (message != NULL) {
                jclass exception_class = (*env)->FindClass(env, "java/lang/IllegalStateException");
                if (exception_class != NULL) {
                    jmethodID constructor = (*env)->GetMethodID(env, exception_class, "<init>", "(Ljava/lang/String;)V");
                    if (constructor != NULL) {
                        jobject exception = (*env)->NewObject(env, exception_class, constructor, message);
                        if (exception != NULL) (*env)->Throw(env, (jthrowable)exception);
                    }
                }
            }
            JS_FreeValue(state->context, rejection);
            JS_FreeValue(state->context, result);
            return NULL;
        } else {
            JS_FreeValue(state->context, result);
            throw_native_state(env, "QuickJS promise did not settle within its evaluation budget");
            return NULL;
        }
    }
    jstring output = quickjs_value_to_java(env, state->context, result);
    JS_FreeValue(state->context, result);
    if (output == NULL && !(*env)->ExceptionCheck(env)) {
        throw_java(env, "java/lang/OutOfMemoryError", "Unable to convert QuickJS result");
    }
    return output;
}

JNIEXPORT void JNICALL
Java_com_aurora_runtime_NativeQuickJsRuntime_nativeDestroy(JNIEnv *env, jclass type, jlong handle) {
    (void)type;
    AuroraRuntime *state = runtime_for_owner_thread(env, handle);
    if (state == NULL) return;
    destroy_guest_runtime(state);
    JS_SetInterruptHandler(state->runtime, NULL, NULL);
    (*env)->DeleteGlobalRef(env, state->runtime_class);
    JS_FreeContext(state->context);
    JS_FreeRuntime(state->runtime);
    state->last_full_heap_purge_ns = 0;
    state->last_malloc_trim_ns = 0;
    purge_released_heap_pages(state);
    free(state);
}
