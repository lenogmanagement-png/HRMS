"""Run only through test.sh in its temporary PostgreSQL cluster."""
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
    if role == "hod":
        scope["departmentId"] = 1 if actor == 3 else 2
    registry[fingerprint(actor)] = {"actorId":actor, "scope":scope}
Path("enrollments.json").write_text(json.dumps(registry))

sql("""
INSERT INTO fte_ics_permissions(user_id,access_mode,initiator,hod,ceo,department_id)
VALUES(2,'edit',true,false,false,NULL),(3,'view',false,true,false,1),
(4,'edit',false,false,true,NULL),(6,'edit',false,true,false,2);
""")
assert sql("SELECT has_schema_privilege('web_admin','fte_private','USAGE')") == "f"
assert sql("SELECT has_table_privilege('fte_processor','fte_private.objects','UPDATE')") == "f"
sid, bid = str(uuid.uuid4()), str(uuid.uuid4())
state = dict(id=sid, version=1, month="2026-12", departmentId=1, initiatorId=2,
             reviewerId=3, sourceFileId=str(uuid.uuid4()), pdfId=str(uuid.uuid4()),
             status="draft", validated=False, prepared=None, reviewed=None, signed=None)
def publish(batch="NULL"):
    sql(f"""INSERT INTO fte_private.summaries VALUES ('{sid}',1,'{json.dumps(state)}',{batch})
          ON CONFLICT (id,version) DO UPDATE SET state=excluded.state,batch_id=excluded.batch_id""")
publish()

def request(actor, path, status, body=b"", headers=None, method="POST"):
    ctx = ssl.create_default_context(cafile="ca.pem")
    if actor:
        ctx.load_cert_chain(f"{actor}.pem", f"{actor}.key")
    conn = http.client.HTTPSConnection("127.0.0.1", 29443, context=ctx, timeout=8)
    conn.request(method, path, body, headers or {})
    response = conn.getresponse()
    data = response.read()
    assert response.status == status, (actor,path,status,response.status)
    assert "no-store" in response.getheader("Cache-Control","")
    if status >= 400:
        assert data == b""
    conn.close()
    return data

def ticket(actor, action="preview", kind="summary", status=200):
    body = json.dumps(dict(summaryId=sid,version=1,action=action,kind=kind))
    data = request(actor,"/v1/tickets",status,body,{"Content-Type":"application/json"})
    if status == 200:
        return json.loads(data)["token"]

def transfer(actor, token, status=200, body=b""):
    return request(actor,"/v1/transfer",status,body,{"Authorization":"Bearer "+token,"Content-Type":"application/pdf"})

try:
    request(None,"/v1/tickets",403)
    raise AssertionError("Client certificate required")
except (ssl.SSLError, ConnectionError, http.client.RemoteDisconnected):
    pass
for actor in [1,3,4,5,6,"unknown"]:
    ticket(actor,status=403)
request(2,"/v1/transfer",403,method="GET")
request(2,"/v1/tickets",403,headers={"Origin":"https://example.org"})
pdf = b"%PDF-1.7\n%SYNTHETIC-PAYROLL-CONTROL\n%%EOF"
for kind in ["source","summary"]:
    transfer(2,ticket(2,"upload",kind),201,pdf)
assert sql("SELECT count(distinct ciphertext),count(distinct wrapped) FROM fte_private.objects") == "2|2"
assert sql("SELECT count(*) FROM fte_private.objects WHERE position('SYNTHETIC'::bytea in ciphertext)>0") == "0"
# Elevated roles alone lack grants. Even adding all HRMS-side roles
# cannot replace assignment to the resource or independent enrollment.
sql("""INSERT INTO fte_ics_permissions(user_id,access_mode,initiator,hod,ceo,department_id)
        VALUES(1,'edit',true,true,true,1),(5,'edit',true,true,true,1)""")
for actor in [1,5]:
    ticket(actor,status=403)
token=ticket(2)
transfer(1,token,403)
assert transfer(2,token)==pdf
transfer(2,token,403)
token=ticket(2)
sql("UPDATE fte_ics_permissions SET access_mode='view',revision=2 WHERE user_id=2")
transfer(2,token,403)
ticket(2,"upload",status=403)
ticket(2,"download",status=403)
print("PASS certificate, admin denial, encryption, ticket binding, replay and revocation")
def mark(i):
    return {"userId":i,"version":1,"at":"2026-12-01T00:00:00Z"}
state.update(status="submitted",validated=True,prepared=mark(2))
publish()
assert transfer(3,ticket(3))==pdf
assert transfer(3,ticket(3,kind="source"))==pdf
ticket(6,status=403)
ticket(4,status=403)
ticket(3,"download",status=403)
state.update(status="reviewed",reviewed=mark(3))
sql(f"INSERT INTO fte_private.batches VALUES ('{bid}','2026-12','pending',4,ARRAY[1,2])")
publish(f"'{bid}'")
ticket(4,status=403)
sql("UPDATE fte_private.batches SET departments=ARRAY[1]")
assert transfer(4,ticket(4))==pdf
ticket(4,kind="source",status=403)
ticket(5,status=403)
ticket(1,status=403)
ticket(4,"download",status=403)
state.update(status="approved",signed=mark(4),archivedAt="2026-12-02T00:00:00Z")
publish(f"'{bid}'")
sql("UPDATE fte_private.batches SET status='approved'")
assert transfer(4,ticket(4,"download"))==pdf
print("PASS HOD isolation, roster completeness, CEO batch, approved download")
import time
expired=ticket(4)
time.sleep(31)
transfer(4,expired,403)
print("PASS expired ticket")
Path("token").rename("offline")
transfer(4,ticket(4),503)
Path("offline").rename("token")
sql("UPDATE fte_private.objects SET ciphertext=set_byte(ciphertext,0,get_byte(ciphertext,0)#1)")
transfer(4,ticket(4),503)
assert sql(f"SELECT count(*) FROM fte_private.inspect_metadata('{sid}',1)") == "2"
assert sql("SELECT has_function_privilege('web_admin','fte_private.inspect_metadata(uuid,integer)','EXECUTE')") == "f"
events=sql("SELECT DISTINCT event FROM fte_private.audit").splitlines()
assert {"preview","download","upload","denied","reviewed","signed","approved","error","metadata.inspect"} <= set(events)
assert "SYNTHETIC" not in sql("SELECT * FROM fte_private.audit")
print("PASS unavailable keys, ciphertext tampering and audit")
