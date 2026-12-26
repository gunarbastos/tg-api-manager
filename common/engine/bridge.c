// Standalone QuickJS core. Do not link quickjs-libc, module loaders or the CLI.
#include "quickjs.h"
#include <stdlib.h>
#include <wasi/api.h>
#include <string.h>
static JSRuntime *runtime;
static JSContext *context;
static JSValue dispatcher, exchange, available;
__attribute__((import_module("tgam"), import_name("exchange")))
int32_t host_exchange(const char *data, int32_t length);
__attribute__((import_module("tgam"), import_name("receive")))
int32_t host_receive(char *data, int32_t length);

// Only the parent may service a request. Transfer a bounded JSON frame and
// release buffers before reentering JS. Callers never supply native handles.
static JSValue call_host(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    if (argc != 1 || !JS_IsString(argv[0])) return JS_ThrowTypeError(ctx, "Expected host message");
    size_t n = 0;
    const char *input = JS_ToCStringLen(ctx, &n, argv[0]);
    if (!input) return JS_EXCEPTION;
    int32_t size = host_exchange(input, n);
    JS_FreeCString(ctx, input);
    if (size <= 0) return JS_ThrowInternalError(ctx, "Script host unavailable");
    char *data = js_malloc(ctx, size);
    if (!data) return JS_EXCEPTION;
    JSValue value = host_receive(data, size) ? JS_ThrowInternalError(ctx, "Invalid host reply") : JS_NewStringLen(ctx, data, size);
    js_free(ctx, data);
    return value;
}

static JSValue remaining(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    if (argc) {
        int32_t mib;
        if (JS_ToInt32(ctx, &mib, argv[0]) || mib < 8 || mib > 54) return JS_ThrowRangeError(ctx, "Script memory must be 8–54 MiB");
        JS_SetMemoryLimit(runtime, (size_t)mib << 20);
    }
    JSMemoryUsage usage;
    JS_ComputeMemoryUsage(runtime, &usage);
    return JS_NewInt64(ctx, usage.malloc_limit - usage.malloc_size);
}
static const char *last;
// Each Send owns a disposable package runtime. It has no host bindings and
// cannot inspect the calling realm. Only copied UTF-8 strings cross runtimes.
static JSRuntime *package_runtime;
static JSValue package_binding;
static struct Package { JSContext *context; JSValue dispatch; } packages[64];
static JSValue package_call(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    int32_t index;
    if (argc != 2 || JS_ToInt32(ctx, &index, argv[0]) || index < 0 || index >= 64 || !JS_IsString(argv[1]))
        return JS_ThrowTypeError(ctx, "Invalid package invocation");
    if (!package_runtime) {
        package_runtime = JS_NewRuntime();
        if (!package_runtime) return JS_ThrowOutOfMemory(ctx);
        JS_SetMemoryLimit(package_runtime, 16u << 20);
        JS_SetMaxStackSize(package_runtime, 1u << 20);
    }
    size_t n;
    const char *input = JS_ToCStringLen(ctx, &n, argv[1]);
    if (!input) return JS_EXCEPTION;
    struct Package *p = &packages[index];
    if (!p->context) {
        p->context = JS_NewContext(package_runtime);
        if (!p->context) {
            JS_FreeCString(ctx, input);
            return JS_ThrowOutOfMemory(ctx);
        }
        p->dispatch = JS_Eval(p->context, input, n, "package.js", JS_EVAL_TYPE_GLOBAL);
        JS_FreeCString(ctx, input);
        if (!JS_IsFunction(p->context, p->dispatch)) {
            JS_FreeValue(p->context, JS_GetException(p->context));
            return JS_ThrowTypeError(ctx, "Incompatible JavaScript package or missing runtime API");
        }
        return JS_UNDEFINED;
    }
    JSContext *other = p->context;
    JSValue message = JS_NewStringLen(other, input, n);
    JS_FreeCString(ctx, input);
    JSValue reply = JS_IsException(message) ? JS_EXCEPTION : JS_Call(other, p->dispatch, JS_UNDEFINED, 1, &message);
    JS_FreeValue(other, message);
    if (!JS_IsString(reply)) {
        JS_FreeValue(other, reply);
        JS_FreeValue(other, JS_GetException(other));
        return JS_ThrowTypeError(ctx, "Expected a JSON package result");
    }
    const char *text = JS_ToCStringLen(other, &n, reply);
    JSValue result = text ? JS_NewStringLen(ctx, text, n) : JS_ThrowOutOfMemory(ctx);
    if (text) JS_FreeCString(other, text);
    JS_FreeValue(other, reply);
    return result;
}

static JSValue stop_phase;
static JSValue stopped;
static JSValue random_bytes, next_tick, pump_jobs, load_module;
static const char *modules;

// A fixed, build-time guest module. Never evaluate user input through this binding.
static JSValue builtin(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    int32_t index;
    if (argc != 1 || JS_ToInt32(ctx, &index, argv[0]) || index < 0) return JS_ThrowRangeError(ctx, "Unknown script module");
    const char *src = modules;
    while (index-- && *src) src += strlen(src) + 1;
    if (!*src) return JS_ThrowRangeError(ctx, "Unknown script module");
    return JS_Eval(ctx, src, strlen(src), "builtin.js", JS_EVAL_TYPE_GLOBAL);
}

__attribute__((import_module("tgam"), import_name("wait_ms")))
void wait_ms(int32_t delay);

struct rejection {
    JSValue promise, reason;
    struct rejection *next;
};
static struct rejection *rejections;
static bool tracker_failed;

static void track(JSContext *ctx, JSValueConst promise, JSValueConst reason, bool handled, void *opaque) {
    if (!handled) {
        struct rejection *r = js_malloc(ctx, sizeof(*r));
        if (!r) {
            tracker_failed = true;
            return;
        }
        r->promise = JS_DupValue(ctx, promise);
        r->reason = JS_DupValue(ctx, reason);
        r->next = rejections;
        rejections = r;
        return;
    }
    for (struct rejection **p = &rejections; *p; p = &(*p)->next) {
        struct rejection *r = *p;
        if (JS_IsStrictEqual(ctx, promise, r->promise)) {
            *p = r->next;
            JS_FreeValue(ctx, r->reason);
            JS_FreeValue(ctx, r->promise);
            js_free(ctx, r);
            break;
        }
    }
}

// Run the source's microtasks before each timer and before advancing
// to the next hook. Waiting takes place in the disposable worker only.
static JSValue pump(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    int32_t delay = 0;
    if (argc && JS_ToInt32(ctx, &delay, argv[0])) return JS_EXCEPTION;
    if (delay > 0) wait_ms(delay);
    JSContext *job;
    while (JS_IsJobPending(runtime)) {
        if (JS_ExecutePendingJob(runtime, &job) < 0) return JS_EXCEPTION;
        if (JS_IsString(stopped)) {
            JSValue signal = JS_NewError(ctx);
            if (JS_IsException(signal)) return signal;
            JS_SetUncatchableError(ctx, signal);
            return JS_Throw(ctx, signal);
        }
    }
    if (tracker_failed) return JS_ThrowOutOfMemory(ctx);
    if (rejections) return JS_Throw(ctx, JS_DupValue(ctx, rejections->reason));
    return JS_UNDEFINED;
}

__attribute__((import_module("tgam"), import_name("next_tick")))
int64_t host_tick(void);

static JSValue tick(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    int64_t value = host_tick();
    if (value < 0) return JS_ThrowRangeError(ctx, "Snowflake clock moved backwards");
    return JS_NewBigInt64(ctx, value);
}

static JSValue entropy(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    uint8_t bytes[16];
    if (__wasi_random_get(bytes, sizeof(bytes)))
        return JS_ThrowInternalError(ctx, "Random bytes unavailable");
    return JS_NewArrayBufferCopy(ctx, bytes, sizeof(bytes));
}

// A request skip must leave the entire pre-request chain, including any
// surrounding script try/catch or test callback. Only the guest dispatcher
// receives this function. It returns a normal, validated phase result.
static JSValue stop(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    if (argc != 1 || !JS_IsString(argv[0]))
        return JS_ThrowTypeError(ctx, "Expected phase output");
    JSValue signal = JS_NewError(ctx);
    if (JS_IsException(signal)) return signal;
    JS_SetUncatchableError(ctx, signal);
    stopped = JS_DupValue(ctx, argv[0]);
    return JS_Throw(ctx, signal);
}

__attribute__((export_name("boot")))
int boot(const char *src, const char *parser) {
    modules = parser;
    runtime = JS_NewRuntime();
    if (!runtime) return 0;
    JS_SetMemoryLimit(runtime, 54u << 20);
    JS_SetMaxStackSize(runtime, 1u << 20);
    context = JS_NewContext(runtime);
    if (!context) return 0;
    JS_SetHostPromiseRejectionTracker(runtime, track, NULL);
    exchange = JS_NewCFunction(context, call_host, "exchange", 1);
    available = JS_NewCFunction(context, remaining, "available", 0);
    if (JS_IsException(exchange) || JS_IsException(available)) return 0;
    package_binding = JS_NewCFunction(context, package_call, "package", 2);
    if (JS_IsException(package_binding)) return 0;
    pump_jobs = JS_NewCFunction(context, pump, "pump", 1);
    load_module = JS_NewCFunction(context, builtin, "module", 1);
    if (JS_IsException(pump_jobs) || JS_IsException(load_module)) return 0;
    stop_phase = JS_NewCFunction(context, stop, "stop", 1);
    random_bytes = JS_NewCFunction(context, entropy, "entropy", 0);
    next_tick = JS_NewCFunction(context, tick, "tick", 0);
    if (JS_IsException(random_bytes) || JS_IsException(next_tick) || JS_IsException(stop_phase)) return 0;
    dispatcher = JS_Eval(context, src, strlen(src), "tgam.js", JS_EVAL_TYPE_GLOBAL);
    free((void *)src);
    return JS_IsFunction(context, dispatcher);
}

__attribute__((export_name("phase")))
const char *phase(char *input) {
    if (last) JS_FreeCString(context, last);
    JSValue message = JS_NewString(context, input);
    free(input);
    stopped = JS_UNDEFINED;
    JSValue args[] = { message, stop_phase, random_bytes, next_tick, pump_jobs, load_module, exchange, available, package_binding };
    JSValue result = JS_Call(context, dispatcher, JS_UNDEFINED, 9, args);
    JS_FreeValue(context, message);
    if (JS_IsString(stopped)) {
        if (JS_IsException(result)) JS_FreeValue(context, JS_GetException(context));
        else JS_FreeValue(context, result);
        result = stopped;
    } else if (JS_IsException(result) || JS_IsJobPending(runtime)) {
        return NULL;
    }
    last = JS_ToCString(context, result);
    JS_FreeValue(context, result);
    return last;
}
