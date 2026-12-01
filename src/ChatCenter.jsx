import { useEffect, useRef, useState } from "react";
import { apiRequest } from "./api.js";
import { supabase } from "./supabase.js";
import { getProjectIdsFromText } from "./projectLinks.js";
import { getShopAvatarFrameClass, isDragonAvatarFrame } from "./avatarFrames.js";
import ProjectThumbnail from "./ProjectThumbnail.jsx";
import BearAvatarFrame from "./assets/bear-avatar-frame.png";

const EMOJI_GROUPS = [
  { label: "Smileys", items: ["😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂", "🙂", "🙃", "😉", "😊", "😇", "🥰", "😍", "🤩", "😘", "😗", "😋", "😛", "😜", "🤪", "😎", "🤓", "🧐", "🤔", "🫡", "🤭", "🫢", "🤫", "🤗", "🥳", "😏", "😴", "🥱", "😮", "😱", "🥺", "😢", "😭", "😤", "😡", "🤯", "😵", "🤒", "🤧", "🥶", "🥵", "😈", "👻", "💀", "🤖", "💩","👽"] },
  { label: "People", items: ["👋", "🤚", "✋", "🖖", "🫶", "🤝", "🙏", "💪", "🦾", "👏", "🙌", "👐", "🤲", "👍", "👎", "👊", "✊", "🤛", "🤜", "🤞", "✌️", "🤟", "🤘", "👌", "🤌", "👈", "👉", "👆", "👇", "☝️", "✍️", "💅", "🧑‍💻", "👨‍💻", "👩‍💻", "🧑‍🎨", "🧑‍🚀"] },
  { label: "Animals", items: ["🐶", "🐱", "🐭", "🐹", "🐰", "🦊", "🐻", "🐼", "🐨", "🐯", "🦁", "🐮", "🐷", "🐸", "🐵", "🙈", "🙉", "🙊", "🐔", "🐧", "🐦", "🦄", "🐝", "🦋", "🐢", "🐬", "🐳", "🦖", "🐙", "🦀", "🦕", "🐲"] },
  { label: "Food", items: ["🍎", "🍊", "🍋", "🍉", "🍇", "🍓", "🫐", "🍒", "🍑", "🥭", "🍍", "🥝", "🍅", "🥑", "🍕", "🍔", "🍟", "🌭", "🍿", "🧋", "☕", "🍵", "🍩", "🍪", "🎂", "🍰", "🍫", "🍭", "🍦", "🥤"] },
  { label: "Activities", items: ["⚽", "🏀", "🏈", "⚾", "🎾", "🏐", "🎱", "🏓", "🏸", "🥊", "🎮", "🕹️", "🎯", "🎲", "🎹", "🎸", "🥁", "🎤", "🎧", "🎨", "🎬", "🎼", "🏆", "🥇", "🎉", "🎊", "🎈", "🎁", "🪄", "🎃"] },
  { label: "Travel & nature", items: ["🌍", "🌎", "🌏", "🌙", "⭐", "🌟", "✨", "⚡", "🔥", "🌈", "☀️", "🌤️", "⛅", "🌧️", "❄️", "🌊", "🌸", "🌻", "🌷", "🌵", "🌴", "🍀", "🌱", "🌳", "☘️", "🏠", "🚗", "🚀", "✈️", "🚲"] },
  { label: "Objects & symbols", items: ["❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "🤎", "💔", "💕", "💖", "💗", "💘", "💝", "💯", "💢", "💥", "💫", "💦", "💨", "🗯️", "💬", "💭", "✅", "❌", "❓", "❗", "💡", "🔔", "🔒", "🔑", "📌", "📎", "💻", "📱", "🛠️", "🔧", "🧠", "👀"] }
];

const CHAT_CACHE_KEY = "aftercode:chat:recent:v1";

function readCachedChatMessages() {
  try {
    const cached = JSON.parse(window.localStorage.getItem(CHAT_CACHE_KEY) || "null");
    if (!cached || Date.now() - cached.savedAt > 24 * 60 * 60 * 1000 || !Array.isArray(cached.messages)) return [];
    return cached.messages.filter((message) => message?.id && message?.created_at).slice(-10);
  } catch {
    return [];
  }
}

function readCachedHasOlderMessages() {
  try {
    const cached = JSON.parse(window.localStorage.getItem(CHAT_CACHE_KEY) || "null");
    if (!cached || Date.now() - cached.savedAt > 24 * 60 * 60 * 1000 || !Array.isArray(cached.messages)) return false;
    return typeof cached.hasMore === "boolean" ? cached.hasMore : cached.messages.length >= 10;
  } catch {
    return false;
  }
}

function formatTime(value) {
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

async function fetchOnlineUserProfiles(userIds) {
  if (!userIds.length) return;
  try {
    const { data: profiles } = await apiRequest("/api/profiles/lookup", {
      method: "POST",
      body: { userIds }
    });
    if (profiles) {
      return profiles;
    }
  } catch {
    // Ignore profile fetch errors
  }
  return null;
}

function mergeChatMessages(current, incoming) {
  const additions = Array.isArray(incoming) ? incoming : [incoming];
  const additionIds = new Set(additions.map((message) => message.id));
  const remaining = current.filter((message) => {
    if (additionIds.has(message.id)) return false;
    if (!message.pending) return true;

    return !additions.some((added) => {
      const sameContent = message.user_id === added.user_id
        && message.text === added.text
        && (message.media_type ?? null) === (added.media_type ?? null);
      const timeDifference = Math.abs(new Date(message.created_at).getTime() - new Date(added.created_at).getTime());
      return sameContent && timeDifference < 10000;
    });
  });

  return [...remaining, ...additions]
    .sort((left, right) => new Date(left.created_at) - new Date(right.created_at)
      || String(left.id).localeCompare(String(right.id)));
}

function toProjectPreview(record, interaction) {
  const thumb = record.thumbnail_url && supabase
    ? (record.thumbnail_url.startsWith("http")
      ? record.thumbnail_url
      : supabase.storage.from("project-files").getPublicUrl(record.thumbnail_url).data.publicUrl)
    : record.scratch_project_id
      ? `https://uploads.scratch.mit.edu/get_image/project/${record.scratch_project_id}_480x360.png`
      : null;
  return {
    id: record.id,
    databaseId: record.id,
    projectNumber: record.project_number ?? null,
    userId: record.user_id,
    scratchProjectId: record.scratch_project_id,
    assetPath: record.asset_path,
    projectUrl: record.asset_path
      ? supabase?.storage.from("project-files").getPublicUrl(record.asset_path).data.publicUrl ?? null
      : null,
    title: record.title,
    author: record.author,
    authorAvatar: record.authorAvatar || "",
    thumb,
    category: record.category,
    description: record.description ?? "",
    tags: record.tags ?? [],
    isPublic: record.is_public,
    likes: interaction?.likes ?? record.likes ?? 0,
    favorites: interaction?.favorites ?? 0,
    views: record.view_count ?? record.views ?? 0
  };
}

export default function ChatCenter({ user, avatarFrame = "none", decorations = [], onSignIn, onOpenProject, onOpenUserProfile, onMessageSent }) {
  const [messages, setMessages] = useState(readCachedChatMessages);
  const [isLoadingMessages, setIsLoadingMessages] = useState(() => readCachedChatMessages().length === 0);
  const [hasOlderMessages, setHasOlderMessages] = useState(readCachedHasOlderMessages);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [projectPreviews, setProjectPreviews] = useState({});
  const [draft, setDraft] = useState("");
  const [attachment, setAttachment] = useState(null);
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);
  const [lightboxImage, setLightboxImage] = useState(null);
  const [imageZoom, setImageZoom] = useState(1);
  const [replyingTo, setReplyingTo] = useState(null);
  const [error, setError] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState(new Set());
  const [onlineUserProfiles, setOnlineUserProfiles] = useState(new Map());
  const [showOnlineUsers, setShowOnlineUsers] = useState(false);
  const chatMessagesRef = useRef(null);
  const hasInitiallyScrolledRef = useRef(false);
  const lastAutoScrolledMessageIdRef = useRef(null);
  const pendingScrollRestoreRef = useRef(null);
  const hasLoadedInitialPageRef = useRef(false);
  const fileInputRef = useRef(null);
  const presenceChannelRef = useRef(null);
  const heartbeatIntervalRef = useRef(null);
  const isAuthenticated = Boolean(user);
  const projectIdsKey = [...new Set(messages.flatMap((message) => getProjectIdsFromText(message.text)))].slice(-12).join(",");
  const lastMessageId = messages.at(-1)?.id;

  useEffect(() => {
    if (!lightboxImage) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setLightboxImage(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [lightboxImage]);

  useEffect(() => {
    const recent = messages.filter((message) => !message.pending).slice(-10);
    if (!recent.length) return;
    try {
      window.localStorage.setItem(CHAT_CACHE_KEY, JSON.stringify({
        savedAt: Date.now(),
        messages: recent,
        hasMore: hasOlderMessages
      }));
    } catch {
      // Chat continues to work when browser storage is unavailable or full.
    }
  }, [messages, hasOlderMessages]);

  const scrollToBottom = (smooth = true) => {
    const container = chatMessagesRef.current;
    if (!container) return;
    if (!hasInitiallyScrolledRef.current) {
      container.scrollTop = container.scrollHeight;
      hasInitiallyScrolledRef.current = true;
      return;
    }
    container.scrollTo({ top: container.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  };

  const scrollToBottomIfNearBottom = () => {
    const container = chatMessagesRef.current;
    if (!container) return;
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    if (distanceFromBottom < 160) scrollToBottom();
  };

  const scrollToRepliedMessage = (messageId) => {
    const target = document.getElementById(`chat-message-${messageId}`);
    if (!target) return;

    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.classList.remove("chat-message-highlight");
    void target.offsetWidth;
    target.classList.add("chat-message-highlight");
    window.setTimeout(() => {
      target.classList.remove("chat-message-highlight");
    }, 1400);
  };

  useEffect(() => {
    let active = true;
    let isLoading = false;
    const loadMessages = async () => {
      if (!active || isLoading || document.visibilityState === "hidden") return;
      isLoading = true;
      try {
        const { messages: latest, hasMore } = await apiRequest("/api/chat?limit=10");
        if (active) {
          setMessages((current) => mergeChatMessages(current, latest));
          if (!hasLoadedInitialPageRef.current) {
            setHasOlderMessages(Boolean(hasMore));
            hasLoadedInitialPageRef.current = true;
          }
          setError("");
        }
      } catch (loadError) {
        if (active) setError(loadError.message);
      } finally {
        isLoading = false;
        if (active) setIsLoadingMessages(false);
      }
    };
    loadMessages();
    const timer = window.setInterval(loadMessages, 15000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") loadMessages();
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, []);

  useEffect(() => {
    if (!supabase) return undefined;
    let active = true;
    const channel = supabase
      .channel("aftercode-global-chat")
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "chat_messages"
      }, ({ new: message }) => {
        if (active && message?.id) {
          setMessages((current) => {
            const target = current.find((item) => item.id === message.reply_to_message_id);
            return mergeChatMessages(current, {
              ...message,
              reply_to: target ? { id: target.id, author: target.author, text: target.text, media_type: target.media_type } : null
            });
          });
        }
      })
      .on("postgres_changes", {
        event: "DELETE",
        schema: "public",
        table: "chat_messages"
      }, ({ old: message }) => {
        if (active && message?.id) {
          setMessages((current) => current.filter((item) => item.id !== message.id));
        }
      })
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, []);

  // Presence tracking for online/offline status
  useEffect(() => {
    if (!supabase || !user) return undefined;

    let active = true;

    const presenceChannel = supabase
      .channel("aftercode-chat-presence", {
        config: {
          presence: {
            key: user.id
          }
        }
      })
      .on("presence", { event: "sync" }, () => {
        if (!active) return;
        const state = presenceChannel.presenceState();
        const online = new Set();
        const newUserIds = [];
        Object.values(state).forEach((presences) => {
          presences.forEach((presence) => {
            if (presence?.user_id && presence.user_id !== user.id) {
              online.add(presence.user_id);
              if (!onlineUserProfiles.has(presence.user_id)) {
                newUserIds.push(presence.user_id);
              }
            }
          });
        });
        setOnlineUsers(online);
        if (newUserIds.length > 0) {
          fetchOnlineUserProfiles(newUserIds);
        }
      })
      .on("presence", { event: "join" }, ({ newPresences }) => {
        if (!active) return;
        const newUserIds = [];
        newPresences.forEach((presence) => {
          if (presence?.user_id && presence.user_id !== user.id) {
            newUserIds.push(presence.user_id);
          }
        });
        if (newUserIds.length > 0) {
          setOnlineUsers((current) => new Set([...current, ...newUserIds]));
          fetchOnlineUserProfiles(newUserIds);
        }
      })
      .on("presence", { event: "leave" }, ({ leftPresences }) => {
        if (!active) return;
        leftPresences.forEach((presence) => {
          if (presence?.user_id) {
            setOnlineUsers((current) => {
              const next = new Set(current);
              next.delete(presence.user_id);
              return next;
            });
            setOnlineUserProfiles((current) => {
              const next = new Map(current);
              next.delete(presence.user_id);
              return next;
            });
          }
        });
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED" && active) {
          await presenceChannel.track({
            user_id: user.id,
            online_at: new Date().toISOString()
          });
          // Start heartbeat to update presence every 30 seconds
          heartbeatIntervalRef.current = window.setInterval(async () => {
            if (!active) return;
            try {
              await presenceChannel.track({
                user_id: user.id,
                online_at: new Date().toISOString()
              });
            } catch {
              // Ignore heartbeat errors
            }
          }, 30000);
        }
      });

    presenceChannelRef.current = presenceChannel;

    return () => {
      active = false;
      if (heartbeatIntervalRef.current) {
        window.clearInterval(heartbeatIntervalRef.current);
        heartbeatIntervalRef.current = null;
      }
      if (presenceChannelRef.current) {
        presenceChannelRef.current.untrack().catch(() => {});
        supabase.removeChannel(presenceChannelRef.current);
        presenceChannelRef.current = null;
      }
    };
  }, [supabase, user?.id]);

  // Fetch profiles for online users
  useEffect(() => {
    if (!user || onlineUsers.size === 0) return;
    const missingIds = [...onlineUsers].filter((id) => !onlineUserProfiles.has(id));
    if (missingIds.length === 0) return;
    let active = true;
    fetchOnlineUserProfiles(missingIds).then((profiles) => {
      if (active && profiles) {
        setOnlineUserProfiles((current) => {
          const next = new Map(current);
          profiles.forEach((profile) => {
            next.set(profile.user_id, profile);
          });
          return next;
        });
      }
    });
    return () => { active = false; };
  }, [onlineUsers, onlineUserProfiles, user?.id]);

  useEffect(() => {
    const ids = projectIdsKey ? projectIdsKey.split(",") : [];
    const userKey = user?.id ?? "guest";
    const missingIds = ids.filter((id) => !Object.hasOwn(projectPreviews, `${userKey}:${id}`));
    if (missingIds.length === 0) return undefined;

    let active = true;
    Promise.all(missingIds.map(async (id) => {
      const key = `${userKey}:${id}`;
      try {
        const { project } = await apiRequest(`/api/projects/${encodeURIComponent(id)}`, {
          authenticated: isAuthenticated
        });
        const { interaction } = await apiRequest(
          `/api/project-interactions?projectId=${encodeURIComponent(project.id)}`,
          { authenticated: isAuthenticated }
        );
        return [key, { project: toProjectPreview(project, interaction) }];
      } catch (previewError) {
        return [key, { error: previewError.message }];
      }
    })).then((entries) => {
      if (active) setProjectPreviews((current) => ({ ...current, ...Object.fromEntries(entries) }));
    });

    return () => { active = false; };
  }, [projectIdsKey, user?.id, isAuthenticated, projectPreviews]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const container = chatMessagesRef.current;
      const saved = pendingScrollRestoreRef.current;
      if (container && saved) {
        container.scrollTop = saved.scrollTop + (container.scrollHeight - saved.scrollHeight);
        pendingScrollRestoreRef.current = null;
      } else if (!hasInitiallyScrolledRef.current || lastAutoScrolledMessageIdRef.current !== lastMessageId) {
        scrollToBottom();
      }
      lastAutoScrolledMessageIdRef.current = lastMessageId;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages.length, lastMessageId]);

  useEffect(() => {
    if (!attachment) return undefined;
    return () => URL.revokeObjectURL(attachment.previewUrl);
  }, [attachment]);

  const loadOlderMessages = async () => {
    if (isLoadingOlder || !hasOlderMessages || messages.length === 0) return;
    const oldest = messages[0];
    const container = chatMessagesRef.current;
    if (!container) return;
    setIsLoadingOlder(true);
    setError("");
    try {
      const query = new URLSearchParams({
        before: oldest.created_at,
        beforeId: oldest.id,
        limit: "10"
      });
      const { messages: older, hasMore } = await apiRequest(`/api/chat?${query}`);
      if (older.length) {
        pendingScrollRestoreRef.current = {
          scrollTop: container.scrollTop,
          scrollHeight: container.scrollHeight
        };
        setMessages((current) => mergeChatMessages(current, older));
      }
      setHasOlderMessages(Boolean(hasMore));
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setIsLoadingOlder(false);
    }
  };

  const chooseAttachment = (event) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm"]);
    if (!allowed.has(file.type)) {
      setError("Choose a JPG, PNG, WebP, GIF, MP4, or WebM file.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError("Chat media must be 25 MB or smaller.");
      return;
    }
    setError("");
    setIsEmojiPickerOpen(false);
    setAttachment({ file, previewUrl: URL.createObjectURL(file) });
  };

  const sendMessage = async (event) => {
    event.preventDefault();
    const text = draft.trim();
    if ((!text && !attachment) || (attachment && isSending)) return;
    const includesAttachment = Boolean(attachment);
    setIsSending(includesAttachment);
    setError("");
    const pendingId = `pending-${crypto.randomUUID()}`;
    const pendingMessage = {
      id: pendingId,
      user_id: user.id,
      author: user.user_metadata?.display_name || user.email?.split("@")[0] || "You",
      avatar_url: user.user_metadata?.avatar_url || user.user_metadata?.picture || "",
      text,
      media_path: "",
      media_type: attachment?.file.type ?? null,
      optimistic_media_url: attachment?.previewUrl ?? "",
      reply_to_message_id: replyingTo?.id ?? null,
      reply_to: replyingTo ? {
        id: replyingTo.id,
        author: replyingTo.author,
        text: replyingTo.text,
        media_type: replyingTo.media_type
      } : null,
      created_at: new Date().toISOString(),
      pending: true
    };
    setMessages((current) => mergeChatMessages(current, pendingMessage));
    setDraft("");
    let uploadedPath = "";
    try {
      if (attachment) {
        if (!supabase) throw new Error("Media upload is not configured.");
        const safeName = attachment.file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100);
        uploadedPath = `${user.id}/${crypto.randomUUID()}-${safeName}`;
        const { error: uploadError } = await supabase.storage.from("chat-media").upload(
          uploadedPath,
          attachment.file,
          { contentType: attachment.file.type, cacheControl: "31536000", upsert: false }
        );
        if (uploadError) throw uploadError;
      }
      const { message } = await apiRequest("/api/chat", {
        method: "POST",
        authenticated: true,
        body: {
          text,
          mediaPath: uploadedPath || undefined,
          mediaType: uploadedPath ? attachment.file.type : undefined,
          replyToMessageId: replyingTo?.id
        }
      });
      setMessages((current) => mergeChatMessages(current.filter((item) => item.id !== pendingId), {
        ...message,
        reply_to: pendingMessage.reply_to,
        avatar_url: message.avatar_url || pendingMessage.avatar_url
      }));
      setReplyingTo((current) => current?.id === pendingMessage.reply_to_message_id ? null : current);
      setAttachment(null);
      setIsEmojiPickerOpen(false);
      try {
        await onMessageSent?.();
      } catch {
        // A shop refresh failure should not make a successfully sent chat message look failed.
      }
    } catch (sendError) {
      setMessages((current) => current.filter((message) => message.id !== pendingId));
      setDraft((current) => current || text);
      if (uploadedPath && supabase) {
        await supabase.storage.from("chat-media").remove([uploadedPath]).catch(() => {});
      }
      setError(sendError.message);
    } finally {
      if (includesAttachment) setIsSending(false);
    }
  };

  const deleteMessage = async (message) => {
    if (!message.id || message.pending || !window.confirm("Delete this chat message?")) return;
    setError("");
    try {
      await apiRequest("/api/chat", {
        method: "DELETE",
        authenticated: true,
        body: { messageId: message.id }
      });
      setMessages((current) => current.filter((item) => item.id !== message.id));
    } catch (deleteError) {
      setError(deleteError.message);
    }
  };

  const reportMessage = async (message) => {
    const reason = window.prompt("Why are you reporting this message? (up to 500 characters)")?.trim();
    if (!reason) return;
    setError("");
    try {
      await apiRequest("/api/chat", {
        method: "POST",
        authenticated: true,
        body: { action: "report", messageId: message.id, reason }
      });
      window.alert("Report sent to the Aftercode admin team.");
    } catch (reportError) {
      setError(reportError.message);
    }
  };

  return (
    <section className="chat-center" aria-labelledby="chat-title">
      <header className="chat-heading">
        <div>
          <span className="chat-eyebrow">AFTERCODE COMMUNITY</span>
          <h1 id="chat-title">Community chat</h1>
          <p>Meet creators and talk about what you’re building.</p>
        </div>
        <div className="chat-header-actions">
          <button
            className={`chat-online-toggle${showOnlineUsers ? " is-active" : ""}`}
            type="button"
            onClick={() => setShowOnlineUsers(!showOnlineUsers)}
            aria-label="Toggle online users"
            aria-expanded={showOnlineUsers}
          >
            👥 {onlineUsers.size}
          </button>
          <span className="chat-live"><i /> Global room</span>
        </div>
      </header>

      <div className="chat-layout">
        <div className="chat-main">
          <div
            ref={chatMessagesRef}
            className="chat-messages"
            aria-live="polite"
            aria-label="Recent chat messages"
          >
        {(hasOlderMessages || isLoadingMessages) && (
          <button className="chat-load-older" type="button" onClick={loadOlderMessages} disabled={isLoadingMessages || isLoadingOlder}>
            {isLoadingOlder ? "Loading older messages..." : "Load older messages"}
          </button>
        )}
        {!isLoadingMessages && error && <p className="chat-error" role="alert">{error}</p>}
        {isLoadingMessages ? (
          <div className="chat-loading" role="status">
            <span className="chat-loading-spinner" aria-hidden="true" />
            <span>Loading chat...</span>
          </div>
        ) : messages.length ? messages.map((message) => {
          const replyTarget = message.reply_to ?? messages.find((item) => item.id === message.reply_to_message_id);
          const frameId = message.avatar_frame && message.avatar_frame !== "none"
            ? message.avatar_frame
            : message.user_id === user?.id ? avatarFrame : message.avatar_frame || "none";
          const frameImage = frameId === "bear"
            ? BearAvatarFrame
            : decorations.find((item) => item.id === frameId)?.imageUrl;
          return (
          <article id={`chat-message-${message.id}`} className={`chat-message${message.user_id === user?.id ? " is-own-message" : ""}${message.pending ? " is-pending" : ""}${frameId === "gold" ? " gold-frame-card" : ""}`} key={message.id}>
            <button
              className="chat-avatar-link"
              data-avatar-frame={frameId}
              type="button"
              aria-label={`View ${message.author}'s profile`}
              onClick={() => message.user_id && onOpenUserProfile?.(message.user_id)}
              disabled={!message.user_id}
            >
              {message.avatar_url
                ? <img className="chat-avatar" src={message.avatar_url} alt="" loading="lazy" decoding="async" />
                : <span className="chat-avatar chat-avatar-fallback" aria-hidden="true">{message.author.slice(0, 1).toUpperCase()}</span>}
              {frameImage
                ? <img className={`chat-avatar-frame-overlay${frameId === "bear" ? " is-bear-avatar-frame" : isDragonAvatarFrame(frameId) ? " is-dragon-avatar-frame" : getShopAvatarFrameClass(frameId)}`} src={frameImage} alt="" aria-hidden="true" />
                : null}
            </button>
            <div className="chat-message-body">
              <div className="chat-message-meta">
                <button
                  className="chat-user-link"
                  type="button"
                  onClick={() => message.user_id && onOpenUserProfile?.(message.user_id)}
                  disabled={!message.user_id}
                >
                  {message.author}
                </button>
                {message.user_id && message.user_id !== user?.id && (
                  <span className={`chat-online-indicator${onlineUsers.has(message.user_id) ? " is-online" : ""}`} aria-label={onlineUsers.has(message.user_id) ? "Online" : "Offline"} />
                )}
                <time dateTime={message.created_at}>{formatTime(message.created_at)}</time>
              </div>
              {message.reply_to_message_id && (
                <button
                  className="chat-reply-reference"
                  type="button"
                  onClick={() => scrollToRepliedMessage(message.reply_to_message_id)}
                >
                  <strong>{replyTarget?.author || "Replied message"}</strong>
                  <span>{replyTarget?.text || (replyTarget?.media_type ? `[${replyTarget.media_type.startsWith("video/") ? "video" : "image"}]` : "Original message is no longer available.")}</span>
                </button>
              )}
              {message.text && <p>{message.text}</p>}
              {(message.media_path || message.optimistic_media_url) && supabase && (
                message.media_type?.startsWith("video/") ? (
                  <video
                    className="chat-shared-video"
                    src={message.optimistic_media_url || supabase.storage.from("chat-media").getPublicUrl(message.media_path).data.publicUrl}
                    onLoadedMetadata={scrollToBottomIfNearBottom}
                    controls
                    preload="metadata"
                    playsInline
                  />
                ) : (
                  <button
                    className="chat-shared-image-link"
                    type="button"
                    aria-label="Open image viewer"
                    onClick={() => {
                      setLightboxImage({
                        src: message.optimistic_media_url || supabase.storage.from("chat-media").getPublicUrl(message.media_path).data.publicUrl,
                        alt: "Image shared in chat"
                      });
                      setImageZoom(1);
                    }}
                  >
                    <img
                      className="chat-shared-image"
                      src={message.optimistic_media_url || supabase.storage.from("chat-media").getPublicUrl(message.media_path).data.publicUrl}
                      onLoad={scrollToBottomIfNearBottom}
                      alt="Image shared in chat"
                      loading="lazy"
                      decoding="async"
                    />
                  </button>
                )
              )}
              {getProjectIdsFromText(message.text).map((projectId) => {
                const preview = projectPreviews[`${user?.id ?? "guest"}:${projectId}`];
                if (!preview) {
                  return <div className="chat-project-preview chat-project-preview-loading" key={projectId}>Loading project preview…</div>;
                }
                if (preview.error) {
                  return <div className="chat-project-preview chat-project-preview-error" key={projectId}>This project is unavailable or private.</div>;
                }
                const project = preview.project;
                return (
                  <div className="chat-project-preview chat-project-preview-card" key={projectId}>
                    <button className="chat-project-main" type="button" onClick={() => onOpenProject(project)}>
                      <ProjectThumbnail
                        project={project}
                        className="chat-project-thumb"
                        fallbackClassName="chat-project-thumb chat-project-thumb-empty"
                      />
                      <span className="chat-project-copy">
                        <span className="chat-project-title">{project.title}</span>
                        <span className="chat-project-author">
                          {project.authorAvatar
                            ? <img src={project.authorAvatar} alt="" loading="lazy" decoding="async" />
                            : <span className="chat-project-author-fallback">{project.author.slice(0, 1).toUpperCase()}</span>}
                          <span>{project.author} · {project.category}</span>
                        </span>
                        {project.description && <span className="chat-project-description">{project.description}</span>}
                        {project.tags.length > 0 && <span className="chat-project-tags">{project.tags.slice(0, 5).map((tag) => `#{tag}`).join("  ")}</span>}
                      </span>
                      <span className="chat-project-open" aria-hidden="true">↗</span>
                    </button>
                    <div className="chat-project-footer">
                      <div className="chat-project-stats" aria-label="Project statistics">
                        <span title="Likes">❤️ {project.likes.toLocaleString()}</span>
                        <span title="Favorites">⭐ {project.favorites.toLocaleString()}</span>
                        <span title="Views">👁 {project.views.toLocaleString()}</span>
                      </div>
                      <button
                        className="chat-project-play"
                        type="button"
                        onClick={() => onOpenProject(project)}
                        aria-label={`Play ${project.title}`}
                      >
                        ▶ Play
                      </button>
                    </div>
                  </div>
                );
              })}
              {user && (
                <div className="chat-message-actions">
                  <button type="button" onClick={() => setReplyingTo(message)} disabled={message.pending}>Reply</button>
                  {message.user_id === user.id
                    ? <button type="button" onClick={() => deleteMessage(message)} disabled={message.pending}>Delete</button>
                    : <button type="button" onClick={() => reportMessage(message)} disabled={message.pending}>Report</button>}
                </div>
              )}
            </div>
          </article>
          );
        }) : <div className="chat-empty"><strong>No chat here</strong><span>Be the first to say hello to the community.</span></div>}
          </div>

          {showOnlineUsers && onlineUsers.size > 0 && (
            <aside className="chat-online-sidebar" aria-label="Online users">
              <div className="chat-online-sidebar-header">
                <h3>Online ({onlineUsers.size})</h3>
                <button
                  type="button"
                  className="chat-online-close"
                  onClick={() => setShowOnlineUsers(false)}
                  aria-label="Close online users"
                >×</button>
              </div>
              <ul className="chat-online-list">
                {[...onlineUsers].map((userId) => {
                  const profile = onlineUserProfiles.get(userId);
                  const displayName = profile?.display_name?.trim() || profile?.username || "User";
                  const avatarUrl = profile?.avatar_url;
                  return (
                    <li key={userId} className="chat-online-item">
                      <button
                        type="button"
                        className="chat-online-avatar"
                        onClick={() => onOpenUserProfile?.(userId)}
                        aria-label={`View ${displayName}'s profile`}
                      >
                        {avatarUrl
                          ? <img src={avatarUrl} alt="" loading="lazy" decoding="async" />
                          : <span>{displayName.slice(0, 1).toUpperCase()}</span>}
                        <span className="chat-online-indicator is-online" aria-label="Online" />
                      </button>
                      <span className="chat-online-name">{displayName}</span>
                    </li>
                  );
                })}
              </ul>
            </aside>
          )}

        {user ? (
        <form className="chat-composer" onSubmit={sendMessage}>
          <input
            ref={fileInputRef}
            className="chat-file-input"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm"
            onChange={chooseAttachment}
            aria-label="Choose an image or video"
          />
          <button
            className="chat-tool-button"
            type="button"
            aria-label="Choose emoji"
            aria-expanded={isEmojiPickerOpen}
            onClick={() => setIsEmojiPickerOpen((open) => !open)}
          >🙂</button>
          <button className="chat-tool-button" type="button" aria-label="Attach an image or video" onClick={() => fileInputRef.current?.click()}>＋</button>
          {isEmojiPickerOpen && (
            <div className="chat-emoji-picker" aria-label="Choose an emoji">
              {EMOJI_GROUPS.map((group) => (
                <section className="chat-emoji-group" key={group.label}>
                  <h2>{group.label}</h2>
                  <div className="chat-emoji-grid">
                    {group.items.map((emoji, index) => (
                      <button
                        type="button"
                        key={`${group.label}-${index}`}
                        aria-label={`Insert ${emoji}`}
                        onClick={() => {
                          setDraft((current) => current.length + emoji.length <= 1000 ? `${current}${emoji}` : current);
                          setIsEmojiPickerOpen(false);
                        }}
                      >{emoji}</button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
          {attachment && (
            <div className="chat-attachment-preview">
              {attachment.file.type.startsWith("video/")
                ? <video src={attachment.previewUrl} muted playsInline />
                : <img src={attachment.previewUrl} alt="Attachment preview" />}
              <span>{attachment.file.name}</span>
              <button type="button" aria-label="Remove attachment" onClick={() => setAttachment(null)}>×</button>
            </div>
          )}
          {replyingTo && (
            <div className="chat-reply-composer">
              <span><strong>Replying to {replyingTo.author}</strong><small>{replyingTo.text || (replyingTo.media_type ? "Media message" : "Message")}</small></span>
              <button type="button" aria-label="Cancel reply" onClick={() => setReplyingTo(null)}>×</button>
            </div>
          )}
          <label className="visually-hidden" htmlFor="chat-message">Write a message</label>
          <input
            id="chat-message"
            maxLength={1000}
            placeholder="Write a message..."
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <span className="chat-character-count">{draft.length}/1000</span>
          <button type="submit" disabled={(!draft.trim() && !attachment) || (Boolean(attachment) && isSending)}>Send</button>
        </form>
      ) : (
        <div className="chat-signin-prompt">
          <span>Sign in to join the conversation.</span>
          <button type="button" onClick={onSignIn}>Sign in</button>
        </div>
      )}
      </div>
      </div>

      {lightboxImage && (
        <div
          className="chat-image-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Image viewer"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setLightboxImage(null);
          }}
          onWheel={(event) => {
            event.preventDefault();
            setImageZoom((zoom) => Math.max(0.5, Math.min(4, zoom + (event.deltaY < 0 ? 0.2 : -0.2))));
          }}
        >
          <div className="chat-image-lightbox-toolbar">
            <button type="button" onClick={() => setImageZoom((zoom) => Math.max(0.5, zoom - 0.25))} aria-label="Zoom out">−</button>
            <span>{Math.round(imageZoom * 100)}%</span>
            <button type="button" onClick={() => setImageZoom((zoom) => Math.min(4, zoom + 0.25))} aria-label="Zoom in">+</button>
            <button type="button" onClick={() => setImageZoom(1)}>Reset</button>
            <button type="button" onClick={() => setLightboxImage(null)} aria-label="Close image viewer">×</button>
          </div>
          <div className="chat-image-lightbox-stage">
            <img
              className="chat-image-lightbox-image"
              src={lightboxImage.src}
              alt={lightboxImage.alt}
              style={{ transform: `scale(${imageZoom})` }}
              draggable="false"
            />
          </div>
        </div>
      )}
    </section>
  );
}
