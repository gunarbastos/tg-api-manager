#import <AppKit/AppKit.h>
#import <Security/Security.h>
#import <AuthenticationServices/AuthenticationServices.h>
#include <stdbool.h>

// File-based login Keychain. Never pass session tokens or binary vault keys
// through a subprocess, the WebView, or a text encoding.
static NSDictionary *entry(const char *service, const char *account) {
    return @{(__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
             (__bridge id)kSecAttrService: @(service),
             (__bridge id)kSecAttrAccount: @(account)};
}

OSStatus tgam_read(const char *service, const char *account, void *context,
                   void (*copy)(void *, const uint8_t *, size_t)) {
    @autoreleasepool {
        NSMutableDictionary *query = [entry(service, account) mutableCopy];
        query[(__bridge id)kSecReturnData] = @YES;
        CFTypeRef result = NULL;
        OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
        if (status == errSecSuccess) {
            NSData *data = CFBridgingRelease(result);
            copy(context, data.bytes, data.length);
        }
        return status;
    }
}

OSStatus tgam_write(const char *service, const char *account, const uint8_t *bytes, size_t size) {
    @autoreleasepool {
        NSDictionary *query = entry(service, account);
        NSDictionary *value = @{(__bridge id)kSecValueData: [NSData dataWithBytes:bytes length:size]};
        NSMutableDictionary *item = [query mutableCopy];
        [item addEntriesFromDictionary:value];
        OSStatus status = SecItemAdd((__bridge CFDictionaryRef)item, NULL);
        if (status == errSecDuplicateItem)
            status = SecItemUpdate((__bridge CFDictionaryRef)query, (__bridge CFDictionaryRef)value);
        return status;
    }
}

OSStatus tgam_delete(const char *service, const char *account) {
    @autoreleasepool {
        return SecItemDelete((__bridge CFDictionaryRef)entry(service, account));
    }
}

// The web credentials entitlement belongs to the signed app. A profile URL
// alone never enables the picker, even for another service on the same host.
bool tgam_passwords_enabled(const char *host) {
    @autoreleasepool {
        SecTaskRef task = SecTaskCreateFromSelf(NULL);
        if (!task) return false;
        id domains = CFBridgingRelease(SecTaskCopyValueForEntitlement(
            task, CFSTR("com.apple.developer.associated-domains"), NULL));
        CFRelease(task);
        if (![domains isKindOfClass:NSArray.class]) return false;
        NSString *expected = [@"webcredentials:" stringByAppendingString:@(host)];
        NSUInteger matches = 0;
        for (NSString *domain in domains) {
            if (![domain hasPrefix:@"webcredentials:"]) continue;
            if (![domain isEqualToString:expected]) return false;
            matches++;
        }
        return matches == 1;
    }
}

typedef void (*Completion)(void *, const char *, const char *, bool);
@interface TGPasswordPicker : NSObject <ASAuthorizationControllerDelegate,
                                       ASAuthorizationControllerPresentationContextProviding>
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) ASAuthorizationController *controller;
@property(nonatomic) void *context;
@property(nonatomic) Completion completion;
@end

// ASAuthorizationController holds weak delegate references. Serialize the
// sheets on the main queue and keep their delegate alive through completion.
static TGPasswordPicker *active;
@implementation TGPasswordPicker
- (ASPresentationAnchor)presentationAnchorForAuthorizationController:(ASAuthorizationController *)controller {
    return self.window;
}
- (void)finish:(ASPasswordCredential *)item cancelled:(BOOL)cancelled {
    if (active != self) return;
    self.completion(self.context, item.user.UTF8String, item.password.UTF8String, cancelled);
    active = nil;
}
- (void)authorizationController:(ASAuthorizationController *)controller
    didCompleteWithAuthorization:(ASAuthorization *)authorization {
    id item = authorization.credential;
    [self finish:[item isKindOfClass:ASPasswordCredential.class] ? item : nil cancelled:NO];
}
- (void)authorizationController:(ASAuthorizationController *)controller
    didCompleteWithError:(NSError *)error {
    [self finish:nil cancelled:[error.domain isEqualToString:ASAuthorizationErrorDomain] &&
                               error.code == ASAuthorizationErrorCanceled];
}
@end

void tgam_pick(void *window, void *context, Completion completion) {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSWindow *anchor = NSApp.keyWindow;
        if (!anchor || (__bridge void *)anchor != window || active) {
            completion(context, NULL, NULL, false);
            return;
        }
        active = [TGPasswordPicker new];
        active.window = anchor;
        active.context = context;
        active.completion = completion;
        ASAuthorizationPasswordProvider *provider = [ASAuthorizationPasswordProvider new];
        active.controller = [[ASAuthorizationController alloc]
            initWithAuthorizationRequests:@[[provider createRequest]]];
        active.controller.delegate = active;
        active.controller.presentationContextProvider = active;
        [active.controller performRequests];
    });
}
