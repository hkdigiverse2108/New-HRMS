from typing import Optional
from datetime import timedelta, datetime
from app.utils.date_utils import shift_sunday_date, shift_sunday_iso
from app.repository.content import ContentRepository
from app.repository.project import ProjectRepository
from app.repository.employee import EmployeeRepository
from app.schemas.content import ContentItemCreate, ContentItemUpdate, ContentTimelineSettings

class ContentService:
    @staticmethod
    async def _preload_employee_cache(items: list, emp_cache: dict):
        ids_to_fetch = set()
        for item in items:
            ap = item.get("approved_by")
            if ap and str(ap) not in emp_cache:
                ids_to_fetch.add(str(ap))
            bp = item.get("brand_person")
            if bp and len(str(bp)) == 24 and str(bp) not in emp_cache:
                ids_to_fetch.add(str(bp))
                
        if ids_to_fetch:
            from app.repository.employee import EmployeeRepository
            from bson import ObjectId
            valid_obj_ids = [ObjectId(x) for x in ids_to_fetch if ObjectId.is_valid(x)]
            if valid_obj_ids:
                collection = await EmployeeRepository.get_collection()
                async for emp in collection.find(
                    {"_id": {"$in": valid_obj_ids}},
                    {"_id": 1, "personal_info.first_name": 1, "personal_info.last_name": 1},
                ):
                    e_id = str(emp["_id"])
                    personal = emp.get("personal_info", {})
                    name = f"{personal.get('first_name', '')} {personal.get('last_name', '')}".strip() or "Employee"
                    emp_cache[e_id] = {"employee_name": name}
            for x in ids_to_fetch:
                if x not in emp_cache:
                    emp_cache[x] = {"employee_name": x}

    @staticmethod
    async def _populate_details(item: dict, emp_cache: dict):
        async def get_details(emp_id):
            if not emp_id:
                return None
            emp_id_str = str(emp_id)
            if emp_id_str not in emp_cache:
                emp = await EmployeeRepository.get_employee_by_id(emp_id_str)
                if emp:
                    personal = emp.get("personal_info", {})
                    name = f"{personal.get('first_name', '')} {personal.get('last_name', '')}".strip() or "Employee"
                    emp_cache[emp_id_str] = {"employee_name": name}
                else:
                    emp_cache[emp_id_str] = {"employee_name": emp_id_str}
            return emp_cache[emp_id_str]

        item["approved_by_details"] = await get_details(item.get("approved_by"))
        # brand_person could be an employee ID or just a text name. If it matches an employee, populate.
        # But commonly in this UI it's a selected user. Let's try to populate if it's an ObjectId string.
        brand_person = item.get("brand_person")
        if brand_person and len(brand_person) == 24:
            item["brand_person_details"] = await get_details(brand_person)
        else:
            item["brand_person_details"] = None

    @staticmethod
    async def get_settings(project_id: str):
        settings = await ContentRepository.get_settings(project_id)
        if not settings:
            if project_id != "global":
                global_settings = await ContentRepository.get_settings("global")
                if global_settings:
                    settings = dict(global_settings)
                    settings["project_id"] = project_id
                    settings["_id"] = "default"
                    return settings
            # Return default template
            default_settings = ContentTimelineSettings(project_id=project_id)
            settings = default_settings.model_dump()
            settings["_id"] = "default"
        return settings

    @staticmethod
    async def update_settings(project_id: str, settings_data: ContentTimelineSettings):
        data_dict = settings_data.model_dump(exclude_unset=True)
        res = await ContentRepository.update_settings(project_id, data_dict)
        import asyncio
        asyncio.create_task(ContentService.sync_monthly_cc_creation_tasks())
        return res

    @staticmethod
    async def sync_monthly_cc_creation_tasks():
        """
        Check active Creative projects and ensure a CC creation task
        is created for the assigned CC Creator when the current Content Calendar
        is nearing completion (based on the last scheduled date of CC items).

        Rules:
        - Only for active projects (not deleted, not archived, not on-hold/inactive).
        - Only for projects with an assigned CC Creator (creative_team.cc_creator).
        - Check the last scheduled date (last_date) of existing CC items for that project.
        - If (last_date - today).days <= cc_days_before (default 16 days) or if no CC items exist:
          -> Create or maintain the CC creation task assigned to creative_team.cc_creator.
        - Due date is the last_date of the current calendar (or today if overdue / no items).
        - If task was manually deleted by user (is_deleted: True), do NOT recreate it!
        - If task was already completed, do NOT duplicate it!
        - If an active task is already open, do NOT duplicate it (update assignee if CC Creator changed).
        - Non-intrusive: nobody's CC or workflow is blocked or stopped.
        """
        try:
            from app.database.db import get_database
            from app.schemas.task import TaskCreate
            from app.services.task import TaskService
            from datetime import datetime, date, timedelta
            import pytz

            db = get_database()
            if db is None:
                return

            tz = pytz.timezone("Asia/Kolkata")
            today = datetime.now(tz).date()

            def _parse_schedule_date(val):
                if not val:
                    return None
                if isinstance(val, datetime):
                    return val.date()
                if isinstance(val, date):
                    return val
                if isinstance(val, str):
                    val_clean = val.strip().split("T")[0]
                    try:
                        return datetime.strptime(val_clean, "%Y-%m-%d").date()
                    except Exception:
                        pass
                return None

            # Find active creative projects with a CC Creator assigned
            cursor = db["projects"].find({
                "is_deleted": {"$ne": True},
                "is_archived": {"$ne": True},
                "general.status": {"$nin": ["Inactive", "On Hold", "on-hold", "onhold", "Completed", "Cancelled", "Closed"]},
                "creative_team.cc_creator": {"$exists": True, "$ne": None, "$ne": ""}
            })
            active_projects = await cursor.to_list(length=1000)

            for project in active_projects:
                proj_id = str(project["_id"])
                cc_creator_id = str(project.get("creative_team", {}).get("cc_creator") or "").strip()
                if not cc_creator_id:
                    continue

                proj_name = (
                    project.get("general", {}).get("project_name")
                    or project.get("name")
                    or project.get("title")
                    or "Project"
                )

                settings_dict = await ContentService.get_settings(proj_id)
                cc_days_before = int(settings_dict.get("cc_days_before", 16) or 16)

                # Fetch all schedule_dates for this project to get the true last date
                items_cursor = db["content_items"].find(
                    {"project_id": proj_id, "is_deleted": {"$ne": True}},
                    {"schedule_date": 1}
                )
                dates = []
                async for item in items_cursor:
                    d = _parse_schedule_date(item.get("schedule_date"))
                    if d:
                        dates.append(d)

                last_date = max(dates) if dates else None
                last_date_str = last_date.strftime("%Y-%m-%d") if last_date else "initial"

                # Check if CC creation task should be triggered
                if last_date:
                    days_remaining = (last_date - today).days
                    # If more days remain than cc_days_before, current CC has plenty of content
                    if days_remaining > cc_days_before:
                        # Auto-complete any older open CC creation tasks for this project that had an earlier last_cc_date
                        await db["tasks"].update_many(
                            {
                                "project_id": proj_id,
                                "creative_role": "cc_creator",
                                "is_deleted": False,
                                "status": {"$nin": ["completed", "done"]},
                                "last_cc_date": {"$lt": last_date_str}
                            },
                            {"$set": {"status": "completed", "updated_at": datetime.utcnow()}}
                        )
                        continue

                # Query existing CC creation tasks for this project
                existing_tasks = await db["tasks"].find({
                    "project_id": proj_id,
                    "creative_role": "cc_creator",
                    "task_category": "SMM",
                    "sub_category": "Content Calendar"
                }).to_list(100)

                # 1. Check if a task for this specific last_cc_date already exists
                matching_task = next((t for t in existing_tasks if t.get("last_cc_date") == last_date_str), None)
                if matching_task:
                    # If user manually deleted this task, respect user's choice and DO NOT recreate
                    if matching_task.get("is_deleted"):
                        continue
                    # If already completed, do not duplicate
                    if matching_task.get("status") in ["completed", "done"]:
                        continue
                    # If open, ensure assigned_to matches current cc_creator
                    if matching_task.get("assigned_to") != cc_creator_id:
                        await db["tasks"].update_one(
                            {"_id": matching_task["_id"]},
                            {"$set": {"assigned_to": cc_creator_id, "updated_at": datetime.utcnow()}}
                        )
                    continue

                # 2. Check if ANY open CC creation task already exists for this project
                open_task = next((t for t in existing_tasks if not t.get("is_deleted") and t.get("status") not in ["completed", "done"]), None)
                if open_task:
                    due_date_val = shift_sunday_date(max(today, last_date) if last_date else today)
                    update_fields = {
                        "last_cc_date": last_date_str,
                        "due_date": due_date_val.strftime("%Y-%m-%d"),
                        "updated_at": datetime.utcnow()
                    }
                    if open_task.get("assigned_to") != cc_creator_id:
                        update_fields["assigned_to"] = cc_creator_id
                    await db["tasks"].update_one(
                        {"_id": open_task["_id"]},
                        {"$set": update_fields}
                    )
                    continue

                # 3. Create the new CC creation task
                due_date_val = shift_sunday_date(max(today, last_date) if last_date else today)
                task_title = f"📅 Create Content Calendar: {proj_name}"
                if last_date:
                    task_desc = f"Plan and create new Content Calendar posting ideas for {proj_name}. Current calendar ends on {last_date_str} ({cc_days_before} days threshold)."
                else:
                    task_desc = f"Plan and create initial Content Calendar for {proj_name}."

                task_create = TaskCreate(
                    title=task_title,
                    assigned_to=cc_creator_id,
                    due_date=due_date_val,
                    task_category="SMM",
                    sub_category="Content Calendar",
                    project_id=proj_id,
                    creative_role="cc_creator",
                    description=task_desc
                )
                assigned_by = (
                    project.get("created_by")
                    or project.get("assigned_employee_id")
                    or "6aaa2a034b106fd0c7cac04d"
                )
                created_task = await TaskService.create_task(task_create, str(assigned_by))
                if created_task:
                    created_id = created_task.id if hasattr(created_task, "id") else (created_task.get("_id") or created_task.get("id"))
                    from bson import ObjectId
                    task_obj_id = ObjectId(str(created_id)) if ObjectId.is_valid(str(created_id)) else created_id
                    await db["tasks"].update_one(
                        {"_id": task_obj_id},
                        {"$set": {"last_cc_date": last_date_str, "is_auto": True}}
                    )
        except Exception as e:
            import logging
            logging.getLogger("hrms.content").warning(f"Error in sync_monthly_cc_creation_tasks: {e}")

    @staticmethod
    async def _sync_tasks_for_content(item_id: str, item_data: dict, project: dict, current_user_id: Optional[str] = None, existing_item: Optional[dict] = None):
        team = project.get("creative_team")
        if not team:
            return
            
        topic_title_val = str(item_data.get("topic_title") or "").strip()
        topic_desc_val = str(item_data.get("topic_description") or item_data.get("concept") or "").strip()

        if topic_title_val and topic_title_val.lower() not in ["untitled", "untitled idea", "none"]:
            topic = topic_title_val
        elif topic_desc_val and topic_desc_val.lower() not in ["untitled", "untitled idea", "none"]:
            topic = topic_desc_val
        elif topic_title_val:
            topic = topic_title_val
        elif topic_desc_val:
            topic = topic_desc_val
        else:
            topic = "Untitled Idea"
        content_type = item_data.get("content_type", "Content")
        is_post_type = content_type in ["Post", "Carousel", "Story"]
        
        def _is_not_required(val) -> bool:
            if not val:
                return False
            if isinstance(val, dict):
                lnk = str(val.get("link") or "").strip().lower()
                st = str(val.get("status") or "").strip().lower()
                for s in [lnk, st]:
                    if not s:
                        continue
                    if s in [
                        "not required", "not req", "not_required", "not-required",
                        "no need", "no needed", "no script", "no req", "none required",
                        "client provide", "clinet provide"
                    ] or "not required" in s or "no need" in s or "no script" in s or "client provide" in s or "clinet provide" in s:
                        return True
                return False
            s = str(val).strip().lower()
            return (
                s in [
                    "not required", "not req", "not_required", "not-required",
                    "no need", "no needed", "no script", "no req", "none required",
                    "client provide", "clinet provide"
                ]
                or "not required" in s
                or "no need" in s
                or "no script" in s
                or "client provide" in s
                or "clinet provide" in s
            )

        def _check_has_content(val):
            """
            Check if a deliverable stage actually has content/link submitted.
            If link is empty or placeholder ('-', '--', 'n/a', 'none', 'null'), it is pending.
            If a valid link is submitted or status is 'Done'/'Completed', it is completed.
            """
            if val is None:
                return False
            if isinstance(val, dict):
                st = str(val.get("status") or "").strip().lower()
                if st in ["done", "completed"]:
                    return True
                lnk = str(val.get("link") or "").strip()
                if not lnk or lnk.lower() in ["-", "--", "---", "n/a", "none", "null"]:
                    return False
                return True
            s = str(val).strip()
            if not s or s.lower() in ["-", "--", "---", "n/a", "none", "null"]:
                return False
            return True

        def _is_role_not_required(role: str) -> bool:
            if is_post_type and role == "reel_editing":
                return True
            if content_type == "Reel" and role == "post_graphics":
                return True
            if role == "scripting":
                return _is_not_required(item_data.get("script"))
            if role == "shoot_videography":
                return _is_not_required(item_data.get("shoot"))
            if role == "thumbnail":
                return _is_not_required(item_data.get("thumbnail"))
            if role in ["reel_editing", "post_graphics"]:
                return _is_not_required(item_data.get("editing"))
            if role == "caption":
                return _is_not_required(item_data.get("caption_text")) or _is_not_required(item_data.get("caption"))
            if role == "approval_qc":
                return _is_not_required(item_data.get("approval_status"))
            if role == "posting_publisher":
                return _is_not_required(item_data.get("instagram_link"))
            return False

        roles_mapping = {
            "scripting": {"date_field": ["script", "date"], "is_completed": lambda d: _check_has_content(d.get("script")), "title": f"Scripting - {topic} ({content_type})"},
            "reel_editing": {"date_field": ["editing", "date"], "is_completed": lambda d: _check_has_content(d.get("editing")), "title": f"Editing - {topic} ({content_type})"},
            "post_graphics": {"date_field": ["editing", "date"], "is_completed": lambda d: _check_has_content(d.get("editing")), "title": f"Graphics - {topic} ({content_type})"},
            "shoot_videography": {"date_field": ["shoot", "date"], "is_completed": lambda d: _check_has_content(d.get("shoot")), "title": f"Shoot - {topic} ({content_type})"},
            "thumbnail": {"date_field": ["thumbnail", "date"], "is_completed": lambda d: _check_has_content(d.get("thumbnail")), "title": f"Thumbnail - {topic} ({content_type})"},
            "approval_qc": {"date_field": ["caption_date"], "is_completed": lambda d: str(d.get("approval_status") or "").strip().lower() == "approved", "title": f"Approval/QC - {topic} ({content_type})"},
            "posting_publisher": {"date_field": ["schedule_date"], "is_completed": lambda d: _check_has_content(d.get("instagram_link")) or _check_has_content(d.get("actual_posting_date")), "title": f"Posting - {topic} ({content_type})"},
            "caption": {"date_field": ["caption_date"], "is_completed": lambda d: _check_has_content(d.get("caption_text")) or _check_has_content(d.get("caption")), "title": f"Caption - {topic} ({content_type})"}
        }

        role_to_subcat = {
            "scripting": "Script",
            "shoot_videography": "Shoot",
            "reel_editing": "Editing",
            "post_graphics": "Post/Graphics",
            "thumbnail": "Thumbnail",
            "caption": "Caption",
            "approval_qc": "Approval",
            "posting_publisher": "Posting",
        }
        
        from app.services.task import TaskService
        from app.schemas.task import TaskCreate
        from app.repository.task import TaskRepository
        from app.database.db import get_database
        from datetime import datetime
        
        db = get_database()
        task_col = db["tasks"]

        def _normalize_issue_stage(role_or_subcat: str) -> str:
            s = (role_or_subcat or "").strip().lower()
            if "script" in s: return "Script"
            if "shoot" in s or "video" in s: return "Shoot"
            if "edit" in s or "reel" in s: return "Editing"
            if "post" in s and "graphic" in s: return "Post/Graphics"
            if "graphic" in s: return "Post/Graphics"
            if "posting" in s or "publish" in s: return "Posting"
            if "caption" in s: return "Caption"
            if "thumb" in s: return "Thumbnail"
            if "approval" in s or "brand" in s or "qc" in s: return "Approval"
            return (role_or_subcat or "").strip().title() or "General"

        # Pre-compute which stages currently have an active Client Issue / Pending issue
        raw_issues_pre = item_data.get("issues") or []
        latest_pre_by_stage = {}
        for idx, iss in enumerate(raw_issues_pre):
            if isinstance(iss, str):
                is_url = iss.startswith("http://") or iss.startswith("https://")
                iss_lower = iss.strip().lower()
                role_guess = "Posting" if is_url else "Shoot"
                if not is_url:
                    if "edit" in iss_lower: role_guess = "Editing"
                    elif "shoot" in iss_lower: role_guess = "Shoot"
                    elif "script" in iss_lower: role_guess = "Script"
                    elif "thumb" in iss_lower: role_guess = "Thumbnail"
                    elif "caption" in iss_lower: role_guess = "Caption"
                    elif "post" in iss_lower: role_guess = "Posting"
                is_ignorable = is_url or iss_lower in ["done", "completed", "resolved", "schedule", "scheduled", "ok", "okay"]
                latest_pre_by_stage[_normalize_issue_stage(role_guess)] = {
                    "text": iss,
                    "issueType": "normal" if is_ignorable else "client_issue",
                    "isClientIssue": not is_ignorable,
                    "isPending": False,
                }
            elif isinstance(iss, dict):
                stg = _normalize_issue_stage(iss.get("role") or iss.get("sub_category") or "Shoot")
                latest_pre_by_stage[stg] = iss

        active_issue_stages = set()
        for stg, iss in latest_pre_by_stage.items():
            itype = iss.get("issueType")
            is_active = (
                itype in ("client_issue", "pending")
                or (itype is None and (iss.get("isClientIssue") is True or iss.get("isPending") is True))
            )
            clean_txt = str(iss.get("text") or "").strip().lower()
            if clean_txt in ["done", "completed", "resolved", "schedule", "scheduled", "ok", "okay"]:
                is_active = False
            if is_active:
                active_issue_stages.add(stg)

        for role, mapping in roles_mapping.items():
            # If stage is Not Required, DELETE any existing task and DO NOT create any new task!
            if _is_role_not_required(role):
                await task_col.update_many(
                    {"content_item_id": str(item_id), "creative_role": role, "is_deleted": False},
                    {"$set": {"is_deleted": True, "updated_at": datetime.utcnow()}}
                )
                continue

            emp_id = team.get(role)
            # If a role is not assigned in creative_team (e.g. Approval on ErthGlow), DO NOT create or retain ghost task!
            if not emp_id or not str(emp_id).strip():
                await task_col.update_many(
                    {"content_item_id": str(item_id), "creative_role": role, "is_deleted": False},
                    {"$set": {"is_deleted": True, "updated_at": datetime.utcnow()}}
                )
                continue

            is_completed = mapping["is_completed"](item_data)
            stage_subcat = role_to_subcat.get(role, "")
            is_blocked_by_issue = (
                not is_completed
                and (
                    stage_subcat in active_issue_stages
                    or (role == "posting_publisher" and len(active_issue_stages) > 0)
                )
            )
            if is_blocked_by_issue:
                # Suppress active Todo task while this stage (or Posting blocked by any CC issue) has an open Client Issue / Pending issue
                await task_col.update_many(
                    {
                        "content_item_id": str(item_id),
                        "creative_role": role,
                        "is_deleted": False,
                        "status": {"$nin": ["completed", "done"]},
                    },
                    {"$set": {"is_deleted": True, "updated_at": datetime.utcnow()}}
                )
                continue
                
            date_val = item_data
            for key in mapping["date_field"]:
                if isinstance(date_val, dict):
                    date_val = date_val.get(key)
                else:
                    date_val = None
                    break
            date_str = None
            if isinstance(date_val, str):
                date_str = date_val.split("T")[0]
            elif hasattr(date_val, "isoformat"):
                date_str = date_val.isoformat().split("T")[0]

            # Find all active tasks for this content item and role (regardless of status)
            tasks_cursor = task_col.find({
                "content_item_id": str(item_id),
                "creative_role": role,
                "is_deleted": False
            }).sort("created_at", 1)
            matching_tasks = await tasks_cursor.to_list(length=100)

            task = None
            if matching_tasks:
                completed_tasks = [t for t in matching_tasks if t.get("status") in ["completed", "done"]]
                if completed_tasks:
                    task = completed_tasks[0]
                    redundant_tasks = [t for t in matching_tasks if str(t["_id"]) != str(task["_id"])]
                else:
                    task = matching_tasks[0]
                    redundant_tasks = matching_tasks[1:]

                if redundant_tasks:
                    dup_ids = [t["_id"] for t in redundant_tasks]
                    await task_col.update_many(
                        {"_id": {"$in": dup_ids}},
                        {"$set": {"is_deleted": True, "updated_at": datetime.utcnow()}}
                    )
            
            # Use the current user who triggered the action, or fallback to 'system'
            assigned_by = current_user_id
            if not assigned_by or assigned_by == "system":
                cc_creator = team.get("cc_creator")
                if cc_creator and str(cc_creator).strip():
                    assigned_by = str(cc_creator).strip()
                elif item_data.get("brand_person"):
                    assigned_by = str(item_data.get("brand_person")).strip()
                elif project.get("assigned_employee_id"):
                    assigned_by = str(project.get("assigned_employee_id")).strip()
                elif project.get("created_by"):
                    assigned_by = str(project.get("created_by")).strip()
                else:
                    assigned_by = "6aaa2a034b106fd0c7cac04d"
            
            # Determine link / deliverable for this specific role
            stage_link_key = None
            new_stage_val = None
            old_stage_val = None

            if role == "posting_publisher":
                stage_link_key = "postingLinkOfIg"
                new_stage_val = item_data.get("instagram_link")
                old_stage_val = existing_item.get("instagram_link") if existing_item else None
            elif role in ["reel_editing", "post_graphics"]:
                stage_link_key = "finalReelLink" if content_type == "Reel" else "finalPostLink"
                new_stage_val = (item_data.get("editing") or {}).get("link") if isinstance(item_data.get("editing"), dict) else None
                old_stage_val = (existing_item.get("editing") or {}).get("link") if existing_item and isinstance(existing_item.get("editing"), dict) else None
            elif role == "scripting":
                stage_link_key = "scriptLink"
                new_stage_val = (item_data.get("script") or {}).get("link") if isinstance(item_data.get("script"), dict) else None
                old_stage_val = (existing_item.get("script") or {}).get("link") if existing_item and isinstance(existing_item.get("script"), dict) else None
            elif role == "shoot_videography":
                stage_link_key = "shootLink"
                new_stage_val = (item_data.get("shoot") or {}).get("link") if isinstance(item_data.get("shoot"), dict) else None
                old_stage_val = (existing_item.get("shoot") or {}).get("link") if existing_item and isinstance(existing_item.get("shoot"), dict) else None
            elif role == "thumbnail":
                stage_link_key = "thumbnailLink"
                new_stage_val = (item_data.get("thumbnail") or {}).get("link") if isinstance(item_data.get("thumbnail"), dict) else None
                old_stage_val = (existing_item.get("thumbnail") or {}).get("link") if existing_item and isinstance(existing_item.get("thumbnail"), dict) else None
            elif role == "caption":
                stage_link_key = "caption"
                new_stage_val = item_data.get("caption_text") or ((item_data.get("caption") or {}).get("link") if isinstance(item_data.get("caption"), dict) else None)
                old_stage_val = existing_item.get("caption_text") if existing_item else None

            if task:
                task_id = str(task["_id"])
                update_payload = {}
                task_changes = []
                status_changed_desc = None
                
                new_title = mapping.get("title")
                if new_title and task.get("title") != new_title:
                    update_payload["title"] = new_title
                shifted_date_str = shift_sunday_iso(date_str) if date_str else date_str
                if shifted_date_str and task.get("due_date") != shifted_date_str:
                    update_payload["due_date"] = shifted_date_str
                if not task.get("sub_category"):
                    update_payload["sub_category"] = role_to_subcat.get(role, "General")
                if task.get("assigned_to") != emp_id:
                    update_payload["assigned_to"] = emp_id

                # Link change check
                if stage_link_key and str(old_stage_val or "").strip() != str(new_stage_val or "").strip():
                    if old_stage_val:
                        task_changes.append(f"• '{stage_link_key}' changed from '{old_stage_val}' to '{new_stage_val or ''}'")
                    else:
                        task_changes.append(f"• '{stage_link_key}' changed to '{new_stage_val or ''}'")
                    
                    creative = dict(task.get("creative_details") or {})
                    creative["link"] = new_stage_val
                    creative["stage"] = role
                    creative[stage_link_key] = new_stage_val
                    update_payload["creative_details"] = creative
                elif stage_link_key and new_stage_val and not (task.get("creative_details") or {}).get("link"):
                    creative = dict(task.get("creative_details") or {})
                    creative["link"] = new_stage_val
                    creative["stage"] = role
                    creative[stage_link_key] = new_stage_val
                    update_payload["creative_details"] = creative

                # Remark change check
                old_rem = existing_item.get("remark") if existing_item else None
                new_rem = item_data.get("remark")
                if str(old_rem or "").strip() != str(new_rem or "").strip():
                    if old_rem:
                        task_changes.append(f"• 'remark' changed from '{old_rem}' to '{new_rem or ''}'")
                    else:
                        task_changes.append(f"• 'remark' changed to '{new_rem or ''}'")
                    creative = dict(task.get("creative_details") or (update_payload.get("creative_details") or {}))
                    creative["remark"] = new_rem
                    update_payload["creative_details"] = creative
                    
                # Status change check
                if is_completed and task.get("status") not in ["completed", "done"]:
                    update_payload["status"] = "completed"
                    status_changed_desc = f"• 'status' changed from '{task.get('status', 'todo')}' to 'completed' (Link uploaded in Content Calendar)"
                elif not is_completed and task.get("status") in ["completed", "done"]:
                    update_payload["status"] = "todo"
                    status_changed_desc = f"• 'status' changed from 'completed' to 'todo' (Link removed in Content Calendar)"

                # Other fields changes
                for up_k in ["title", "due_date", "sub_category", "assigned_to"]:
                    if up_k in update_payload:
                        old_v = task.get(up_k)
                        new_v = update_payload[up_k]
                        if str(old_v or "") != str(new_v or ""):
                            task_changes.append(f"• '{up_k}' changed to '{new_v}' (Content Calendar Sync)")
                    
                if update_payload or task_changes or status_changed_desc:
                    now = datetime.utcnow()
                    act_history = list(task.get("activity_history") or [])
                    if status_changed_desc:
                        act_history.append({
                            "action": "status_changed",
                            "performed_by": assigned_by,
                            "timestamp": now,
                            "details": status_changed_desc
                        })
                    if task_changes:
                        act_history.append({
                            "action": "updated",
                            "performed_by": assigned_by,
                            "timestamp": now,
                            "details": "\n".join(task_changes)
                        })
                    update_payload["activity_history"] = act_history
                    await TaskRepository.update(task_id, update_payload)
            else:
                # If stage is already completed / has valid link or content, DO NOT recreate a new task!
                if is_completed:
                    continue

                # Create new task
                from datetime import date as py_date
                if isinstance(date_val, (py_date, datetime)):
                    due_date_obj = date_val if isinstance(date_val, py_date) and not isinstance(date_val, datetime) else date_val.date()
                    due_date_obj = shift_sunday_date(due_date_obj)
                elif date_str:
                    due_date_obj = shift_sunday_date(datetime.strptime(date_str, "%Y-%m-%d").date())
                else:
                    due_date_obj = None
                    
                creative = {
                    "link": new_stage_val,
                    "stage": role
                }
                if stage_link_key:
                    creative[stage_link_key] = new_stage_val
                if item_data.get("remark"):
                    creative["remark"] = item_data.get("remark")

                task_create = TaskCreate(
                    title=mapping["title"],
                    assigned_to=emp_id,
                    due_date=due_date_obj,
                    task_category="SMM",
                    sub_category=role_to_subcat.get(role, "General"),
                    content_item_id=str(item_id),
                    project_id=str(project.get("_id")),
                    creative_role=role,
                    creative_details=creative,
                    status="completed" if is_completed else "todo"
                )
                await TaskService.create_task(task_create, assigned_by)

        # --- Content Calendar Issue Tasks Synchronization (Audio 24 & 26) ---
        # Ensure each stage (Script, Shoot, Editing, Post/Graphics, Caption, Thumbnail, Approval, Posting)
        # has at most ONE active issue task in Task Management.
        # If an issue was removed or marked as normal/resolved in CC, soft-delete any issue tasks for that stage!
        # If an issue exists, ensure exactly ONE task exists and soft-delete any older redundant duplicates!
        def _normalize_issue_stage(role_or_subcat: str) -> str:
            s = (role_or_subcat or "").strip().lower()
            if "script" in s: return "Script"
            if "shoot" in s or "video" in s: return "Shoot"
            if "edit" in s or "reel" in s: return "Editing"
            if "post" in s and "graphic" in s: return "Post/Graphics"
            if "graphic" in s: return "Post/Graphics"
            if "posting" in s or "publish" in s: return "Posting"
            if "caption" in s: return "Caption"
            if "thumb" in s: return "Thumbnail"
            if "approval" in s or "brand" in s or "qc" in s: return "Approval"
            return (role_or_subcat or "").strip().title() or "General"

        raw_issues = item_data.get("issues") or []
        normalized_issues = []
        for idx, iss in enumerate(raw_issues):
            if isinstance(iss, str):
                is_url = iss.startswith("http://") or iss.startswith("https://")
                iss_lower = iss.strip().lower()
                role_guess = "Posting" if is_url else "Shoot"
                if not is_url:
                    if "edit" in iss_lower: role_guess = "Editing"
                    elif "shoot" in iss_lower: role_guess = "Shoot"
                    elif "script" in iss_lower: role_guess = "Script"
                    elif "thumb" in iss_lower: role_guess = "Thumbnail"
                    elif "caption" in iss_lower: role_guess = "Caption"
                    elif "post" in iss_lower: role_guess = "Posting"
                is_ignorable = is_url or iss_lower in ["done", "completed", "resolved", "schedule", "scheduled", "ok", "okay"]
                normalized_issues.append({
                    "id": f"iss-{idx}",
                    "text": iss,
                    "role": role_guess,
                    "author": "Team",
                    "isClientIssue": not is_ignorable,
                    "isPending": False,
                    "issueType": "normal" if is_ignorable else "client_issue"
                })
            elif isinstance(iss, dict):
                normalized_issues.append(dict(iss))

        # Group by normalized stage: only the latest issue for each stage determines its active state
        latest_by_stage = {}
        for iss in normalized_issues:
            stg = _normalize_issue_stage(iss.get("role") or iss.get("sub_category") or "Shoot")
            latest_by_stage[stg] = iss

        # Find all active issue tasks for this content item
        existing_issue_tasks_cursor = task_col.find({
            "content_item_id": str(item_id),
            "is_deleted": False,
            "$or": [
                {"task_category": {"$in": ["Client Issue", "Pending"]}},
                {"is_client_issue": True},
                {"is_pending_issue": True},
                {"title": {"$regex": r"^\[(client issue|pending)\]", "$options": "i"}}
            ]
        }).sort("created_at", -1)
        existing_issue_tasks = await existing_issue_tasks_cursor.to_list(length=100)

        existing_tasks_by_stage = {}
        for et in existing_issue_tasks:
            stg = _normalize_issue_stage(et.get("sub_category") or et.get("role") or "")
            if not stg or stg == "General":
                t_lower = (et.get("title") or "").lower()
                for known in ["Script", "Shoot", "Editing", "Post/Graphics", "Caption", "Thumbnail", "Approval", "Posting"]:
                    if f"({known.lower()})" in t_lower or f"({known.lower()}ing)" in t_lower:
                        stg = known
                        break
            stg = _normalize_issue_stage(stg)
            existing_tasks_by_stage.setdefault(stg, []).append(et)

        all_stages = set(list(latest_by_stage.keys()) + list(existing_tasks_by_stage.keys()))
        for stg in all_stages:
            target_issue = latest_by_stage.get(stg)
            stage_tasks = existing_tasks_by_stage.get(stg, [])
            
            is_client = False
            is_pending = False
            if target_issue:
                itype = target_issue.get("issueType")
                if itype == "client_issue":
                    is_client = True
                elif itype == "pending":
                    is_pending = True
                elif target_issue.get("isClientIssue") is True:
                    is_client = True
                elif target_issue.get("isPending") is True:
                    is_pending = True

            clean_text = str(target_issue.get("text") or "").strip() if target_issue else ""
            if clean_text.lower() in ["done", "completed", "resolved", "schedule", "scheduled", "ok", "okay"]:
                is_client = False
                is_pending = False

            if is_client or is_pending:
                topic_title = topic or "Content Idea"
                task_title = f"[{'Client Issue' if is_client else 'Pending'}] {topic_title} ({stg}): {clean_text}"
                task_desc = f"{'Client Issue' if is_client else 'Pending Task'} reported from Content Calendar ({project.get('name') or project.get('title') or 'Project'} - {topic_title})\nRole/Phase: {stg}\nRemark: \"{clean_text}\""
                
                role_key_mapping = {
                    "Script": "scripting",
                    "Shoot": "shoot_videography",
                    "Editing": "reel_editing",
                    "Post/Graphics": "post_graphics",
                    "Thumbnail": "thumbnail",
                    "Caption": "caption",
                    "Approval": "approval_qc",
                    "Posting": "posting_publisher"
                }
                stage_emp = team.get(role_key_mapping.get(stg, "")) or target_issue.get("authorId") or assigned_by

                if stage_tasks:
                    primary_task = stage_tasks[0]
                    redundant_tasks = stage_tasks[1:]

                    await task_col.update_one(
                        {"_id": primary_task["_id"]},
                        {"$set": {
                            "title": task_title,
                            "description": task_desc,
                            "task_category": "Client Issue" if is_client else "Pending",
                            "sub_category": stg,
                            "is_client_issue": is_client,
                            "is_pending_issue": is_pending,
                            "reason_for_pending": clean_text,
                            "priority": "high" if is_client else "medium",
                            "status": "todo",
                            "assigned_to": str(stage_emp) if stage_emp else str(primary_task.get("assigned_to")),
                            "updated_at": datetime.utcnow()
                        }}
                    )
                    if redundant_tasks:
                        await task_col.update_many(
                            {"_id": {"$in": [t["_id"] for t in redundant_tasks]}},
                            {"$set": {"is_deleted": True, "updated_at": datetime.utcnow()}}
                        )
                    target_issue["taskId"] = str(primary_task["_id"])
                else:
                    today_str = datetime.utcnow().strftime("%Y-%m-%d")
                    new_task_doc = {
                        "title": task_title,
                        "description": task_desc,
                        "status": "todo",
                        "priority": "high" if is_client else "medium",
                        "due_date": today_str,
                        "assigned_to": str(stage_emp) if stage_emp else "6aaa2a034b106fd0c7cac04d",
                        "assigned_by": assigned_by,
                        "created_by": assigned_by,
                        "task_category": "Client Issue" if is_client else "Pending",
                        "sub_category": stg,
                        "content_item_id": str(item_id),
                        "project_id": str(project.get("_id")),
                        "is_client_issue": is_client,
                        "is_pending_issue": is_pending,
                        "reason_for_pending": clean_text,
                        "activity_history": [{
                            "action": "created",
                            "performed_by": assigned_by,
                            "timestamp": datetime.utcnow(),
                            "details": "Client Issue / Pending task created from Content Calendar"
                        }],
                        "created_at": datetime.utcnow(),
                        "updated_at": datetime.utcnow(),
                        "is_deleted": False
                    }
                    ins = await task_col.insert_one(new_task_doc)
                    target_issue["taskId"] = str(ins.inserted_id)
            else:
                if stage_tasks:
                    await task_col.update_many(
                        {"_id": {"$in": [t["_id"] for t in stage_tasks]}},
                        {"$set": {"is_deleted": True, "updated_at": datetime.utcnow()}}
                    )

        # Update content item if issues array was enriched with taskIds or converted from strings
        if normalized_issues != raw_issues:
            from bson import ObjectId
            content_col = db["content_items"]
            await content_col.update_one(
                {"_id": ObjectId(item_id)},
                {"$set": {"issues": normalized_issues, "updated_at": datetime.utcnow()}}
            )

        from app.redis.service import clear_pattern
        await clear_pattern("tasks:*")

    @staticmethod
    async def create_content(project_id: str, data: ContentItemCreate, current_user_id: Optional[str] = None):
        project = await ProjectRepository.get_by_id(project_id)
        if not project:
            return None
            
        import json
        insert_data = json.loads(data.model_dump_json(exclude_unset=True))
        insert_data["project_id"] = project_id
        
        # Auto-population
        settings_dict = await ContentService.get_settings(project_id)
        settings = ContentTimelineSettings(**settings_dict)
        
        schedule_date = data.schedule_date
        
        # Safely auto-populate dates only if they are not provided by the user
        for stage, offset in [
            ("script", settings.script_days_before),
            ("shoot", settings.shoot_days_before),
            ("editing", settings.editing_graphics_days_before),
            ("thumbnail", settings.thumbnail_days_before)
        ]:
            if stage not in insert_data:
                insert_data[stage] = {}
            if insert_data[stage].get("date") is None:
                insert_data[stage]["date"] = shift_sunday_date(schedule_date - timedelta(days=offset)).isoformat()
                
        if insert_data.get("caption_date") is None:
            insert_data["caption_date"] = shift_sunday_date(schedule_date - timedelta(days=settings.approval_days_before)).isoformat()

        # For static Post deliverables, default Script, Shoot, Thumbnail to "Not Required"
        if insert_data.get("content_type") in ["Post", "Carousel", "Story"]:
            for stg in ["script", "shoot", "thumbnail"]:
                if stg not in insert_data:
                    insert_data[stg] = {}
                if not insert_data[stg].get("link"):
                    insert_data[stg]["link"] = "Not Required"


        user_name = "Admin"
        lookup_uid = current_user_id
        if not lookup_uid and existing_item and existing_item.get("project_id"):
            from app.services.project import ProjectService
            proj_obj = await ProjectService.get_project_by_id(existing_item["project_id"])
            if proj_obj:
                lookup_uid = (proj_obj.get("creative_team") or {}).get("cc_creator") or proj_obj.get("assigned_employee_id")
        if lookup_uid:
            from app.repository.employee import EmployeeRepository
            emp = await EmployeeRepository.get_employee_by_id(str(lookup_uid))
            if emp:
                personal = emp.get("personal_info", {})
                first = (personal.get("first_name") or "").strip()
                last = (personal.get("last_name") or "").strip()
                user_name = f"{first} {last}".strip() or emp.get("name") or "Admin"


        insert_data["logs"] = [{
            "userName": user_name,
            "action": "Row created",
            "timestamp": datetime.utcnow().isoformat(),
            "details": "Initial entry created"
        }]

        created_item = await ContentRepository.create(insert_data)
        if created_item:
            item_id = str(created_item["_id"])
            await ContentService._sync_tasks_for_content(item_id, insert_data, project, current_user_id)
            
            # Log Creation
            if current_user_id:
                from app.services.activity import ActivityService, ActivityAction
                topic = insert_data.get("topic_title", "Untitled")
                await ActivityService.log_activity(
                    project_id=project_id,
                    action=ActivityAction.CREATED_CONTENT,
                    description=f"Created content idea '{topic}'",
                    performed_by=current_user_id
                )
                
            await ProjectRepository.update(project_id, {"has_content_calendar": True})

            # Auto-complete pending CC creation task if new content was added extending the calendar
            if insert_data.get("schedule_date"):
                sched_dt_str = str(insert_data.get("schedule_date")).split("T")[0]
                from app.database.db import get_database
                _db = get_database()
                if _db is not None:
                    open_tasks = await _db["tasks"].find({
                        "project_id": str(project_id),
                        "creative_role": "cc_creator",
                        "is_deleted": False,
                        "status": {"$nin": ["completed", "done"]}
                    }).to_list(20)
                    for ot in open_tasks:
                        last_cc = ot.get("last_cc_date")
                        if not last_cc or last_cc == "initial" or sched_dt_str >= str(last_cc):
                            await _db["tasks"].update_one(
                                {"_id": ot["_id"]},
                                {"$set": {"status": "completed", "updated_at": datetime.utcnow()}}
                            )
                
        return created_item

    @staticmethod
    async def get_all_content(
        project_id: str,
        content_type: Optional[list] = None, 
        status: Optional[list] = None, 
        month: Optional[int] = None,
        year: Optional[int] = None,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        page: Optional[int] = None, 
        limit: Optional[int] = None
    ):
        import asyncio
        pipeline = [
            {"$match": {"project_id": project_id, "is_deleted": False}},
            {"$group": {
                "_id": None,
                "first_date": {"$min": "$schedule_date"},
                "last_date": {"$max": "$schedule_date"}
            }}
        ]

        async def _get_date_bounds():
            cursor = ContentRepository._collection.aggregate(pipeline) if hasattr(ContentRepository, '_collection') and ContentRepository._collection is not None else None
            if cursor is None:
                collection = await ContentRepository.get_collection()
                cursor = collection.aggregate(pipeline)
            return [doc async for doc in cursor]

        result, dates = await asyncio.gather(
            ContentRepository.get_all(project_id, content_type, status, month, year, start_date, end_date, page, limit),
            _get_date_bounds(),
        )

        emp_cache = {}
        items = result.get("data", [])
        await ContentService._preload_employee_cache(items, emp_cache)
        for item in items:
            await ContentService._populate_details(item, emp_cache)
            
        if dates:
            result["start_date"] = dates[0].get("first_date")
            result["end_date"] = dates[0].get("last_date")
        else:
            result["start_date"] = None
            result["end_date"] = None
            
        return result

    @staticmethod
    async def get_content_by_id(item_id: str):
        item = await ContentRepository.get_by_id(item_id)
        if item:
            emp_cache = {}
            await ContentService._populate_details(item, emp_cache)
        return item

    @staticmethod
    async def update_content(item_id: str, update_data: ContentItemUpdate, current_user_id: Optional[str] = None):
        import json
        data_dict = json.loads(update_data.model_dump_json(exclude_unset=True))
        
        # Compare existing_item with data_dict for Activity Logging & locking rules
        existing_item = await ContentRepository.get_by_id(item_id)
        
        # Auto-publish if Instagram link or actual posting date is provided and approval_status not explicitly provided
        has_new_ig = bool(data_dict.get("instagram_link") and str(data_dict["instagram_link"]).strip() not in ["", "-", "not required"])
        has_new_post_date = bool(data_dict.get("actual_posting_date"))
        if (has_new_ig or has_new_post_date) and "approval_status" not in data_dict:
            data_dict["approval_status"] = "Published"

        # If approval_status changes to Approved, set approved_by
        if "approval_status" in data_dict:
            if data_dict["approval_status"] == "Approved":
                if "approved_by" not in data_dict and current_user_id:
                    data_dict["approved_by"] = current_user_id
            elif data_dict["approval_status"] in ["In Progress", "To Do", "In Review", "Pending Approval"]:
                if "approved_by" not in data_dict:
                    data_dict["approved_by"] = None

        # Automatic Stage Dates Shift on schedule_date change
        if existing_item and "schedule_date" in data_dict:
            old_sched_str = str(existing_item.get("schedule_date") or "").split("T")[0]
            new_sched_str = str(data_dict.get("schedule_date") or "").split("T")[0]
            if old_sched_str and new_sched_str and old_sched_str != new_sched_str:
                try:
                    from datetime import datetime as dt_cls, timedelta
                    old_dt = dt_cls.strptime(old_sched_str, "%Y-%m-%d").date()
                    new_dt = dt_cls.strptime(new_sched_str, "%Y-%m-%d").date()
                    delta_days = (new_dt - old_dt).days

                    project_id = existing_item.get("project_id") or data_dict.get("project_id")
                    settings_dict = await ContentService.get_settings(project_id)
                    settings = ContentTimelineSettings(**settings_dict)

                    def _shift_stage_date(old_date_val, default_offset_days: int) -> str:
                        if old_date_val:
                            try:
                                ods = str(old_date_val).split("T")[0]
                                od = dt_cls.strptime(ods, "%Y-%m-%d").date()
                                shifted = od + timedelta(days=delta_days)
                                if shifted <= new_dt:
                                    return shift_sunday_date(shifted).isoformat()
                            except Exception:
                                pass
                        return shift_sunday_date(new_dt - timedelta(days=default_offset_days)).isoformat()

                    # 1. Script Date
                    old_sc_date = (existing_item.get("script") or {}).get("date")
                    new_sc_date = data_dict.get("script", {}).get("date") if isinstance(data_dict.get("script"), dict) else None
                    sc_dict = dict(data_dict.get("script") or existing_item.get("script") or {})
                    if not new_sc_date or new_sc_date == old_sc_date or str(new_sc_date).split("T")[0] > new_sched_str:
                        sc_dict["date"] = _shift_stage_date(old_sc_date, settings.script_days_before)
                        data_dict["script"] = sc_dict

                    # 2. Shoot Date
                    old_sh_date = (existing_item.get("shoot") or {}).get("date")
                    new_sh_date = data_dict.get("shoot", {}).get("date") if isinstance(data_dict.get("shoot"), dict) else None
                    sh_dict = dict(data_dict.get("shoot") or existing_item.get("shoot") or {})
                    if not new_sh_date or new_sh_date == old_sh_date or str(new_sh_date).split("T")[0] > new_sched_str:
                        sh_dict["date"] = _shift_stage_date(old_sh_date, settings.shoot_days_before)
                        data_dict["shoot"] = sh_dict

                    # 3. Editing Date
                    old_ed_date = (existing_item.get("editing") or {}).get("date")
                    new_ed_date = data_dict.get("editing", {}).get("date") if isinstance(data_dict.get("editing"), dict) else None
                    ed_dict = dict(data_dict.get("editing") or existing_item.get("editing") or {})
                    if not new_ed_date or new_ed_date == old_ed_date or str(new_ed_date).split("T")[0] > new_sched_str:
                        ed_dict["date"] = _shift_stage_date(old_ed_date, settings.editing_graphics_days_before)
                        data_dict["editing"] = ed_dict

                    # 4. Thumbnail Date
                    old_th_date = (existing_item.get("thumbnail") or {}).get("date")
                    new_th_date = data_dict.get("thumbnail", {}).get("date") if isinstance(data_dict.get("thumbnail"), dict) else None
                    th_dict = dict(data_dict.get("thumbnail") or existing_item.get("thumbnail") or {})
                    if not new_th_date or new_th_date == old_th_date or str(new_th_date).split("T")[0] > new_sched_str:
                        th_dict["date"] = _shift_stage_date(old_th_date, settings.thumbnail_days_before)
                        data_dict["thumbnail"] = th_dict

                    # 5. Caption Date
                    old_cp_date = existing_item.get("caption_date")
                    new_cp_date = data_dict.get("caption_date")
                    if not new_cp_date or new_cp_date == old_cp_date or str(new_cp_date).split("T")[0] > new_sched_str:
                        data_dict["caption_date"] = _shift_stage_date(old_cp_date, settings.approval_days_before)

                except Exception as e:
                    import logging
                    logging.getLogger("hrms.content").error(f"Error shifting content stage dates on schedule_date change: {e}")
        if current_user_id and existing_item:
            from app.services.activity import ActivityService, ActivityAction
            topic = existing_item.get("topic_title", "Untitled")
            
            changes = []
            
            # Compare top-level fields
            if "schedule_date" in data_dict and data_dict["schedule_date"] != existing_item.get("schedule_date"):
                changes.append(f"schedule date to {data_dict['schedule_date']}")
            if "approval_status" in data_dict and data_dict["approval_status"] != existing_item.get("approval_status"):
                changes.append(f"status to '{data_dict['approval_status']}'")
            if "caption_text" in data_dict and data_dict["caption_text"] != existing_item.get("caption_text"):
                changes.append("caption text")
            if "instagram_link" in data_dict and data_dict["instagram_link"] != existing_item.get("instagram_link"):
                changes.append("Instagram link")
                
            # Compare nested stage fields (script, shoot, editing, thumbnail)
            for stage in ["script", "shoot", "editing", "thumbnail"]:
                if stage in data_dict:
                    old_stage = existing_item.get(stage, {})
                    new_stage = data_dict[stage]
                    if new_stage.get("link") and new_stage.get("link") != old_stage.get("link"):
                        changes.append(f"{stage} link")
                    if new_stage.get("date") and new_stage.get("date") != old_stage.get("date"):
                        changes.append(f"{stage} date")

            # Check if issues changed
            if "issues" in data_dict:
                def _normalize_issue(iss):
                    if isinstance(iss, dict):
                        return iss.get("text") or iss.get("id") or str(iss)
                    return str(iss)
                old_issues = {_normalize_issue(i) for i in (existing_item.get("issues") or [])}
                new_issues = {_normalize_issue(i) for i in (data_dict.get("issues") or [])}
                added_issues = new_issues - old_issues
                for issue in added_issues:
                    desc = f"Added issue '{issue}' on content idea '{topic}'"
                    await ActivityService.log_activity(
                        project_id=existing_item["project_id"],
                        action=ActivityAction.LOGGED_ISSUE,
                        description=desc,
                        performed_by=current_user_id
                    )
                    
            if changes:
                desc = f"Updated {', '.join(changes)} for content idea '{topic}'"
                await ActivityService.log_activity(
                    project_id=existing_item["project_id"],
                    action=ActivityAction.UPDATED_CONTENT,
                    description=desc,
                    performed_by=current_user_id
                )
                    
        # 1. Content Calendar Row Activity History logging on Content Item itself
        user_name = "Admin"
        lookup_uid = current_user_id
        if not lookup_uid and existing_item and existing_item.get("project_id"):
            from app.services.project import ProjectService
            proj_obj = await ProjectService.get_project_by_id(existing_item["project_id"])
            if proj_obj:
                lookup_uid = (proj_obj.get("creative_team") or {}).get("cc_creator") or proj_obj.get("assigned_employee_id")
        if lookup_uid:
            from app.repository.employee import EmployeeRepository
            emp = await EmployeeRepository.get_employee_by_id(str(lookup_uid))
            if emp:
                personal = emp.get("personal_info", {})
                first = (personal.get("first_name") or "").strip()
                last = (personal.get("last_name") or "").strip()
                user_name = f"{first} {last}".strip() or emp.get("name") or "Admin"


        if existing_item:
            row_changes = []
            
            # Instagram posting link
            if "instagram_link" in data_dict:
                old_ig = existing_item.get("instagram_link") or ""
                new_ig = data_dict.get("instagram_link") or ""
                if old_ig != new_ig:
                    row_changes.append(f"• 'postingLinkOfIg' changed to '{new_ig}'")
                    
            # Editing link
            if "editing" in data_dict and isinstance(data_dict["editing"], dict):
                old_ed = (existing_item.get("editing") or {}).get("link") or ""
                new_ed = (data_dict.get("editing") or {}).get("link") or ""
                if old_ed != new_ed:
                    row_changes.append(f"• 'finalReelLink' changed to '{new_ed}'")

            # Script link
            if "script" in data_dict and isinstance(data_dict["script"], dict):
                old_sc = (existing_item.get("script") or {}).get("link") or ""
                new_sc = (data_dict.get("script") or {}).get("link") or ""
                if old_sc != new_sc:
                    row_changes.append(f"• 'scriptLink' changed to '{new_sc}'")

            # Shoot link
            if "shoot" in data_dict and isinstance(data_dict["shoot"], dict):
                old_sh = (existing_item.get("shoot") or {}).get("link") or ""
                new_sh = (data_dict.get("shoot") or {}).get("link") or ""
                if old_sh != new_sh:
                    row_changes.append(f"• 'shootLink' changed to '{new_sh}'")

            # Thumbnail link
            if "thumbnail" in data_dict and isinstance(data_dict["thumbnail"], dict):
                old_th = (existing_item.get("thumbnail") or {}).get("link") or ""
                new_th = (data_dict.get("thumbnail") or {}).get("link") or ""
                if old_th != new_th:
                    row_changes.append(f"• 'thumbnailLink' changed to '{new_th}'")

            # Caption text
            if "caption_text" in data_dict:
                old_cp = existing_item.get("caption_text") or ""
                new_cp = data_dict.get("caption_text") or ""
                if old_cp != new_cp:
                    row_changes.append(f"• 'caption' changed to '{new_cp}'")

            # Remark
            if "remark" in data_dict:
                old_rm = existing_item.get("remark") or ""
                new_rm = data_dict.get("remark") or ""
                if old_rm != new_rm:
                    row_changes.append(f"• 'remark' changed to '{new_rm}'")

            # Dates & Topic
            if "schedule_date" in data_dict and str(data_dict["schedule_date"]) != str(existing_item.get("schedule_date")):
                row_changes.append(f"• 'schedule_date' changed to '{data_dict['schedule_date']}'")
            if "approval_status" in data_dict and str(data_dict["approval_status"]) != str(existing_item.get("approval_status")):
                row_changes.append(f"• 'approval_status' changed to '{data_dict['approval_status']}'")

            if row_changes:
                now_iso = datetime.utcnow().isoformat()
                logs = list(existing_item.get("logs") or [])
                logs.append({
                    "userName": user_name,
                    "action": "Row updated",
                    "timestamp": now_iso,
                    "details": "\n".join(row_changes)
                })
                data_dict["logs"] = logs

                # Track deliverable revisions (V1, V2...) when media/copy changes
                deliverable_changes = [
                    c for c in row_changes
                    if any(k in c for k in ["'finalReelLink'", "'thumbnailLink'", "'caption'", "'final_post_link'", "'final_reel_link'"])
                ]
                if not deliverable_changes and ("final_post_link" in data_dict or "final_reel_link" in data_dict or "carousel_images" in data_dict):
                    for fld in ["final_post_link", "final_reel_link", "carousel_images"]:
                        if fld in data_dict and data_dict[fld] != existing_item.get(fld):
                            deliverable_changes.append(f"• '{fld}' updated")
                if deliverable_changes:
                    revisions = list(existing_item.get("revisions") or [])
                    ver_num = len(revisions) + 1
                    revisions.append({
                        "version": f"V{ver_num}",
                        "timestamp": now_iso,
                        "updated_by": user_name,
                        "changes": deliverable_changes,
                        "caption_snapshot": data_dict.get("caption_text") if "caption_text" in data_dict else existing_item.get("caption_text", ""),
                        "editing_link": (data_dict.get("editing") or {}).get("link") if isinstance(data_dict.get("editing"), dict) else (existing_item.get("editing") or {}).get("link", ""),
                    })
                    data_dict["revisions"] = revisions

        updated_item = await ContentRepository.update(item_id, data_dict)
        if updated_item:
            from app.services.project import ProjectService
            project = await ProjectService.get_project_by_id(updated_item.get("project_id"))
            if project:
                await ContentService._sync_tasks_for_content(item_id, updated_item, project, current_user_id, existing_item=existing_item)
        return updated_item

    @staticmethod
    async def delete_content(item_id: str, current_user_id: Optional[str] = None):
        existing = await ContentRepository.get_by_id(item_id)
        deleted = await ContentRepository.soft_delete(item_id)
        
        if deleted:
            from app.database.db import get_database
            from datetime import datetime
            from app.redis.service import clear_pattern
            db = get_database()
            await db["tasks"].update_many(
                {"content_item_id": item_id},
                {"$set": {"is_deleted": True, "updated_at": datetime.utcnow()}}
            )
            await clear_pattern("tasks:*")

        if deleted and existing and current_user_id:
            from app.services.activity import ActivityService, ActivityAction
            topic = existing.get("topic_title", "Untitled")
            await ActivityService.log_activity(
                project_id=existing["project_id"],
                action=ActivityAction.DELETED_CONTENT,
                description=f"Deleted content idea '{topic}'",
                performed_by=current_user_id
            )
            
            project_id = existing["project_id"]
            count = await ContentRepository.count_by_project_id(project_id)
            if count == 0:
                from app.repository.project import ProjectRepository
                await ProjectRepository.update(project_id, {"has_content_calendar": False})
                
        return deleted
