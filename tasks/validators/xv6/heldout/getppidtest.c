#include "kernel/types.h"
#include "user/user.h"

static void
fail(char *reason)
{
  printf("GETPPIDTEST: FAIL %s\n", reason);
  exit(1);
}

static void
write_pid(int fd, int pid)
{
  if (write(fd, &pid, sizeof(pid)) != sizeof(pid))
    exit(1);
}

int
main(void)
{
  int direct[2];
  int orphan[2];
  int child_ppid;
  int orphan_ppid;
  int parent_pid = getpid();
  int pid;

  if (pipe(direct) < 0)
    fail("direct pipe");
  pid = fork();
  if (pid < 0)
    fail("direct fork");
  if (pid == 0) {
    close(direct[0]);
    write_pid(direct[1], getppid());
    close(direct[1]);
    exit(0);
  }

  close(direct[1]);
  if (read(direct[0], &child_ppid, sizeof(child_ppid)) != sizeof(child_ppid))
    fail("direct read");
  close(direct[0]);
  if (wait(0) != pid)
    fail("direct wait");
  if (child_ppid != parent_pid)
    fail("child parent mismatch");

  if (pipe(orphan) < 0)
    fail("orphan pipe");
  pid = fork();
  if (pid < 0)
    fail("orphan fork");
  if (pid == 0) {
    int grandchild = fork();
    if (grandchild < 0)
      exit(1);
    if (grandchild == 0) {
      close(orphan[0]);
      // Let the intermediate parent exit and xv6 reparent us to init.
      pause(10);
      write_pid(orphan[1], getppid());
      close(orphan[1]);
      exit(0);
    }
    exit(0);
  }

  close(orphan[1]);
  if (wait(0) != pid)
    fail("orphan wait");
  if (read(orphan[0], &orphan_ppid, sizeof(orphan_ppid)) != sizeof(orphan_ppid))
    fail("orphan read");
  close(orphan[0]);

  // xv6 reserves PID 1 for init and reparents abandoned children to it.
  if (orphan_ppid != 1)
    fail("orphan not reparented to init");

  printf("GETPPIDTEST: OK\n");
  exit(0);
}
