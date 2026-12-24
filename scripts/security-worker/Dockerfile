# Odyssey security worker: a confined multi-arch Python + red-team worker.
# The packages and checksum-pinned releases below match WORKER_TOOLS (src/contracts/worker-tools.ts);
# a test keeps this file and that inventory in step. Supports both linux/arm64 and linux/amd64 via TARGETARCH.
# nmap is left out on purpose: measured in this image, its --proxies option is ignored and it scans the container itself.
FROM python:3-slim

ARG TARGETARCH=arm64

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl dirb unzip ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir --disable-pip-version-check sqlmap==1.10.12 requests beautifulsoup4

# Checksum-pinned multi-arch Go security binaries (ffuf, httpx, katana, subfinder, nuclei).
RUN set -eux; \
    case "${TARGETARCH}" in \
      arm64) \
        FFUF_SHA="6ae920d09d5202762fca21967a460c6fb88135bdfa806bee4d3d2c430dcedeea"; \
        HTTPX_SHA="b31b6dab655705187cd739423125726f569286dbe11f320483e3352fa1a54e91"; \
        KATANA_SHA="363fcda8823f246bab8a3ede695dd4432c22dfd2a5a958ce653e28e32e2e13db"; \
        SUBFINDER_SHA="24913d49dddc1d3a5e99a4a7580da5be980959b9415b96f52c4f7f4124392190"; \
        NUCLEI_SHA="8044e3d9768ba0a744b2872c1a87e813006f013da97ca9f50f7661a4203bec07"; \
        ;; \
      amd64) \
        FFUF_SHA="fc2c82736c14dcbea4daf3d3cf3878c1c4773008ba45c2bc0fceba7d17b40bb5"; \
        HTTPX_SHA="04c90929d8b20afec1ba859036beb86277cefa91e48adeff770137c9b37a9866"; \
        KATANA_SHA="143281b738bfc745469447930529c085ac84122cf5c94ed25ed54542f1a8f59f"; \
        SUBFINDER_SHA="a39c3e5c7a26ef3c430915c4d6cbf7716a00f26769a75e9405aba796142eba37"; \
        NUCLEI_SHA="ea63d4ae232808cd7c6bc00d0142428e231fab59dae01042246097d195835ab6"; \
        ;; \
      *) echo "Unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    curl -fsSL "https://github.com/ffuf/ffuf/releases/download/v2.1.0/ffuf_2.1.0_linux_${TARGETARCH}.tar.gz" -o /tmp/ffuf.tar.gz; \
    echo "${FFUF_SHA}  /tmp/ffuf.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/ffuf.tar.gz -C /usr/local/bin ffuf; rm /tmp/ffuf.tar.gz; chmod 755 /usr/local/bin/ffuf; \
    curl -fsSL "https://github.com/projectdiscovery/httpx/releases/download/v1.13.1/httpx_1.13.1_linux_${TARGETARCH}.zip" -o /tmp/httpx.zip; \
    echo "${HTTPX_SHA}  /tmp/httpx.zip" | sha256sum -c -; \
    unzip -o /tmp/httpx.zip httpx -d /usr/local/bin; rm /tmp/httpx.zip; chmod 755 /usr/local/bin/httpx; \
    curl -fsSL "https://github.com/projectdiscovery/katana/releases/download/v1.9.0/katana_1.9.0_linux_${TARGETARCH}.zip" -o /tmp/katana.zip; \
    echo "${KATANA_SHA}  /tmp/katana.zip" | sha256sum -c -; \
    unzip -o /tmp/katana.zip katana -d /usr/local/bin; rm /tmp/katana.zip; chmod 755 /usr/local/bin/katana; \
    curl -fsSL "https://github.com/projectdiscovery/subfinder/releases/download/v2.17.0/subfinder_2.17.0_linux_${TARGETARCH}.zip" -o /tmp/subfinder.zip; \
    echo "${SUBFINDER_SHA}  /tmp/subfinder.zip" | sha256sum -c -; \
    unzip -o /tmp/subfinder.zip subfinder -d /usr/local/bin; rm /tmp/subfinder.zip; chmod 755 /usr/local/bin/subfinder; \
    curl -fsSL "https://github.com/projectdiscovery/nuclei/releases/download/v3.11.1/nuclei_3.11.1_linux_${TARGETARCH}.zip" -o /tmp/nuclei.zip; \
    echo "${NUCLEI_SHA}  /tmp/nuclei.zip" | sha256sum -c -; \
    unzip -o /tmp/nuclei.zip nuclei -d /usr/local/bin; rm /tmp/nuclei.zip; chmod 755 /usr/local/bin/nuclei
