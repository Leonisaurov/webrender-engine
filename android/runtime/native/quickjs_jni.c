#include <jni.h>
#include <pthread.h>
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <time.h>
#include <math.h>

#include "quickjs.h"

#define AURORA_MAX_JAVA_RESULT_BYTES (1024 * 1024)
#define AURORA_MAX_TEXT_REQUEST_BYTES (16 * 1024)
#define AURORA_MAX_TEXT_RESPONSE_BYTES 512
#define AURORA_MAX_TEXT_MEASURE_CALLS_PER_EVALUATION 8192

typedef struct {
    JSRuntime *runtime;
    JSContext *context;
    JNIEnv *current_env;
    jclass runtime_class;
    jmethodID resource_request_method;
    jmethodID text_measure_method;
    jmethodID request_frame_method;
    jmethodID cancel_frame_method;
    jmethodID schedule_timer_method;
    jmethodID cancel_timer_method;
    unsigned int text_measure_calls;
    pthread_t owner_thread;
    int64_t deadline_ns;
    int interrupt_enabled;
} AuroraRuntime;

static int64_t monotonic_now_ns(void) {
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) return 0;
    return ((int64_t)now.tv_sec * 1000000000LL) + now.tv_nsec;
}

static int interrupt_at_deadline(JSContext *context, void *opaque) {
    (void)context;
    const AuroraRuntime *state = (const AuroraRuntime *)opaque;
    return state->interrupt_enabled && monotonic_now_ns() >= state->deadline_ns;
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

    jstring java_response = (jstring)(*env)->CallStaticObjectMethod(
        env, state->runtime_class, state->resource_request_method,
        java_url, java_destination, java_method);
    (*env)->DeleteLocalRef(env, java_url);
    (*env)->DeleteLocalRef(env, java_destination);
    (*env)->DeleteLocalRef(env, java_method);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        if (java_response != NULL) (*env)->DeleteLocalRef(env, java_response);
        return JS_ThrowInternalError(context, "Android native network request failed");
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
    (*env)->CallStaticVoidMethod(env, state->runtime_class, state->cancel_timer_method,
                                 (jlong)(intptr_t)state, id);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        return JS_ThrowInternalError(context, "Android could not cancel a timer");
    }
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

JNIEXPORT jstring JNICALL
Java_com_aurora_runtime_NativeQuickJsRuntime_nativeMemoryUsage(JNIEnv *env, jclass type, jlong handle) {
    (void)type;
    AuroraRuntime *state = runtime_for_owner_thread(env, handle);
    if (state == NULL) return NULL;
    JSMemoryUsage usage;
    JS_ComputeMemoryUsage(state->runtime, &usage);
    char summary[96];
    int length = snprintf(summary, sizeof(summary), "%lld/%lld bytes",
                           (long long)usage.memory_used_size, (long long)usage.malloc_limit);
    if (length < 0 || (size_t)length >= sizeof(summary)) {
        throw_native_state(env, "Unable to format QuickJS memory diagnostics");
        return NULL;
    }
    return (*env)->NewStringUTF(env, summary);
}

JNIEXPORT jlong JNICALL
Java_com_aurora_runtime_NativeQuickJsRuntime_nativeCreate(JNIEnv *env, jclass type,
                                                           jlong memory_limit, jlong stack_limit) {
    jmethodID resource_request_method = (*env)->GetStaticMethodID(
        env, type, "requestResource", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;");
    jmethodID text_measure_method = (*env)->GetStaticMethodID(
        env, type, "measureTextMetrics", "(Ljava/lang/String;)Ljava/lang/String;");
    jmethodID request_frame_method = (*env)->GetStaticMethodID(
        env, type, "requestFrameFromNative", "(JI)V");
    jmethodID cancel_frame_method = (*env)->GetStaticMethodID(
        env, type, "cancelFrameFromNative", "(JI)V");
    jmethodID schedule_timer_method = (*env)->GetStaticMethodID(
        env, type, "scheduleTimerFromNative", "(JIJZ)V");
    jmethodID cancel_timer_method = (*env)->GetStaticMethodID(
        env, type, "cancelTimerFromNative", "(JI)V");
    if (resource_request_method == NULL || text_measure_method == NULL || request_frame_method == NULL ||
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
    state->text_measure_method = text_measure_method;
    state->request_frame_method = request_frame_method;
    state->cancel_frame_method = cancel_frame_method;
    state->schedule_timer_method = schedule_timer_method;
    state->cancel_timer_method = cancel_timer_method;
    state->owner_thread = pthread_self();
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
    JSValue text_measure_function = JS_NewCFunction(state->context, native_text_measure,
                                                     "__auroraNativeTextMeasure", 1);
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
        JS_IsException(text_measure_function) ||
        JS_DefinePropertyValueStr(state->context, global, "__auroraNativeTextMeasure",
                                  text_measure_function, JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE) < 0 ||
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
    state->deadline_ns = monotonic_now_ns() + (budget * 1000000LL);
    state->interrupt_enabled = 1;
    state->current_env = env;
    state->text_measure_calls = 0;
    JSValue result = JS_Eval(state->context, source_utf8, source_length, filename_utf8, JS_EVAL_TYPE_GLOBAL);
    if (!JS_IsException(result) && await_promise && JS_IsPromise(result)) {
        int jobs = 0;
        while (JS_PromiseState(state->context, result) == JS_PROMISE_PENDING &&
               JS_IsJobPending(state->runtime) && jobs++ < 10000) {
            JSContext *job_context = NULL;
            if (JS_ExecutePendingJob(state->runtime, &job_context) < 0) {
                state->interrupt_enabled = 0;
                state->current_env = NULL;
                free(filename_utf8);
                free(source_utf8);
                if (job_context == state->context) {
                    throw_quickjs_exception(env, state);
                } else {
                    throw_native_state(env, "QuickJS promise job failed");
                }
                JS_FreeValue(state->context, result);
                return NULL;
            }
        }
    }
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
    JS_SetInterruptHandler(state->runtime, NULL, NULL);
    (*env)->DeleteGlobalRef(env, state->runtime_class);
    JS_FreeContext(state->context);
    JS_FreeRuntime(state->runtime);
    free(state);
}
