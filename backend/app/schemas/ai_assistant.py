from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any


class AiChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    session_id: Optional[str] = None
    target_date: Optional[str] = None  # YYYY-MM-DD (defaults to today IST)


class AiActionLink(BaseModel):
    label: str
    url: str


class AiResultItem(BaseModel):
    id: str
    type: str  # "task" | "cc" | "project" | "attendance" | "leave"
    title: str
    subtitle: Optional[str] = None
    project_name: Optional[str] = None
    date: Optional[str] = None
    status: Optional[str] = None
    sub_category: Optional[str] = None
    content_type: Optional[str] = None
    assigned_to: Optional[str] = None
    caption: Optional[str] = None
    links: List[Dict[str, str]] = []
    action_url: str = "/tasks"


class AiExportPayload(BaseModel):
    format: Optional[str] = None  # "excel" | "pdf" | "doc" | None
    filename: str
    title: str
    columns: List[str]
    rows: List[Dict[str, Any]]


class AiChatResponse(BaseModel):
    session_id: str
    reply: str
    summary_stats: Dict[str, Any] = {}
    items: List[AiResultItem] = []
    actions: List[AiActionLink] = []
    export_payload: Optional[AiExportPayload] = None
    auto_download: bool = False
    cached: bool = False
    follow_up_chips: List[str] = []


class AiSuggestionsResponse(BaseModel):
    suggestions: List[str]
    role: str
    accessible_modules: List[str]
