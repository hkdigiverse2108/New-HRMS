import json
import re
import time
import uuid
from typing import Any, Dict, List, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel

from app.controllers.auth import get_current_employee
from app.redis.service import delete_cache, get_cache, set_cache
from app.services.websocket_manager import manager

router = APIRouter(prefix="/music", tags=["Office Music"])

MUSIC_STATE_KEY = "office:music:state"
MUSIC_TTL_SECONDS = 43200  # 12 hours ephemeral Redis storage (no DB persistence)

_YT_ID_PATTERNS = [
    re.compile(r"(?:v=|/v/|youtu\.be/|/embed/|/shorts/|/live/)([a-zA-Z0-9_-]{11})"),
    re.compile(r"^([a-zA-Z0-9_-]{11})$"),
]


def _default_state() -> Dict[str, Any]:
    return {
        "host_user_id": None,
        "host_name": None,
        "host_tab_id": None,
        "host_active": False,
        "is_playing": False,
        "current_track": None,
        "queue": [],
        "volume": 80,
        "updated_at": time.time(),
    }


def _extract_youtube_id(raw: str) -> Optional[str]:
    text = (raw or "").strip()
    if not text:
        return None
    for pat in _YT_ID_PATTERNS:
        m = pat.search(text)
        if m:
            return m.group(1)
    return None


def _emp_identity(current_user: dict) -> tuple[str, str]:
    uid = str(current_user.get("_id") or current_user.get("id") or "")
    pi = current_user.get("personal_info") or {}
    name = (
        f"{pi.get('first_name', '')} {pi.get('last_name', '')}".strip()
        or current_user.get("name")
        or "Employee"
    )
    return uid, name


async def _fetch_youtube_title(video_id: str, fallback: Optional[str] = None) -> str:
    if fallback and fallback.strip():
        return fallback.strip()[:120]
    try:
        oembed_url = f"https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v={video_id}&format=json"
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(oembed_url)
            if resp.status_code == 200:
                data = resp.json()
                title = str(data.get("title") or "").strip()
                if title:
                    return title[:120]
    except Exception:
        pass
    return f"YouTube Video ({video_id})"


async def _load_state() -> Dict[str, Any]:
    cached = await get_cache(MUSIC_STATE_KEY)
    if isinstance(cached, dict):
        base = _default_state()
        base.update(cached)
        return base
    return _default_state()


async def _save_and_broadcast(state: Dict[str, Any]) -> Dict[str, Any]:
    state["updated_at"] = time.time()
    await set_cache(MUSIC_STATE_KEY, state, ttl=MUSIC_TTL_SECONDS)
    await manager.broadcast_all({
        "type": "music_state_updated",
        "action": "music_state_updated",
        "state": state,
    })
    return state


class HostActionRequest(BaseModel):
    action: str  # "claim" | "toggle" | "release"
    tab_id: Optional[str] = None
    active: Optional[bool] = None


class PlaySongRequest(BaseModel):
    url_or_id: str
    title: Optional[str] = None
    mode: str = "play_now"  # "play_now" | "queue"


class ControlRequest(BaseModel):
    action: str  # "play" | "pause" | "toggle" | "next" | "volume" | "remove_queue" | "clear_queue"
    volume: Optional[int] = None
    queue_id: Optional[str] = None


class ClearRequest(BaseModel):
    force: bool = False


@router.get("/state")
async def get_music_state(current_user: dict = Depends(get_current_employee)):
    return await _load_state()


@router.get("/search")
async def search_youtube_songs(
    q: str = Query(..., min_length=1, max_length=120),
    current_user: dict = Depends(get_current_employee),
):
    """Search YouTube videos directly from HRMS without needing an API key (Redis cached 5m)."""
    clean_q = q.strip()
    if not clean_q:
        return {"results": []}

    cache_key = f"music:search:{clean_q.lower()}"
    cached = await get_cache(cache_key)
    if cached is not None:
        return cached

    results: List[Dict[str, Any]] = []
    try:
        async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
            resp = await client.get(
                "https://www.youtube.com/results",
                params={"search_query": clean_q},
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
            )
        if resp.status_code == 200:
            m = re.search(r"var ytInitialData = (\{.*?\});</script>", resp.text)
            if m:
                data = json.loads(m.group(1))
                sections = (
                    data.get("contents", {})
                    .get("twoColumnSearchResultsRenderer", {})
                    .get("primaryContents", {})
                    .get("sectionListRenderer", {})
                    .get("contents", [])
                )
                for sec in sections:
                    for item in sec.get("itemSectionRenderer", {}).get("contents", []):
                        vr = item.get("videoRenderer")
                        if not vr or not vr.get("videoId"):
                            continue
                        vid = str(vr["videoId"])
                        title = "".join(x.get("text", "") for x in vr.get("title", {}).get("runs", []))
                        channel = "".join(x.get("text", "") for x in vr.get("ownerText", {}).get("runs", []))
                        duration = str(vr.get("lengthText", {}).get("simpleText") or "")
                        results.append({
                            "video_id": vid,
                            "title": title or f"YouTube Video ({vid})",
                            "channel": channel or "YouTube",
                            "duration": duration,
                            "url": f"https://www.youtube.com/watch?v={vid}",
                            "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                        })
                        if len(results) >= 8:
                            break
                    if len(results) >= 8:
                        break
    except Exception:
        pass

    res = {"results": results}
    if results:
        await set_cache(cache_key, res, ttl=300)
    return res


@router.post("/host")
async def manage_music_host(payload: HostActionRequest, current_user: dict = Depends(get_current_employee)):
    uid, name = _emp_identity(current_user)
    state = await _load_state()
    act = payload.action.lower().strip()

    if act == "claim":
        state["host_user_id"] = uid
        state["host_name"] = name
        state["host_tab_id"] = payload.tab_id or uid
        state["host_active"] = True if payload.active is None else bool(payload.active)
        if not state["host_active"]:
            state["is_playing"] = False
    elif act == "toggle":
        if state.get("host_user_id") != uid:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the active Bluetooth Speaker Host can toggle Speaker Mode.",
            )
        new_active = (not state.get("host_active")) if payload.active is None else bool(payload.active)
        state["host_active"] = new_active
        if not new_active:
            state["is_playing"] = False
    elif act == "release":
        if state.get("host_user_id") == uid:
            state["host_user_id"] = None
            state["host_name"] = None
            state["host_tab_id"] = None
            state["host_active"] = False
            state["is_playing"] = False
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid host action")

    return await _save_and_broadcast(state)


@router.post("/play")
async def play_or_queue_song(payload: PlaySongRequest, current_user: dict = Depends(get_current_employee)):
    video_id = _extract_youtube_id(payload.url_or_id)
    if not video_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please paste a valid YouTube link or 11-character Video ID.",
        )

    uid, name = _emp_identity(current_user)
    title = await _fetch_youtube_title(video_id, payload.title)
    track = {
        "id": uuid.uuid4().hex[:10],
        "video_id": video_id,
        "title": title,
        "url": f"https://www.youtube.com/watch?v={video_id}",
        "thumbnail": f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
        "added_by_id": uid,
        "added_by_name": name,
        "started_at": time.time(),
    }

    state = await _load_state()
    mode = (payload.mode or "play_now").lower().strip()

    if mode == "queue" and state.get("current_track"):
        queue: List[Dict[str, Any]] = list(state.get("queue") or [])
        if len(queue) >= 50:
            queue.pop(0)
        queue.append(track)
        state["queue"] = queue
    else:
        state["current_track"] = track
        state["is_playing"] = bool(state.get("host_active"))

    return await _save_and_broadcast(state)


@router.post("/control")
async def control_playback(payload: ControlRequest, current_user: dict = Depends(get_current_employee)):
    """Any logged-in employee can play, pause, skip, or adjust volume/queue."""
    state = await _load_state()
    act = payload.action.lower().strip()

    if act == "play":
        if state.get("current_track"):
            if not state.get("host_active"):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Bluetooth Speaker Host is currently OFF.",
                )
            state["is_playing"] = True
    elif act == "pause":
        state["is_playing"] = False
    elif act == "toggle":
        if state.get("is_playing"):
            state["is_playing"] = False
        elif state.get("current_track"):
            if not state.get("host_active"):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Bluetooth Speaker Host is currently OFF.",
                )
            state["is_playing"] = True
    elif act == "next":
        queue = list(state.get("queue") or [])
        if queue:
            next_track = queue.pop(0)
            next_track["started_at"] = time.time()
            state["current_track"] = next_track
            state["queue"] = queue
            state["is_playing"] = bool(state.get("host_active"))
        else:
            state["current_track"] = None
            state["is_playing"] = False
    elif act == "volume":
        if payload.volume is not None:
            state["volume"] = max(0, min(100, int(payload.volume)))
    elif act == "remove_queue":
        if payload.queue_id:
            state["queue"] = [q for q in (state.get("queue") or []) if q.get("id") != payload.queue_id]
    elif act == "clear_queue":
        state["queue"] = []
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid control action")

    return await _save_and_broadcast(state)


@router.post("/clear")
async def clear_music_on_host_logout(
    payload: Optional[ClearRequest] = None,
    current_user: dict = Depends(get_current_employee),
):
    """Clears all ephemeral music state from Redis when the Main Speaker Host logs out."""
    uid, _ = _emp_identity(current_user)
    state = await _load_state()
    force = bool(payload.force) if payload else False

    if state.get("host_user_id") == uid or force:
        await delete_cache(MUSIC_STATE_KEY)
        empty = _default_state()
        await manager.broadcast_all({
            "type": "music_state_updated",
            "action": "music_state_updated",
            "state": empty,
        })
        return {"cleared": True, "state": empty}

    return {"cleared": False, "state": state}
