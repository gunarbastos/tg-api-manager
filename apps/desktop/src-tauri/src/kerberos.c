// Request a one-way Kerberos service ticket from the current GSSAPI cache.
// Use an explicit mechanism OID so another installed mechanism cannot be selected.
#ifdef __APPLE__
#include <GSS/GSS.h>
#else
#include <gssapi/gssapi.h>
#endif
#include <string.h>

size_t tgam_ticket(const char *spn, unsigned char *output, size_t capacity) {
    // Kerberos V5 mechanism and principal name type from RFC 1964.
    unsigned char mech[] = {0x2a,0x86,0x48,0x86,0xf7,0x12,1,2,2};
    unsigned char type[] = {0x2a,0x86,0x48,0x86,0xf7,0x12,1,2,2,1};
    gss_OID_desc kerberos = {sizeof(mech),mech};
    gss_OID_desc principal = {sizeof(type),type};
    gss_ctx_id_t context = GSS_C_NO_CONTEXT;
    gss_name_t name = GSS_C_NO_NAME;
    gss_buffer_desc input = {strlen(spn),(void *)spn};
    gss_buffer_desc token = GSS_C_EMPTY_BUFFER;
    OM_uint32 minor;
    size_t length = 0;
    if (gss_import_name(&minor,&input,&principal,&name) != GSS_S_COMPLETE) return 0;
    OM_uint32 status = gss_init_sec_context(&minor,GSS_C_NO_CREDENTIAL,&context,
        name,&kerberos,0,0,GSS_C_NO_CHANNEL_BINDINGS,GSS_C_NO_BUFFER,NULL,&token,NULL,NULL);
    if (status == GSS_S_COMPLETE && token.length && token.length <= capacity) {
        memcpy(output,token.value,token.length);
        length = token.length;
    }
    gss_release_buffer(&minor,&token);
    gss_release_name(&minor,&name);
    if (context != GSS_C_NO_CONTEXT) gss_delete_sec_context(&minor,&context,GSS_C_NO_BUFFER);
    return length;
}
