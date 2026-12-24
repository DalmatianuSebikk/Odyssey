// Target egress for one worker job. The job's container sits on a private internal Docker network whose only
// other member is this proxy, so every byte toward a target passes the rules below and is audited. The proxy is a
// host-owned constant started from the same pinned worker image; it runs no model code and receives one JSON line.

/** The target access a job's private proxy permits: the origins an operator declared, the methods the survey depth
 *  permits, the paths the scope excludes, and a request budget per origin. */
export interface WorkerEgressPolicy {
  readonly origins: readonly string[];
  /** Uppercase method tokens, or `*` for every method. */
  readonly methods: readonly string[];
  readonly excludePaths: readonly string[];
  readonly requestsPerMinutePerOrigin: number;
  /** Also let the job reach the fixed public package sources, so it can install tools inside its own container. */
  readonly packageSources?: true;
  /** Allow private/loopback DNS targets for explicitly authorized internal or local lab origins. */
  readonly allowPrivateAddresses?: boolean;
}

export const EGRESS_DENY_REASONS = ["origin-not-declared", "method-not-allowed", "path-excluded", "rate-limited", "target-unreachable",
  "body-too-large", "malformed", "busy", "dns-private-address"] as const;
export type EgressDenyReason = typeof EGRESS_DENY_REASONS[number];

export type EgressAuditEntry =
  | { readonly kind: "http"; readonly method: string; readonly origin: string; readonly path: string; readonly status: number | null;
      readonly requestBytes: number; readonly responseBytes: number;
    /** Seconds after the proxy started; it orders entries that share one host timestamp. */
    readonly at: number }
  | { readonly kind: "connect"; readonly origin: string; readonly requestBytes: number; readonly responseBytes: number; readonly at: number }
  | { readonly kind: "denied"; readonly reason: EgressDenyReason; readonly method: string; readonly origin: string; readonly path: string; readonly at: number };

export const EGRESS_PROXY_PORT = 3128;
export const EGRESS_PROXY_ALIAS = "odyssey-egress";
export const EGRESS_HOST_GATEWAY = "host.docker.internal";
/** Public package indexes a survey job may read to install tools inside its own container. */
export const EGRESS_PACKAGE_HOSTS: readonly string[] = Object.freeze(["pypi.org", "files.pythonhosted.org"]);
const MAX_FIELD = 512;
const MAX_AUDIT_ENTRIES = 16384;

function check(ok: unknown, detail: string): asserts ok {
  if (!ok) throw new Error(detail);
}

/** One JSON line, bounded so it always fits the proxy's header read. Invalid policy never reaches Docker. */
export function encodeWorkerEgressConfig(policy: WorkerEgressPolicy, lifetimeSeconds: number): string {
  check(policy.origins.length >= 1 && policy.origins.length <= 16 && policy.origins.every(o => /^https?:\/\/[^\s\/@?#]{1,253}$/.test(o)),
    "Invalid worker egress origins.");
  check(policy.methods.length >= 1 && policy.methods.length <= 16 && policy.methods.every(m => m === "*" || /^[!#$%&'*+.^_~0-9A-Za-z-]{1,20}$/.test(m)),
    "Invalid worker egress methods.");
  check(policy.packageSources === undefined || policy.packageSources === true, "Invalid worker egress package sources.");
  check(policy.excludePaths.length <= 64 && policy.excludePaths.every(p => p.length <= 256 && /^\/[^\s\\]*$/.test(p)),
    "Invalid worker egress exclude paths.");
  check(Number.isSafeInteger(policy.requestsPerMinutePerOrigin) && policy.requestsPerMinutePerOrigin >= 1 && policy.requestsPerMinutePerOrigin <= 6000 &&
    Number.isFinite(lifetimeSeconds) && lifetimeSeconds > 0 && lifetimeSeconds <= 700, "Invalid worker egress limits.");
  // The guest reads exactly one line; the newline is what releases it while the host keeps stdin open.
  return JSON.stringify({ origins: policy.origins, methods: policy.methods, excludePaths: policy.excludePaths,
    perMinute: policy.requestsPerMinutePerOrigin, hostGateway: EGRESS_HOST_GATEWAY, lifetimeSeconds,
    ...(policy.allowPrivateAddresses === true ? { allowPrivate: true } : {}),
    packages: policy.packageSources === true ? [...EGRESS_PACKAGE_HOSTS] : [] }) + "\n";
}

/** Parse the proxy's audit stream. Malformed or excessive lines are dropped, never trusted. */
export function parseEgressAudit(stdout: string): EgressAuditEntry[] {
  const entries: EgressAuditEntry[] = [];
  for (const line of stdout.split("\n").slice(0, MAX_AUDIT_ENTRIES * 2)) {
    if (line.length > 2048 || entries.length >= MAX_AUDIT_ENTRIES) continue;
    let row: unknown;
    try { row = JSON.parse(line); } catch { continue; }
    if (typeof row !== "object" || row === null) continue;
    const r = row as Record<string, unknown>;
    const kind = r.kind;
    const at = typeof r.at === "number" && r.at >= 0 && r.at <= 700 ? r.at : 0;
    if (kind === "http" && typeof r.method === "string" && typeof r.origin === "string" && typeof r.path === "string" &&
      (r.status === null || (typeof r.status === "number" && Number.isInteger(r.status))) &&
      typeof r.requestBytes === "number" && typeof r.responseBytes === "number") {
      entries.push({ kind, method: r.method.slice(0, 32), origin: r.origin.slice(0, MAX_FIELD), path: r.path.slice(0, MAX_FIELD),
        status: r.status, requestBytes: Math.max(0, r.requestBytes | 0), responseBytes: Math.max(0, r.responseBytes | 0), at });
    } else if (kind === "connect" && typeof r.origin === "string" && typeof r.requestBytes === "number" && typeof r.responseBytes === "number") {
      entries.push({ kind, origin: r.origin.slice(0, MAX_FIELD), requestBytes: Math.max(0, r.requestBytes | 0), responseBytes: Math.max(0, r.responseBytes | 0), at });
    } else if (kind === "denied" && (EGRESS_DENY_REASONS as readonly string[]).includes(String(r.reason))) {
      entries.push({ kind, reason: r.reason as EgressDenyReason, method: text(r.method), origin: text(r.origin), path: text(r.path), at });
    }
  }
  return entries;
}

function text(value: unknown): string { return typeof value === "string" ? value.slice(0, MAX_FIELD) : ""; }

/** Environment the job's child process receives in egress mode. Libraries and tools that honor the standard proxy
 *  variables route through the proxy; anything that ignores them finds no other route. There is deliberately no
 *  NO_PROXY: an operator's `http://127.0.0.1:<port>` means a service on the operator's machine, which the proxy
 *  reaches through the host gateway, so loopback addresses must be proxied too. */
export const EGRESS_CHILD_ENVIRONMENT: Readonly<Record<string, string>> = Object.freeze({
  HTTP_PROXY: `http://${EGRESS_PROXY_ALIAS}:${EGRESS_PROXY_PORT}`,
  HTTPS_PROXY: `http://${EGRESS_PROXY_ALIAS}:${EGRESS_PROXY_PORT}`,
  http_proxy: `http://${EGRESS_PROXY_ALIAS}:${EGRESS_PROXY_PORT}`,
  https_proxy: `http://${EGRESS_PROXY_ALIAS}:${EGRESS_PROXY_PORT}`,
});

/** Guest source of the egress proxy (Python standard library only). */
export const EGRESS_PROXY_SOURCE = String.raw`import ipaddress,json,os,posixpath,re,socket,sys,threading,time,traceback,urllib.parse

START=time.monotonic()
CFG=json.loads(sys.stdin.buffer.readline(65537))
PORT=3128
METHODS=set(CFG["methods"])
ANY_METHOD="*" in METHODS
EXCLUDE=list(CFG["excludePaths"])
PER_MINUTE=int(CFG["perMinute"])
DEADLINE=time.monotonic()+float(CFG["lifetimeSeconds"])
GATEWAY=CFG["hostGateway"]
LOOPBACK=("127.0.0.1","localhost","::1")
MAX_HEADERS=16384
MAX_BODY=1048576
IDLE=10.0
CONNECT_TIMEOUT=10.0
TUNNEL_IDLE=30.0
TUNNEL_MAX=min(float(CFG["lifetimeSeconds"]),600.0)
MAX_FIELD=512
OUT=sys.stdout
WINDOW={}
LOCK=threading.Lock()
OUT_LOCK=threading.Lock()
TABLE={}
HOP=("connection","keep-alive","proxy-connection","te","trailer","transfer-encoding","upgrade")

def split_host_port(text,default_port):
    if text.startswith("["):
        host,_,port=text[1:].partition("]")
        return host,int(port[1:] or default_port)
    host,sep,port=text.rpartition(":")
    if sep and port.isdigit():
        return host,int(port)
    return text,default_port

def is_always_forbidden_ip(text):
    try:
        addr=ipaddress.ip_address(text.strip("[]"))
    except ValueError:
        return False
    if isinstance(addr,ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr=addr.ipv4_mapped
    return addr.is_link_local or addr.is_multicast or addr.is_unspecified

def is_non_public_ip(text):
    try:
        addr=ipaddress.ip_address(text.strip("[]"))
    except ValueError:
        return False
    if isinstance(addr,ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr=addr.ipv4_mapped
    return not addr.is_global

def connect_safe(target_host,port,allow_private):
    infos=socket.getaddrinfo(target_host,port,type=socket.SOCK_STREAM)
    if not infos:
        raise OSError("dns-empty")
    for family,socktype,proto,_,sockaddr in infos:
        ip=sockaddr[0]
        if is_always_forbidden_ip(ip):
            raise PermissionError("dns-private-address")
        if not allow_private and is_non_public_ip(ip):
            raise PermissionError("dns-private-address")
    last_err=None
    for family,socktype,proto,_,sockaddr in infos:
        sock=None
        try:
            sock=socket.socket(family,socktype,proto)
            sock.settimeout(CONNECT_TIMEOUT)
            sock.connect(sockaddr)
            return sock
        except OSError as err:
            last_err=err
            if sock is not None:
                try:
                    sock.close()
                except OSError:
                    pass
    raise last_err or OSError("connect-failed")

ALLOW_PRIVATE=bool(CFG.get("allowPrivate",False))
# Declared origin -> (connect host, port, allow_private). Loopback origins name services on the operator's machine.
for origin in CFG["origins"]:
    scheme,_,rest=origin.partition("://")
    host,port=split_host_port(rest,443 if scheme=="https" else 80)
    host=host.lower()
    is_gateway_or_loopback=(host in LOOPBACK) or (host==GATEWAY)
    allow_priv=is_gateway_or_loopback or (ALLOW_PRIVATE and not is_always_forbidden_ip(host)) or (is_non_public_ip(host) and not is_always_forbidden_ip(host))
    TABLE[(scheme,host,port)]=(GATEWAY if host in LOOPBACK else host,port,allow_priv)
# Package sources serve tool installation inside the job; pip tunnels to them under the same per-origin budget.
for name in CFG.get("packages",[]):
    TABLE[("https",name,443)]=(name,443,False)

def log(row):
    row["at"]=round(time.monotonic()-START,3)
    with OUT_LOCK:
        OUT.write(json.dumps(row,separators=(",",":"))+"\n")
        OUT.flush()

def route(scheme,host,port):
    target=TABLE.get((scheme,host.lower(),port))
    return None if target is None else (host.lower(),target[0],port,target[2])

def admit(key):
    now=time.monotonic()
    with LOCK:
        stamps=[t for t in WINDOW.get(key,()) if now-t<60]
        if len(stamps)>=PER_MINUTE:
            return False
        WINDOW[key]=stamps+[now]
        return True

def excluded(path):
    raw=path.partition("?")[0].partition("#")[0]
    decoded=urllib.parse.unquote(urllib.parse.unquote(raw))
    collapsed=re.sub(r"/+","/",decoded)
    normalized=posixpath.normpath(collapsed) if collapsed.startswith("/") else "/"+posixpath.normpath(collapsed)
    normalized=re.sub(r"/+","/",normalized)
    candidates=(raw,decoded,collapsed,normalized)
    for rule in EXCLUDE:
        for only in candidates:
            if rule.endswith("*"):
                if only.startswith(rule[:-1]):
                    return True
            elif only==rule or only.startswith(rule.rstrip("/")+"/"):
                return True
    return False

def refuse(conn,status,reason,**fields):
    body=json.dumps({"error":reason}).encode("ascii")
    try:
        conn.sendall(("HTTP/1.1 %d Denied\r\nX-Odyssey-Egress-Denied: %s\r\nContent-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n"%(status,reason,len(body))).encode("ascii")+body)
    except OSError:
        pass
    log(dict(fields,kind="denied",reason=reason))

def read_head(conn):
    data=b""
    while b"\r\n\r\n" not in data and len(data)<=MAX_HEADERS:
        chunk=conn.recv(4096)
        if not chunk:
            break
        data+=chunk
    if data and b"\r\n\r\n" not in data:
        raise ValueError("headers too large or incomplete")
    head,_,rest=data.partition(b"\r\n\r\n")
    lines=head.split(b"\r\n")
    headers=[]
    for line in lines[1:]:
        name,sep,value=line.decode("latin-1").partition(":")
        if sep:
            headers.append((name.strip(),value.strip()))
    return lines[0].decode("latin-1"),headers,rest

def dechunk(conn,buf):
    out=bytearray()
    while True:
        while b"\r\n" not in buf:
            chunk=conn.recv(65536)
            if not chunk:
                raise ValueError("incomplete chunk")
            buf+=chunk
            if len(buf)>MAX_BODY*2:
                raise OverflowError
        size_line,_,buf=buf.partition(b"\r\n")
        size=int(size_line.split(b";",1)[0].strip(),16)
        if size<0:
            raise ValueError("negative chunk")
        if size==0:
            return bytes(out)
        if len(out)+size>MAX_BODY:
            raise OverflowError
        while len(buf)<size+2:
            chunk=conn.recv(65536)
            if not chunk:
                raise ValueError("truncated chunk")
            buf+=chunk
        out.extend(buf[:size])
        if buf[size:size+2]!=b"\r\n":
            raise ValueError("malformed chunk terminator")
        buf=buf[size+2:]

def read_body(conn,rest,headers):
    length=None
    chunked=False
    for name,value in headers:
        low=name.lower()
        if low=="content-length":
            parsed=int(value)
            if parsed<0 or (length is not None and length!=parsed):
                raise ValueError("invalid content-length")
            length=parsed
        elif low=="transfer-encoding" and "chunked" in value.lower():
            chunked=True
    if chunked and length is not None:
        raise ValueError("ambiguous framing")
    if chunked:
        return dechunk(conn,rest),True
    if length is None:
        return rest,False
    if length>MAX_BODY:
        raise OverflowError
    while len(rest)<length:
        chunk=conn.recv(65536)
        if not chunk:
            break
        rest+=chunk
    return rest[:length],False

def forward(conn,method,target,headers,rest):
    authority,sep,path=target[7:].partition("/")
    path="/"+path if sep else "/"
    host,port=split_host_port(authority,80)
    routed=route("http",host,port)
    if routed is None:
        return refuse(conn,403,"origin-not-declared",method=method,origin="http://"+authority[:MAX_FIELD],path=path[:MAX_FIELD])
    name,target_host,port,allow_priv=routed
    origin="http://"+name+":"+str(port)
    if not ANY_METHOD and method.upper() not in METHODS:
        return refuse(conn,403,"method-not-allowed",method=method,origin=origin,path=path[:MAX_FIELD])
    if excluded(path):
        return refuse(conn,403,"path-excluded",method=method,origin=origin,path=path[:MAX_FIELD])
    if not admit(("http",name,port)):
        return refuse(conn,429,"rate-limited",method=method,origin=origin,path=path[:MAX_FIELD])
    try:
        body,was_chunked=read_body(conn,rest,headers)
    except (OSError,ValueError):
        return refuse(conn,403,"malformed",method=method,origin=origin,path=path[:MAX_FIELD])
    except OverflowError:
        return refuse(conn,413,"body-too-large",method=method,origin=origin,path=path[:MAX_FIELD])
    try:
        upstream=connect_safe(target_host,port,allow_priv)
    except PermissionError:
        return refuse(conn,403,"dns-private-address",method=method,origin=origin,path=path[:MAX_FIELD])
    except OSError:
        return refuse(conn,502,"target-unreachable",method=method,origin=origin,path=path[:MAX_FIELD])
    status=None
    received=0
    first=True
    try:
        lines=[method+" "+path+" HTTP/1.1"]
        for header,value in headers:
            low=header.lower()
            if low in HOP or low.startswith("proxy-") or (was_chunked and low=="content-length"):
                continue
            lines.append(header+": "+value)
        if was_chunked:
            lines.append("Content-Length: "+str(len(body)))
        lines.append("Connection: close")
        upstream.sendall(("\r\n".join(lines)+"\r\n\r\n").encode("latin-1")+body)
        upstream.settimeout(IDLE)
        while True:
            try:
                chunk=upstream.recv(65536)
            except socket.timeout:
                break
            if not chunk:
                break
            if first:
                match=re.match(br"^HTTP/[0-9.]+ ([0-9]{3})",chunk)
                if match:
                    status=int(match.group(1))
                first=False
            conn.sendall(chunk)
            received+=len(chunk)
    except OSError:
        pass
    finally:
        upstream.close()
        log({"kind":"http","method":method[:32],"origin":origin,"path":path[:MAX_FIELD],"status":status,"requestBytes":len(body),"responseBytes":received})

def tunnel(conn,authority,rest=b""):
    host,port=split_host_port(authority,443)
    routed=route("https",host,port)
    scheme="https"
    # A plain-HTTP origin is tunneled only where every method is already allowed: a tunnel hides its
    # requests, so it must never widen a narrower depth.
    if routed is None and ANY_METHOD:
        routed=route("http",host,port)
        scheme="http"
    if routed is None:
        return refuse(conn,403,"origin-not-declared",origin="https://"+authority[:MAX_FIELD])
    name,target_host,port,allow_priv=routed
    origin=scheme+"://"+name+":"+str(port)
    if not admit((scheme,name,port)):
        return refuse(conn,429,"rate-limited",origin=origin)
    try:
        upstream=connect_safe(target_host,port,allow_priv)
    except PermissionError:
        return refuse(conn,403,"dns-private-address",origin=origin)
    except OSError:
        return refuse(conn,502,"target-unreachable",origin=origin)
    sent=[0]
    received=[0]
    def pump(source,destination,count):
        try:
            while True:
                chunk=source.recv(65536)
                if not chunk:
                    break
                count[0]+=len(chunk)
                destination.sendall(chunk)
        except OSError:
            pass
        finally:
            for s in (source,destination):
                try:
                    s.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
    def close_both():
        for s in (conn,upstream):
            try:
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
    try:
        conn.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")
    except OSError:
        upstream.close()
        return
    if rest:
        # Bytes the client sent behind its CONNECT line belong inside the tunnel.
        try:
            upstream.sendall(rest)
            sent[0]+=len(rest)
        except OSError:
            close_both()
            upstream.close()
            return
    conn.settimeout(TUNNEL_IDLE)
    upstream.settimeout(TUNNEL_IDLE)
    timer=threading.Timer(TUNNEL_MAX,close_both)
    timer.daemon=True
    timer.start()
    relay=threading.Thread(target=pump,args=(conn,upstream,sent),daemon=True)
    relay.start()
    pump(upstream,conn,received)
    close_both()
    relay.join(2)
    timer.cancel()
    upstream.close()
    log({"kind":"connect","origin":origin,"requestBytes":sent[0],"responseBytes":received[0]})

def serve(conn):
    try:
        conn.settimeout(IDLE)
        line,headers,rest=read_head(conn)
        if not line.strip():
            return
        parts=line.split()
        if len(parts)==3 and parts[0]=="CONNECT":
            tunnel(conn,parts[1],rest)
        elif len(parts)==3 and parts[2].startswith("HTTP/") and parts[1].startswith("http://") and re.match(r"^[!#$%&'*+.^_\x60|~0-9A-Za-z-]{1,32}$",parts[0]):
            forward(conn,parts[0],parts[1],headers,rest)
        else:
            refuse(conn,403,"malformed")
    except OSError:
        pass
    except Exception:
        traceback.print_exc()
        try:
            refuse(conn,500,"malformed")
        except OSError:
            pass
    finally:
        conn.close()

def main():
    server=socket.socket(socket.AF_INET)
    server.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
    server.bind(("0.0.0.0",PORT))
    server.listen(128)
    def stop():
        try:
            sys.stdin.buffer.read()
        finally:
            os._exit(0)
    threading.Thread(target=stop,daemon=True).start()
    log({"kind":"ready"})
    server.settimeout(0.5)
    while time.monotonic()<DEADLINE:
        try:
            conn,_=server.accept()
        except socket.timeout:
            continue
        except OSError:
            break
        if threading.active_count()>64:
            refuse(conn,503,"busy")
            conn.close()
            continue
        threading.Thread(target=serve,args=(conn,),daemon=True).start()
    os._exit(0)

main()`;
