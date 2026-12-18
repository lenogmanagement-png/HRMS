"""Local synthetic users only. Runs against the dedicated development database."""
import hashlib
import http.client
import http.server
import json
from pathlib import Path
import secrets
import ssl
import subprocess
import os
import sys
import time
import threading

base = Path(__file__).resolve().parent.parent
cluster = base.parent.parent/".local"/"fte-synthetic"
if Path("cluster-id").exists():
    import re
    identity = Path("cluster-id").read_text().strip()
    if not re.fullmatch("[0-9a-f]{24}", identity):
        sys.exit(75)
    cluster = cluster / identity
if os.environ["PGHOST"]!=str(cluster) or not Path("ca.pem").exists():
    sys.exit(80)

def sql(statement):
    return subprocess.check_output(["psql","-XAtq","-v","ON_ERROR_STOP=1"],input=statement,text=True).strip()

if sql("SHOW data_directory") != str(cluster/"pg"):
    sys.exit(80)
roles = {"2":"initiator","3":"hod","4":"ceo","6":"hod","9":"hod","10":"ceo"}
registry = {}
contexts = {}
for actor,role in {**roles,"1":"initiator","7":"initiator","8":"hod"}.items():
    fp = subprocess.check_output(["openssl","x509","-in",actor+".pem","-noout","-fingerprint","-sha256"],text=True).strip().split("=")[1]
    scope={"role":role}
    if actor=="2": scope["manageStamps"]=True
    if role=="hod": scope["useAdminAssignments"]=True
    registry[fp]={"actorId":int(actor),"scope":scope}
    ctx=ssl.create_default_context(cafile="ca.pem")
    ctx.load_cert_chain(actor+".pem",actor+".key")
    contexts[actor]=ctx
Path("enrollments.json").write_text(json.dumps(registry))

# Only this process creates input PDFs. No uploaded bytes are forwarded.
def fixture(month,dept):
    if dept not in ["Finance","Sales","Operations","Engineering"]: raise ValueError()
    import re
    if not re.fullmatch(r"20\d\d-(0[1-9]|1[0-2])",month): raise ValueError()
    return subprocess.check_output(["node","-e", """
const p=new(require('jspdf').jsPDF)();
p.setCreationDate(new Date('2026-01-01T00:00:00Z'));
p.setFileId("1234567890ABCDEF1234567890ABCDEF");
p.text(["SYNTHETIC INFOTECH TEST REPORT","Department: "+process.argv[2],
"Payroll Month: "+process.argv[1],"Total Employees: 15","Total Nett Wages (RM): 1,234.56"],15,22);
process.stdout.write(Buffer.from(p.output('arraybuffer')));
""",month,dept],cwd=base)

from verify_lab import verify
verify(sql,contexts,fixture)

health_lock = threading.Lock()
checked_at = 0
health_status = "starting"

def readiness():
    global checked_at, health_status
    with health_lock:
        if time.monotonic() - checked_at < 3:
            return health_status
        conn = http.client.HTTPSConnection("127.0.0.1",29445,context=contexts["2"],timeout=6)
        status = "processor_unavailable"
        try:
            conn.request("GET","/workspace/healthz")
            response = conn.getresponse()
            result = json.loads(response.read())
            if response.status == 200 and result.get("status") == "ready":
                status = "ready"
            elif response.status == 403:
                status = "enrollment_denied"
            elif response.status == 503:
                status = "encryption_unavailable" if result.get("status") == "encryption_unavailable" else "storage_unavailable"
        except ssl.SSLError:
            status = "certificate_error"
        except (OSError, ValueError, http.client.HTTPException):
            pass
        finally:
            conn.close()
        if status != health_status:
            print("FTE readiness:", status, file=sys.stderr, flush=True)
        checked_at, health_status = time.monotonic(), status
        return status

class Lab(http.server.BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def reply(self,status,data,mime="application/json"):
        self.send_response(status)
        self.send_header("Content-Type",mime)
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Security-Policy","default-src 'self'; frame-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        path=self.path.split("?")[0]
        if path == "/fte-lab/healthz":
            status = readiness()
            return self.reply(200 if status=="ready" else 503,json.dumps({"status":status}).encode())
        if path not in ("/fte-lab/","/fte-lab/app.js","/fte-lab/style.css","/fte-lab/lab.js"):
            return self.send_error(404)
        name=path.split("/")[-1] or "index.html"
        data=(base/"document-service"/("" if name=="lab.js" else "workspace")/name).read_bytes()
        if name=="index.html":
            data=data.replace(b'"/',b'"/fte-lab/').replace(b'<script defer',b'<script defer src="/fte-lab/lab.js"></script><script defer')
        self.reply(200,data,{"html":"text/html; charset=UTF-8","js":"text/javascript; charset=UTF-8","css":"text/css"}[name.split(".")[-1]])
    def do_POST(self):
        if readiness() != "ready":
            return self.reply(503,b'{"error":"Security checks failed."}')
        try:
            actor=self.headers["X-Test-Actor"]
            route=self.path.removeprefix("/fte-lab/")
            size=int(self.headers["Content-Length"])
            if actor not in roles or route not in ("start","action","file","sample","upload") or not 0<size<=32768 or self.headers.get("Content-Type")!="application/json":
                return self.send_error(400)
            data=json.loads(self.rfile.read(size))
            headers={"Origin":"https://127.0.0.1:29445","Authorization":self.headers.get("Authorization",""),"Content-Type":"application/json"}
            if route=="start":
                code=secrets.token_hex(32)
                h=lambda v:hashlib.sha256(v.encode()).hexdigest()
                sql(f"""UPDATE sessions SET expires_at=now()+interval '1 hour',last_active_at=now() WHERE user_id={actor};
                INSERT INTO fte_ics_launch(digest,actor,session_digest) VALUES ('{h(code)}',{actor},'{h('session'+actor)}')""")
                data={"code":code}
            if data.get("action")=="stamp" and not data.get("remove"):
                import base64
                label="A" if data.get("company")=="Lenog Sdn Bhd" else "B"
                data["image"]=base64.b64encode((base/"document-service"/("stamp-"+label+".png")).read_bytes()).decode()
            elif data.get("action")=="stamp":
                data.pop("image",None)
            if route in ("upload","sample"):
                if actor!="2":return self.send_error(403)
                payload=fixture(data["month"],data.pop("sampleDepartment"))
                if route=="sample":return self.reply(200,payload,"application/pdf")
                headers.update({"Content-Type":"application/pdf","X-FTE-Command":json.dumps(data)})
            else:payload=json.dumps(data).encode()
            conn=http.client.HTTPSConnection("127.0.0.1",29445,context=contexts[actor],timeout=20)
            conn.request("POST","/workspace/"+route,payload,headers)
            res=conn.getresponse()
            self.reply(res.status,res.read(),res.getheader("Content-Type"))
            conn.close()
        except (OSError, subprocess.SubprocessError, http.client.HTTPException) as error:
            print("FTE request unavailable:", type(error).__name__, file=sys.stderr, flush=True)
            self.reply(503,b'{"error":"Payroll test service unavailable. Retry the connection."}')
        except Exception:
            self.reply(400,b'{"error":"Unable to process this synthetic request."}')
def watch_cluster():
    # Restart only the development services on database exit or expiring test TLS.
    while True:
        time.sleep(30)
        for command in (["pg_ctl","-D",str(cluster/"pg"),"status"],
                        ["openssl","x509","-in","ca.pem","-checkend","90","-noout"]):
            if subprocess.run(command,stdout=subprocess.DEVNULL).returncode:
                print("FTE test database or certificate needs renewal",file=sys.stderr,flush=True)
                server.shutdown()
                return

server=http.server.ThreadingHTTPServer(("127.0.0.1",29446),Lab)
threading.Thread(target=watch_cluster,daemon=True).start()
server.serve_forever()
