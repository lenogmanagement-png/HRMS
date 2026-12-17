"""Exercise the running synthetic service before the browser adapter can bind."""
import hashlib
import http.client
import json
from pathlib import Path
import secrets
import sys

def verify(sql, contexts, fixture):
    keys = {}
    month = "2000-02"
    company="Lenog Sdn Bhd"
    stage = 80
    def check(condition):
        if not condition:
            raise RuntimeError("Verification failed")
    def call(actor,route,data,expected=200,pdf=None):
        conn=http.client.HTTPSConnection("127.0.0.1",29445,context=contexts[actor],timeout=12)
        headers={"Origin":"https://127.0.0.1:29445","Authorization":"Bearer "+keys.get(actor,""),"Content-Type":"application/json"}
        if pdf:
            headers.update({"X-FTE-Command":json.dumps(data),"Content-Type":"application/pdf"})
        conn.request("POST","/workspace/"+route,pdf or json.dumps(data),headers)
        response=conn.getresponse()
        body=response.read()
        conn.close()
        check(response.status==expected and "no-store" in response.headers["Cache-Control"])
        if expected!=200:
            check(b"%PDF" not in body)
            return
        return body if body.startswith(b"%PDF") else json.loads(body)
    def login(actor,status=200):
        code=secrets.token_hex(32)
        digest=lambda s:hashlib.sha256(s.encode()).hexdigest()
        sql(f"""UPDATE sessions SET last_active_at=now(),expires_at=now()+interval '1 hour' WHERE user_id={actor};
          INSERT INTO fte_ics_launch(digest,actor,session_digest) VALUES ('{digest(code)}',{actor},'{digest("session"+actor)}')""")
        result=call(actor,"start",{"code":code},status)
        if result: keys[actor]=result["key"]
    def act(actor,action,status=200,pdf=None,**data):
        return call(actor,"upload" if pdf else "action",dict(company=company,month=month,action=action,**data),status,pdf)
    def record():
        cycle=act("7","dashboard")["cycles"][0]
        item=next(r for r in cycle["items"] if r["current"])
        return item,dict(cycle=cycle["id"],id=item["id"],version=item["version"],revision=item["revision"])
    def ticket(actor):
        return act(actor,"preview",kind="summary" if actor=="8" else "source",**ref)
    try:
        # Only reserved test accounts 7 and 8 are changed here.
        sql("UPDATE fte_ics_permissions SET hod=true,department_id=1,access_mode='edit',revision=revision+1 WHERE user_id=8")
        import base64
        login("2")
        for company,label in [("Lenog Plant Services","B"),("Lenog Sdn Bhd","A")]:
            if sql(f"SELECT count(*) FROM fte_private.stamp_versions WHERE company='{company}'")=="0":
                act("2","stamp",image=base64.b64encode(Path(__file__).with_name("stamp-"+label+".png").read_bytes()).decode())
        login("7")
        login("8")
        before=int(sql("SELECT coalesce(max(id),0) FROM fte_private.audit"))
        if not act("7","dashboard")["cycles"]:
            act("7","create",department=1,roster=[1],reviewer=8,approver=4)
        item,ref=record()
        original=fixture(month,"Finance")
        if not item["uploaded"]:
            act("7","upload",pdf=original,**ref)
            item,ref=record()
        check(call("7","file",ticket("7"))==original)
        if item["status"]=="draft":
            act("7","confirm",amount="1234.56",sourceMonth=month,sourceDepartment="Finance",verified=True,**ref)
            act("7","prepare",**record()[1])
            act("7","submit",**record()[1])
        item,ref=record()
        check(item["status"]=="submitted")
        stage=81
        check(sql("""SELECT NOT has_schema_privilege('web_admin','fte_private','USAGE')
          AND NOT has_table_privilege('fte_workflow','fte_private.objects','UPDATE')
          AND NOT has_table_privilege('fte_workflow','fte_private.audit','DELETE')
          AND bool_and(position('%PDF'::bytea in substring(ciphertext,1,5))=0
          AND wrapped LIKE 'vault:v%:%' AND length(tag)=16 AND length(nonce)=12)
          FROM (SELECT ciphertext,wrapped,tag,nonce FROM fte_private.objects
            UNION ALL SELECT ciphertext,wrapped,tag,nonce FROM fte_private.renditions) files""")=="t")
        stage=82
        login("1",403)
        login("6")
        act("6","preview",403,kind="summary",**ref)
        act("6","forward",403,**ref)
        foreign_ticket=ticket("8")
        call("6","file",foreign_ticket,403)
        check(call("8","file",foreign_ticket).startswith(b"%PDF"))
        call("8","file",foreign_ticket,403)
        stage=83
        expired=ticket("8")
        sql("UPDATE sessions SET expires_at=now()-interval '1 minute' WHERE user_id=8")
        call("8","file",expired,403)
        login("8")
        stage=84
        revoked=ticket("8")
        sql("UPDATE fte_ics_permissions SET access_mode='none',hod=false,department_id=NULL,revision=revision+1 WHERE user_id=8")
        call("8","file",revoked,403)
        stage=85
        missing=ticket("7")
        Path("token").rename("token-check")
        try:
            call("7","file",missing,503)
        finally:
            Path("token-check").rename("token")
        check(call("7","file",ticket("7"))==original)
        stage=86
        check(sql(f"""SELECT count(*) FILTER (WHERE event='preview' AND actor_id=7)>0
          AND count(*) FILTER (WHERE event='denied' AND actor_id=1)>0
          AND count(*) FILTER (WHERE event='denied' AND actor_id=8)>=2
          AND count(*) FILTER (WHERE event='denied' AND actor_id=6)>=2
          AND count(*) FILTER (WHERE event='error' AND actor_id=7)>0
          FROM fte_private.audit WHERE id>{before}""")=="t")
        print("FTE verification passed: private storage, encryption, recipient isolation, admin denial, replay, expiry, revocation, unavailable key, audit",flush=True)
    except Exception as error:
        print("FTE verification failed at stage", stage, type(error).__name__, file=sys.stderr)
        sys.exit(stage)
