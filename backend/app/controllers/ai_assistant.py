from fastapi import APIRouter, Depends, Query
from app.controllers.auth import get_current_employee
from app.schemas.ai_assistant import AiChatRequest, AiChatResponse, AiSuggestionsResponse
from app.services.ai_assistant import AiAssistantService

router = APIRouter(prefix="/ai", tags=["AI Assistant"])


@router.post("/chat", response_model=AiChatResponse)
async def ai_chat(
    payload: AiChatRequest,
    current_user: dict = Depends(get_current_employee),
):
    return await AiAssistantService.chat(
        message=payload.message,
        current_user=current_user,
        session_id=payload.session_id,
        target_date=payload.target_date,
    )


@router.get("/suggestions", response_model=AiSuggestionsResponse)
async def ai_suggestions(current_user: dict = Depends(get_current_employee)):
    return await AiAssistantService.get_suggestions(current_user)


@router.delete("/history/{session_id}")
async def clear_ai_history(
    session_id: str,
    current_user: dict = Depends(get_current_employee),
):
    emp_id = str(current_user.get("_id") or current_user.get("id") or "")
    await AiAssistantService.clear_history(emp_id, session_id)
    return {"status": "success", "message": "Chat history cleared"}
