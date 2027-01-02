import hashlib
import hmac
import re
import time
from datetime import datetime
from typing import Optional

from bson import ObjectId
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel

from app.config import settings
from app.database.db import db
from app.redis.service import clear_pattern

internal_cc_router = APIRouter(prefix="/internal/cc", tags=["Internal CC Sync"])


def verify_internal_api_key(
    request: Request,
    x_api_key: str = Header("", alias="X-API-Key"),
    x_hrms_ts: str = Header("", alias="X-HRMS-Timestamp"),
    x_hrms_sig: str = Header("", alias="X-HRMS-Signature"),
):
    expected = (settings.INTERNAL_API_KEY or "").strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="INTERNAL_API_KEY is not configured in HRMS",
        )

    # Preferred: HMAC-SHA256 signed request (raw secret never travels over the wire; 60s anti-replay window)
    if x_hrms_ts and x_hrms_sig:
        try:
            ts = int(x_hrms_ts)
        except ValueError:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid signature timestamp")
        if abs(int(time.time()) - ts) > 60:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Signed request expired")
        msg = f"{ts}:{request.method.upper()}:{request.url.path}".encode("utf-8")
        expected_sig = hmac.new(expected.encode("utf-8"), msg, hashlib.sha256).hexdigest()
        if hmac.compare_digest(x_hrms_sig.strip().lower(), expected_sig):
            return
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid request signature")

    if x_api_key and hmac.compare_digest(x_api_key.strip(), expected):
        return

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid internal API authentication",
    )


def _clean_link(val: object) -> str:
    s = str(val or "").strip()
    if not s or s.lower() in ("not required", "n/a", "na", "none", "null", "-"):
        return ""
    m = re.search(r"https?://\S+", s, flags=re.I)
    if m:
        return m.group(0)
    if s.startswith("/"):
        return s
    if re.match(r"^(?:www\.|drive\.google\.com|docs\.google\.com|[a-z0-9-]+\.[a-z]{2,}/)", s, flags=re.I):
        return "https://" + s
    return ""


def _project_name(proj: dict | None) -> str:
    if not proj:
        return "Default Brand"
    general = proj.get("general") or {}
    return (
        general.get("project_name")
        or proj.get("project_name")
        or proj.get("name")
        or "Default Brand"
    )


class MarkPublishedBody(BaseModel):
    instagram_link: str = ""
    actual_posting_date: Optional[str] = None
    approval_status: str = "Published"
    note: str = "Published via Posting Automation"


def _active_creative_proj_query() -> dict:
    from datetime import timedelta
    today_ist = (datetime.utcnow() + timedelta(hours=5, minutes=30)).date().isoformat()
    inactive = ["Archived", "Inactive", "Completed", "On Hold", "Cancelled", "Closed"]
    return {
        "is_deleted": {"$ne": True},
        "is_archived": {"$ne": True},
        "general.category": {"$regex": r"^\s*creative\s*$", "$options": "i"},
        "$and": [
            {
                "$or": [
                    {"general.status": {"$exists": True, "$nin": inactive}},
                    {"general.status": {"$exists": False}, "status": {"$nin": inactive}},
                ]
            },
            {
                "$or": [
                    {"hold_from_date": {"$exists": False}},
                    {"hold_from_date": None},
                    {"hold_from_date": ""},
                    {"hold_from_date": {"$gt": today_ist}},
                ]
            },
        ],
    }


@internal_cc_router.get("/projects", dependencies=[Depends(verify_internal_api_key)])
async def list_active_projects():
    database = db.db
    query = _active_creative_proj_query()
    cursor = database["projects"].find(query, {"_id": 1, "general.project_name": 1, "project_name": 1, "name": 1})
    raw = await cursor.to_list(length=500)
    projects = [{"id": str(p["_id"]), "name": _project_name(p)} for p in raw]
    projects.sort(key=lambda x: x["name"].lower())
    return {"total": len(projects), "items": projects}


@internal_cc_router.get("/ready-to-post", dependencies=[Depends(verify_internal_api_key)])
async def get_ready_to_post(
    project_id: Optional[str] = None,
    approval_status: str = "",
    include_published: bool = False,
    date: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    search: Optional[str] = None,
    limit: int = Query(200, ge=1, le=500),
):
    database = db.db
    proj_query: dict = _active_creative_proj_query()
    if project_id:
        if not ObjectId.is_valid(project_id):
            return {"total": 0, "items": []}
        proj_query["_id"] = ObjectId(project_id)

    active_projs = await database["projects"].find(proj_query).to_list(length=500)
    projects_map: dict[str, dict] = {str(p["_id"]): p for p in active_projs}
    if not projects_map:
        return {"total": 0, "items": []}

    hold_nor = []
    for pid, proj in projects_map.items():
        hdate = str(proj.get("hold_from_date") or "").strip()
        if hdate:
            hold_nor.append({"project_id": pid, "schedule_date": {"$gte": hdate}})

    query: dict = {
        "is_deleted": {"$ne": True},
        "project_id": {"$in": list(projects_map.keys())},
    }
    if hold_nor:
        query["$nor"] = hold_nor
    if approval_status.strip():
        if include_published:
            query["approval_status"] = {"$in": [approval_status.strip(), "Published"]}
        else:
            query["approval_status"] = approval_status.strip()
    elif not include_published:
        query["approval_status"] = {"$nin": ["Cancelled", "Published"]}
    else:
        query["approval_status"] = {"$ne": "Cancelled"}

    if date:
        query["schedule_date"] = {"$regex": f"^{re.escape(date.strip()[:10])}"}
    else:
        date_filter: dict = {}
        if from_date:
            date_filter["$gte"] = from_date
        if to_date:
            date_filter["$lte"] = to_date
        if date_filter:
            query["schedule_date"] = date_filter

    if search and search.strip():
        pattern = re.escape(search.strip())
        query["$or"] = [
            {"topic_title": {"$regex": pattern, "$options": "i"}},
            {"caption_text": {"$regex": pattern, "$options": "i"}},
            {"remark": {"$regex": pattern, "$options": "i"}},
        ]

    cursor = database["content_items"].find(query).sort("schedule_date", 1).limit(limit)
    raw_items = await cursor.to_list(length=limit)

    items = []
    for it in raw_items:
        pid = str(it.get("project_id") or "")
        proj = projects_map.get(pid)
        editing = it.get("editing") or {}
        thumb = it.get("thumbnail") or {}
        items.append(
            {
                "id": str(it["_id"]),
                "project_id": pid,
                "project_name": _project_name(proj),
                "schedule_date": str(it.get("schedule_date") or "").split("T")[0],
                "content_type": it.get("content_type") or "Post",
                "topic_title": it.get("topic_title") or "",
                "topic_description": it.get("topic_description") or "",
                "caption_text": it.get("caption_text") or "",
                "media_url": _clean_link(editing.get("link")),
                "thumbnail_url": _clean_link(thumb.get("link")),
                "approval_status": it.get("approval_status") or "",
                "actual_posting_date": str(it.get("actual_posting_date") or "").split("T")[0],
                "instagram_link": it.get("instagram_link") or "",
                "remark": it.get("remark") or "",
            }
        )

    return {"total": len(items), "items": items}


def _strip_html(html_str: object) -> str:
    s = str(html_str or "")
    if not s:
        return ""
    import html as _html
    s = re.sub(r"(?i)<\s*(br|/p|/div|/li|/h[1-6]|/tr)\b[^>]*>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = _html.unescape(s)
    lines = [ln.strip() for ln in s.splitlines()]
    return "\n".join(ln for ln in lines if ln)


@internal_cc_router.get("/docs", dependencies=[Depends(verify_internal_api_key)])
async def get_brand_docs(
    project_id: Optional[str] = None,
    brand: Optional[str] = None,
    brand_name: Optional[str] = None,
    project_name: Optional[str] = None,
    search: Optional[str] = None,
    category: Optional[str] = None,
    include_archived: bool = False,
):
    """Returns all-time brand/project docs (knowledge base) filtered by project_id or brand/project name."""
    database = db.db
    inactive = ["Archived", "Inactive", "Completed", "On Hold", "Cancelled", "Closed"]
    proj_query: dict = {"is_deleted": {"$ne": True}}
    if not include_archived:
        proj_query["is_archived"] = {"$ne": True}
        proj_query["$or"] = [
            {"general.status": {"$exists": True, "$nin": inactive}},
            {"general.status": {"$exists": False}, "status": {"$nin": inactive}},
        ]
    if category and category.strip():
        proj_query["general.category"] = {"$regex": rf"^\s*{re.escape(category.strip())}\s*$", "$options": "i"}
    if project_id:
        if not ObjectId.is_valid(project_id):
            return {"total": 0, "items": []}
        proj_query["_id"] = ObjectId(project_id)

    projs = await database["projects"].find(proj_query).to_list(length=500)
    if not projs:
        return {"total": 0, "items": []}

    # Fetch linked clients so brand_name / company_name matching works cleanly
    client_oids = [ObjectId(str(p["client_id"])) for p in projs if p.get("client_id") and ObjectId.is_valid(str(p["client_id"]))]
    clients_map: dict[str, dict] = {}
    if client_oids:
        async for c in database["clients"].find({"_id": {"$in": client_oids}}):
            clients_map[str(c["_id"])] = c

    term = (brand or brand_name or project_name or search or "").strip().lower()
    norm_term = re.sub(r"[^a-z0-9]", "", term)
    items = []
    for p in projs:
        pname = _project_name(p)
        cid = str(p.get("client_id") or "")
        cl = clients_map.get(cid) or {}
        bname = str(cl.get("brand_name") or cl.get("company_name") or cl.get("name") or pname).strip()
        if term:
            haystack = " ".join([
                pname.lower(),
                bname.lower(),
                str(cl.get("company_name") or "").lower(),
                str(cl.get("name") or "").lower(),
            ])
            norm_haystack = re.sub(r"[^a-z0-9]", "", haystack)
            if term not in haystack and (not norm_term or norm_term not in norm_haystack):
                continue

        raw_docs = p.get("docs") if isinstance(p.get("docs"), list) else []
        formatted_docs = []
        combined_parts = []
        for d in raw_docs:
            if not isinstance(d, dict):
                continue
            title = str(d.get("title") or "Untitled").strip()
            raw_html = str(d.get("content") or "")
            plain_txt = _strip_html(raw_html)
            formatted_docs.append({
                "id": str(d.get("id") or ""),
                "title": title,
                "content": raw_html,
                "content_text": plain_txt,
                "updated_at": str(d.get("updated_at") or ""),
                "updated_by": str(d.get("updated_by") or ""),
            })
            if plain_txt:
                combined_parts.append(f"{title}\n{plain_txt}")

        items.append({
            "project_id": str(p["_id"]),
            "project_name": pname,
            "brand_name": bname,
            "category": str((p.get("general") or {}).get("category") or ""),
            "client_id": cid,
            "docs_count": len(formatted_docs),
            "docs": formatted_docs,
            "combined_text": "\n\n".join(combined_parts),
        })

    items.sort(key=lambda x: x["project_name"].lower())
    return {"total": len(items), "items": items}


@internal_cc_router.post("/{content_id}/mark-published", dependencies=[Depends(verify_internal_api_key)])
async def mark_content_published(content_id: str, body: MarkPublishedBody):
    if not ObjectId.is_valid(content_id):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid content ID")
    database = db.db
    oid = ObjectId(content_id)
    item = await database["content_items"].find_one({"_id": oid, "is_deleted": {"$ne": True}})
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Content item not found")

    now_iso = datetime.utcnow().isoformat()
    posting_date = body.actual_posting_date or now_iso.split("T")[0]
    logs = list(item.get("logs") or [])
    logs.append(
        {
            "userName": "Posting Automation",
            "action": "Published",
            "timestamp": now_iso,
            "details": body.note,
        }
    )

    update_doc: dict = {
        "approval_status": body.approval_status or "Published",
        "actual_posting_date": posting_date,
        "updated_at": now_iso,
        "logs": logs,
    }
    if body.instagram_link:
        update_doc["instagram_link"] = body.instagram_link

    await database["content_items"].update_one({"_id": oid}, {"$set": update_doc})
    pid = str(item.get("project_id") or "")
    if pid:
        await clear_pattern(f"content:{pid}:*")
    await clear_pattern("projects:*")
    return {"success": True, "id": content_id, "approval_status": update_doc["approval_status"]}
