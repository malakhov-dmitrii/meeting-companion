#import <AppKit/AppKit.h>
#include <stdint.h>
#include <string.h>

typedef void (*meeting_companion_tray_callback_t)(void *context, uint32_t item_id);

@interface MeetingCompanionTrayController : NSObject
@property(nonatomic, strong) NSStatusItem *statusItem;
@property(nonatomic, assign) meeting_companion_tray_callback_t callback;
@property(nonatomic, assign) void *context;
- (void)menuItemClicked:(id)sender;
@end

@implementation MeetingCompanionTrayController

- (void)menuItemClicked:(id)sender {
    if (!self.callback || ![sender respondsToSelector:@selector(tag)]) return;
    self.callback(self.context, (uint32_t)[sender tag]);
}

@end

static MeetingCompanionTrayController *MeetingCompanionTray = nil;

static NSString *MeetingCompanionStringFromBytes(const char *bytes, size_t len) {
    if (!bytes || len == 0) return @"";
    NSString *string = [[NSString alloc] initWithBytes:bytes length:len encoding:NSUTF8StringEncoding];
    return string ?: @"";
}

void meeting_companion_tray_create(
    const char *icon_path,
    size_t icon_path_len,
    const char *tooltip,
    size_t tooltip_len,
    meeting_companion_tray_callback_t callback,
    void *context
) {
    @autoreleasepool {
        if (!MeetingCompanionTray) {
            MeetingCompanionTray = [[MeetingCompanionTrayController alloc] init];
        }

        if (MeetingCompanionTray.statusItem) {
            [[NSStatusBar systemStatusBar] removeStatusItem:MeetingCompanionTray.statusItem];
        }

        MeetingCompanionTray.callback = callback;
        MeetingCompanionTray.context = context;
        MeetingCompanionTray.statusItem = [[NSStatusBar systemStatusBar] statusItemWithLength:NSSquareStatusItemLength];

        NSStatusBarButton *button = MeetingCompanionTray.statusItem.button;
        if (icon_path && icon_path_len > 0) {
            NSString *path = MeetingCompanionStringFromBytes(icon_path, icon_path_len);
            NSImage *image = [[NSImage alloc] initWithContentsOfFile:path];
            if (image) {
                image.template = YES;
                image.size = NSMakeSize(18, 18);
                button.image = image;
                button.imagePosition = NSImageLeft;
            }
        }

        button.toolTip = MeetingCompanionStringFromBytes(tooltip, tooltip_len);
    }
}

void meeting_companion_tray_set_title(const char *title, size_t title_len) {
    @autoreleasepool {
        if (!MeetingCompanionTray.statusItem) return;
        NSString *string = MeetingCompanionStringFromBytes(title, title_len);
        MeetingCompanionTray.statusItem.button.title = string;
        MeetingCompanionTray.statusItem.length = string.length > 0 ? NSVariableStatusItemLength : NSSquareStatusItemLength;
    }
}

void meeting_companion_tray_update_menu(
    const uint32_t *item_ids,
    const char *const *labels,
    const size_t *label_lens,
    const int *separators,
    const int *enabled_flags,
    size_t count
) {
    @autoreleasepool {
        if (!MeetingCompanionTray.statusItem) return;

        NSMenu *menu = [[NSMenu alloc] initWithTitle:@""];
        for (size_t i = 0; i < count; i++) {
            if (separators[i]) {
                [menu addItem:[NSMenuItem separatorItem]];
                continue;
            }

            NSString *label = MeetingCompanionStringFromBytes(labels[i], label_lens[i]);
            NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:label
                                                          action:@selector(menuItemClicked:)
                                                   keyEquivalent:@""];
            item.tag = (NSInteger)item_ids[i];
            item.target = MeetingCompanionTray;
            item.enabled = enabled_flags[i] != 0;
            [menu addItem:item];
        }

        MeetingCompanionTray.statusItem.menu = menu;
    }
}

void meeting_companion_tray_remove(void) {
    @autoreleasepool {
        if (!MeetingCompanionTray.statusItem) return;
        [[NSStatusBar systemStatusBar] removeStatusItem:MeetingCompanionTray.statusItem];
        MeetingCompanionTray.statusItem = nil;
    }
}
