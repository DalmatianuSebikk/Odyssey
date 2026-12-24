# Odyssey security worker: a disposable Python worker that reaches a target only through the audited egress proxy.
# The packages and files below are the sources named in WORKER_TOOLS (src/contracts/worker-tools.ts); a test keeps
# this file and that list in step. After a build the image is pinned by ID and qualification records the version of
# every tool it finds.
# nmap is left out on purpose: measured in this image, its --proxies option is ignored and it scans the container itself.
FROM python:3-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl dirb \
    && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir --disable-pip-version-check sqlmap==1.10.12 requests beautifulsoup4

ADD --checksum=sha256:6ae920d09d5202762fca21967a460c6fb88135bdfa806bee4d3d2c430dcedeea \
    https://github.com/ffuf/ffuf/releases/download/v2.1.0/ffuf_2.1.0_linux_arm64.tar.gz /tmp/ffuf.tar.gz
RUN tar -xzf /tmp/ffuf.tar.gz -C /usr/local/bin ffuf && rm /tmp/ffuf.tar.gz && chmod 755 /usr/local/bin/ffuf
