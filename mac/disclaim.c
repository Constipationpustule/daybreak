// Starts the browser responsible for itself. macOS answers privacy questions (the camera, the microphone, another
// app's data) for the app a program was started from: without this, a browser that an agent or a terminal started
// would be asking on the terminal's behalf, and what the user allows Daybreak in System Settings would not apply.
// The focus guard comes in DAYBREAK_INSERT and is handed to the browser only, as DYLD_INSERT_LIBRARIES: a signed,
// hardened program like this one would have that variable removed before it could pass it on.
#include <signal.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/wait.h>

extern char **environ;
int responsibility_spawnattrs_setdisclaim(posix_spawnattr_t *attrs, int disclaim); // libSystem, since macOS 10.14

static pid_t child;
static void pass(int sig) { if (child > 0) kill(child, sig); }

int main(int argc, char **argv) {
  if (argc < 2) { fprintf(stderr, "usage: disclaim program [argument ...]\n"); return 2; }
  const char *insert = getenv("DAYBREAK_INSERT");
  if (insert) { setenv("DYLD_INSERT_LIBRARIES", insert, 1); unsetenv("DAYBREAK_INSERT"); }
  posix_spawnattr_t attrs;
  posix_spawnattr_init(&attrs);
  responsibility_spawnattrs_setdisclaim(&attrs, 1);
  if (posix_spawn(&child, argv[1], NULL, &attrs, argv + 1, environ) != 0) { perror("disclaim"); return 1; }
  signal(SIGTERM, pass);
  signal(SIGINT, pass);
  signal(SIGHUP, pass);
  int status;
  while (waitpid(child, &status, 0) < 0) {}
  return WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
}
