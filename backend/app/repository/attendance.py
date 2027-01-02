from app.database.db import get_database
from bson import ObjectId
from typing import Optional, List, Dict, Any
from datetime import datetime

def serialize_mongo(data: Any) -> Any:
    if isinstance(data, list):
        return [serialize_mongo(item) for item in data]
    if isinstance(data, dict):
        res = {}
        for k, v in data.items():
            if isinstance(v, ObjectId):
                res[k] = str(v)
            elif isinstance(v, (dict, list)):
                res[k] = serialize_mongo(v)
            else:
                res[k] = v
        if "_id" in res:
            res["id"] = str(res["_id"])
            res["_id"] = str(res["_id"])
        return res
    if isinstance(data, ObjectId):
        return str(data)
    return data

class AttendanceRepository:
    collection_name = "attendance"

    @classmethod
    async def rename_task(cls, task_id: str, title: str) -> int:
        """Update the task title copied onto attendance records (current task + task history)."""
        collection = await cls.get_collection()
        current = await collection.update_many(
            {"current_task_id": task_id},
            {"$set": {"current_task_title": title}},
        )
        history = await collection.update_many(
            {"task_history.task_id": task_id},
            {"$set": {"task_history.$[t].task_title": title}},
            array_filters=[{"t.task_id": task_id}],
        )
        return current.modified_count + history.modified_count

    @classmethod
    async def get_collection(cls):
        db = get_database()
        return db[cls.collection_name]

    @classmethod
    async def get_last_record(cls, employee_id: str) -> Optional[Dict[str, Any]]:
        collection = await cls.get_collection()
        doc = await collection.find_one(
            {"employee_id": employee_id},
            sort=[("date", -1), ("_id", -1)]
        )
        return serialize_mongo(doc)

    @classmethod
    async def get_latest_pending_punch_out(cls, employee_id: str, before_date: str) -> Optional[Dict[str, Any]]:
        """Find the most recent attendance record before `before_date` that has an unclosed punch-in,
        skipping intervening On Leave / Holiday / Weekend / Absent records."""
        collection = await cls.get_collection()
        cursor = collection.find(
            {"employee_id": employee_id, "date": {"$lt": before_date}},
            sort=[("date", -1), ("_id", -1)],
            limit=30,
        )
        async for doc in cursor:
            punches = doc.get("punches") or []
            open_punch = next(
                (p for p in punches if p.get("check_in") and p.get("check_in") != "--" and (not p.get("check_out") or p.get("check_out") == "--")),
                None,
            )
            has_check_in = doc.get("check_in") and doc.get("check_in") != "--"
            has_check_out = doc.get("check_out") and doc.get("check_out") != "--"
            if open_punch or (has_check_in and not has_check_out):
                serialized = serialize_mongo(doc)
                if open_punch and (not serialized.get("check_in") or serialized.get("check_in") == "--"):
                    serialized["check_in"] = open_punch.get("check_in")
                return serialized
        return None

    @classmethod
    async def get_record_by_id(cls, record_id: str) -> Optional[Dict[str, Any]]:
        collection = await cls.get_collection()
        try:
            doc = await collection.find_one({"_id": ObjectId(record_id)})
        except Exception:
            doc = await collection.find_one({"id": record_id})
        return serialize_mongo(doc)

    @classmethod
    async def get_by_employee_and_date(cls, employee_id: str, date_str: str) -> Optional[Dict[str, Any]]:
        collection = await cls.get_collection()
        doc = await collection.find_one({"employee_id": employee_id, "date": date_str}, sort=[("_id", -1)])
        return serialize_mongo(doc)

    @classmethod
    async def create_record(cls, record_data: Dict[str, Any]) -> Dict[str, Any]:
        collection = await cls.get_collection()
        result = await collection.insert_one(record_data)
        record_data["id"] = str(result.inserted_id)
        record_data["_id"] = str(result.inserted_id)
        return serialize_mongo(record_data)

    @classmethod
    async def update_record(cls, record_id: str, update_fields: Dict[str, Any]) -> bool:
        collection = await cls.get_collection()
        try:
            filter_query = {"_id": ObjectId(record_id)}
        except Exception:
            filter_query = {"_id": record_id}
        result = await collection.update_one(filter_query, {"$set": update_fields})
        return result.modified_count > 0

    @classmethod
    async def get_records(
        cls,
        employee_id: Optional[str] = None,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        status: Optional[str] = None,
        page: Optional[int] = None,
        limit: Optional[int] = None
    ) -> List[Dict[str, Any]]:
        collection = await cls.get_collection()
        query: Dict[str, Any] = {}
        if employee_id:
            query["employee_id"] = employee_id
        if start_date and end_date:
            query["date"] = {"$gte": start_date, "$lte": end_date}
        elif start_date:
            query["date"] = {"$gte": start_date}
        elif end_date:
            query["date"] = {"$lte": end_date}
        if status and status != "All":
            if status == "Present":
                query["status"] = {"$in": ["Present", "Logged", "Active", "On Break"]}
            elif status in ("On Leave", "Leave"):
                query["status"] = {"$in": ["On Leave", "Leave", "Half Day"]}
            elif status == "Late":
                query["$or"] = [{"status": "Late"}, {"is_late": True}]
            else:
                query["status"] = status

        cursor = collection.find(query).sort("date", -1)
        if limit is not None and limit > 0:
            if page is not None and page > 1:
                cursor = cursor.skip((page - 1) * limit)
            cursor = cursor.limit(limit)

        records = []
        async for doc in cursor:
            records.append(serialize_mongo(doc))
        return records

    @classmethod
    async def upsert_leave_attendance(
        cls,
        employee_id: str,
        date_str: str,
        leave_type: str,
        employee_info: Dict[str, Any],
        is_half_day: bool = False,
        half_day_type: Optional[str] = None
    ) -> Dict[str, Any]:
        """Auto-creates or updates attendance when a leave request is approved."""
        collection = await cls.get_collection()
        existing = await collection.find_one({"employee_id": employee_id, "date": date_str})

        if is_half_day:
            remark = f"On Leave: {half_day_type or 'Half Day'} ({leave_type})"
            if existing:
                remarks_list = existing.get("remarks", [])
                if remark not in remarks_list:
                    remarks_list.append(remark)

                punches = existing.get("punches", [])
                has_active_punch = any(not p.get("check_out") or p.get("check_out") == "--" for p in punches) or (
                    existing.get("check_in") and existing.get("check_in") != "--" and (not existing.get("check_out") or existing.get("check_out") == "--")
                )
                current_st = existing.get("status")

                # If employee is actively working or on break, preserve their active status!
                new_status = current_st if (has_active_punch or current_st in ("Active", "Late", "On Break")) else "On Leave"

                await collection.update_one(
                    {"_id": existing["_id"]},
                    {"$set": {"remarks": remarks_list, "status": new_status}}
                )
                existing["remarks"] = remarks_list
                existing["status"] = new_status
                return serialize_mongo(existing)
            else:
                new_doc = {
                    "employee_id": employee_id,
                    "employee_name": employee_info.get("name", "Employee"),
                    "role": employee_info.get("role", "Staff"),
                    "department": employee_info.get("department", "General"),
                    "avatar": employee_info.get("avatar", ""),
                    "date": date_str,
                    "status": "On Leave",
                    "check_in": "--",
                    "check_out": "--",
                    "gross_seconds": 0,
                    "break_seconds": 0,
                    "net_work_seconds": 0,
                    "work_hours": "--",
                    "break_hours": "--",
                    "is_late": False,
                    "remarks": [remark],
                    "punches": [],
                    "breaks": [],
                    "created_at": datetime.utcnow().isoformat()
                }
                res = await collection.insert_one(new_doc)
                new_doc["id"] = str(res.inserted_id)
                new_doc["_id"] = str(res.inserted_id)
                return serialize_mongo(new_doc)
        else:
            # Full Day Leave
            remark = f"Auto-marked leave - {leave_type} approved"
            if existing:
                await collection.update_one(
                    {"_id": existing["_id"]},
                    {"$set": {
                        "status": "On Leave",
                        "check_in": "--",
                        "check_out": "--",
                        "work_hours": "--",
                        "gross_seconds": 0,
                        "break_seconds": 0,
                        "net_work_seconds": 0,
                        "remarks": [remark]
                    }}
                )
                existing["status"] = "On Leave"
                existing["work_hours"] = "--"
                existing["remarks"] = [remark]
                return serialize_mongo(existing)
            else:
                new_doc = {
                    "employee_id": employee_id,
                    "employee_name": employee_info.get("name", "Employee"),
                    "role": employee_info.get("role", "Staff"),
                    "department": employee_info.get("department", "General"),
                    "avatar": employee_info.get("avatar", ""),
                    "date": date_str,
                    "status": "On Leave",
                    "check_in": "--",
                    "check_out": "--",
                    "gross_seconds": 0,
                    "break_seconds": 0,
                    "net_work_seconds": 0,
                    "work_hours": "--",
                    "break_hours": "--",
                    "is_late": False,
                    "remarks": [remark],
                    "punches": [],
                    "breaks": [],
                    "created_at": datetime.utcnow().isoformat()
                }
                res = await collection.insert_one(new_doc)
                new_doc["id"] = str(res.inserted_id)
                new_doc["_id"] = str(res.inserted_id)
                return serialize_mongo(new_doc)

    @classmethod
    async def upsert_manual_attendance(
        cls,
        employee_id: str,
        date_str: str,
        status: str,
        employee_info: Dict[str, Any],
        check_in: Optional[str] = "09:30 AM",
        check_out: Optional[str] = "06:30 PM",
        remarks: Optional[str] = None
    ) -> Dict[str, Any]:
        """Manually mark attendance by HR/Admin for a specific employee and date."""
        collection = await cls.get_collection()
        existing = await collection.find_one({"employee_id": employee_id, "date": date_str})

        remark_text = remarks or "Marked manually by HR/Admin"
        is_working = status in ["Present", "Half Day"]

        gross_sec = 0
        if is_working and check_in and check_out:
            for fmt in ("%I:%M %p", "%I:%M%p", "%H:%M:%S", "%H:%M"):
                try:
                    t_in = datetime.strptime(check_in.strip(), fmt).time()
                    break
                except ValueError:
                    t_in = None
            for fmt in ("%I:%M %p", "%I:%M%p", "%H:%M:%S", "%H:%M"):
                try:
                    t_out = datetime.strptime(check_out.strip(), fmt).time()
                    break
                except ValueError:
                    t_out = None

            if t_in and t_out:
                today = datetime.today()
                dt_in = datetime.combine(today, t_in)
                dt_out = datetime.combine(today, t_out)
                diff = (dt_out - dt_in).total_seconds()
                gross_sec = max(0, int(diff))

        if gross_sec == 0 and is_working:
            gross_sec = 28800 if status == "Present" else 14400

        break_sec = existing.get("break_seconds", 0) if existing else 0
        net_sec = max(0, gross_sec - break_sec) if is_working else 0

        if is_working:
            hrs = net_sec // 3600
            mins = (net_sec % 3600) // 60
            work_hours = f"{hrs}h {mins}m"
        else:
            work_hours = "--"

        update_data = {
            "status": status,
            "check_in": check_in if is_working else "--",
            "check_out": check_out if is_working else "--",
            "work_hours": work_hours,
            "gross_seconds": gross_sec,
            "break_seconds": break_sec,
            "net_work_seconds": net_sec,
            "is_late": False,
            "remarks": [remark_text],
            "updated_at": datetime.utcnow().isoformat()
        }

        if existing:
            await collection.update_one({"_id": existing["_id"]}, {"$set": update_data})
            existing.update(update_data)
            return serialize_mongo(existing)
        else:
            new_doc = {
                "employee_id": employee_id,
                "employee_name": employee_info.get("name", "Employee"),
                "role": employee_info.get("role", "Staff"),
                "department": employee_info.get("department", "General"),
                "avatar": employee_info.get("avatar", ""),
                "date": date_str,
                "punches": [],
                "breaks": [],
                "created_at": datetime.utcnow().isoformat(),
                **update_data
            }
            res = await collection.insert_one(new_doc)
            new_doc["id"] = str(res.inserted_id)
            new_doc["_id"] = str(res.inserted_id)
            return serialize_mongo(new_doc)


