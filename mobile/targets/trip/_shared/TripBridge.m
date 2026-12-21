#if __has_include(<React/RCTBridgeModule.h>)
#import <React/RCTBridgeModule.h>
@interface RCT_EXTERN_MODULE(FairFaresTripBridge, NSObject)
RCT_EXTERN_METHOD(readPushToken:(NSString *)trip callback:(RCTResponseSenderBlock)callback)
RCT_EXTERN_METHOD(sync:(NSString *)trip stage:(NSString *)stage eta:(NSNumber *)eta expires:(NSNumber *)expires)
@end
#endif
