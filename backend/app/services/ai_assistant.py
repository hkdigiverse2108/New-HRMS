import hashlib
import json
import re
import uuid
from datetime import datetime, date, timedelta, timezone
from difflib import SequenceMatcher
from typing import Any, Dict, List, Optional, Tuple
from bson import ObjectId

from app.database.db import get_database
from app.database.default_presets import (
    DEFAULT_EMPLOYEE_PERMISSIONS,
    DEFAULT_HR_PERMISSIONS,
    get_admin_full_permissions,
    normalize_and_expand_permissions,
)
from app.redis.service import get_cache, set_cache, delete_cache
from app.repository.access_control import (
    PresetPermissionRepository,
    UserPermissionRepository,
    has_manual_permissions,
)
from app.repository.employee import EmployeeRepository
from app.repository.task import TaskRepository
from app.services.social.llm import LlmClient, extract_json_from_response
from app.services.task import TaskService
from app.schemas.ai_assistant import (
    AiActionLink,
    AiChatResponse,
    AiExportPayload,
    AiResultItem,
)

IST = timezone(timedelta(hours=5, minutes=30))


def _today_ist() -> date:
    return datetime.now(IST).date()


def _parse_date_str(val: Optional[str]) -> Optional[date]:
    if not val or not isinstance(val, str):
        return None
    s = val.strip()
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def _detect_export_format(msg: str) -> Optional[str]:
    low = msg.lower()
    wants_export = any(
        k in low
        for k in [
            "excel",
            "xlsx",
            "csv",
            "sheet",
            "pdf",
            "doc",
            "word",
            "docx",
            "download",
            "export",
        ]
    )
    if not wants_export:
        return None
    # Distinguish between asking to export vs asking about "Document" / "Docs" module
    if any(k in low for k in ["excel", "xlsx", "csv", "sheet"]):
        return "excel"
    if "pdf" in low:
        return "pdf"
    if any(k in low for k in ["word", "docx"]) or (
        "doc" in re.findall(r"\b[a-z]+\b", low)
        and any(k in low for k in ["download", "export", "banav", "aap", "kari", "file", "convert"])
    ):
        return "doc"
    if "download" in low or "export" in low:
        return "excel"
    return None


def _detect_language_style(msg: str) -> str:
    if re.search(r"[\u0A80-\u0AFF]", msg):
        return "gujarati"
    low = msg.lower()
    gujlish_markers = [
        "mara", "mane", "ketla", "che", "aaje", "aaj", "na ", "nu ", "ni ",
        "sudhi", "thi ", "batav", "aapo", "kari", "thayu", "hoie", "hoi",
        "badha", "hve", "pachi", "kyare", "tamare", "aani", "aama", "su ", "shu ",
    ]
    if any(m in low for m in gujlish_markers):
        return "gujlish"
    return "english"


def _has_read_perm(perms: Dict[str, Any], module_id: str) -> bool:
    entry = perms.get(module_id)
    if not isinstance(entry, dict):
        return False
    return bool(entry.get("all") or entry.get("read"))


def _project_contains_employee(proj: dict, emp_id: str) -> bool:
    if not emp_id:
        return False
    return emp_id in json.dumps(proj, default=str)


class AiAssistantService:
    @staticmethod
    async def get_user_scope(current_user: dict) -> Dict[str, Any]:
        emp_id = str(current_user.get("_id") or current_user.get("id") or "")
        cache_key = f"ai:perm:{emp_id}"
        cached = await get_cache(cache_key)
        if cached is not None:
            return cached

        work = current_user.get("work_details") or {}
        pers = current_user.get("personal_info") or {}
        role = str(work.get("system_role") or "Employee").strip()
        dept = str(work.get("department") or "").strip()
        designation = str(work.get("designation") or "").strip()
        full_name = (
            f"{pers.get('first_name', '')} {pers.get('last_name', '')}".strip()
            or current_user.get("name")
            or "User"
        )
        is_admin = role.lower() in ("admin", "subadmin", "ceo", "superadmin")
        is_hr = role.lower() == "hr" or dept.lower() in ("hr", "human resources")
        is_leader = any(k in designation.lower() for k in ("team leader", "head", "lead", "manager"))

        # Resolve effective module permissions using the exact Access Control hierarchy
        if is_admin:
            raw_perms = get_admin_full_permissions()
        else:
            user_perm_doc = await UserPermissionRepository.get_user_permission(emp_id)
            if user_perm_doc and has_manual_permissions(user_perm_doc.get("module_permissions")):
                raw_perms = user_perm_doc.get("module_permissions") or {}
            else:
                preset_doc, _ = await PresetPermissionRepository.get_preset_for_employee(role, dept)
                if preset_doc and preset_doc.get("module_permissions"):
                    raw_perms = preset_doc.get("module_permissions") or {}
                elif is_hr:
                    raw_perms = DEFAULT_HR_PERMISSIONS
                else:
                    raw_perms = DEFAULT_EMPLOYEE_PERMISSIONS

        perms = normalize_and_expand_permissions(raw_perms)

        db = get_database()
        all_projs = await db["projects"].find(
            {"is_deleted": {"$ne": True}, "is_archived": {"$ne": True}},
            {"_id": 1, "general": 1, "name": 1, "title": 1, "team": 1, "assigned_to": 1, "project_manager": 1, "creative_team": 1, "digital_marketing_team": 1, "development_team": 1, "marketing_assignees": 1},
        ).to_list(length=500)

        accessible_projects = []
        for p in all_projs:
            pid = str(p.get("_id"))
            gen = p.get("general") if isinstance(p.get("general"), dict) else {}
            pname = gen.get("project_name") or p.get("name") or p.get("title") or "Project"
            pcat = gen.get("category") or ""
            if is_admin or _project_contains_employee(p, emp_id):
                accessible_projects.append({"id": pid, "name": pname, "category": pcat})

        team_employee_ids: Optional[List[str]] = None
        if not is_admin and is_leader and dept:
            dept_emps = await EmployeeRepository.get_all_employees(department=dept, limit=500)
            team_employee_ids = [str(e["_id"]) for e in dept_emps.get("data", [])]
            if emp_id not in team_employee_ids:
                team_employee_ids.append(emp_id)

        scope = {
            "emp_id": emp_id,
            "full_name": full_name,
            "role": role,
            "department": dept,
            "designation": designation,
            "is_admin": is_admin,
            "is_hr": is_hr,
            "is_leader": is_leader,
            "team_employee_ids": team_employee_ids,
            "can_read_tasks": True,  # Tasks are common for all employees (scoped to own tasks)
            "can_read_projects": is_admin or _has_read_perm(perms, "/work/projects"),
            "can_read_attendance": is_admin or _has_read_perm(perms, "/employees/attendance"),
            "can_read_leave": is_admin or _has_read_perm(perms, "/employees/leave-requests"),
            "accessible_projects": accessible_projects,
        }
        await set_cache(cache_key, scope, ttl=300)
        return scope

    @staticmethod
    def _fallback_parse_intent(
        msg: str,
        today: date,
        project_names: List[str],
        employee_names: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        low = msg.lower()
        module = "tasks"
        if any(k in low for k in ["cc", "content calendar", "reel", "reels", "post ", "posts", "caption", "shoot link", "final reel"]):
            module = "content_calendar"
        elif any(k in low for k in ["attendance", "punch", "check in", "check-in", "present", "hajri"]):
            module = "attendance"
        elif any(k in low for k in ["leave", "chhutti", "rja", "holiday", "absent"]):
            module = "leave"
        elif any(k in low for k in ["project", "client", "brand"]) and "task" not in low:
            module = "projects"

        # Detect explicit date range DD-MM-YYYY or YYYY-MM-DD
        date_matches = re.findall(r"\b(\d{2}[-/]\d{2}[-/]\d{4}|\d{4}[-/]\d{2}[-/]\d{2})\b", msg)
        parsed_dates = [d for d in (_parse_date_str(m) for m in date_matches) if d is not None]

        timeline = "today"
        start_date: Optional[str] = None
        end_date: Optional[str] = None

        if len(parsed_dates) >= 2:
            d1, d2 = min(parsed_dates[0], parsed_dates[1]), max(parsed_dates[0], parsed_dates[1])
            timeline = "custom"
            start_date = d1.isoformat()
            end_date = d2.isoformat()
        elif len(parsed_dates) == 1:
            timeline = "custom"
            start_date = parsed_dates[0].isoformat()
            end_date = parsed_dates[0].isoformat()
        elif any(k in low for k in ["yesterday", "gayi kal", "gai kal"]):
            timeline = "yesterday"
            d = today - timedelta(days=1)
            start_date = end_date = d.isoformat()
        elif any(k in low for k in ["tomorrow", "aavti kal", "avti kal"]) or re.search(r"\bkal\b", low):
            timeline = "tomorrow"
            d = today + timedelta(days=1)
            start_date = end_date = d.isoformat()
        elif any(k in low for k in ["this week", "aa week", "aathvadiy", "athvadiy", "week"]):
            timeline = "this_week"
            s = today - timedelta(days=today.weekday())
            e = s + timedelta(days=6)
            start_date, end_date = s.isoformat(), e.isoformat()
        elif any(k in low for k in ["this month", "aa mahina", "aa month", "mahin", "month"]):
            timeline = "this_month"
            s = today.replace(day=1)
            next_m = (s.replace(day=28) + timedelta(days=4)).replace(day=1)
            e = next_m - timedelta(days=1)
            start_date, end_date = s.isoformat(), e.isoformat()
        elif any(k in low for k in ["upcoming", "aavnara", "future", "next"]):
            timeline = "upcoming"
        elif any(k in low for k in ["overdue", "pending", "baki", "late"]):
            timeline = "overdue"
        elif any(k in low for k in ["all", "badha", "total all"]):
            timeline = "all"
        else:
            has_today = any(re.search(rf"\b{w}\b", low) for w in ["aaj", "aaje", "today"])
            if not has_today and any(re.search(rf"\b{w}\b", low) for w in ["total", "assign", "assigned", "badha"]):
                timeline = "all"

        sub_category = None
        for sc, kws in [
            ("Shoot", [
                "shoot", "shooting", "shoots", "shot", "videography", "video shoot",
                "camera", "filming", "record", "recording", "sut", "shut", "shuting",
            ]),
            ("Script", [
                "script", "scripting", "scripts", "skript", "concept", "dialogue",
                "dialogues", "storyline", "story line", "writeup", "write up",
                "content write", "likhna", "lakhvanu",
            ]),
            ("Video Editing", [
                "video editing", "reel editing", "editing", "edit", "edits", "edited",
                "editor", "video edit", "reel edit", "montage", "final video",
                "adit", "aditing", "editting",
            ]),
            ("Post/Graphics", [
                "post/graphics", "post graphics", "graphics", "graphic", "poster",
                "posters", "design", "designs", "designer", "designing", "creative",
                "creatives", "carousel", "banner", "banners", "flyer", "static",
                "static post", "image post", "canva", "photoshop", "psd", "grafics", "grafix",
            ]),
            ("Caption", [
                "caption", "captions", "cap", "hashtag", "hashtags", "copy",
                "ad copy", "copywriting", "description", "kepsan", "capsan",
            ]),
            ("Thumbnail", [
                "thumbnail", "thumbnails", "thumb", "thumbs", "cover", "cover photo",
                "reel cover", "thumnail", "thambnail", "tambnail",
            ]),
            ("Approval", [
                "approval", "approve", "approved", "qc", "client approval",
                "client review", "manjuri",
            ]),
            ("Posting", [
                "posting", "postings", "publish", "published", "publishing",
                "schedule", "scheduled", "go live", "insta post", "instagram post",
                "post karvu", "post karvanu", "post karvani",
            ]),
        ]:
            if any(re.search(rf"\b{re.escape(k)}\b", low) for k in kws):
                sub_category = sc
                break

        content_type = None
        if any(k in low for k in ["reel", "reels"]):
            content_type = "Reel"
        elif re.search(r"\bposts?\b", low):
            content_type = "Post"

        status = None
        for st, kws in [
            ("todo", ["todo", "to do", "baaki", "baki"]),
            ("in_progress", ["in progress", "inprogress", "chalu"]),
            ("in_review", ["in review", "review"]),
            ("completed", ["completed", "done", "complete", "thai gaya", "purn"]),
        ]:
            if any(k in low for k in kws):
                status = st
                break

        matched_project = None
        for pname in sorted(project_names, key=len, reverse=True):
            # Match full project name or first 2 meaningful words (e.g. "Aham Veda")
            tokens = [t for t in re.split(r"[\s\-()]+", pname.lower()) if len(t) >= 3]
            if pname.lower() in low or (tokens and tokens[0] in low and (len(tokens) == 1 or tokens[1] in low)):
                matched_project = pname
                break
            if tokens and len(tokens[0]) >= 4 and tokens[0] in low:
                matched_project = pname
                break

        matched_employee = None
        sorted_names = sorted(employee_names or [], key=len, reverse=True)
        # Pass 1: check full employee names first so "Shruti Vora" isn't shadowed by "Shruti Thummar"'s first token
        for ename in sorted_names:
            en_low = ename.lower().strip()
            if en_low and re.search(rf"\b{re.escape(en_low)}\b", low):
                matched_employee = ename
                break
        # Pass 2: if no full name matched, match single name token for disambiguation
        if not matched_employee:
            for ename in sorted_names:
                en_low = ename.lower().strip()
                if not en_low:
                    continue
                tokens = [t for t in re.split(r"\s+", en_low) if len(t) >= 3]
                matched_tok = next((t for t in tokens if re.search(rf"\b{re.escape(t)}\b", low)), None)
                if matched_tok:
                    matched_employee = matched_tok
                    break
        # Pass 3: fuzzy typo tolerance (e.g. "tavni" -> "tanvi")
        if not matched_employee and employee_names:
            stop_words = {
                "ketla", "ketli", "ketali", "ketak", "ketlu", "ketalu", "aaj", "aaje", "kal", "kaale",
                "gayikal", "aavtikal", "parso", "have", "pachi", "pela", "pahela", "sath", "sathe", "mate",
                "maate", "sudhi", "vagar", "sivay", "baki", "baaki", "badhu", "badha", "badhi", "bdha",
                "bdhu", "bdhi", "kyare", "kyathi", "aavi", "aave", "aavtu", "aavshe", "aavse", "thayu",
                "thai", "thase", "thshe", "hata", "hatu", "hati", "hase", "chhe", "nathi", "nathu",
                "nako", "nakho", "jota", "joiae", "joie", "jovu", "jovo", "pase", "kone", "koni", "konu",
                "sharu", "chalu", "karo", "kari", "karvu", "karva", "karvani", "karvanu", "karvano", "karvana",
                "upload", "uploading", "edit", "edited", "aapo", "aapjo", "batav", "batavo",
                "kaho", "kehjo", "kejo", "lakh", "lakhi", "muko", "muki", "male", "malse", "malshe",
                "malyu", "malya", "puchho", "pucho", "puchyu", "puchyo", "samjho", "dekhad", "dekhado",
                "dekhade", "batao", "dikhao", "btao", "kitna", "kitni", "kitne", "kaun", "kaise", "total",
                "count", "number", "summary", "report", "export", "download", "excel", "sheet", "word",
                "document", "docs", "link", "links", "caption", "captions", "script", "shoot", "editing",
                "thumbnail", "posting", "approval", "approved", "pending", "overdue", "upcoming",
                "completed", "progress", "inprogress", "todo", "done", "active", "inactive", "assign",
                "assigned", "assignee", "brand", "brands", "project", "projects", "client", "clients",
                "task", "tasks", "reel", "reels", "post", "posts", "story", "stories", "calendar",
                "leave", "leaves", "holiday", "holidays", "chhutti", "raja", "attendance", "punch",
                "present", "absent", "hajri", "team", "department", "role", "designation", "manager",
                "leader", "employee", "employees", "admin", "status", "priority", "date", "dates", "from",
                "between", "till", "until", "week", "month", "year", "daily", "weekly", "monthly",
                "yesterday", "today", "tomorrow", "next", "last", "this", "that", "these", "those",
                "with", "without", "about", "please", "thanks", "thank", "hello", "namaste", "give",
                "show", "find", "list", "tell", "check", "fetch", "send", "make", "create", "open",
                "view", "only", "just", "also", "more", "full", "detail", "details", "info", "data",
                "record", "records", "item", "items", "work", "mine", "your", "their", "mare", "mara",
                "maru", "maro", "mari", "tame", "tamne", "tamaru", "tamara", "aavti", "gayi", "content",
                "many", "much", "which", "what", "where", "when", "whom", "whose", "che",
                "skript", "sut", "shut", "shuting", "adit", "aditing", "editting", "grafics",
                "grafix", "kepsan", "capsan", "thumnail", "thambnail", "tambnail", "manjuri",
                "publish", "published", "publishing", "uploaded", "schedule", "scheduled",
                "carousel", "banner", "banners", "flyer", "videography", "concept", "dialogue",
                "dialogues", "hashtag", "hashtags", "copywriting", "creative", "creatives",
                "designer", "designing", "editor", "lakhvanu", "likhna", "graphics", "poster",
                "posters", "design", "designs", "writeup", "storyline", "montage", "filming",
            }
            msg_words = [
                w for w in re.findall(r"[a-z]{4,}", low)
                if w not in stop_words and not w.endswith(("vani", "vanu", "vano", "vana", "ing"))
            ]
            best_ratio = 0.0
            best_tok = None
            for w in msg_words:
                for ename in sorted_names:
                    for tok in re.split(r"\s+", ename.lower().strip()):
                        if len(tok) < 3 or w[0] != tok[0] or abs(len(w) - len(tok)) > 1:
                            continue
                        ratio = SequenceMatcher(None, w, tok).ratio()
                        if ratio >= 0.80 and ratio > best_ratio:
                            best_ratio = ratio
                            best_tok = tok
            if best_tok:
                matched_employee = best_tok

        target_self = False if matched_employee else any(
            re.search(rf"\b{kw}\b", low) for kw in ["mara", "maru", "maro", "mari", "my", "mine"]
        )

        return {
            "module": module,
            "timeline": timeline,
            "start_date": start_date,
            "end_date": end_date,
            "project_name": matched_project,
            "employee_name": matched_employee,
            "target_self": target_self,
            "sub_category": sub_category,
            "content_type": content_type,
            "status": status,
        }

    @classmethod
    async def _get_active_employees(cls) -> List[Dict[str, str]]:
        cache_key = "ai:active_employees"
        cached = await get_cache(cache_key)
        if isinstance(cached, list):
            return cached
        db = get_database()
        docs = await db["employees"].find(
            {"is_deleted": {"$ne": True}, "is_active": {"$ne": False}},
            {"_id": 1, "personal_info.first_name": 1, "personal_info.last_name": 1, "work_details.department": 1},
        ).to_list(length=500)
        employees: List[Dict[str, str]] = []
        for d in docs:
            pinfo = d.get("personal_info") if isinstance(d.get("personal_info"), dict) else {}
            wdet = d.get("work_details") if isinstance(d.get("work_details"), dict) else {}
            first = str(pinfo.get("first_name") or "").strip()
            last = str(pinfo.get("last_name") or "").strip()
            full = f"{first} {last}".strip()
            dept = str(wdet.get("department") or "").strip()
            if full:
                employees.append({
                    "id": str(d.get("_id")),
                    "name": full,
                    "first": first,
                    "last": last,
                    "department": dept,
                })
        await set_cache(cache_key, employees, ttl=300)
        return employees

    @staticmethod
    def _match_employees_by_name(query: Optional[str], employees: List[Dict[str, str]]) -> List[Dict[str, str]]:
        if not query:
            return []
        q = query.lower().strip()
        exact = [emp for emp in employees if emp["name"].lower() == q]
        if exact:
            return exact
        first_matches = [emp for emp in employees if emp["first"].lower() == q]
        if first_matches:
            return first_matches
        last_matches = [emp for emp in employees if emp["last"].lower() == q]
        if last_matches:
            return last_matches
        partial = [emp for emp in employees if q in emp["name"].lower()]
        if partial:
            return partial
        q_tokens = [t for t in re.split(r"\s+", q) if len(t) >= 2]
        if q_tokens:
            tok_matches = [emp for emp in employees if all(t in emp["name"].lower() for t in q_tokens)]
            if tok_matches:
                return tok_matches
        # Fuzzy fallback for minor spelling mistakes (e.g. "tavni" -> "Tanvi")
        best_ratio = 0.0
        best_tok = None
        for w in q_tokens or [q]:
            if len(w) < 3:
                continue
            for emp in employees:
                for tok in [emp["first"].lower(), emp["last"].lower(), emp["name"].lower()]:
                    if not tok or len(tok) < 3 or w[0] != tok[0]:
                        continue
                    ratio = SequenceMatcher(None, w, tok).ratio()
                    if ratio >= 0.80 and ratio > best_ratio:
                        best_ratio = ratio
                        best_tok = tok
        if best_tok:
            return [
                emp for emp in employees
                if best_tok in (emp["first"].lower(), emp["last"].lower(), emp["name"].lower())
            ]
        return []

    @classmethod
    async def _parse_intent_with_llm(
        cls, msg: str, today: date, scope: Dict[str, Any], history: List[Dict[str, str]]
    ) -> Dict[str, Any]:
        project_names = [p["name"] for p in scope.get("accessible_projects", [])][:60]
        active_employees = await cls._get_active_employees()
        employee_names = [e["name"] for e in active_employees]
        fallback = cls._fallback_parse_intent(msg, today, project_names, employee_names)
        hist_text = "\n".join(f"{h['role']}: {h['content']}" for h in history[-4:])
        system_prompt = (
            "You are an HRMS query intent extractor. Understand English, Gujarati, and Gujlish.\n"
            f"Today's date (IST): {today.isoformat()} ({today.strftime('%A')}).\n"
            f"User role: {scope['role']} ({'Admin' if scope['is_admin'] else 'Employee'}).\n"
            f"Available project names: {json.dumps(project_names[:30])}\n"
            f"Available employee names: {json.dumps(employee_names[:60])}\n"
            "Rules:\n"
            "- Understand minor spelling typos in employee names (e.g. 'tavni' -> 'Tanvi').\n"
            "- Use timeline='all' if user asks 'total ketla task/CC assign che' WITHOUT mentioning aaj/today/kal/week/month/date.\n"
            "- Do NOT set 'status' unless user explicitly asks for todo/in_progress/in_review/completed.\n"
            "Return ONLY valid JSON with keys:\n"
            '{"module": "tasks"|"content_calendar"|"projects"|"attendance"|"leave", '
            '"timeline": "today"|"tomorrow"|"yesterday"|"this_week"|"this_month"|"upcoming"|"overdue"|"all"|"custom", '
            '"start_date": "YYYY-MM-DD or null", "end_date": "YYYY-MM-DD or null", '
            '"project_name": "matching project name or null", '
            '"employee_name": "matching employee name if query asks about a specific person, else null", '
            '"target_self": true or false (true if user says my/mara/maru/maro/mine), '
            '"sub_category": "Script"|"Shoot"|"Video Editing"|"Post/Graphics"|"Caption"|"Thumbnail"|"Posting"|null, '
            '"content_type": "Reel"|"Post"|"Story"|null, '
            '"status": "todo"|"in_progress"|"in_review"|"completed"|null}'
        )
        user_prompt = f"Recent context:\n{hist_text}\n\nUser message: {msg}"
        try:
            parsed = await LlmClient.generate_json(
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                temperature=0.0,
            )
            if isinstance(parsed, dict) and parsed.get("module"):
                # Merge safely with fallback date parsing if LLM left custom dates null
                if not parsed.get("start_date") and fallback.get("start_date"):
                    parsed["start_date"] = fallback["start_date"]
                    parsed["end_date"] = fallback["end_date"]
                    parsed["timeline"] = fallback["timeline"]
                if not parsed.get("project_name") and fallback.get("project_name"):
                    parsed["project_name"] = fallback["project_name"]
                if not parsed.get("employee_name") and fallback.get("employee_name"):
                    parsed["employee_name"] = fallback["employee_name"]
                elif parsed.get("employee_name"):
                    # Keep only the name tokens actually mentioned by the user so disambiguation works
                    parts = [p for p in re.split(r"\s+", str(parsed["employee_name"]).strip()) if len(p) >= 2]
                    matched_parts = [p for p in parts if re.search(rf"\b{re.escape(p.lower())}\b", msg.lower())]
                    if matched_parts and len(matched_parts) < len(parts):
                        parsed["employee_name"] = " ".join(matched_parts)
                    # Prefer explicit full-name fallback if LLM only returned a partial name
                    fb_emp = fallback.get("employee_name") or ""
                    if fb_emp and len(fb_emp) > len(str(parsed["employee_name"])) and fb_emp.lower() in msg.lower():
                        parsed["employee_name"] = fb_emp
                if not parsed.get("target_self") and fallback.get("target_self") and not parsed.get("employee_name"):
                    parsed["target_self"] = True
                return parsed
        except Exception:
            pass
        return fallback

    @staticmethod
    def _resolve_date_bounds(intent: Dict[str, Any], today: date) -> Tuple[Optional[date], Optional[date], str]:
        tl = str(intent.get("timeline") or "today").lower()
        sd = _parse_date_str(intent.get("start_date"))
        ed = _parse_date_str(intent.get("end_date"))
        if sd and ed:
            return sd, ed, "custom"
        if sd and not ed:
            return sd, sd, "custom"
        if tl == "today":
            return today, today, "today"
        if tl == "tomorrow":
            d = today + timedelta(days=1)
            return d, d, "tomorrow"
        if tl == "yesterday":
            d = today - timedelta(days=1)
            return d, d, "yesterday"
        if tl == "this_week":
            s = today - timedelta(days=today.weekday())
            return s, s + timedelta(days=6), "this_week"
        if tl == "this_month":
            s = today.replace(day=1)
            e = (s.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
            return s, e, "this_month"
        return None, None, tl

    @classmethod
    async def _find_unassigned_project_mention(cls, msg: str, accessible_projects: List[Dict[str, str]]) -> Optional[str]:
        """If user explicitly named a project (or brand+service) that exists in DB but is NOT in their accessible_projects, return its name."""
        low = msg.lower()
        accessible_ids = {p["id"] for p in accessible_projects}
        db = get_database()
        all_projs = await db["projects"].find(
            {"is_deleted": {"$ne": True}, "is_archived": {"$ne": True}},
            {"_id": 1, "general.project_name": 1, "name": 1, "title": 1},
        ).to_list(length=500)
        for p in all_projs:
            pid = str(p.get("_id"))
            if pid in accessible_ids:
                continue
            gen = p.get("general") if isinstance(p.get("general"), dict) else {}
            pname = gen.get("project_name") or p.get("name") or p.get("title") or ""
            if not pname:
                continue
            tokens = [t for t in re.split(r"[\s\-()]+", pname.lower()) if len(t) >= 3]
            matched_tokens = [t for t in tokens if t in low]
            if pname.lower() in low or len(matched_tokens) >= 2:
                # Make sure user didn't match an accessible project better
                has_better_accessible = any(
                    all(t in ap["name"].lower() for t in matched_tokens)
                    for ap in accessible_projects
                )
                if not has_better_accessible:
                    return pname
        return None

    @staticmethod
    def _match_projects(project_name: Optional[str], accessible_projects: List[Dict[str, str]]) -> List[Dict[str, str]]:
        if not project_name:
            return []
        q = project_name.lower().strip()
        tokens = [t for t in re.split(r"[\s\-()]+", q) if len(t) >= 3]
        if len(tokens) <= 2:
            # Broad brand query (e.g. "Aham Veda") -> include all accessible sub-projects of that brand
            broad = [
                p for p in accessible_projects
                if q in p["name"].lower() or (tokens and all(t in p["name"].lower() for t in tokens))
            ]
            if broad:
                return broad
        exact = [p for p in accessible_projects if p["name"].lower() == q]
        if exact:
            return exact
        partial = [
            p for p in accessible_projects
            if q in p["name"].lower() or (tokens and all(t in p["name"].lower() for t in tokens[:2]))
        ]
        if partial:
            return partial
        if tokens:
            return [p for p in accessible_projects if tokens[0] in p["name"].lower()]
        return []

    @classmethod
    async def _resolve_employee_filter(
        cls,
        emp_query: str,
        scope: Dict[str, Any],
        intent: Dict[str, Any],
        sd: Optional[date],
        ed: Optional[date],
        tl: str,
        mod_word: str = "task",
    ) -> Dict[str, Any]:
        date_label = f"{sd.isoformat()} to {ed.isoformat()}" if (sd and ed and sd != ed) else (sd.isoformat() if sd else tl)
        if emp_query:
            active_employees = await cls._get_active_employees()
            matched_emps = cls._match_employees_by_name(emp_query, active_employees)
            if matched_emps:
                if not scope["is_admin"] and not scope["is_hr"]:
                    if scope["is_leader"]:
                        allowed_set = set(scope.get("team_employee_ids") or []) | {scope["emp_id"]}
                        matched_emps = [e for e in matched_emps if e["id"] in allowed_set]
                        if not matched_emps:
                            return {"denied": True, "reason": "તમે ફક્ત તમારા અને તમારી ટીમના જ records જોઈ શકો છો."}
                    else:
                        matched_emps = [e for e in matched_emps if e["id"] == scope["emp_id"]]
                        if not matched_emps:
                            return {"denied": True, "reason": "તમે ફક્ત તમારા પોતાના જ records જોઈ શકો છો."}

                if len(matched_emps) > 1:
                    prefix_map = {
                        "today": "Aaj",
                        "tomorrow": "Kal",
                        "yesterday": "Gayi kal",
                        "this_week": "Aa week",
                        "this_month": "Aa month",
                        "upcoming": "Upcoming",
                        "overdue": "Overdue",
                        "all": "",
                    }
                    date_prefix = prefix_map.get(tl, date_label or "Aaj")
                    action_btns = [
                        AiActionLink(
                            label=f"{m['name']}" + (f" ({m['department']})" if m.get("department") else ""),
                            url=(
                                f"ask:{m['name']} ne kai kai brand assign che?"
                                if mod_word == "brand"
                                else f"ask:{(date_prefix + ' ') if date_prefix else ''}{m['name']} na total {mod_word} ketla che?"
                            ),
                        )
                        for m in matched_emps[:6]
                    ]
                    return {
                        "early_return": {
                            "denied": False,
                            "ambiguous_employee": True,
                            "ambiguous_query": emp_query,
                            "ambiguous_matches": matched_emps,
                            "total": 0,
                            "status_counts": {},
                            "items": [],
                            "export_rows": [],
                            "export_columns": [],
                            "actions": action_btns,
                            "date_label": date_label,
                        }
                    }

                matched_emp = matched_emps[0]
                return {"emp_id": matched_emp["id"], "emp_name": matched_emp["name"]}

            if not scope["is_admin"] and not scope["is_hr"] and not scope["is_leader"]:
                return {"denied": True, "reason": "તમે ફક્ત તમારા પોતાના જ records જોઈ શકો છો."}
            return {
                "early_return": {
                    "denied": False,
                    "total": 0,
                    "status_counts": {},
                    "items": [],
                    "export_rows": [],
                    "export_columns": [],
                    "actions": [AiActionLink(label="Open Tasks" if mod_word == "task" else "Open Client & Project CC", url="/tasks" if mod_word == "task" else "/work/projects")],
                    "date_label": date_label,
                    "target_employee_name": emp_query,
                }
            }
        if (scope["is_admin"] or scope["is_hr"]) and intent.get("target_self"):
            return {"emp_id": scope["emp_id"], "emp_name": scope["full_name"]}
        return {"emp_id": None, "emp_name": None}

    @classmethod
    async def _query_tasks(cls, intent: Dict[str, Any], scope: Dict[str, Any], today: date) -> Dict[str, Any]:
        sd, ed, tl = cls._resolve_date_bounds(intent, today)
        matched_projs = cls._match_projects(intent.get("project_name"), scope["accessible_projects"])
        if intent.get("project_name") and not matched_projs and not scope["is_admin"]:
            return {
                "denied": True,
                "reason": f"તમને '{intent['project_name']}' project નો access નથી અથવા એવું project તમને assign નથી.",
            }

        project_id = matched_projs[0]["id"] if len(matched_projs) == 1 else None
        assigned_to_id: Optional[str] = None if scope["is_admin"] else scope["emp_id"]
        involved_emp_id = None
        team_ids = None

        emp_query = str(intent.get("employee_name") or "").strip()
        emp_res = await cls._resolve_employee_filter(emp_query, scope, intent, sd, ed, tl, mod_word="task")
        if emp_res.get("denied"):
            return emp_res
        if emp_res.get("early_return"):
            return emp_res["early_return"]
        target_emp_name: Optional[str] = emp_res.get("emp_name")
        if emp_res.get("emp_id"):
            assigned_to_id = emp_res["emp_id"]
            involved_emp_id = None
            team_ids = None

        use_timeline = None if (sd or ed) else (tl if tl in ("today", "upcoming", "overdue", "pending", "all") else "today")
        res = await TaskRepository.get_all(
            is_deleted=False,
            assigned_to=assigned_to_id,
            involved_emp_id=involved_emp_id,
            team_employee_ids=team_ids,
            project_id=project_id,
            sub_category=intent.get("sub_category"),
            status=intent.get("status"),
            timeline_filter=use_timeline,
            target_date=today.isoformat(),
            start_date=sd,
            end_date=ed,
            page=1,
            limit=50,
            sort_by="dueDate",
            sort_order="asc",
        )
        items = res.get("data", [])
        if matched_projs and len(matched_projs) > 1:
            allowed_ids = {p["id"] for p in matched_projs}
            items = [t for t in items if str(t.get("project_id") or "") in allowed_ids]

        # Filter by content_type keyword in title if user asked e.g. "reel tasks"
        ct = intent.get("content_type")
        if ct:
            items = [t for t in items if ct.lower() in str(t.get("title", "")).lower()]

        emp_cache, proj_cache, client_cache, content_cache = await TaskService._batch_prefetch(items)
        for item in items:
            await TaskService._populate_user_details(item, emp_cache, proj_cache, client_cache, content_cache)

        total = len(items) if (matched_projs and len(matched_projs) > 1) or ct else res.get("total", len(items))
        status_counts: Dict[str, int] = {}
        result_items: List[AiResultItem] = []
        export_rows: List[Dict[str, Any]] = []

        for t in items:
            st = str(t.get("status") or "todo").replace("_", " ").title()
            status_counts[st] = status_counts.get(st, 0) + 1
            proj_name = (t.get("project_details") or {}).get("project_name") or "-"
            emp_name = (t.get("assigned_to_details") or {}).get("employee_name") or "-"
            cid_details = t.get("content_item_details") or {}
            caption_text = str(cid_details.get("caption") or t.get("description") or "").strip()
            links_list: List[Dict[str, str]] = []
            for lbl, key in [("Script Link", "script_link"), ("Shoot Link", "shoot_link"), ("Final Link", "final_reel_link")]:
                val = str(cid_details.get(key) or "").strip()
                if val:
                    links_list.append({"label": lbl, "url": val})
            # Extract URLs from caption/description
            for url_match in re.findall(r"https?://[^\s<>\"']+", caption_text):
                if not any(l["url"] == url_match for l in links_list):
                    links_list.append({"label": "Link", "url": url_match})

            result_items.append(
                AiResultItem(
                    id=str(t.get("_id")),
                    type="task",
                    title=str(t.get("title") or "Untitled Task"),
                    subtitle=f"{t.get('sub_category') or t.get('task_category') or 'General'} • {emp_name}",
                    project_name=proj_name,
                    date=str(t.get("due_date") or ""),
                    status=st,
                    sub_category=t.get("sub_category"),
                    assigned_to=emp_name,
                    caption=caption_text or None,
                    links=links_list,
                    action_url="/tasks",
                )
            )
            export_rows.append(
                {
                    "Title": str(t.get("title") or ""),
                    "Project / Brand": proj_name,
                    "Category / Stage": str(t.get("sub_category") or t.get("task_category") or ""),
                    "Due Date": str(t.get("due_date") or ""),
                    "Status": st,
                    "Assigned To": emp_name,
                    "Caption / Description": caption_text,
                    "Links": " | ".join(f"{l['label']}: {l['url']}" for l in links_list),
                }
            )

        return {
            "denied": False,
            "total": total,
            "status_counts": status_counts,
            "items": result_items,
            "export_rows": export_rows,
            "export_columns": ["Title", "Project / Brand", "Category / Stage", "Due Date", "Status", "Assigned To", "Caption / Description", "Links"],
            "actions": [AiActionLink(label="Open Tasks", url="/tasks")],
            "date_label": f"{sd.isoformat()} to {ed.isoformat()}" if (sd and ed and sd != ed) else (sd.isoformat() if sd else tl),
            "target_employee_name": target_emp_name,
        }

    @classmethod
    async def _query_content_calendar(cls, intent: Dict[str, Any], scope: Dict[str, Any], today: date, raw_message: str = "") -> Dict[str, Any]:
        if not scope["can_read_projects"]:
            return {
                "denied": True,
                "reason": "તમને Client & Project / Content Calendar (CC) જોવાનો access નથી.",
            }

        accessible = scope["accessible_projects"]
        if not accessible:
            return {
                "denied": True,
                "reason": "તમને હાલ કોઈ project assign થયેલ નથી, એટલે CC data ઉપલબ્ધ નથી.",
            }

        if not scope["is_admin"] and raw_message:
            unassigned_name = await cls._find_unassigned_project_mention(raw_message, accessible)
            if unassigned_name:
                return {
                    "denied": True,
                    "reason": f"તમને '{unassigned_name}' project નો CC access નથી કારણ કે તે તમને assign નથી.",
                }

        matched_projs = cls._match_projects(intent.get("project_name"), accessible)
        if intent.get("project_name") and not matched_projs:
            return {
                "denied": True,
                "reason": f"તમને '{intent['project_name']}' project નો CC access નથી અથવા આવું project મળ્યું નથી.",
            }

        target_projs = matched_projs if matched_projs else accessible
        proj_map = {p["id"]: p["name"] for p in target_projs}
        proj_ids = list(proj_map.keys())

        sd, ed, tl = cls._resolve_date_bounds(intent, today)
        emp_query = str(intent.get("employee_name") or "").strip()
        emp_res = await cls._resolve_employee_filter(emp_query, scope, intent, sd, ed, tl, mod_word="CC")
        if emp_res.get("denied"):
            return emp_res
        if emp_res.get("early_return"):
            return emp_res["early_return"]
        target_emp_id = emp_res.get("emp_id")
        target_emp_name = emp_res.get("emp_name")

        query: Dict[str, Any] = {"is_deleted": False, "project_id": {"$in": proj_ids}}
        if sd and ed:
            query["schedule_date"] = {"$gte": sd.isoformat(), "$lte": ed.isoformat()}
        elif tl == "upcoming":
            query["schedule_date"] = {"$gt": today.isoformat()}
        if intent.get("content_type"):
            query["content_type"] = {"$regex": intent["content_type"], "$options": "i"}
        if intent.get("status"):
            query["approval_status"] = {"$regex": intent["status"].replace("_", " "), "$options": "i"}

        db = get_database()
        if target_emp_id:
            linked_cids = await db["tasks"].distinct(
                "content_item_id",
                {"assigned_to": target_emp_id, "is_deleted": False, "content_item_id": {"$exists": True, "$ne": None, "$ne": ""}},
            )
            valid_oids = [ObjectId(str(cid)) for cid in linked_cids if ObjectId.is_valid(str(cid))]
            if not valid_oids:
                return {
                    "denied": False,
                    "total": 0,
                    "status_counts": {},
                    "items": [],
                    "export_rows": [],
                    "export_columns": ["Title", "Project / Brand", "Type", "Schedule Date", "Actual Posting Date", "Status", "Full Caption", "Links"],
                    "actions": [AiActionLink(label="Open Client & Project CC", url="/work/projects")],
                    "date_label": f"{sd.isoformat()} to {ed.isoformat()}" if (sd and ed and sd != ed) else (sd.isoformat() if sd else tl),
                    "target_employee_name": target_emp_name,
                }
            query["_id"] = {"$in": valid_oids}

        total_count = await db["content_items"].count_documents(query)
        agg_counts = await db["content_items"].aggregate([
            {"$match": query},
            {"$group": {"_id": {"$ifNull": ["$approval_status", "Draft"]}, "cnt": {"$sum": 1}}},
        ]).to_list(length=50)
        status_counts: Dict[str, int] = {str(r["_id"] or "Draft"): int(r["cnt"]) for r in agg_counts}
        docs = await db["content_items"].find(query).sort("schedule_date", 1).limit(100).to_list(length=100)

        result_items: List[AiResultItem] = []
        export_rows: List[Dict[str, Any]] = []

        for c in docs:
            st = str(c.get("approval_status") or "Draft")
            pname = proj_map.get(str(c.get("project_id")), "Project")
            ctype = str(c.get("content_type") or "Post")
            title = str(c.get("title") or c.get("topic") or f"{ctype} Item")
            caption_text = str(c.get("caption") or "").strip()
            links_list: List[Dict[str, str]] = []
            for lbl, key in [("Script Link", "script_link"), ("Shoot Link", "shoot_link"), ("Final Reel Link", "final_reel_link")]:
                val = str(c.get(key) or "").strip()
                if val:
                    links_list.append({"label": lbl, "url": val})
            for url_match in re.findall(r"https?://[^\s<>\"']+", caption_text):
                if not any(l["url"] == url_match for l in links_list):
                    links_list.append({"label": "Caption Link", "url": url_match})

            result_items.append(
                AiResultItem(
                    id=str(c.get("_id")),
                    type="cc",
                    title=title,
                    subtitle=f"{ctype} • {c.get('platform') or 'Social'}",
                    project_name=pname,
                    date=str(c.get("schedule_date") or c.get("actual_posting_date") or ""),
                    status=st,
                    content_type=ctype,
                    caption=caption_text or None,
                    links=links_list,
                    action_url="/work/projects",
                )
            )
            export_rows.append(
                {
                    "Title": title,
                    "Project / Brand": pname,
                    "Type": ctype,
                    "Schedule Date": str(c.get("schedule_date") or ""),
                    "Actual Posting Date": str(c.get("actual_posting_date") or ""),
                    "Status": st,
                    "Full Caption": caption_text,
                    "Links": " | ".join(f"{l['label']}: {l['url']}" for l in links_list),
                }
            )

        return {
            "denied": False,
            "total": total_count,
            "status_counts": status_counts,
            "items": result_items,
            "export_rows": export_rows,
            "export_columns": ["Title", "Project / Brand", "Type", "Schedule Date", "Actual Posting Date", "Status", "Full Caption", "Links"],
            "actions": [AiActionLink(label="Open Client & Project CC", url="/work/projects")],
            "date_label": f"{sd.isoformat()} to {ed.isoformat()}" if (sd and ed and sd != ed) else (sd.isoformat() if sd else tl),
            "target_employee_name": target_emp_name,
        }

    @classmethod
    async def _query_projects(cls, intent: Dict[str, Any], scope: Dict[str, Any]) -> Dict[str, Any]:
        if not scope["can_read_projects"]:
            return {"denied": True, "reason": "તમને Client & Project module નો access નથી."}

        emp_query = str(intent.get("employee_name") or "").strip()
        emp_res = await cls._resolve_employee_filter(emp_query, scope, intent, None, None, "all", mod_word="brand")
        if emp_res.get("denied"):
            return emp_res
        if emp_res.get("early_return"):
            return emp_res["early_return"]
        target_emp_id = emp_res.get("emp_id")
        target_emp_name = emp_res.get("emp_name")

        if target_emp_id:
            db = get_database()
            all_projs = await db["projects"].find(
                {"is_deleted": {"$ne": True}, "is_archived": {"$ne": True}},
                {"_id": 1, "general": 1, "name": 1, "title": 1, "team": 1, "assigned_to": 1, "project_manager": 1, "creative_team": 1, "digital_marketing_team": 1, "development_team": 1, "marketing_assignees": 1},
            ).to_list(length=500)
            projs = []
            for p in all_projs:
                if _project_contains_employee(p, target_emp_id):
                    gen = p.get("general") if isinstance(p.get("general"), dict) else {}
                    projs.append({
                        "id": str(p.get("_id")),
                        "name": gen.get("project_name") or p.get("name") or p.get("title") or "Project",
                        "category": gen.get("category") or "",
                    })
            if intent.get("project_name"):
                projs = cls._match_projects(intent.get("project_name"), projs)
        else:
            projs = cls._match_projects(intent.get("project_name"), scope["accessible_projects"]) or scope["accessible_projects"]

        items = [
            AiResultItem(
                id=p["id"],
                type="project",
                title=p["name"],
                subtitle=p.get("category") or "Project",
                project_name=p["name"],
                action_url="/work/projects",
            )
            for p in projs[:50]
        ]
        rows = [{"Project Name": p["name"], "Category": p.get("category") or ""} for p in projs[:50]]
        return {
            "denied": False,
            "total": len(projs),
            "status_counts": {},
            "items": items,
            "export_rows": rows,
            "export_columns": ["Project Name", "Category"],
            "actions": [AiActionLink(label="Open Client & Project", url="/work/projects")],
            "date_label": "Active Projects",
            "target_employee_name": target_emp_name,
        }

    @classmethod
    async def _query_attendance_or_leave(cls, module: str, intent: Dict[str, Any], scope: Dict[str, Any], today: date) -> Dict[str, Any]:
        db = get_database()
        sd, ed, tl = cls._resolve_date_bounds(intent, today)
        if module == "attendance":
            if not scope["can_read_attendance"]:
                return {"denied": True, "reason": "તમને Attendance module નો access નથી."}
            q: Dict[str, Any] = {} if scope["is_admin"] else {"employee_id": scope["emp_id"]}
            if sd and ed:
                q["date"] = {"$gte": sd.isoformat(), "$lte": ed.isoformat()}
            docs = await db["attendance"].find(q).sort("date", -1).limit(50).to_list(length=50)
            items = [
                AiResultItem(
                    id=str(d["_id"]),
                    type="attendance",
                    title=f"Attendance • {d.get('date')}",
                    subtitle=f"In: {d.get('check_in') or '-'} | Out: {d.get('check_out') or '-'}",
                    date=str(d.get("date") or ""),
                    status=str(d.get("status") or "Present"),
                    action_url="/employees/attendance",
                )
                for d in docs
            ]
            rows = [
                {"Date": d.get("date"), "Status": d.get("status"), "Check In": d.get("check_in"), "Check Out": d.get("check_out")}
                for d in docs
            ]
            return {
                "denied": False,
                "total": len(docs),
                "status_counts": {},
                "items": items,
                "export_rows": rows,
                "export_columns": ["Date", "Status", "Check In", "Check Out"],
                "actions": [AiActionLink(label="Open Attendance", url="/employees/attendance")],
                "date_label": f"{sd} to {ed}" if sd and ed else tl,
            }

        if not scope["can_read_leave"]:
            return {"denied": True, "reason": "તમને Leave module નો access નથી."}
        q = {"is_deleted": {"$ne": True}}
        if not scope["is_admin"] and not scope["is_hr"]:
            q["employee_id"] = scope["emp_id"]
        docs = await db["leave_requests"].find(q).sort("created_at", -1).limit(30).to_list(length=30)
        items = [
            AiResultItem(
                id=str(d["_id"]),
                type="leave",
                title=f"{d.get('type') or d.get('leave_type') or 'Leave'} ({d.get('day_type') or 'Full Day'}) • {d.get('start_date')} to {d.get('end_date')}",
                subtitle=f"{d.get('employee_name') or ''} • {d.get('reason') or ''}".strip(" •"),
                date=str(d.get("start_date") or ""),
                status=str(d.get("status") or "Pending"),
                action_url="/employees/leave-requests",
            )
            for d in docs
        ]
        rows = [
            {"Employee": d.get("employee_name"), "Leave Type": d.get("type") or d.get("leave_type"), "Day Type": d.get("day_type") or "Full Day", "Start Date": d.get("start_date"), "End Date": d.get("end_date"), "Status": d.get("status"), "Reason": d.get("reason")}
            for d in docs
        ]
        return {
            "denied": False,
            "total": len(docs),
            "status_counts": {},
            "items": items,
            "export_rows": rows,
            "export_columns": ["Employee", "Leave Type", "Day Type", "Start Date", "End Date", "Status", "Reason"],
            "actions": [AiActionLink(label="Open Leave Requests", url="/employees/leave-requests")],
            "date_label": "Leave Records",
        }

    @staticmethod
    def _format_reply(lang: str, module: str, result: Dict[str, Any], intent: Dict[str, Any]) -> str:
        if result.get("denied"):
            return result.get("reason", "તમને આ માહિતી જોવાનો access નથી.")

        if result.get("ambiguous_employee"):
            matches = result.get("ambiguous_matches") or []
            q = result.get("ambiguous_query") or ""
            mod_txt = "CC" if module == "content_calendar" else ("brands/projects" if module == "projects" else "tasks")
            if lang == "english":
                return f"Found **{len(matches)} employees** matching **{q}**. Which one do you mean?"
            return f"**{q}** નામથી **{len(matches)} employees** છે. તમારે કોના {mod_txt} જોવા છે?"

        total = result.get("total", 0)
        date_label = result.get("date_label", "today")
        counts = result.get("status_counts") or {}
        counts_str = ", ".join(f"{k}: {v}" for k, v in counts.items())
        proj = intent.get("project_name")
        proj_txt = f" ({proj})" if proj else ""

        is_all = str(date_label).lower() == "all"
        en_date_txt = " for **Total (All)**" if is_all else f" for **{date_label}**"
        gu_date_txt = "**Total (All)** માટે " if is_all else f"**{date_label}** માટે "

        if module == "tasks":
            target_emp = result.get("target_employee_name")
            if lang == "english":
                if target_emp:
                    base = f"**{target_emp}** has **{total} task(s)**{proj_txt}{en_date_txt}."
                else:
                    base = f"You have **{total} task(s)**{proj_txt}{en_date_txt}."
                if counts_str:
                    base += f" Breakdown: {counts_str}."
                if total == 0:
                    base += " No matching tasks were found."
                return base
            if target_emp:
                base = f"{gu_date_txt}**{target_emp}** ના{proj_txt} કુલ **{total} tasks** છે."
            else:
                base = f"{gu_date_txt}{proj_txt.strip() + ' ' if proj_txt else ''}તમારા કુલ **{total} tasks** છે."
            if counts_str:
                base += f" ({counts_str})"
            if total == 0:
                base += " હાલ કોઈ task મળ્યું નથી."
            return base

        if module == "content_calendar":
            target_emp = result.get("target_employee_name")
            if lang == "english":
                if target_emp:
                    base = f"**{target_emp}** has **{total} Content Calendar (CC) item(s)**{proj_txt}{en_date_txt}."
                else:
                    base = f"Found **{total} Content Calendar (CC) item(s)**{proj_txt}{en_date_txt}."
                if counts_str:
                    base += f" Breakdown: {counts_str}."
                return base
            if target_emp:
                base = f"{gu_date_txt}**{target_emp}** ના{proj_txt} કુલ **{total} CC (Reel/Post) items** મળ્યા છે."
            else:
                base = f"{gu_date_txt}{proj_txt.strip() + ' ' if proj_txt else ''}કુલ **{total} CC (Reel/Post) items** મળ્યા છે."
            if counts_str:
                base += f" ({counts_str})"
            return base

        if module == "projects":
            target_emp = result.get("target_employee_name")
            if target_emp:
                return (
                    f"**{target_emp}** is assigned to **{total} project(s) / brand(s)**."
                    if lang == "english"
                    else f"**{target_emp}** ને કુલ **{total} projects / brands** assign છે."
                )
            return (
                f"You have access to **{total} project(s)**."
                if lang == "english"
                else f"તમારા access માં કુલ **{total} projects** છે."
            )

        return (
            f"Found **{total} record(s)** for **{date_label}**."
            if lang == "english"
            else f"**{date_label}** માટે કુલ **{total} records** મળ્યા છે."
        )

    @classmethod
    async def chat(cls, message: str, current_user: dict, session_id: Optional[str] = None, target_date: Optional[str] = None) -> AiChatResponse:
        sid = session_id or uuid.uuid4().hex[:12]
        today = _parse_date_str(target_date) or _today_ist()
        scope = await cls.get_user_scope(current_user)
        emp_id = scope["emp_id"]
        lang = _detect_language_style(message)

        chat_key = f"ai:chat:{emp_id}:{sid}"
        session_data = await get_cache(chat_key) or {"history": [], "last_export": None}
        history: List[Dict[str, str]] = session_data.get("history", [])

        # 1. Check if user is requesting Excel / PDF / Doc export of the previous response
        export_fmt = _detect_export_format(message)
        last_export = session_data.get("last_export")
        if export_fmt:
            if not last_export or not last_export.get("rows"):
                reply = (
                    "Please search for tasks or Content Calendar (CC) items first, then I can export them to Excel, PDF, or Word Doc."
                    if lang == "english"
                    else "Export karva mate pehla koi tasks ke CC data pucho (e.g. 'Aaj na tasks batav'), pachi Excel / PDF / Doc download thai jase."
                )
                return AiChatResponse(
                    session_id=sid,
                    reply=reply,
                    follow_up_chips=[],
                )
            ext_label = {"excel": "Excel (.xlsx)", "pdf": "PDF (.pdf)", "doc": "Word (.doc)"}[export_fmt]
            reply = (
                f"Sure! Preparing your **{ext_label}** download with full captions and links."
                if lang == "english"
                else f"ચોક્કસ! તમારા data (full captions અને links સહિત) ની **{ext_label}** file download થઈ રહી છે."
            )
            payload = AiExportPayload(
                format=export_fmt,
                filename=last_export["filename"],
                title=last_export["title"],
                columns=last_export["columns"],
                rows=last_export["rows"],
            )
            history.append({"role": "user", "content": message})
            history.append({"role": "assistant", "content": reply})
            await set_cache(chat_key, {"history": history[-10:], "last_export": last_export}, ttl=86400)
            return AiChatResponse(
                session_id=sid,
                reply=reply,
                export_payload=payload,
                auto_download=True,
                cached=True,
                follow_up_chips=[],
            )

        # 2. Extract intent & check Redis query cache
        intent = await cls._parse_intent_with_llm(message, today, scope, history)
        module = str(intent.get("module") or "tasks")
        q_hash = hashlib.md5(
            json.dumps({"m": module, "i": intent, "d": today.isoformat()}, sort_keys=True).encode()
        ).hexdigest()[:12]
        ctx_key = f"ai:ctx:{emp_id}:{q_hash}"

        cached_flag = False
        result = await get_cache(ctx_key)
        if result is not None:
            cached_flag = True
            # Rehydrate Pydantic models
            result["items"] = [AiResultItem(**x) if isinstance(x, dict) else x for x in result.get("items", [])]
            result["actions"] = [AiActionLink(**x) if isinstance(x, dict) else x for x in result.get("actions", [])]
        else:
            if module == "content_calendar":
                result = await cls._query_content_calendar(intent, scope, today, message)
            elif module == "projects":
                result = await cls._query_projects(intent, scope)
            elif module in ("attendance", "leave"):
                result = await cls._query_attendance_or_leave(module, intent, scope, today)
            else:
                module = "tasks"
                result = await cls._query_tasks(intent, scope, today)

            serializable = {
                **result,
                "items": [i.model_dump() for i in result.get("items", [])],
                "actions": [a.model_dump() for a in result.get("actions", [])],
            }
            await set_cache(ctx_key, serializable, ttl=60)

        reply = cls._format_reply(lang, module, result, intent)
        export_payload = None
        export_dict = None
        if result.get("export_rows"):
            fname = f"HRMS_{module}_{today.isoformat()}"
            export_payload = AiExportPayload(
                format=None,
                filename=fname,
                title=f"HRMS {module.replace('_', ' ').title()} ({result.get('date_label', '')})",
                columns=result.get("export_columns", []),
                rows=result["export_rows"],
            )
            export_dict = export_payload.model_dump()

        history.append({"role": "user", "content": message})
        history.append({"role": "assistant", "content": reply})
        await set_cache(
            chat_key,
            {"history": history[-10:], "last_export": export_dict or last_export},
            ttl=86400,
        )

        chips: List[str] = []

        return AiChatResponse(
            session_id=sid,
            reply=reply,
            summary_stats={"total": result.get("total", 0), **(result.get("status_counts") or {})},
            items=result.get("items", [])[:25],
            actions=result.get("actions", []),
            export_payload=export_payload,
            auto_download=False,
            cached=cached_flag,
            follow_up_chips=chips,
        )

    @classmethod
    async def get_suggestions(cls, current_user: dict) -> Dict[str, Any]:
        scope = await cls.get_user_scope(current_user)
        suggestions = [
            "How many total tasks do I have today?",
            "Show this week's Shoot and Posting tasks",
        ]
        modules = ["Tasks"]
        if scope["can_read_projects"]:
            modules.append("Projects & CC")
            if scope["accessible_projects"]:
                sample_proj = scope["accessible_projects"][0]["name"]
                suggestions.append(f"Show this month's CC Reels/Posts for {sample_proj}")
            else:
                suggestions.append("Show my assigned projects list")
        if scope["can_read_attendance"]:
            modules.append("Attendance")
        if scope["can_read_leave"]:
            modules.append("Leave")
        return {
            "suggestions": suggestions,
            "role": scope["role"],
            "accessible_modules": modules,
        }

    @staticmethod
    async def clear_history(emp_id: str, session_id: str):
        await delete_cache(f"ai:chat:{emp_id}:{session_id}")
