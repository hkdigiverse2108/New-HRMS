import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bluetooth,
  Headphones,
  ListMusic,
  Music2,
  Pause,
  Play,
  Plus,
  Search,
  SkipForward,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Power,
  Loader2,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/components/auth/AuthContext";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

export interface MusicTrack {
  id: string;
  video_id: string;
  title: string;
  url: string;
  thumbnail: string;
  added_by_id: string;
  added_by_name: string;
  started_at?: number;
}

export interface OfficeMusicState {
  host_user_id: string | null;
  host_name: string | null;
  host_tab_id: string | null;
  host_active: boolean;
  is_playing: boolean;
  current_track: MusicTrack | null;
  queue: MusicTrack[];
  volume: number;
  updated_at?: number;
}

const DEFAULT_MUSIC_STATE: OfficeMusicState = {
  host_user_id: null,
  host_name: null,
  host_tab_id: null,
  host_active: false,
  is_playing: false,
  current_track: null,
  queue: [],
  volume: 80,
};

const TAB_ID_KEY = "hrms_music_tab_id";
const IS_HOST_KEY = "hrms_music_is_host";

function getOrCreateTabId(): string {
  if (typeof window === "undefined") return "ssr";
  try {
    let tid = sessionStorage.getItem(TAB_ID_KEY);
    if (!tid) {
      tid = `tab_${Math.random().toString(36).slice(2, 10)}_${Date.now()}`;
      sessionStorage.setItem(TAB_ID_KEY, tid);
    }
    return tid;
  } catch {
    return `tab_${Date.now()}`;
  }
}

export interface YtSearchResult {
  video_id: string;
  title: string;
  channel: string;
  duration: string;
  url: string;
  thumbnail: string;
}

export const OfficeMusicPlayer: React.FC = () => {
  const { user, isAuthenticated } = useAuth();
  const [state, setState] = useState<OfficeMusicState>(DEFAULT_MUSIC_STATE);
  const [isOpen, setIsOpen] = useState(false);
  const [ytInput, setYtInput] = useState("");
  const [searchResults, setSearchResults] = useState<YtSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [tabId] = useState<string>(() => getOrCreateTabId());

  const playerRef = useRef<any>(null);
  const playerReadyRef = useRef(false);
  const loadedVideoIdRef = useRef<string | null>(null);
  const stateRef = useRef<OfficeMusicState>(DEFAULT_MUSIC_STATE);
  stateRef.current = state;

  const userId = String(user?.id || (user as any)?._id || "");
  const isHostUser = Boolean(userId && state.host_user_id === userId);
  const isThisTabHost = Boolean(
    isHostUser &&
      (state.host_tab_id === tabId ||
        (typeof window !== "undefined" && sessionStorage.getItem(IS_HOST_KEY) === "1"))
  );

  const syncSessionHostFlag = useCallback(
    (nextState: OfficeMusicState) => {
      if (typeof window === "undefined") return;
      try {
        if (nextState.host_user_id && nextState.host_user_id === userId && nextState.host_tab_id === tabId) {
          sessionStorage.setItem(IS_HOST_KEY, "1");
        } else if (nextState.host_user_id !== userId) {
          sessionStorage.removeItem(IS_HOST_KEY);
        }
      } catch {}
    },
    [userId, tabId]
  );

  const fetchState = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const res = await api.get<OfficeMusicState>("/music/state", {
        showLoader: false,
        showErrorToast: false,
      });
      if (res && typeof res === "object") {
        setState(res);
        syncSessionHostFlag(res);
      }
    } catch {}
  }, [isAuthenticated, syncSessionHostFlag]);

  useEffect(() => {
    if (!isAuthenticated) {
      setState(DEFAULT_MUSIC_STATE);
      return;
    }
    fetchState();

    const onWsState = (ev: Event) => {
      const detail = (ev as CustomEvent).detail as OfficeMusicState | undefined;
      if (detail && typeof detail === "object") {
        setState(detail);
        syncSessionHostFlag(detail);
      }
    };
    window.addEventListener("hrms:music_state", onWsState);
    const pollTimer = setInterval(fetchState, 15000);
    return () => {
      window.removeEventListener("hrms:music_state", onWsState);
      clearInterval(pollTimer);
    };
  }, [isAuthenticated, fetchState, syncSessionHostFlag]);

  // Load & sync YouTube IFrame Player ONLY on the active Speaker Host tab
  const shouldHostPlay = Boolean(isThisTabHost && state.host_active && state.current_track?.video_id);

  useEffect(() => {
    if (!isThisTabHost || !state.host_active) {
      if (playerRef.current && playerReadyRef.current) {
        try {
          playerRef.current.pauseVideo();
        } catch {}
      }
      return;
    }

    const ensureYtApi = (onReadyCb: () => void) => {
      if (typeof window === "undefined") return;
      const w = window as any;
      if (w.YT && w.YT.Player) {
        onReadyCb();
        return;
      }
      const prevCb = w.onYouTubeIframeAPIReady;
      w.onYouTubeIframeAPIReady = () => {
        if (typeof prevCb === "function") prevCb();
        onReadyCb();
      };
      if (!document.getElementById("yt-iframe-api-script")) {
        const tag = document.createElement("script");
        tag.id = "yt-iframe-api-script";
        tag.src = "https://www.youtube.com/iframe_api";
        document.body.appendChild(tag);
      }
    };

    const initOrSyncPlayer = () => {
      const w = window as any;
      const vid = stateRef.current.current_track?.video_id;
      if (!vid || !w.YT?.Player) return;

      if (!playerRef.current) {
        playerReadyRef.current = false;
        playerRef.current = new w.YT.Player("hrms-office-yt-player", {
          height: "1",
          width: "1",
          videoId: vid,
          playerVars: {
            autoplay: stateRef.current.is_playing ? 1 : 0,
            controls: 0,
            rel: 0,
            modestbranding: 1,
          },
          events: {
            onReady: (event: any) => {
              playerReadyRef.current = true;
              loadedVideoIdRef.current = vid;
              try {
                event.target.setVolume(stateRef.current.volume ?? 80);
                if (stateRef.current.is_playing && stateRef.current.host_active) {
                  event.target.playVideo();
                } else {
                  event.target.pauseVideo();
                }
              } catch {}
            },
            onStateChange: (event: any) => {
              // 0 === YT.PlayerState.ENDED
              if (event.data === 0) {
                api
                  .post<OfficeMusicState>(
                    "/music/control",
                    { action: "next" },
                    { showLoader: false, showErrorToast: false }
                  )
                  .then((next) => next && setState(next))
                  .catch(() => {});
              }
            },
          },
        });
        return;
      }

      if (!playerReadyRef.current) return;
      try {
        playerRef.current.setVolume(stateRef.current.volume ?? 80);
        if (loadedVideoIdRef.current !== vid) {
          loadedVideoIdRef.current = vid;
          if (stateRef.current.is_playing) {
            playerRef.current.loadVideoById(vid);
          } else {
            playerRef.current.cueVideoById(vid);
          }
        } else if (stateRef.current.is_playing) {
          playerRef.current.playVideo();
        } else {
          playerRef.current.pauseVideo();
        }
      } catch {}
    };

    ensureYtApi(initOrSyncPlayer);
  }, [isThisTabHost, state.host_active, state.current_track?.video_id, state.is_playing, state.volume, shouldHostPlay]);

  // Destroy YT player cleanly when tab stops being host
  useEffect(() => {
    if (!isThisTabHost && playerRef.current) {
      try {
        playerRef.current.destroy();
      } catch {}
      playerRef.current = null;
      playerReadyRef.current = false;
      loadedVideoIdRef.current = null;
    }
  }, [isThisTabHost]);

  if (!isAuthenticated || !user) return null;

  const handleHostAction = async (action: "claim" | "toggle" | "release", active?: boolean) => {
    try {
      setIsBusy(true);
      const res = await api.post<OfficeMusicState>(
        "/music/host",
        { action, tab_id: tabId, active },
        { showLoader: false }
      );
      setState(res);
      syncSessionHostFlag(res);
      if (action === "claim") {
        toast.success("This PC is now the Bluetooth Speaker Host!");
      } else if (action === "toggle") {
        toast.info(res.host_active ? "HRMS Speaker Mode ON" : "HRMS Speaker Mode OFF (your YouTube is free)");
      } else if (action === "release") {
        toast.info("Released Bluetooth Speaker Host.");
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to update speaker host");
    } finally {
      setIsBusy(false);
    }
  };

  const isLikelyUrlOrId = (val: string) => {
    const t = val.trim();
    return t.includes("youtube.com") || t.includes("youtu.be") || /^[a-zA-Z0-9_-]{11}$/.test(t);
  };

  const handleSearch = async () => {
    const q = ytInput.trim();
    if (!q) return;
    if (isLikelyUrlOrId(q)) {
      await handlePlayOrQueue("play_now", q);
      return;
    }
    try {
      setIsSearching(true);
      const res = await api.get<{ results?: YtSearchResult[] }>(
        `/music/search?q=${encodeURIComponent(q)}`,
        { showLoader: false }
      );
      setSearchResults(res?.results || []);
      if (!res?.results?.length) {
        toast.info("No YouTube results found. Try another song name.");
      }
    } catch (err: any) {
      toast.error(err?.message || "YouTube search failed");
    } finally {
      setIsSearching(false);
    }
  };

  const handlePlayOrQueue = async (mode: "play_now" | "queue", overrideUrl?: string, overrideTitle?: string) => {
    const targetUrl = (overrideUrl ?? ytInput).trim();
    if (!targetUrl) {
      toast.error("Please search a song or paste a YouTube link.");
      return;
    }
    try {
      setIsBusy(true);
      const res = await api.post<OfficeMusicState>(
        "/music/play",
        { url_or_id: targetUrl, title: overrideTitle || undefined, mode },
        { showLoader: false }
      );
      setState(res);
      if (!overrideUrl) {
        setYtInput("");
      }
      toast.success(mode === "queue" ? "Added to office queue!" : "Playing on office speaker!");
    } catch (err: any) {
      toast.error(err?.message || "Could not load YouTube track");
    } finally {
      setIsBusy(false);
    }
  };

  const handleControl = async (
    action: "play" | "pause" | "toggle" | "next" | "volume" | "remove_queue" | "clear_queue",
    extra?: { volume?: number; queue_id?: string }
  ) => {
    try {
      const res = await api.post<OfficeMusicState>(
        "/music/control",
        { action, ...extra },
        { showLoader: false }
      );
      setState(res);
    } catch (err: any) {
      toast.error(err?.message || "Action failed");
    }
  };

  const track = state.current_track;
  const isPlayingLive = Boolean(state.is_playing && state.host_active && track);
  const showVisibleYt = Boolean(isOpen && isThisTabHost && state.host_active && track);

  return (
    <>
      {/* Persistent YouTube player container: docked cleanly beside Host's open panel, off-screen when collapsed so audio keeps playing */}
      <div
        className={cn(
          showVisibleYt
            ? "fixed bottom-5 right-[415px] z-40 w-[300px] sm:w-[340px] h-[190px] rounded-2xl overflow-hidden bg-black border border-border shadow-2xl"
            : "fixed -left-[9999px] -top-[9999px] w-px h-px overflow-hidden pointer-events-none"
        )}
        aria-hidden={!showVisibleYt}
      >
        <div id="hrms-office-yt-player" className="w-full h-full" />
      </div>

      {/* Floating Compact Bar / Trigger */}
      <div className="fixed bottom-5 right-5 z-40 flex flex-col items-end gap-2">
        {isOpen && (
          <div className="w-[340px] sm:w-[380px] rounded-2xl border border-border bg-card shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-3 duration-200">
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/40">
              <div className="flex items-center gap-2">
                <div className={cn(
                  "w-8 h-8 rounded-xl flex items-center justify-center",
                  state.host_active ? "bg-emerald-500/15 text-emerald-600" : "bg-muted text-muted-foreground"
                )}>
                  <Bluetooth className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold leading-none">Office Speaker</h3>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {state.host_user_id
                      ? `Host: ${state.host_name || "Employee"} (${state.host_active ? "ON" : "OFF"})`
                      : "No Bluetooth Host connected"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                aria-label="Close music panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Speaker Host Controls */}
            <div className="px-4 py-2.5 bg-muted/20 border-b border-border flex items-center justify-between gap-2">
              {isHostUser ? (
                <>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleHostAction("toggle", !state.host_active)}
                    className={cn(
                      "flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors",
                      state.host_active
                        ? "bg-emerald-600 text-white hover:bg-emerald-700"
                        : "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25"
                    )}
                  >
                    <Power className="w-3.5 h-3.5" />
                    {state.host_active ? "Speaker ON (Click to Pause HRMS)" : "Speaker OFF (Click to Resume)"}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleHostAction("release")}
                    className="px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-border hover:bg-muted text-muted-foreground"
                    title="Disconnect this PC as Speaker Host"
                  >
                    Disconnect
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleHostAction("claim")}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
                >
                  <Bluetooth className="w-3.5 h-3.5" />
                  {state.host_user_id ? "Switch Bluetooth Speaker to My PC" : "Connect My PC as Bluetooth Speaker"}
                </button>
              )}
            </div>

            {/* Now Playing */}
            <div className="p-4 space-y-3">
              {track ? (
                <div className="flex items-center gap-3">
                  <img
                    src={track.thumbnail}
                    alt={track.title}
                    className="w-14 h-14 rounded-xl object-cover border border-border shrink-0 bg-muted"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-foreground truncate" title={track.title}>
                      {track.title}
                    </p>
                    <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                      Added by {track.added_by_name}
                    </p>
                    <div className="flex items-center gap-1.5 mt-2">
                      <button
                        type="button"
                        onClick={() => handleControl("toggle")}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90"
                      >
                        {isPlayingLive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        {isPlayingLive ? "Pause" : "Play"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleControl("next")}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border text-xs font-semibold hover:bg-muted"
                        title="Next / Skip"
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                        Next
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-center py-4 text-xs text-muted-foreground">
                  <Headphones className="w-6 h-6 mx-auto mb-1.5 opacity-50" />
                  No song playing. Paste a YouTube link below!
                </div>
              )}

              {/* Volume Control */}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleControl("volume", { volume: state.volume > 0 ? 0 : 80 })}
                  className="text-muted-foreground hover:text-foreground"
                >
                  {state.volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={state.volume ?? 80}
                  onChange={(e) => {
                    const vol = Number(e.target.value);
                    setState((prev) => ({ ...prev, volume: vol }));
                    handleControl("volume", { volume: vol });
                  }}
                  className="w-full accent-primary h-1.5 cursor-pointer"
                />
                <span className="text-[11px] font-mono w-8 text-right text-muted-foreground">{state.volume ?? 80}%</span>
              </div>

              {/* Search / Add / Play YouTube Song */}
              <div className="space-y-2 pt-2 border-t border-border">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={ytInput}
                    onChange={(e) => setYtInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSearch();
                    }}
                    placeholder="Search song name or paste YouTube URL..."
                    className="flex-1 px-3 py-2 text-xs rounded-xl border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                  <button
                    type="button"
                    disabled={isSearching || isBusy || !ytInput.trim()}
                    onClick={handleSearch}
                    className="px-3 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-1 shrink-0"
                  >
                    {isSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                    Search
                  </button>
                </div>

                {isLikelyUrlOrId(ytInput) && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handlePlayOrQueue("play_now")}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Play Now
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handlePlayOrQueue("queue")}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-border text-xs font-semibold hover:bg-muted disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add to Queue
                    </button>
                  </div>
                )}

                {searchResults.length > 0 && (
                  <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1 pt-1">
                    {searchResults.map((res) => (
                      <div key={res.video_id} className="flex items-center gap-2 p-1.5 rounded-xl border border-border/60 bg-muted/30 hover:bg-muted/60 transition-colors">
                        <img
                          src={res.thumbnail}
                          alt={res.title}
                          className="w-12 h-9 rounded-lg object-cover shrink-0 bg-muted"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-semibold truncate" title={res.title}>{res.title}</p>
                          <p className="text-[10px] text-muted-foreground truncate">
                            {res.channel}{res.duration ? ` · ${res.duration}` : ""}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handlePlayOrQueue("play_now", res.url, res.title)}
                            className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                            title="Play Now"
                          >
                            <Play className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handlePlayOrQueue("queue", res.url, res.title)}
                            className="p-1.5 rounded-lg border border-border hover:bg-muted"
                            title="Add to Queue"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Queue List */}
              {state.queue && state.queue.length > 0 && (
                <div className="pt-2 border-t border-border">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                      <ListMusic className="w-3.5 h-3.5" /> Up Next ({state.queue.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => handleControl("clear_queue")}
                      className="text-[11px] text-rose-500 hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                    {state.queue.map((q) => (
                      <div key={q.id} className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded-lg bg-muted/40">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{q.title}</p>
                          <p className="text-[10px] text-muted-foreground truncate">by {q.added_by_name}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleControl("remove_queue", { queue_id: q.id })}
                          className="text-muted-foreground hover:text-rose-500 p-1"
                          title="Remove"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Compact Floating Pill */}
        <div className="flex items-center gap-1.5 rounded-full border border-border bg-card/95 backdrop-blur-md shadow-lg px-2.5 py-1.5">
          {track && (
            <button
              type="button"
              onClick={() => handleControl("toggle")}
              className="w-7 h-7 rounded-full bg-primary text-primary-foreground flex items-center justify-center hover:opacity-90 shrink-0"
              title={isPlayingLive ? "Pause Office Music" : "Play Office Music"}
            >
              {isPlayingLive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsOpen((v) => !v)}
            className="flex items-center gap-2 px-1.5 py-0.5 text-left"
          >
            <Music2 className={cn("w-4 h-4 shrink-0", isPlayingLive ? "text-emerald-500 animate-pulse" : "text-muted-foreground")} />
            <span className="text-xs font-semibold max-w-[140px] truncate">
              {track ? track.title : "Office Music"}
            </span>
            {state.host_active && (
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" title="Speaker Host ON" />
            )}
          </button>
        </div>
      </div>
    </>
  );
};
