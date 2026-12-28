from fastapi import APIRouter, Depends, HTTPException, status, Query
import time
import asyncio
from typing import Optional

from datetime import date

from pydantic import BaseModel

from app.schemas.task import (

    TaskCreate, TaskUpdate, TaskResponse, TaskStatus, TaskPriority, TaskQuickAssign,

    TransferRequestPayload, DailyPlannerCreate, DailyPlannerUpdate, DailyPlannerResponse,

    WorkLogsDashboardResponse

)

from app.schemas.pagination import PaginatedResponse

from app.services.task import TaskService

from app.controllers.auth import get_current_employee

from app.redis.service import get_cache, set_cache, delete_cache, clear_pattern, make_list_key



class RejectReviewPayload(BaseModel):

    reason: Optional[str] = "Needs rework"



router = APIRouter(prefix="/tasks", tags=["Tasks"])
_last_cc_sync_time = 0.0



@router.get("/statuses", response_model=list[str])

async def get_task_statuses():

    return [s.value for s in TaskStatus]



@router.get("/priorities", response_model=list[str])

async def get_task_priorities():

    return [p.value for p in TaskPriority]



@router.get("/work-logs", response_model=WorkLogsDashboardResponse)

async def get_work_logs(

    date: Optional[str] = Query(None, description="Filter by date (YYYY-MM-DD, today, yesterday, this_week, this_month)"),

    start_date: Optional[str] = Query(None, description="Start date for range filter (YYYY-MM-DD)"),

    end_date: Optional[str] = Query(None, description="End date for range filter (YYYY-MM-DD)"),

    employee_id: Optional[str] = Query(None, description="Filter by specific employee ID"),

    department_id: Optional[str] = Query(None, description="Filter by department ID"),

    status: Optional[str] = Query(None, description="Filter by status (e.g., 'current_activity')"),

    current_user: dict = Depends(get_current_employee)

):

    from app.services.work_log import WorkLogService

    return await WorkLogService.get_work_logs_dashboard(

        date_str=date,

        start_date=start_date,

        end_date=end_date,

        filter_employee_id=employee_id,

        department_id=department_id,

        status=status,

        current_user=current_user

    )



@router.get("/daily-overview")

async def get_daily_overview(

    employee_id: Optional[str] = Query(None, description="Optional employee ID (Admins can use this to check others' tasks)"),

    current_user: dict = Depends(get_current_employee)

):

    emp_id = employee_id or str(current_user.get("_id") or current_user.get("id"))

    cache_key = f"tasks:daily_overview:{emp_id}"

    cached = await get_cache(cache_key)

    if cached is not None:

        return cached

    result = await TaskService.get_daily_overview(emp_id)

    await set_cache(cache_key, result, ttl=60)

    return result



@router.post("/daily-planner", response_model=DailyPlannerResponse)

async def create_daily_planner(data: DailyPlannerCreate, current_user: dict = Depends(get_current_employee)):

    emp_id = str(current_user.get("_id") or current_user.get("id"))

    from app.services.daily_planner import DailyPlannerService

    result = await DailyPlannerService.create_planner(emp_id, data)

    await clear_pattern(f"tasks:daily_overview:{emp_id}")

    return result



@router.put("/daily-planner", response_model=DailyPlannerResponse)

async def update_daily_planner(data: DailyPlannerUpdate, current_user: dict = Depends(get_current_employee)):

    emp_id = str(current_user.get("_id") or current_user.get("id"))

    from app.services.daily_planner import DailyPlannerService

    result = await DailyPlannerService.update_planner(emp_id, data)

    await clear_pattern(f"tasks:daily_overview:{emp_id}")

    return result



@router.get("/daily-planner", response_model=Optional[DailyPlannerResponse])

async def get_daily_planner(current_user: dict = Depends(get_current_employee)):

    emp_id = str(current_user.get("_id") or current_user.get("id"))

    from app.services.daily_planner import DailyPlannerService

    return await DailyPlannerService.get_planner_for_today(emp_id)



@router.post("", response_model=TaskResponse, status_code=status.HTTP_201_CREATED)

async def create_task(data: TaskCreate, current_user: dict = Depends(get_current_employee)):

    from app.repository.employee import EmployeeRepository

    assigned_by = str(current_user.get("_id") or current_user.get("id"))

    

    if not data.title or not data.title.strip():

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Task title is required.")

        

    if not data.assigned_to or not str(data.assigned_to).strip():

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Assignee is required. Please select an employee.")

        

    if not data.due_date:

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Due date is required. Please select a valid date.")

        

    emp = await EmployeeRepository.get_employee_by_id(data.assigned_to)

    if not emp:

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Assigned employee does not exist")

        

    created = await TaskService.create_task(data, assigned_by)

    await clear_pattern("tasks:*")

    if getattr(data.status, "value", data.status) == "inprogress":

        await _sync_punch_in_task(str(created["_id"]))

    return await TaskService.get_task_by_id(created["_id"])



@router.post("/quick-assign", response_model=list[TaskResponse], status_code=status.HTTP_201_CREATED)

async def quick_assign_tasks(data: list[TaskQuickAssign], current_user: dict = Depends(get_current_employee)):

    from app.repository.employee import EmployeeRepository

    assigned_by = str(current_user.get("_id") or current_user.get("id"))

    

    if not data:

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No tasks provided.")



    for idx, task in enumerate(data, 1):

        if not task.title or not task.title.strip():

            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Row {idx}: Task title is required.")

        if not task.assigned_to or not any(str(a).strip() for a in task.assigned_to):

            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Row {idx}: Assignee is required.")

        if not task.due_date:

            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Row {idx}: Due date is required.")



        for assignee in task.assigned_to:

            emp = await EmployeeRepository.get_employee_by_id(assignee)

            if not emp:

                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Assigned employee {assignee} does not exist")

                

    created_items = await TaskService.quick_assign_tasks(data, assigned_by)

    await clear_pattern("tasks:*")

    return created_items



@router.get("", response_model=PaginatedResponse[TaskResponse])

async def get_all_tasks(

    page: Optional[int] = Query(None, ge=1, description="Page number"),

    limit: Optional[int] = Query(None, ge=1, description="Items per page"),

    assigned_to: Optional[str] = Query(None, description="Filter by assigned_to employee ID"),

    assigned_by: Optional[str] = Query(None, description="Filter by assigned_by employee ID"),

    status: Optional[str] = Query(None, description="Filter by task status"),

    priority: Optional[str] = Query(None, description="Filter by task priority"),

    history_assigned_to: Optional[str] = Query(None, description="Filter by employee ID in transfer history as receiver"),

    history_assigned_by: Optional[str] = Query(None, description="Filter by employee ID in transfer history as sender"),

    project_id: Optional[str] = Query(None, description="Filter by project ID"),

    task_category: Optional[str] = Query(None, description="Filter by task category (e.g. Development)"),

    timeline_filter: Optional[str] = Query(None, description="Filter by timeline: today, pending, upcoming, overdue, client_issue"),

    target_date: Optional[str] = Query(None, description="Target reference date (YYYY-MM-DD) for timeline calculations"),

    department: Optional[str] = Query(None, description="Filter by department"),

    start_date: Optional[date] = Query(None, description="Start date (YYYY-MM-DD)"),

    end_date: Optional[date] = Query(None, description="End date (YYYY-MM-DD)"),

    search: Optional[str] = Query(None, description="Search by task title"),

    view: Optional[str] = Query("all", description="View scope: 'me' (My Tasks), 'team' (Team Tasks), or 'all'"),

    sub_category: Optional[str] = Query(None, description="Filter by creative stage / sub category (e.g. Script, Shoot)"),

    sort_by: Optional[str] = Query(None, description="Column to sort by (dueDate, title, status, priority, brandName)"),

    sort_order: Optional[str] = Query(None, description="Sort direction: asc or desc"),

    current_user: dict = Depends(get_current_employee)

):

    role = current_user.get("work_details", {}).get("system_role", "Employee")

    designation = current_user.get("work_details", {}).get("designation", "")

    user_dept = str(current_user.get("work_details", {}).get("department", "") or "").strip()

    emp_id = str(current_user.get("_id") or current_user.get("id"))

    

    # 0. Background sync for monthly CC tasks (throttled to once every 5 minutes)
    global _last_cc_sync_time
    now_ts = time.time()
    if now_ts - _last_cc_sync_time > 300:
        _last_cc_sync_time = now_ts
        from app.services.content import ContentService
        asyncio.create_task(ContentService.sync_monthly_cc_creation_tasks())

    # 1. Check Redis Cache

    cache_key = make_list_key(

        "tasks",

        page=page,

        limit=limit,

        assigned_to=assigned_to,

        assigned_by=assigned_by,

        status=status,

        priority=priority,

        history_assigned_to=history_assigned_to,

        history_assigned_by=history_assigned_by,

        project_id=project_id,

        task_category=task_category,

        timeline_filter=timeline_filter,

        target_date=target_date,

        department=department,

        start_date=start_date,

        end_date=end_date,

        search=search,

        view=view,

        sub_category=sub_category,

        sort_by=sort_by,

        sort_order=sort_order,

        user_id=emp_id,

        role=role,

        user_dept=user_dept

    )

    cached = await get_cache(cache_key)

    if cached is not None:

        return cached



    involved_emp_id = None

    team_employee_ids = None

    

    is_operational = "operation" in str(user_dept or "").strip().lower()

    is_admin_or_hr = role in ["Admin", "Subadmin", "HR"] or str(user_dept or "").strip().upper() == "HR" or is_operational

    

    is_my_tasks = (view == "me" or view == "my_tasks")
    is_assigned_by_me = (view == "assigned_by_me" or (assigned_by and str(assigned_by).strip() == str(emp_id).strip()))
    is_transfers_view = (view == "transfers")

    # Strict "My Tasks" handling: ONLY tasks where assigned_to == current employee
    if is_my_tasks:
        assigned_to = emp_id
        involved_emp_id = None
        team_employee_ids = None
        department = None
    elif is_assigned_by_me or (assigned_by and not is_admin_or_hr):
        if not assigned_by:
            assigned_by = emp_id
        # When viewing assigned_by, do not restrict assigned_to
        involved_emp_id = None
        team_employee_ids = None
    elif not is_admin_or_hr:
        desig_lower = str(designation or "").lower()
        is_leader = "team leader" in desig_lower or "head" in desig_lower

        if is_leader and view == "team":
            from app.repository.employee import EmployeeRepository
            dept_emps = await EmployeeRepository.get_all_employees(department=user_dept, limit=1000)
            team_employee_ids = [str(e["_id"]) for e in dept_emps.get("data", [])]
            if user_dept and user_dept.lower() == "creative":
                if "6abc98e2edafab0976cd60d4" not in team_employee_ids:
                    team_employee_ids.append("6abc98e2edafab0976cd60d4")

        elif view in ["all", "transfers"]:
            # All employees can view All Tasks and filter by department
            pass
        else:
            # When in personal view without all/team view requested
            if not assigned_to:
                assigned_to = emp_id
            involved_emp_id = None
            team_employee_ids = None



    # If department filter is explicitly requested (only for team/all views, never restrict My Tasks)

    if not is_my_tasks and department and department != "All":
        if department.lower() in ["other work", "other"]:
            team_employee_ids = None
        else:
            from app.repository.employee import EmployeeRepository
            dept_emps = await EmployeeRepository.get_all_employees(department=department, limit=1000)
            dept_emp_ids = [str(e["_id"]) for e in dept_emps.get("data", [])]
            if department.lower() == "creative":
                # Posting is a part of Creative even if assigned to Tanvi (HR)
                if "6abc98e2edafab0976cd60d4" not in dept_emp_ids:
                    dept_emp_ids.append("6abc98e2edafab0976cd60d4")
            if team_employee_ids is not None:
                team_employee_ids = list(set(team_employee_ids).intersection(set(dept_emp_ids)))
            else:
                team_employee_ids = dept_emp_ids



    result = await TaskService.get_all_tasks(

        is_deleted=False, 

        assigned_to=assigned_to, 

        assigned_by=assigned_by, 

        status=status, 

        priority=priority, 

        page=page, 

        limit=limit, 

        involved_emp_id=involved_emp_id,

        history_assigned_to=history_assigned_to,

        history_assigned_by=history_assigned_by,

        project_id=project_id,

        task_category=task_category,

        timeline_filter=timeline_filter,

        target_date=target_date,

        start_date=start_date,

        end_date=end_date,

        search=search,

        team_employee_ids=team_employee_ids,

        sub_category=sub_category,

        department=department,

        view=view,

        sort_by=sort_by,

        sort_order=sort_order

    )

    # Store in Redis (60s TTL)

    await set_cache(cache_key, result, ttl=60)

    return result



@router.get("/deleted", response_model=PaginatedResponse[TaskResponse])

async def get_deleted_tasks(

    page: Optional[int] = Query(None, ge=1),

    limit: Optional[int] = Query(None, ge=1),

    current_user: dict = Depends(get_current_employee)

):

    role = current_user.get("work_details", {}).get("system_role", "Employee")

    user_dept = str(current_user.get("work_details", {}).get("department", "") or "").strip().lower()

    user_desig = str(current_user.get("work_details", {}).get("designation", "") or "").strip().lower()

    is_operational = "operation" in user_dept or "operation" in str(role).lower() or "operation" in user_desig

    if role not in ["Admin", "Subadmin", "HR", "admin", "subadmin", "hr"] and user_dept not in ["hr", "human resources"] and not is_operational:

        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only Admin/HR can view deleted tasks")



    cache_key = make_list_key("tasks:deleted", page=page, limit=limit)

    cached = await get_cache(cache_key)

    if cached is not None:

        return cached



    result = await TaskService.get_all_tasks(is_deleted=True, page=page, limit=limit)

    await set_cache(cache_key, result, ttl=60)

    return result



@router.get("/stats")

async def get_task_stats(

    target_date: Optional[str] = Query(None, description="Target reference date (YYYY-MM-DD)"),

    view: Optional[str] = Query("all", description="View scope ('me', 'all')"),

    assigned_to: Optional[str] = Query(None, description="Filter by assigned_to employee ID"),

    assigned_by: Optional[str] = Query(None, description="Filter by assigned_by employee ID"),

    department: Optional[str] = Query(None, description="Filter by department"),

    task_category: Optional[str] = Query(None, description="Filter by task category"),

    sub_category: Optional[str] = Query(None, description="Filter by sub category"),

    project_id: Optional[str] = Query(None, description="Filter by project ID"),

    priority: Optional[str] = Query(None, description="Filter by priority"),

    search: Optional[str] = Query(None, description="Search term"),

    timeline_filter: Optional[str] = Query(None, description="Timeline filter ('today', 'overdue', 'upcoming', 'pending', 'client_issue', 'all')"),

    status: Optional[str] = Query(None, description="Status filter"),

    start_date: Optional[date] = Query(None, description="Start date (YYYY-MM-DD)"),

    end_date: Optional[date] = Query(None, description="End date (YYYY-MM-DD)"),

    current_user: dict = Depends(get_current_employee)

):

    role = current_user.get("work_details", {}).get("system_role", "Employee")

    designation = current_user.get("work_details", {}).get("designation", "")

    user_dept = str(current_user.get("work_details", {}).get("department", "") or "").strip()

    emp_id = str(current_user.get("_id") or current_user.get("id"))

    

    involved_emp_id = None

    team_employee_ids = None

    is_operational = "operation" in str(user_dept or "").strip().lower()

    is_admin_or_hr = role in ["Admin", "Subadmin", "HR"] or str(user_dept or "").strip().upper() == "HR" or is_operational



    is_my_tasks = (view == "me" or view == "my_tasks")
    is_assigned_by_me = (view == "assigned_by_me" or (assigned_by and str(assigned_by).strip() == str(emp_id).strip()))
    is_transfers_view = (view == "transfers")

    if is_my_tasks:
        assigned_to = emp_id
        involved_emp_id = None
        team_employee_ids = None
        department = None
    elif is_assigned_by_me or (assigned_by and not is_admin_or_hr):
        if not assigned_by:
            assigned_by = emp_id
        involved_emp_id = None
        team_employee_ids = None
    elif not is_admin_or_hr:
        desig_lower = str(designation or "").lower()
        is_leader = "team leader" in desig_lower or "head" in desig_lower

        if view in ["all", "transfers"]:
            # All employees can view All Tasks stats and filter by department
            pass
        elif is_leader:
            from app.repository.employee import EmployeeRepository
            dept_emps = await EmployeeRepository.get_all_employees(department=user_dept, limit=1000)
            dept_emp_ids = [str(e["_id"]) for e in dept_emps.get("data", [])]
            if user_dept and user_dept.lower() == "creative":
                if "6abc98e2edafab0976cd60d4" not in dept_emp_ids:
                    dept_emp_ids.append("6abc98e2edafab0976cd60d4")
            team_employee_ids = dept_emp_ids
        else:
            if not assigned_to:
                assigned_to = emp_id
            involved_emp_id = None
            team_employee_ids = None



    if not is_my_tasks and department and department != "All":
        if department.lower() in ["other work", "other"]:
            team_employee_ids = None
        else:
            from app.repository.employee import EmployeeRepository
            dept_emps = await EmployeeRepository.get_all_employees(department=department, limit=1000)
            dept_emp_ids = [str(e["_id"]) for e in dept_emps.get("data", [])]
            if department.lower() == "creative":
                if "6abc98e2edafab0976cd60d4" not in dept_emp_ids:
                    dept_emp_ids.append("6abc98e2edafab0976cd60d4")
            if team_employee_ids is not None:
                team_employee_ids = list(set(team_employee_ids).intersection(set(dept_emp_ids)))
            else:
                team_employee_ids = dept_emp_ids

    dept_key = department or 'all'
    team_key = f"team_{len(team_employee_ids)}" if team_employee_ids is not None else 'all'
    sd_key = start_date.isoformat() if start_date else 'all'
    ed_key = end_date.isoformat() if end_date else 'all'
    view_key = view or 'all'
    cache_key = f"tasks:stats:{involved_emp_id or 'all'}:{target_date or 'today'}:{assigned_to or 'all'}:{assigned_by or 'all'}:{task_category or 'all'}:{sub_category or 'all'}:{project_id or 'all'}:{priority or 'all'}:{search or ''}:{timeline_filter or 'all'}:{status or 'all'}:{dept_key}:{team_key}:{sd_key}:{ed_key}:{view_key}"

    cached = await get_cache(cache_key)
    if cached is not None:
        return cached

    result = await TaskService.get_task_stats(
        involved_emp_id=involved_emp_id,
        target_date=target_date,
        assigned_to=assigned_to,
        assigned_by=assigned_by,
        team_employee_ids=team_employee_ids,
        task_category=task_category,
        sub_category=sub_category,
        project_id=project_id,
        priority=priority,
        search=search,
        timeline_filter=timeline_filter,
        status=status,
        department=department,
        start_date=start_date,
        end_date=end_date,
        view=view,
    )

    await set_cache(cache_key, result, ttl=60)

    return result



@router.get("/{task_id}", response_model=TaskResponse)

async def get_task_by_id(task_id: str, current_user: dict = Depends(get_current_employee)):

    cache_key = f"tasks:item:{task_id}"

    item = await get_cache(cache_key)

    if item is None:

        item = await TaskService.get_task_by_id(task_id)

        if item and not item.get("is_deleted"):

            await set_cache(cache_key, item, ttl=120)



    if not item or item.get("is_deleted"):

        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")

        

    role = current_user.get("work_details", {}).get("system_role", "Employee")

    emp_id = str(current_user.get("_id") or current_user.get("id"))

    user_dept = str(current_user.get("work_details", {}).get("department", "") or "").strip().lower()

    designation = str(current_user.get("work_details", {}).get("designation", "")).lower()

    is_leader = "team leader" in designation or "head" in designation

    is_operational = "operation" in user_dept

    is_admin_or_hr = role in ["Admin", "Subadmin", "HR"] or str(user_dept or "").strip().upper() == "HR" or is_operational

    if not is_admin_or_hr and not is_leader:

        if item.get("assigned_to") != emp_id and item.get("assigned_by") != emp_id:

            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to view this task")

            

    return item



async def _sync_punch_in_task(task_id: str) -> None:

    try:

        from app.services.attendance import AttendanceService

        task = await TaskService.get_task_by_id(task_id)

        if task and task.get("assigned_to"):

            await AttendanceService.sync_task_started(str(task["assigned_to"]), task)

            await clear_pattern("attendance:*")

    except Exception as e:

        print(f"[TASK] Could not sync punch-in task {task_id}: {e}")



@router.put("/{task_id}", response_model=TaskResponse)

async def update_task(task_id: str, data: TaskUpdate, current_user: dict = Depends(get_current_employee)):

    item = await TaskService.get_task_by_id(task_id)

    if not item or item.get("is_deleted"):

        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")

        

    # Anyone who is assigned to or assigned by the task can update it.

    role = current_user.get("work_details", {}).get("system_role", "Employee")

    designation = str(current_user.get("work_details", {}).get("designation", "")).lower()

    emp_id = str(current_user.get("_id") or current_user.get("id"))

    user_dept = str(current_user.get("work_details", {}).get("department", "") or "").strip().lower()

    is_operational = "operation" in user_dept or "operation" in str(role).lower() or "operation" in designation

    if role not in ["Admin", "Subadmin", "HR", "admin", "subadmin", "hr"] and user_dept not in ["hr", "human resources"] and not is_operational:

        if item.get("assigned_to") != emp_id and item.get("assigned_by") != emp_id:

            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to update this task")

            

        if data.assigned_to and data.assigned_to != item.get("assigned_to"):

            if designation not in ["team leader", "head"] and data.assigned_to != emp_id:

                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You are only allowed to assign tasks to yourself.")

            

    if data.assigned_to is not None:

        from app.repository.employee import EmployeeRepository

        emp = await EmployeeRepository.get_employee_by_id(data.assigned_to)

        if not emp:

            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Assigned employee does not exist")

            

    updated = await TaskService.update_task(task_id, data, updater_id=emp_id)

    if not updated:

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Failed to update task")

        

    await clear_pattern("tasks:*")



    # Starting a task here also makes it the current task in the punch-in widget

    new_status = getattr(data.status, "value", data.status)

    if new_status == "inprogress" and item.get("status") != "inprogress":

        await _sync_punch_in_task(task_id)



    # Punch-in keeps a copy of the task title; keep it in step with the edit

    new_title = (data.title or "").strip() if data.title is not None else ""

    if new_title and new_title != (item.get("title") or ""):

        from app.repository.attendance import AttendanceRepository

        if await AttendanceRepository.rename_task(task_id, new_title):

            await clear_pattern("attendance:*")



    return await TaskService.get_task_by_id(task_id)



@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)

async def delete_task(task_id: str, current_user: dict = Depends(get_current_employee)):

    item = await TaskService.get_task_by_id(task_id)

    if not item or item.get("is_deleted"):

        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")

        

    role = current_user.get("work_details", {}).get("system_role", "Employee")

    designation = str(current_user.get("work_details", {}).get("designation", "") or "").strip().lower()

    emp_id = str(current_user.get("_id") or current_user.get("id"))

    user_dept = str(current_user.get("work_details", {}).get("department", "") or "").strip().lower()

    is_operational = "operation" in user_dept or "operation" in str(role).lower() or "operation" in designation

    # Allow task deletion if Admin/Subadmin/HR/Operational, or task creator,
    # or if it is a Content Calendar issue/pending task (associated with content_item_id)
    is_cc_issue = (
        bool(item.get("content_item_id"))
        and (
            bool(item.get("is_client_issue"))
            or bool(item.get("is_pending_issue"))
            or item.get("task_category") in ["Client Issue", "Pending"]
        )
    )

    if role not in ["Admin", "Subadmin", "HR", "admin", "subadmin", "hr"] and user_dept not in ["hr", "human resources"] and not is_operational and not is_cc_issue:
        # Only the creator/assigner can delete, not the assignee.
        if item.get("assigned_by") != emp_id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to delete this task")

            

    success = await TaskService.delete_task(task_id)

    if not success:

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Failed to delete task")



    await clear_pattern("tasks:*")



@router.post("/{task_id}/transfer/request", response_model=TaskResponse)

async def request_task_transfer(task_id: str, data: TransferRequestPayload, current_user: dict = Depends(get_current_employee)):

    item = await TaskService.get_task_by_id(task_id)

    if not item or item.get("is_deleted"):

        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")

        

    role = current_user.get("work_details", {}).get("system_role", "Employee")
    dept = str(current_user.get("work_details", {}).get("department", "") or current_user.get("department", "")).strip().lower()
    emp_id = str(current_user.get("_id") or current_user.get("id"))
    
    if role not in ["Admin", "Subadmin", "HR"] and "operation" not in dept:
        if item.get("assigned_to") != emp_id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only assigned employee can transfer this task")

            

    if item.get("transfer_request") and item["transfer_request"].get("status") == "pending":

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="A transfer request is already pending for this task")

        

    from app.repository.employee import EmployeeRepository

    emp_to = await EmployeeRepository.get_employee_by_id(data.requested_to)

    if not emp_to:

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Requested employee does not exist")

        

    updated = await TaskService.request_transfer(task_id, data.requested_to, emp_id, data.reason)

    if not updated:

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Failed to request transfer")



    await clear_pattern("tasks:*")



    try:

        from app.repository.notification import NotificationRepository

        task_title = item.get("title", "Task")

        sender_name = current_user.get("personal_info", {}).get("first_name") or current_user.get("name") or "A team member"

        sender_id = str(current_user.get("_id") or current_user.get("id"))

        reason_text = f" Reason: {data.reason}" if data.reason else ""

        await NotificationRepository.create_notification({

            "recipient_id": str(data.requested_to),

            "title": "Task Transfer Request",

            "message": f"{sender_name} requested to transfer task '{task_title}' to you.{reason_text}",

            "type": "task",

            "action_url": "/tasks?tab=transfers",

            "sender_id": sender_id,

            "is_read": False

        })

    except Exception as e:

        print(f"Error creating task transfer request notification: {e}")

        

    return await TaskService.get_task_by_id(task_id)



@router.post("/{task_id}/transfer/accept", response_model=TaskResponse)

async def accept_task_transfer(task_id: str, current_user: dict = Depends(get_current_employee)):

    item = await TaskService.get_task_by_id(task_id)

    if not item or item.get("is_deleted"):

        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")

        

    req = item.get("transfer_request")

    if not req or req.get("status") != "pending":

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No pending transfer request found")

        

    role = current_user.get("work_details", {}).get("system_role", "Employee")

    emp_id = str(current_user.get("_id") or current_user.get("id"))

    if role not in ["Admin", "Subadmin", "HR"] and req.get("requested_to") != emp_id:

        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the requested employee can accept this transfer")

        

    updated = await TaskService.accept_transfer(task_id, item)

    if not updated:

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Failed to accept transfer")



    await clear_pattern("tasks:*")



    try:

        from app.repository.notification import NotificationRepository

        task_title = item.get("title", "Task")

        accepter_name = current_user.get("personal_info", {}).get("first_name") or current_user.get("name") or "User"

        orig_requester = req.get("requested_by")

        if orig_requester:

            accepter_id = str(current_user.get("_id") or current_user.get("id"))

            await NotificationRepository.create_notification({

                "recipient_id": str(orig_requester),

                "title": "Task Transfer Accepted",

                "message": f"{accepter_name} accepted the transfer of task '{task_title}'.",

                "type": "task",

                "action_url": "/tasks",

                "sender_id": accepter_id,

                "is_read": False

            })

    except Exception as e:

        print(f"Error creating task transfer accept notification: {e}")

        

    return await TaskService.get_task_by_id(task_id)



@router.post("/{task_id}/transfer/reject", response_model=TaskResponse)

async def reject_task_transfer(task_id: str, current_user: dict = Depends(get_current_employee)):

    item = await TaskService.get_task_by_id(task_id)

    if not item or item.get("is_deleted"):

        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")

        

    req = item.get("transfer_request")

    if not req or req.get("status") != "pending":

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No pending transfer request found")

        

    role = current_user.get("work_details", {}).get("system_role", "Employee")

    emp_id = str(current_user.get("_id") or current_user.get("id"))

    

    if role not in ["Admin", "Subadmin", "HR"] and req.get("requested_to") != emp_id and req.get("requested_by") != emp_id:

        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to reject/cancel this transfer request")

        

    updated = await TaskService.reject_transfer(task_id, item)

    if not updated:

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Failed to reject transfer")



    await clear_pattern("tasks:*")



    try:

        from app.repository.notification import NotificationRepository

        task_title = item.get("title", "Task")

        rejecter_name = current_user.get("personal_info", {}).get("first_name") or current_user.get("name") or "User"

        orig_requester = req.get("requested_by")

        if orig_requester and orig_requester != emp_id:

            await NotificationRepository.create_notification({

                "recipient_id": str(orig_requester),

                "title": "Task Transfer Declined",

                "message": f"{rejecter_name} declined the transfer of task '{task_title}'.",

                "type": "task",

                "action_url": "/tasks",

                "sender_id": emp_id,

                "is_read": False

            })

    except Exception as e:

        print(f"Error creating task transfer reject notification: {e}")

        

    return await TaskService.get_task_by_id(task_id)



@router.post("/{task_id}/approve", response_model=TaskResponse)

async def approve_task(task_id: str, current_user: dict = Depends(get_current_employee)):

    item = await TaskService.get_task_by_id(task_id)

    if not item or item.get("is_deleted"):

        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")

        

    role = current_user.get("work_details", {}).get("system_role", "Employee")

    designation = str(current_user.get("work_details", {}).get("designation", "") or "").strip().lower()

    emp_id = str(current_user.get("_id") or current_user.get("id"))

    

    user_dept = str(current_user.get("work_details", {}).get("department", "") or "").strip().lower()

    is_operational = "operation" in user_dept or "operation" in str(role).lower() or "operation" in designation

    # Assigner or Admin/HR can approve

    if role not in ["Admin", "Subadmin", "HR", "admin", "subadmin", "hr"] and user_dept not in ["hr", "human resources"] and not is_operational and item.get("assigned_by") != emp_id:

        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the task assigner or Admin/HR can approve this task")

        

    updated = await TaskService.approve_task(task_id, emp_id)

    if not updated:

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Failed to approve task")



    await clear_pattern("tasks:*")

    return await TaskService.get_task_by_id(task_id)



@router.post("/{task_id}/reject-review", response_model=TaskResponse)

async def reject_review_task(task_id: str, data: Optional[RejectReviewPayload] = None, current_user: dict = Depends(get_current_employee)):

    item = await TaskService.get_task_by_id(task_id)

    if not item or item.get("is_deleted"):

        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")

        

    role = current_user.get("work_details", {}).get("system_role", "Employee")

    designation = str(current_user.get("work_details", {}).get("designation", "") or "").strip().lower()

    emp_id = str(current_user.get("_id") or current_user.get("id"))

    user_dept = str(current_user.get("work_details", {}).get("department", "") or "").strip().lower()

    is_operational = "operation" in user_dept or "operation" in str(role).lower() or "operation" in designation

    if role not in ["Admin", "Subadmin", "HR", "admin", "subadmin", "hr"] and user_dept not in ["hr", "human resources"] and not is_operational and item.get("assigned_by") != emp_id:

        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the task assigner or Admin/HR can reject review")

        

    reason = data.reason if data else "Needs rework"

    updated = await TaskService.reject_review(task_id, reason, rejector_id=emp_id)

    if not updated:

        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Failed to reject review")



    await clear_pattern("tasks:*")

    return await TaskService.get_task_by_id(task_id)

