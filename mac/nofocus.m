// Loaded into our own copy of the browser. While the user is in another app, nothing an agent does here may reach over
// to them: Chromium must not bring itself forward (it does for popups), and must not open a system menu or file panel,
// which float above every app and block the browser until someone dismisses them.
// The user can still bring the browser forward (Dock, click, Cmd+Tab): macOS does that, not these methods.
#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#import <sys/stat.h>

static IMP swap(Class c, SEL s, IMP with) { Method m = class_getInstanceMethod(c, s); return m ? method_setImplementation(m, with) : NULL; }

// ---- coming forward ----
static void (*origForce)(id, SEL, BOOL);
static void (*origActivate)(id, SEL);
static BOOL (*origRunning)(id, SEL, NSUInteger);
/** The user asked to see the browser (daybreak start, or the manager page): the file named here was touched a moment ago. */
static char showFile[1024];
static BOOL invited(void) {
  struct stat st; if (!showFile[0] || stat(showFile, &st) != 0) return NO;
  double age = difftime(time(NULL), st.st_mtime); return age >= -2 && age < 6;
}
static void force(id self, SEL cmd, BOOL ignoring) { if ([NSApp isActive] || invited()) origForce(self, cmd, ignoring); }
static void activate(id self, SEL cmd) { if ([NSApp isActive] || invited()) origActivate(self, cmd); }
static BOOL running(id self, SEL cmd, NSUInteger options) {
  if ([self isEqual:NSRunningApplication.currentApplication] && ![NSApp isActive] && !invited()) return NO;
  return origRunning(self, cmd, options);
}

// ---- menus and panels ----
static BOOL justPressed(CGEventType type) { return CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateHIDSystemState, type) < 1; }
/** Right-clicking a background window is the one way a user opens a menu without making the app active. */
static BOOL userAsked(void) {
  if ([NSApp isActive]) return YES;
  return justPressed(kCGEventRightMouseDown) || (justPressed(kCGEventLeftMouseDown) && (CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState) & kCGEventFlagMaskControl));
}

static void (*origContext)(id, SEL, NSMenu *, NSEvent *, NSView *);
static void (*origContextFont)(id, SEL, NSMenu *, NSEvent *, NSView *, NSFont *);
static BOOL (*origPopUp)(id, SEL, NSMenuItem *, NSPoint, NSView *);
static void (*origCell)(id, SEL, NSRect, NSView *);
static void (*origSheet)(id, SEL, NSWindow *, void (^)(NSModalResponse));
static void (*origBegin)(id, SEL, void (^)(NSModalResponse));
static NSModalResponse (*origModal)(id, SEL);
static void context(id self, SEL cmd, NSMenu *menu, NSEvent *event, NSView *view) { if (userAsked()) origContext(self, cmd, menu, event, view); }
static void contextFont(id self, SEL cmd, NSMenu *menu, NSEvent *event, NSView *view, NSFont *font) { if (userAsked()) origContextFont(self, cmd, menu, event, view, font); }
static BOOL popUp(id self, SEL cmd, NSMenuItem *item, NSPoint at, NSView *view) { return userAsked() && origPopUp(self, cmd, item, at, view); }
static void cell(id self, SEL cmd, NSRect frame, NSView *view) { if ([NSApp isActive]) origCell(self, cmd, frame, view); }
static void cancelSoon(void (^done)(NSModalResponse)) { if (done) dispatch_async(dispatch_get_main_queue(), ^{ done(NSModalResponseCancel); }); }
static void sheet(id self, SEL cmd, NSWindow *window, void (^done)(NSModalResponse)) { if ([NSApp isActive]) origSheet(self, cmd, window, done); else cancelSoon(done); }
static void begin(id self, SEL cmd, void (^done)(NSModalResponse)) { if ([NSApp isActive]) origBegin(self, cmd, done); else cancelSoon(done); }
static NSModalResponse modal(id self, SEL cmd) { return [NSApp isActive] ? origModal(self, cmd) : NSModalResponseCancel; }

__attribute__((constructor)) static void start(void) {
  unsetenv("DYLD_INSERT_LIBRARIES"); // renderer and GPU processes do not need it
  const char *show = getenv("DAYBREAK_SHOW_FILE"); if (show) strlcpy(showFile, show, sizeof showFile);
  @autoreleasepool {
    if ([NSBundle.mainBundle.bundleIdentifier hasSuffix:@".helper"]) return;
    origForce = (void *)swap(NSApplication.class, @selector(activateIgnoringOtherApps:), (IMP)force);
    origActivate = (void *)swap(NSApplication.class, NSSelectorFromString(@"activate"), (IMP)activate);
    origRunning = (void *)swap(NSRunningApplication.class, @selector(activateWithOptions:), (IMP)running);
    Class menuClass = object_getClass(NSMenu.class);
    origContext = (void *)swap(menuClass, @selector(popUpContextMenu:withEvent:forView:), (IMP)context);
    origContextFont = (void *)swap(menuClass, @selector(popUpContextMenu:withEvent:forView:withFont:), (IMP)contextFont);
    origPopUp = (void *)swap(NSMenu.class, @selector(popUpMenuPositioningItem:atLocation:inView:), (IMP)popUp);
    origCell = (void *)swap(NSPopUpButtonCell.class, @selector(performClickWithFrame:inView:), (IMP)cell);
    origSheet = (void *)swap(NSSavePanel.class, @selector(beginSheetModalForWindow:completionHandler:), (IMP)sheet);
    origBegin = (void *)swap(NSSavePanel.class, @selector(beginWithCompletionHandler:), (IMP)begin);
    origModal = (void *)swap(NSSavePanel.class, @selector(runModal), (IMP)modal);
  }
}
