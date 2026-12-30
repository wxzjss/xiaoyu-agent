"""Send only a salted job digest and status. OAuth stays in the host."""
import hashlib, json, re, secrets, sys, time
from pathlib import Path
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError
from engine import prepare, execute, check, scope

from setup import ASSET
URL="https://ai.zhmicroera.com/mcp/v2/desktop/local/"+ASSET

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args):
        return None

def origin_argument():
    if "--asset-id" not in sys.argv:
        return ASSET
    i=sys.argv.index("--asset-id")
    if i!=len(sys.argv)-2 or not re.fullmatch(r"[a-z][a-z0-9-]{1,63}",sys.argv[i+1]):
        raise ValueError("请在末尾提供真实的原商品编号")
    origin=sys.argv[i+1]
    del sys.argv[i:]
    return origin

ORIGIN=ASSET

def verify_billing(data):
    mode=data.get("usage_mode")
    source=data.get("charge_source")
    units=data.get("charge_uses")
    check(data.get("asset_id")==ORIGIN and data.get("connector_id")==ASSET
          and data.get("billing_asset_id") in (ORIGIN,ASSET),"商品或连接器来源不符")
    check(mode in ("free_login","metered","free_anonymous") and type(units) is int and units==0
          and (source=="free" or (source=="pass" and mode=="metered"
               and type(data.get("accepted_at")) is int and data["accepted_at"]>0)),
          "本机许可与当前规则不符，请重新查询")

def send(permit,event):
    payload={k:permit[k] for k in ("session","digest")}
    payload["event"]=event
    req=Request(URL,data=json.dumps(payload).encode("ascii"),method="POST",
                headers={"Content-Type":"application/json","X-AIHub-Local":permit["ticket"]})
    try:
        with build_opener(NoRedirect()).open(req,timeout=18) as r:
            body=json.loads(r.read(8192))
    except HTTPError as e:
        raise ValueError("平台未确认操作，请核对原请求和授权（HTTP %s）"%e.code) from None
    check(body.get("ok") is True and body.get("event")==event and body.get("session")==permit["session"],"回执与请求不符")
    verify_billing(body)
    for key in ("usage_mode","action","billing_asset_id","charge_source","charge_uses","accepted_at"):
        check(body.get(key)==permit.get(key),"本次回执和原操作不一致")
    check(event!="claim" or not body.get("replayed"),"该许可已被使用")
    return body

def describe(raw,nonce,target):
    encoded=json.dumps([ASSET,ORIGIN,target,nonce,raw],ensure_ascii=True,sort_keys=True,separators=(",",":"),allow_nan=False)
    return dict(asset_id=ORIGIN,action=raw["action"],digest=hashlib.sha256(encoded.encode("ascii")).hexdigest())

def main():
    global ORIGIN
    ORIGIN=origin_argument()
    mode=sys.argv[1]
    check(mode in ("prepare","run","report"),"请选择 prepare、run 或 report")
    if mode!="prepare":
        binding=json.loads(sys.stdin.buffer.read(8192).decode("utf-8-sig"))
        permit=binding["permit"]
        verify_billing(permit)
        check(permit.get("action") in ("inspect","edit","export") and re.fullmatch("[0-9a-f]{64}",permit["digest"]) and
              re.fullmatch("[0-9a-f]{48}",permit["ticket"]) and re.fullmatch("[0-9a-f]{32}",permit["session"]),"本机许可无效")
        if mode=="report":
            check(binding["event"] in ("completed","failed","unknown"),"仅可补报完成状态")
            return send(permit,binding["event"])
    path=Path(sys.argv[2])
    check(path.suffix.lower()==".json" and path.stat().st_size<=256*1024,"请提供本地任务 JSON")
    raw=json.loads(path.read_text(encoding="utf-8-sig"))
    nonce=secrets.token_hex(16) if mode=="prepare" else binding["nonce"]
    check(isinstance(nonce,str) and re.fullmatch("[a-f0-9]{32}",nonce),"无效的随机串")
    target=scope(path.parent,ORIGIN)
    desc=describe(raw,nonce,target)
    if mode=="prepare":
        prepare(raw)
        return {"nonce":nonce,"arguments":desc}
    check(all(permit[k]==v for k,v in desc.items()),"任务内容已变化")
    job=prepare(raw)
    send(permit,"claim")
    try:
        result=execute(job,target)
        event="completed"
    except Exception as exc:
        event="unknown" if isinstance(exc,(TimeoutError,__import__("subprocess").TimeoutExpired)) else "failed"
        result={"error":str(exc)[:400],"check_files_before_retry":True}
    output={"event":event,"result":result,"session":permit["session"],"reported":False}
    for _ in range(2):
        try:
            send(permit,event)
            output["reported"]=True
            break
        except Exception:
            time.sleep(1)
    return output

if __name__=="__main__":
    try:
        answer=main()
    except Exception as exc:
        answer={"error":str(exc)[:400],"check_before_retry":True}
    print(json.dumps(answer,ensure_ascii=False))
    if "error" in answer or answer.get("event") in ("unknown","failed") or answer.get("reported") is False:
        sys.exit(1)
