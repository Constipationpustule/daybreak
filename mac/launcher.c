// Daybreak's launcher: what Finder, the Dock and Spotlight start. It runs the command line (src/cli.mjs) on the
// app's own Electron, as Node; that starts the background process and the browser. A compiled program rather than a
// shell script, so the app can be signed with the hardened runtime and notarized.
// The code is the copy inside the app (Resources/daybreak), or, in an app built with --dev, the source folder named in
// Resources/daybreak-dev-source, run with hot reloading.
#include <limits.h>
#include <mach-o/dyld.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int main(void) {
  char self[PATH_MAX], real[PATH_MAX], electron[PATH_MAX], cli[PATH_MAX], note[PATH_MAX], src[PATH_MAX] = "";
  uint32_t n = sizeof self;
  if (_NSGetExecutablePath(self, &n) != 0 || !realpath(self, real)) return 1;
  char *slash = strrchr(real, '/'); if (!slash) return 1; *slash = 0; // .../Contents/MacOS
  snprintf(electron, sizeof electron, "%s/Electron", real);
  snprintf(note, sizeof note, "%s/../Resources/daybreak-dev-source", real);
  FILE *f = fopen(note, "r");
  if (f) { if (fgets(src, sizeof src, f)) src[strcspn(src, "\r\n")] = 0; fclose(f); }
  int dev = src[0] != 0;
  if (dev) snprintf(cli, sizeof cli, "%s/src/cli.mjs", src);
  else snprintf(cli, sizeof cli, "%s/../Resources/daybreak/src/cli.mjs", real);
  setenv("ELECTRON_RUN_AS_NODE", "1", 1);
  char *args[] = { electron, cli, "start", dev ? "--dev" : NULL, NULL };
  execv(electron, args);
  perror("Daybreak: could not start Electron");
  return 1;
}
