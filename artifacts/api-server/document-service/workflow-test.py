"""Run only through test.sh in its temporary PostgreSQL cluster."""
import os
import http.client
import json
import ssl
import subprocess
import uuid
from pathlib import Path

assert Path("pg/PG_VERSION").exists() and Path("ca.pem").exists()

def sql(statement):
    return subprocess.check_output(["psql", "-XAtq", "-v", "ON_ERROR_STOP=1"],
                                   input=statement, text=True).strip()

def fingerprint(i):
    return subprocess.check_output(["openssl", "x509", "-in", f"{i}.pem", "-noout",
                                    "-fingerprint", "-sha256"], text=True).strip().split("=")[1]

roles = {1:"initiator", 2:"initiator", 3:"hod", 4:"ceo", 5:"ceo", 6:"hod"}
registry = {}
for actor, role in roles.items():
    scope = {"role":role}
    if actor==2: scope["manageStamps"]=True
    if role == "hod":
        scope.update({"useAdminAssignments":True} if actor == 3 else {"departmentId":2})
    registry[fingerprint(actor)] = {"actorId":actor, "scope":scope}
Path("enrollments.json").write_text(json.dumps(registry))

sql("""
INSERT INTO fte_ics_permissions(user_id,access_mode,initiator,hod,ceo,department_id)
VALUES(2,'edit',true,false,false,NULL),(3,'view',false,true,false,1),
(4,'edit',false,false,true,NULL),(6,'edit',false,true,false,2);
""")
assert sql("SELECT has_schema_privilege('web_admin','fte_private','USAGE')") == "f"
import hashlib
keys={}
def call(i,path,payload,status=200,pdf=None):
    ctx=ssl.create_default_context(cafile="ca.pem")
    ctx.load_cert_chain(f"{i}.pem",f"{i}.key")
    conn=http.client.HTTPSConnection("127.0.0.1",29444,context=ctx,timeout=15)
    headers={"Origin":"https://127.0.0.1:29444","Authorization":"Bearer "+keys.get(i,""),"Content-Type":"application/json"}
    if pdf:
        headers.update({"X-FTE-Command":json.dumps(payload),"Content-Type":"application/pdf"})
    conn.request("POST","/workspace/"+path,pdf or json.dumps(payload),headers)
    res=conn.getresponse()
    data=res.read()
    assert res.status==status,(i,path,payload.get("action"),status,res.status,data[:120])
    assert "no-store" in res.headers["Cache-Control"]
    conn.close()
    return data if data.startswith(b"%PDF") else json.loads(data)
def launch(i):
    code=uuid.uuid4().hex
    digest=lambda s:hashlib.sha256(s.encode()).hexdigest()
    sql(f"INSERT INTO fte_ics_launch(digest,actor,session_digest) VALUES ('{digest(code)}',{i},'{digest('session'+str(i))}')")
    return code
def login(i,status=200):
    code=launch(i)
    result=call(i,"start",dict(code=code),status)
    if status==200:
        keys[i]=result["key"]
        call(i,"start",dict(code=code),403)
for i in roles:login(i,403 if i in (1,5) else 200)
company="Lenog Sdn Bhd"
month="2026-11"
def act(i,a,status=200,pdf=None,**args):
    if a=="confirm" and args.get("verified"):
        args.setdefault("sourceMonth",month)
        args.setdefault("sourceDepartment",next(r["department"] for r in cycles(i)[0]["items"] if r["id"]==args["id"]))
    return call(i,"upload" if pdf else "action",dict(company=company,month=month,action=a,**args),status,pdf)
def cycles(i):return act(i,"dashboard")["cycles"]
def row(i,dep):
    c=cycles(i)[0]
    return next(r for r in c["items"] if r["current"] and r["departmentId"]==dep)
def ref(i,dep):
    r=row(i,dep)
    return dict(cycle=cycles(i)[0]["id"],**{k:r[k] for k in ("id","version","revision")})
def file(i,dep,kind="summary",op="preview"):
    t=act(i,op,kind=kind,**ref(i,dep))
    data=call(i,"file",t)
    call(i,"file",t,403)
    return data
import base64
def seed():
    image=base64.b64encode(Path(__file__).with_name("stamp-A.png" if company=="Lenog Sdn Bhd" else "stamp-B.png").read_bytes()).decode()
    act(3,"stamp",403,image=image)
    act(2,"stamp",image=image)
seed()
sample=Path("sample.pdf").read_bytes()
def prepare(dep, reviewer=None, roster=None):
    args=dict(department=dep,reviewer=reviewer or (3 if dep==1 else 6),approver=4,roster=roster or [1,2])
    act(2,"create",**args)
    act(2,"create",422,**args)
    act(2,"submit",403,**ref(2,dep))
    act(2,"upload",422,b"bad",**ref(2,dep))
    act(2,"upload",pdf=sample,**ref(2,dep))
    assert row(2,dep)["suggestion"]==123456
    assert file(2,dep,"source")==sample
    act(2,"save",amount="1234.58",**ref(2,dep))
    act(2,"confirm",422,amount="1234.58",**ref(2,dep))
    act(2,"confirm",422,verified=True,amount="1234.58",**ref(2,dep))
    act(2,"confirm",422,verified=True,sourceMonth="2020-01",reason="Incorrect month",amount="1234.58",**ref(2,dep))
    assert row(2,dep)["extractedMonth"]=="2026-11" and row(2,dep)["extractedDepartment"]=="Finance"
    act(2,"confirm",verified=True,reason="Checked source manually",amount="1234.58",**ref(2,dep))
    act(2,"prepare",**ref(2,dep))
    assert file(2,dep).startswith(b"%PDF")
    act(2,"submit",**ref(2,dep))
    act(2,"save",403,**ref(2,dep))
sql("UPDATE fte_ics_permissions SET access_mode='edit' WHERE user_id=3")
prepare(1)
assert not cycles(4) and not cycles(6)
print("PASS draft, duplicate, validation, encrypted source, capture, confirmation, frozen submission")
act(6,"preview",403,kind="summary",**ref(2,1))
act(6,"forward",403,**ref(2,1))
sql("UPDATE fte_ics_permissions SET access_mode='view' WHERE user_id=3")
act(3,"preview",403,kind="source",**ref(3,1))
act(3,"forward",403,**ref(3,1))
sql("UPDATE fte_ics_permissions SET access_mode='edit' WHERE user_id=3")
act(3,"return",403,reason=" ",**ref(3,1))
act(3,"return",reason="Check total",**ref(3,1))
prepare(2)
file(6,2)
act(6,"forward",**ref(6,2))
assert not cycles(4)
act(2,"correct",**ref(2,1))
assert row(2,1)["version"]==2 and file(2,1,"source")==sample
assert row(2,2)["status"]=="reviewed"
act(2,"confirm",verified=True,reason="Checked source manually",amount="1234.56",**ref(2,1))
act(2,"prepare",**ref(2,1))
act(2,"submit",**ref(2,1))
assert cycles(3)[0]["items"][1]["comment"]=="Check total"
file(3,1)
act(3,"forward",**ref(3,1))
assert len(cycles(4)[0]["items"])==2 and cycles(4)[0]["status"]=="pending"
assert len(cycles(6)[0]["items"])==1
print("PASS HOD scope, view-only, return, immutable history, correction, exact roster, single batch")
old=cycles(4)[0]["id"]
act(3,"package",403,kind="summary",cycle=old)
assert call(4,"file",act(4,"package",kind="summary",cycle=old)).startswith(b"%PDF")
act(4,"preview",403,kind="source",**ref(4,1))
act(2,"approve",403,cycle=old)
act(4,"approve",403,cycle=old)
act(4,"reject",403,cycle=old,reason=" ")
act(4,"reject",cycle=old,reason="Recheck inputs")
assert cycles(2)[0]["reason"]=="Recheck inputs" and not act(2,"dashboard")["costing"]
act(2,"restart",cycle=old)
assert cycles(2)[0]["previous"]==old
sql("INSERT INTO fte_ics_hod_departments VALUES (3,2); UPDATE fte_ics_permissions SET revision=revision+1 WHERE user_id=3")
login(3)
for dep in [1,2]:
    prepare(dep,3)
assert {r["departmentId"] for r in cycles(3)[0]["items"]} == {1,2}
act(3,"preview",403,kind="source",**ref(3,2))
act(6,"preview",403,kind="summary",**ref(2,2))
sql("DELETE FROM fte_ics_hod_departments WHERE user_id=3 AND department_id=2; UPDATE fte_ics_permissions SET revision=revision+1 WHERE user_id=3")
act(3,"dashboard",403)
login(3)
assert {r["departmentId"] for r in cycles(3)[0]["items"]} == {1}
file(3,1)
act(3,"preview",403,kind="summary",**ref(2,2))
act(3,"forward",403,**ref(2,2))
act(3,"return",403,reason="Denied",**ref(2,2))
sql("INSERT INTO fte_ics_hod_departments VALUES (3,2); UPDATE fte_ics_permissions SET revision=revision+1 WHERE user_id=3")
login(3)
for dep in [1,2]:
    file(3,dep)
    act(3,"forward",**ref(3,dep))
print("PASS multi-department inbox, individual removal, named reviewer, PDF and action revocation")
batch=cycles(4)[0]["id"]
assert batch!=old
for dep in [1,2]:
    act(4,"sign",422,**ref(4,dep))
    file(4,dep)
    act(4,"sign",**ref(4,dep))
    if dep==1:act(4,"approve",403,cycle=batch)
tamper="UPDATE fte_private.renditions SET ciphertext=set_byte(ciphertext,0,get_byte(ciphertext,0)#1) WHERE stage='signed'"
sql(tamper)
act(4,"approve",503,cycle=batch)
assert not act(2,"dashboard")["costing"]
sql(tamper)
act(4,"approve",cycle=batch)
act(4,"approve",403,cycle=batch)
assert len(act(2,"dashboard")["costing"])==2
for dep,hod in [(1,3),(2,3)]:
    pdf=file(4,dep,op="download")
    assert file(hod,dep)==pdf
    text=subprocess.check_output(["pdftotext","-","-"],input=pdf).decode()
    assert all(f"Test Signer {i}" in text for i in (2,hod,4)) and "1,234.58" in text
    assert act(hod,"audit",kind="summary",**ref(hod,dep))["events"]
print("PASS closed and linked cycles, per-PDF signatories, approval, archive and costing exactly once")
act(6,"download",403,kind="summary",**ref(2,1))
first_batch=batch
company="Lenog Plant Services"
assert not cycles(2) and not cycles(4)
seed()
prepare(1,3,[1])
assert row(2,1)["pax"]==15
act(2,"stamp",remove=True)
assert not act(2,"dashboard")["stamped"]
file(3,1)
act(3,"forward",**ref(3,1))
second=cycles(4)[0]["id"]
act(4,"package",403,kind="summary",cycle=first_batch)
assert len(act(4,"dashboard")["notices"])==1
file(4,1)
act(4,"sign",**ref(4,1))
act(4,"approve",cycle=second)
assert len(act(2,"dashboard")["costing"])==1
bundle=call(4,"file",act(4,"package",kind="summary",cycle=second))
text=subprocess.check_output(["pdftotext","-","-"],input=bundle).decode()
assert "Lenog Plant Services" in text and "15 pax" in text and "LENOG SDN BHD" not in text and "Fully approved" in text
assert b"/Subtype /Image" in bundle
assert sql("SELECT count(*) FROM fte_private.packages WHERE substring(ciphertext,1,4)='%PDF'::bytea")=="0"
assert sql("SELECT count(*) FROM fte_private.audit WHERE event='stamp.remove'")=="1"
company="Lenog Sdn Bhd"
assert len(act(2,"dashboard")["costing"])==2
print("PASS same-month company isolation, pinned stamps after removal, encrypted package, CEO routing and manpower")
month="2026-12"
sql("INSERT INTO hrms_departments(id,name) VALUES (3,'Engineering'),(4,'Operations'); INSERT INTO fte_ics_hod_departments VALUES (3,3),(6,4); UPDATE fte_ics_permissions SET revision=revision+1 WHERE user_id IN (3,6)")
login(3)
login(6)
for dep in [1,2,3]:
    prepare(dep,3,[1,2,3])
if os.getenv("FTE_BROWSER_TEST"):
    subprocess.run(["node",Path(__file__).with_name("inbox-test.mjs")],input=launch(3),text=True,check=True)
inbox=act(3,"dashboard")["inbox"]
assert {r["department"] for r in inbox}=={"Finance","Sales","Engineering"}
assert all(r["submittedAt"] and r["initiator"]=="Test Signer 2" and r["cents"]==123458 for r in inbox)
assert not act(6,"dashboard")["inbox"]
for dep in [1,2,3]:
    assert file(3,dep).startswith(b"%PDF")
act(3,"forward",**ref(3,1))
act(3,"return",reason="Check wages",**ref(3,2))
assert [row(2,d)["status"] for d in [1,2,3]]==["reviewed","returned","submitted"]
assert not cycles(4)
month="2027-01"
assert not cycles(3) and [r["department"] for r in act(3,"dashboard")["inbox"]]==["Engineering"]
act(2,"create",department=3,approver=4,roster=[3])
assert row(2,3)["reviewerId"]==3
# Image-only dummy report, with no searchable text layer.
import sys
sys.path.insert(0,str(Path.home()/".local/share/fte-ocr"))
from PIL import Image,ImageDraw,ImageFont
from io import BytesIO
scan=Image.new("RGB",(1500,2100),"white")
ImageDraw.Draw(scan).multiline_text((100,100),"Department: Engineering\nPayroll Month: 2027-01\nTotal Employees: 15\nTotal Nett Wages (RM): 1,234.56",font=ImageFont.load_default(size=46),fill="black",spacing=20)
buf=BytesIO()
scan.save(buf,format="PDF")
act(2,"upload",pdf=buf.getvalue(),**ref(2,3))
scanned=row(2,3)
assert scanned["pax"]==15 and scanned["cents"]==123456 and scanned["extractedMonth"]==month and scanned["extractedDepartment"]=="Engineering",scanned
assert file(2,3,"source")==buf.getvalue()
print("PASS scan OCR, manpower, department, month, total and original bytes")
month="2026-12"
act(2,"correct",**ref(2,2))
assert file(2,2,"source")==sample
act(2,"confirm",verified=True,reason="Checked source manually",amount="1234.56",**ref(2,2))
act(2,"prepare",**ref(2,2))
act(2,"submit",**ref(2,2))
for dep in [2,3]:
    file(3,dep)
    act(3,"forward",**ref(3,dep))
assert not act(3,"dashboard")["inbox"]
assert len(cycles(4))==1 and len(cycles(4)[0]["items"])==3
print("PASS three departments, cross-month inbox, isolated return, automatic routing and consolidated batch")
company="Lenog Sdn Bhd"
month="2026-11"
import time
for _ in range(100):
    if sql("SELECT count(*) FROM fte_private.mail_queue WHERE due IS NOT NULL")=="0":break
    time.sleep(0.2)
sent=set(sql("SELECT DISTINCT event FROM fte_private.notices JOIN fte_private.mail_queue ON notice=id WHERE sent_at IS NOT NULL").splitlines())
assert {"All HOD reviews complete","HOD reviewed","Corrected submission pending HOD review","Pending HOD review","Returned for correction","Pending CEO approval","Batch approved","Batch rejected / closed"} <= sent, sent
assert sql("SELECT count(*) FROM fte_private.verifications")!="0"
print("PASS verification records and notification messages for all workflow stages in local mail sink")
ticket=act(3,"preview",kind="summary",**ref(3,1))
call(6,"file",ticket,403)
sql("UPDATE fte_ics_permissions SET revision=revision+1,access_mode='none',hod=false,department_id=null WHERE user_id=3")
call(3,"file",ticket,403)
act(3,"dashboard",403)
sql("DELETE FROM sessions WHERE user_id=4")
act(4,"dashboard",403)
fid=sql("SELECT file_id FROM fte_private.objects LIMIT 1")
ctx=ssl.create_default_context(cafile="ca.pem")
ctx.load_cert_chain("1.pem","1.key")
conn=http.client.HTTPSConnection("127.0.0.1",29444,context=ctx,timeout=8)
conn.request("GET","/workspace/file/"+fid)
response=conn.getresponse()
assert response.status==403 and b"%PDF" not in response.read()
assert sql("SELECT count(*) FROM fte_private.objects WHERE substring(ciphertext,1,4)='%PDF'::bytea")=="0"
assert sql("SELECT has_table_privilege('web_admin','fte_private.objects','SELECT')")=="f"
assert sql("SELECT has_table_privilege('fte_workflow','fte_private.renditions','UPDATE')")=="f"
assert sql("SELECT count(*) FROM fte_private.audit WHERE event='denied' AND actor_id=1")!="0"
print("PASS direct URL denial, tamper rollback, revocation, logout, ticket theft, ciphertext and database ACLs")
# A web admin who also receives a grant cannot impersonate a recipient.
sql("INSERT INTO fte_ics_permissions(user_id,access_mode,initiator) VALUES(1,'edit',true)")
login(1)
assert not cycles(1)
act(1,"preview",403,kind="source",**ref(2,1))
act(1,"download",403,kind="summary",**ref(2,1))
print("PASS explicit admin grant still cannot access another initiator's payroll")
sql("DELETE FROM fte_ics_permissions WHERE user_id=1")
conn.request("GET","/workspace")
assert conn.getresponse().status==403
conn.close()
