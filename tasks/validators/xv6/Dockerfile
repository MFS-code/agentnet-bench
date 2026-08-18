FROM debian:bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        bc \
        build-essential \
        gcc-riscv64-linux-gnu \
        binutils-riscv64-linux-gnu \
        make \
        perl \
        python3 \
        python3-pexpect \
        qemu-system-misc \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /validator
COPY heldout /validator/heldout
COPY run-in-container.sh run-qemu.py /validator/
RUN chmod +x /validator/run-in-container.sh /validator/run-qemu.py
