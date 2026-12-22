// Standalone QuickJS core. Do not link quickjs-libc, module loaders or the CLI.
#include "quickjs.h"
#include <stdlib.h>
#include <string.h>
static JSRuntime *runtime;
static JSContext *context;
static JSValue dispatcher;
static const char *last;

__attribute__((export_name("boot")))
int boot(const char *src) {
    runtime = JS_NewRuntime();
    if (!runtime) return 0;
    JS_SetMemoryLimit(runtime, 54u << 20);
    JS_SetMaxStackSize(runtime, 1u << 20);
    context = JS_NewContext(runtime);
    if (!context) return 0;
    dispatcher = JS_Eval(context, src, strlen(src), "tgam.js", JS_EVAL_TYPE_GLOBAL);
    free((void *)src);
    return JS_IsFunction(context, dispatcher);
}

__attribute__((export_name("phase")))
const char *phase(char *input) {
    if (last) JS_FreeCString(context, last);
    JSValue message = JS_NewString(context, input);
    free(input);
    JSValue result = JS_Call(context, dispatcher, JS_UNDEFINED, 1, &message);
    JS_FreeValue(context, message);
    if (JS_IsException(result) || JS_IsJobPending(runtime)) return NULL;
    last = JS_ToCString(context, result);
    JS_FreeValue(context, result);
    return last;
}
