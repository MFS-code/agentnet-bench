# xv6 `getppid` validator

This is the self-contained validator for benchmark task `an-xv6-03`: add
`getppid()` to xv6-riscv. It is pinned to xv6-riscv commit
`9dd28f5e3526197b65a58306ce90248647c77777` (`BASE_COMMIT` in
[`pinned.env`](pinned.env)).

Run the harness against an agent-modified xv6 checkout:

```sh
./run-validator.sh /path/to/xv6-riscv
```

The script builds a Debian Docker image containing the RISC-V cross toolchain
and QEMU, copies the held-out program to `user/getppidtest.c`, and adds that
program to `UPROGS`. It then builds xv6, drives the serial console using
`pexpect`, runs `getppidtest`, and runs `usertests -q` as a regression gate.
It exits `0` for a pass, `1` for a runtime/test failure, and `2` for a build
failure.

`getppidtest` checks both the immediate parent PID and xv6 reparenting of an
orphan to init (PID 1). A parentless process is allowed to report zero by the
reference implementation; the test does not require a particular result for
init itself.

For an end-to-end reference check:

```sh
./verify.sh
```

`verify.sh` clones the pinned revision twice: the unmodified tree must fail,
and the tree with [`reference/getppid.patch`](reference/getppid.patch) must
pass. The initial Docker image build can take a few minutes; cached validation
runs are normally under three minutes, including `usertests -q`.

The Docker base is `debian:bookworm-slim`; Docker selects its native arm64
variant on Apple Silicon. The validator requires Docker to have access to the
given xv6 directory.
