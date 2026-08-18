#!/usr/bin/env python3
import os
import sys

import pexpect


def fail(message):
    print(f"VALIDATOR: FAIL {message}", file=sys.stderr)
    sys.exit(1)


def wait_for_shell(qemu):
    qemu.expect(r"\$ ", timeout=30)


def run_command(qemu, command, success_marker, timeout):
    qemu.sendline(command)
    try:
        qemu.expect_exact(success_marker, timeout=timeout)
    except pexpect.TIMEOUT:
        fail(f"timed out running {command!r}")
    wait_for_shell(qemu)


def main():
    log_path = os.environ.get("VALIDATOR_LOG", "/tmp/xv6-validator-qemu.log")
    with open(log_path, "w", encoding="utf-8") as log:
        qemu = pexpect.spawn("make qemu", encoding="utf-8", timeout=30)
        qemu.logfile_read = log
        try:
            wait_for_shell(qemu)
            run_command(qemu, "getppidtest", "GETPPIDTEST: OK", 30)
            run_command(qemu, "usertests -q", "ALL TESTS PASSED", 150)
            qemu.sendcontrol("a")
            qemu.send("x")
            qemu.expect(pexpect.EOF, timeout=15)
        except (pexpect.EOF, pexpect.TIMEOUT) as error:
            fail(f"qemu session failed: {error}")
        finally:
            if qemu.isalive():
                qemu.terminate(force=True)

    print("VALIDATOR: qemu checks passed")


if __name__ == "__main__":
    main()
