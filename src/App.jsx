import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
const User = lazy(() => import("./User.jsx"));
const ProjectPages = lazy(() => import("./ProjectPages.jsx"));
import { getCachedPublicProfileByUsername, loadCustomization, saveCustomization as persistCustomization } from "./userStorage.js";
import { supabase } from "./supabase.js";
import { apiRequest } from "./api.js";
import { getShopAvatarFrameClass, isDragonAvatarFrame } from "./avatarFrames.js";
const AuthModal = lazy(() => import("./AuthModal.jsx"));
const UploadProjectModal = lazy(() => import("./UploadProjectModal.jsx"));
import LogoIcon from "./assets/Logo.png";
import ErrLogo from "./assets/err.png";
import BearAvatarFrame from "./assets/bear-avatar-frame.png";
import RawHorrorGif from "./assets/horror.gif";
import RawRivGif from "./assets/Riv1cf.gif";
import RawFleshBackground from "./assets/images.png";
import RawFleshHand from "./assets/hand.png";
import RawFleshHandMoving from "./assets/alt.png";
import RawFleshStatic from "./assets/static.gif";
import RawFleshEnd from "./assets/end.png";
import RawFleshHeartbeat from "./assets/sfx.mp3";
import ProjectThumbnail from "./ProjectThumbnail.jsx";
const ChatCenter = lazy(() => import("./ChatCenter.jsx"));
const AdminPanel = lazy(() => import("./AdminPanel.jsx"));
const NotificationsPage = lazy(() => import("./NotificationsPage.jsx"));
const ProfileShop = lazy(() => import("./ProfileShop.jsx"));
import { getProjectIdFromUrl, projectShareUrl } from "./projectLinks.js";
import "./App.css";
import { isAdminUserId } from "../shared/adminUsers.js";
import LoadingScreen from "./LoadingScreen.jsx";
import NotFoundPage from "./NotFoundPage.jsx";
import "./BrutalistTheme.css";
import "./ClassicTheme.css";
import "./AvatarFrames.css";
import "./RawFlesh.css";

const THEME_STORAGE_KEY = "aftercode-share-theme";
const AERO_THEME_STORAGE_KEY = "aftercode-share-theme-aero";
const BRUTALIST_THEME_STORAGE_KEY = "aftercode-share-theme-brutalist";
const SITE_STYLE_STORAGE_KEY = "aftercode-share-site-style";
const COMPATIBILITY_MODE_STORAGE_KEY = "aftercode-share-compatibility-mode";
const CUSTOM_BACKGROUND_STORAGE_KEY = "aftercode-share-custom-background-v1";
const CUSTOMIZATION_STORAGE_KEY = "aftercode-share-customization";
const CUSTOMIZATION_CACHE_PREFIX = "aftercode-share-customization-v1:";
const PUBLIC_DATA_CACHE_KEY = "aftercode-share-public-data-v1";
const SHOP_CACHE_PREFIX = "aftercode-share-shop-v1:";
const RAW_FLESH_FRAME_ID = "raw-flesh-666";
const RAW_FLESH_UNLOCK_PREFIX = "aftercode-raw-flesh-unlocked:";
const RAW_FLESH_REWARD_PREFIX = "aftercode-raw-flesh-frame:";
const RAW_FLESH_RELOAD_PREFIX = "aftercode-raw-flesh-reloads:";
const APP_BASE_PATH = new URL(import.meta.env.BASE_URL, window.location.origin).pathname.replace(/\/$/, "");
const USE_HASH_ROUTING = Boolean(APP_BASE_PATH);
const DEFAULT_CUSTOMIZATION = {
  displayName: "Name",
  username: "@IDName",
  bio: "Sharing the projects I love.",
  avatarUrl: "",
  avatarFrame: "none",
  bannerUrl: "",
  accentColor: "#ffb700",
  homeBackground: "#fffdfa",
  profileBackground: "#171513",
  showWelcome: true,
  showFeed: true,
  showFeatured: true,
  showProfileBio: true,
  showProfileProjects: true,
  showProfileStats: true
};

function appRoutePath(pathname) {
  const route = pathname.startsWith("/") ? pathname : `/${pathname}`;
  if (USE_HASH_ROUTING) return `${APP_BASE_PATH}/#${route}`;
  if (!APP_BASE_PATH) return route;
  return route === "/" ? `${APP_BASE_PATH}/` : `${APP_BASE_PATH}${route}`;
}

function setRouteOnUrl(url, routePath) {
  if (USE_HASH_ROUTING) {
    const routeUrl = new URL(routePath, window.location.origin);
    url.pathname = `${APP_BASE_PATH}/`;
    url.hash = routeUrl.hash || "#/";
    return;
  }
  url.pathname = routePath;
}

function routePathFromLocation(pathname, hash = window.location.hash) {
  if (USE_HASH_ROUTING && hash.startsWith("#/")) return hash.slice(1);
  if (!APP_BASE_PATH) return pathname;
  if (pathname === APP_BASE_PATH || pathname === `${APP_BASE_PATH}/`) return "/";
  return pathname.startsWith(`${APP_BASE_PATH}/`) ? pathname.slice(APP_BASE_PATH.length) : pathname;
}

function toProject(record) {
  const projectUrl = record.asset_path
    ? supabase.storage.from("project-files").getPublicUrl(record.asset_path).data.publicUrl
    : (record.scratch_project_id
      ? `https://projects.scratch.mit.edu/${record.scratch_project_id}`
      : null);
  const thumb = record.thumbnail_url
    ? (record.thumbnail_url.startsWith("http")
      ? record.thumbnail_url
      : supabase.storage.from("project-files").getPublicUrl(record.thumbnail_url).data.publicUrl)
    : (record.scratch_project_id
      ? `https://uploads.scratch.mit.edu/get_image/project/${record.scratch_project_id}_480x360.png`
      : null);
  return {
    id: record.id,
    databaseId: record.id,
    projectNumber: record.project_number ?? null,
    userId: record.user_id,
    scratchProjectId: record.scratch_project_id,
    assetPath: record.asset_path,
    thumbnailPath: record.thumbnail_url || "",
    projectUrl,
    title: record.title,
    author: record.author,
    authorAvatar: record.authorAvatar || "",
    thumb,
    isFeatured: record.is_featured === true,
    category: record.category,
    description: record.description,
    tags: record.tags,
    isPublic: record.is_public,
    views: record.view_count ?? record.views ?? 0,
    likes: record.likes
  };
}

function getInitialRoute() {
  const projectId = getProjectIdFromUrl(window.location.href);
  if (projectId) return { page: "project", username: "", peopleList: null };

  const parts = routePathFromLocation(window.location.pathname).split("/").filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  if (parts.length === 0) {
    return { page: "home", username: "", peopleList: null };
  }
  if (parts.length === 1 && parts[0] === "notification") {
    return { page: "notifications", username: "", peopleList: null };
  }
  if (parts.length === 1 && parts[0] === "chat") {
    return { page: "chat", username: "", peopleList: null };
  }
  if (parts.length === 1 && parts[0] === "shop") {
    return { page: "shop", username: "", peopleList: null };
  }
  if (parts.length === 1 && ["explorer", "explore"].includes(parts[0])) {
    return { page: "explore", username: "", peopleList: null };
  }
  if (parts[0] === "user" && parts[1]) {
    const peopleList = parts[2] === "follower" ? "followers" : parts[2] === "following" ? "following" : null;
    return { page: "user", username: parts[1], peopleList };
  }
  if (parts[0] && ["follower", "following"].includes(parts[1])) {
    return { page: "user", username: parts[0], peopleList: parts[1] === "follower" ? "followers" : "following" };
  }
  // If it's username666, let it handle the egg route
  if (parts.length === 1 && parts[0].toLocaleLowerCase() === "username666") {
    return { page: "user", username: "username666", peopleList: null };
  }
  // Any other unknown path is a 404 page not found
  return { page: "not-found", username: "", peopleList: null };
}

function userPagePath(username, peopleList = null) {
  const slug = encodeURIComponent(String(username || "").trim().replace(/^@/, ""));
  if (!slug) return appRoutePath("/");
  if (peopleList === "followers") return appRoutePath(`/${slug}/follower`);
  if (peopleList === "following") return appRoutePath(`/${slug}/following`);
  return appRoutePath(`/user/${slug}`);
}

function rawFleshStageForReloads(reloadCount) {
  if (reloadCount >= 15) return "unlocked";
  if (reloadCount >= 11) return "glitch";
  if (reloadCount >= 10) return "haunted";
  return "not-found";
}

function readPublicDataCache() {
  try {
    const cached = JSON.parse(window.localStorage.getItem(PUBLIC_DATA_CACHE_KEY) || "null");
    if (!cached || typeof cached !== "object") return null;
    return {
      projects: Array.isArray(cached.projects) ? cached.projects : [],
      announcements: Array.isArray(cached.announcements) ? cached.announcements : [],
      events: Array.isArray(cached.events) ? cached.events : []
    };
  } catch {
    return null;
  }
}

function writePublicDataCache(updates) {
  try {
    const cached = readPublicDataCache() ?? { projects: [], announcements: [], events: [] };
    window.localStorage.setItem(PUBLIC_DATA_CACHE_KEY, JSON.stringify({ ...cached, ...updates }));
  } catch {
    // The live API remains the source of truth if browser storage is unavailable.
  }
}

function readShopCache(userId) {
  if (!userId) return null;
  try {
    const cached = JSON.parse(window.localStorage.getItem(`${SHOP_CACHE_PREFIX}${userId}`) || "null");
    if (!cached || !Number.isFinite(cached.balance) || !Array.isArray(cached.missions)) return null;
    return cached;
  } catch {
    return null;
  }
}

function writeShopCache(userId, shopData) {
  if (!userId || !Number.isFinite(shopData.balance) || !Array.isArray(shopData.missions)) return;
  try {
    window.localStorage.setItem(`${SHOP_CACHE_PREFIX}${userId}`, JSON.stringify({
      decorations: shopData.decorations ?? [],
      balance: shopData.balance,
      missions: shopData.missions,
      dailyClaimedAt: shopData.dailyClaimedAt ?? null,
      ownedIds: shopData.ownedIds ?? [],
      updatedAt: Date.now()
    }));
  } catch {
    // The live API remains the source of truth if browser storage is unavailable.
  }
}

function normalizeCustomization(saved = {}) {
  const normalized = { ...DEFAULT_CUSTOMIZATION, ...saved };
  if (typeof saved.accentColor !== "string" || saved.accentColor.toLowerCase() === "#238a45") {
    normalized.accentColor = DEFAULT_CUSTOMIZATION.accentColor;
  }
  if (!["none", "gold", "neon", "pixel", "bear"].includes(normalized.avatarFrame)
    && !(typeof normalized.avatarFrame === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalized.avatarFrame))) {
    normalized.avatarFrame = DEFAULT_CUSTOMIZATION.avatarFrame;
  }
  return normalized;
}

function readCustomizationCache(userId) {
  if (!userId) return null;
  try {
    const saved = JSON.parse(window.localStorage.getItem(`${CUSTOMIZATION_CACHE_PREFIX}${userId}`) || "null");
    return saved && typeof saved === "object" ? normalizeCustomization(saved) : null;
  } catch {
    return null;
  }
}

function writeCustomizationCache(userId, customization) {
  if (!userId || !customization) return;
  try {
    window.localStorage.setItem(`${CUSTOMIZATION_CACHE_PREFIX}${userId}`, JSON.stringify(customization));
  } catch {
    // Keep the server profile as the source of truth when storage is unavailable.
  }
}

export default function App() {
  const initialRoute = getInitialRoute();
  const cachedRouteProfile = getCachedPublicProfileByUsername(initialRoute.username);
  const [initialPublicCache] = useState(readPublicDataCache);
  const [user, setUser] = useState(null);
  const [isRestoringSession, setIsRestoringSession] = useState(Boolean(supabase));
  const [isInitialDataLoading, setIsInitialDataLoading] = useState(true);
  const hasCompletedInitialDataLoad = useRef(false);
  const viewRequestTimesRef = useRef(new Map());
  const [accountBanNotice, setAccountBanNotice] = useState("");
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState("sign-in");
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isAppearanceMenuOpen, setIsAppearanceMenuOpen] = useState(false);
  const [authError, setAuthError] = useState("");
  const isLoggedIn = Boolean(user);
  const [projects, setProjects] = useState(() => (initialPublicCache?.projects ?? []).map(toProject));
  const [activities, setActivities] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [announcements, setAnnouncements] = useState(initialPublicCache?.announcements ?? []);
  const [isLoadingAnnouncements, setIsLoadingAnnouncements] = useState(!initialPublicCache);
  const [announcementError, setAnnouncementError] = useState("");
  const [dismissedAnnouncementIds, setDismissedAnnouncementIds] = useState([]);
  const [events, setEvents] = useState(initialPublicCache?.events ?? []);
  const [isLoadingNotifications, setIsLoadingNotifications] = useState(false);
  const unreadNotificationCount = notifications.filter((notification) => !notification.is_read).length;
  const [dataError, setDataError] = useState("");
  const [isLoadingProjects, setIsLoadingProjects] = useState(!initialPublicCache);
  const [page, setPage] = useState(initialRoute.page);
  const [selectedProject, setSelectedProject] = useState(() => {
    const projectId = getProjectIdFromUrl(window.location.href);
    const cachedRecord = initialPublicCache?.projects.find((project) => (
      String(project.project_number ?? "") === projectId || String(project.id) === projectId
    ));
    return cachedRecord ? toProject(cachedRecord) : null;
  });
  const [selectedUserId, setSelectedUserId] = useState(cachedRouteProfile?.userId ?? null);
  const [profileRouteUsername, setProfileRouteUsername] = useState(initialRoute.username);
  const [peopleListRoute, setPeopleListRoute] = useState(initialRoute.peopleList);
  const [projectSearch, setProjectSearch] = useState("");
  const [projectInteractions, setProjectInteractions] = useState({});
  const [isCustomizeOpen, setIsCustomizeOpen] = useState(false);
  const [theme, setTheme] = useState(() => {
    const savedSiteStyle = window.localStorage.getItem(SITE_STYLE_STORAGE_KEY) === "classic" ? "classic" : "brutalist";
    if (savedSiteStyle === "classic") return "light";
    const savedTheme = window.localStorage.getItem(BRUTALIST_THEME_STORAGE_KEY)
      ?? window.localStorage.getItem(THEME_STORAGE_KEY);
    return savedTheme === "light" ? "light" : "dark";
  });
  const [siteStyle, setSiteStyle] = useState(() => (
    window.localStorage.getItem(SITE_STYLE_STORAGE_KEY) === "classic" ? "classic" : "brutalist"
  ));
  const [compatibilityMode, setCompatibilityMode] = useState(() => (
    window.localStorage.getItem(COMPATIBILITY_MODE_STORAGE_KEY) === "true"
  ));
  const [customBackground, setCustomBackground] = useState(() => window.localStorage.getItem(CUSTOM_BACKGROUND_STORAGE_KEY) || "");
  const [backgroundError, setBackgroundError] = useState("");
  const [rawFleshEggStage, setRawFleshEggStage] = useState(null);
  const [rawFleshElapsed, setRawFleshElapsed] = useState(0);
  const [rawFleshReloadCount, setRawFleshReloadCount] = useState(0);
  const rawFleshAttemptedRef = useRef(false);
  const isRawFleshTheme = theme === "raw-flesh";
  const hasRawFleshFrame = Boolean(user?.id && window.localStorage.getItem(`${RAW_FLESH_REWARD_PREFIX}${user.id}`) === "true");

  useEffect(() => {
    if (isRestoringSession || user) return;
    setTheme("dark");
    setSiteStyle("brutalist");
    setIsAppearanceMenuOpen(false);
  }, [isRestoringSession, user]);

  const resetRawFleshProgress = useCallback((nextStage = null) => {
    if (user?.id) {
      window.localStorage.removeItem(`${RAW_FLESH_RELOAD_PREFIX}${user.id}`);
      window.localStorage.removeItem(`${RAW_FLESH_UNLOCK_PREFIX}${user.id}`);
    }
    setRawFleshReloadCount(0);
    setRawFleshEggStage(nextStage);
    setTheme((current) => current === "raw-flesh"
      ? (window.localStorage.getItem(THEME_STORAGE_KEY) === "light" ? "light" : "dark")
      : current);
  }, [user?.id]);

  useEffect(() => {
    if (isRestoringSession || rawFleshAttemptedRef.current || initialRoute.username.toLocaleLowerCase() !== "username666") return;
    if (!user?.id) {
      setRawFleshEggStage("guest");
      return;
    }
    rawFleshAttemptedRef.current = true;
    const key = `${RAW_FLESH_RELOAD_PREFIX}${user.id}`;
    const previousAttempts = Number(window.localStorage.getItem(key) || 0);
    const navigationType = window.performance.getEntriesByType?.("navigation")?.[0]?.type;
    const isPageReload = navigationType === "reload" || (!navigationType && window.performance.navigation?.type === 1);
    const attempts = previousAttempts + (isPageReload ? 1 : 0);
    window.localStorage.setItem(key, String(attempts));
    setRawFleshReloadCount(attempts);
    if (attempts >= 16) {
      window.localStorage.setItem(`${RAW_FLESH_UNLOCK_PREFIX}${user.id}`, "true");
      setRawFleshEggStage("unlocked");
      setTheme("raw-flesh");
    } else if (attempts >= 15) {
      window.localStorage.setItem(`${RAW_FLESH_UNLOCK_PREFIX}${user.id}`, "true");
      setRawFleshEggStage("unlocked");
    } else if (attempts >= 11) {
      setRawFleshEggStage("glitch");
    } else if (attempts >= 10) {
      setRawFleshEggStage("haunted");
    } else {
      setRawFleshEggStage("not-found");
    }
  }, [isRestoringSession, user?.id]);

  useEffect(() => {
    if (isRestoringSession || !user?.id || initialRoute.username.toLocaleLowerCase() === "username666") return;
    const key = `${RAW_FLESH_RELOAD_PREFIX}${user.id}`;
    const attempts = Number(window.localStorage.getItem(key) || 0);
    if (attempts > 0) {
      setRawFleshReloadCount(attempts);
      setRawFleshEggStage(rawFleshStageForReloads(attempts));
      if (attempts >= 16) setTheme("raw-flesh");
    }
  }, [initialRoute.username, isRestoringSession, user?.id]);

  useEffect(() => {
    if (!isRawFleshTheme) {
      setRawFleshElapsed(0);
      return undefined;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => setRawFleshElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [isRawFleshTheme]);

  useEffect(() => {
    document.documentElement.dataset.rawFlesh = isRawFleshTheme ? "true" : "false";
    document.documentElement.dataset.rawFleshStage = rawFleshEggStage || "";
    document.documentElement.dataset.rawFleshReloads = String(rawFleshReloadCount);
    document.documentElement.style.setProperty("--raw-flesh-background", `url("${RawFleshBackground}")`);
    return () => {
      delete document.documentElement.dataset.rawFlesh;
      delete document.documentElement.dataset.rawFleshStage;
      delete document.documentElement.dataset.rawFleshReloads;
      document.documentElement.style.removeProperty("--raw-flesh-background");
    };
  }, [isRawFleshTheme, rawFleshEggStage, rawFleshReloadCount]);

  useEffect(() => {
    const hasChallengeState = rawFleshReloadCount > 0 || Boolean(rawFleshEggStage) || isRawFleshTheme
      || ((page === "user" || page === "profile") && profileRouteUsername.toLocaleLowerCase() === "username666");
    if (!user?.id || !hasChallengeState) return undefined;
    const pressed = new Set();
    let lastZAt = 0;
    const resetWithShortcut = (event) => {
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "x") return;
      if (event.type === "keyup") {
        pressed.delete(key);
        return;
      }
      pressed.add(key);
      if (key === "z") lastZAt = Date.now();
      const isChord = pressed.has("z") && pressed.has("x");
      const isSequence = key === "x" && Date.now() - lastZAt <= 1600;
      if (!isChord && !isSequence) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      resetRawFleshProgress(null);
      setPage("home");
      setSelectedProject(null);
      setSelectedUserId(null);
      setProfileRouteUsername("");
      setPeopleListRoute(null);
      const url = new URL(window.location.href);
      setRouteOnUrl(url, appRoutePath("/"));
      if (USE_HASH_ROUTING) url.hash = "#/";
      url.searchParams.delete("projectId");
      url.searchParams.delete("project");
      window.history.pushState({}, "", url);
      pressed.clear();
      lastZAt = 0;
    };
    window.addEventListener("keydown", resetWithShortcut, true);
    window.addEventListener("keyup", resetWithShortcut, true);
    return () => {
      window.removeEventListener("keydown", resetWithShortcut, true);
      window.removeEventListener("keyup", resetWithShortcut, true);
    };
  }, [isRawFleshTheme, page, profileRouteUsername, rawFleshEggStage, rawFleshReloadCount, resetRawFleshProgress, user?.id]);

  useEffect(() => {
    const isCorruptionActive = isRawFleshTheme || rawFleshEggStage === "haunted" || rawFleshEggStage === "glitch" || rawFleshEggStage === "unlocked";
    if (!isCorruptionActive) return undefined;
    const root = document.getElementById("root");
    if (!root) return undefined;
    const originalText = new Map();
    const originalSources = new Map();
    const originalFallbacks = new Map();
    const originalPlaceholders = new Map();
    const isWholeSite = isRawFleshTheme || (page === "project" && profileRouteUsername.toLocaleLowerCase() === "username666" && rawFleshEggStage !== null);
    const eligible = (node) => isWholeSite || Boolean(node.parentElement?.closest(".header, .site-footer"));
    const replaceVisibleContent = () => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const parent = node.parentElement;
        if (!parent || parent.closest("script, style, svg, .raw-flesh-ambience") || !eligible(node)) continue;
        const text = node.nodeValue;
        if (!text.trim() || text === "666") continue;
        originalText.set(node, text);
        node.nodeValue = "666";
      }

      if (!isWholeSite) return;
      root.querySelectorAll("input[placeholder], textarea[placeholder]").forEach((input) => {
        if (!originalPlaceholders.has(input)) originalPlaceholders.set(input, input.getAttribute("placeholder"));
        input.setAttribute("placeholder", "666");
      });
      root.querySelectorAll("img.featured-thumb, img.chat-project-thumb").forEach((image, index) => {
        if (!originalSources.has(image)) originalSources.set(image, image.getAttribute("src"));
        image.src = index % 2 ? RawRivGif : RawHorrorGif;
      });
      root.querySelectorAll(".sb3-thumbnail, .chat-project-thumb-empty").forEach((fallback, index) => {
        if (!originalFallbacks.has(fallback)) {
          originalFallbacks.set(fallback, {
            image: fallback.style.backgroundImage,
            size: fallback.style.backgroundSize
          });
        }
        fallback.style.backgroundImage = `url("${index % 2 ? RawRivGif : RawHorrorGif}")`;
        fallback.style.backgroundSize = "cover";
      });
    };
    replaceVisibleContent();
    const observer = new MutationObserver((records) => {
      if (records.some((record) => record.type === "childList" || record.target.nodeValue !== "666")) replaceVisibleContent();
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      for (const [node, text] of originalText) {
        if (node.isConnected && node.nodeValue === "666") node.nodeValue = text;
      }
      for (const [image, src] of originalSources) {
        if (!image.isConnected) continue;
        if (src) image.setAttribute("src", src);
        else image.removeAttribute("src");
      }
      for (const [fallback, style] of originalFallbacks) {
        if (!fallback.isConnected) continue;
        fallback.style.backgroundImage = style.image;
        fallback.style.backgroundSize = style.size;
      }
      for (const [input, placeholder] of originalPlaceholders) {
        if (input.isConnected && placeholder !== null) input.setAttribute("placeholder", placeholder);
      }
    };
  }, [isRawFleshTheme, rawFleshEggStage, page, profileRouteUsername]);

  useEffect(() => {
    const handleAccountBanned = (event) => {
      setAccountBanNotice(event.detail?.message || "This account is permanently banned.");
    };
    window.addEventListener("aftercode:account-banned", handleAccountBanned);
    return () => window.removeEventListener("aftercode:account-banned", handleAccountBanned);
  }, []);

  useEffect(() => {
    if (!isProfileMenuOpen && !isAppearanceMenuOpen) return undefined;
    const closeMenu = (event) => {
      if (!event.target.closest(".header-profile-menu-wrap")) setIsProfileMenuOpen(false);
      if (!event.target.closest(".header-appearance-wrap")) setIsAppearanceMenuOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") {
        setIsProfileMenuOpen(false);
        setIsAppearanceMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", closeMenu);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeMenu);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isProfileMenuOpen, isAppearanceMenuOpen]);
  const [customization, setCustomization] = useState(DEFAULT_CUSTOMIZATION);
  const [customizationError, setCustomizationError] = useState("");
  const [shopData, setShopData] = useState({ decorations: [], balance: null, missions: [], dailyClaimedAt: null, ownedIds: [], error: "", loading: true });
  const shopRefreshSequenceRef = useRef(0);
  const isProjectAdmin = isAdminUserId(user?.id);
  const featuredProjects = projects.filter((project) => project.isFeatured);
  const visibleAnnouncements = announcements.filter((item) => !dismissedAnnouncementIds.includes(String(item.id)));
  const equippedDecoration = shopData.decorations.find((item) => item.id === customization.avatarFrame);

  useEffect(() => {
    let active = true;
    const requestSequence = ++shopRefreshSequenceRef.current;
    const cachedShop = readShopCache(user?.id);
    setShopData(cachedShop
      ? { ...cachedShop, error: "", loading: false }
      : (current) => ({ ...current, loading: true, error: "", balance: null, dailyClaimedAt: null, ownedIds: [] }));
    apiRequest("/api/shop", { authenticated: Boolean(user) })
      .then((result) => {
        if (active && requestSequence === shopRefreshSequenceRef.current) {
          setShopData({ ...result, error: "", loading: false });
        }
      })
      .catch((error) => {
        if (active && requestSequence === shopRefreshSequenceRef.current) {
          setShopData((current) => ({ ...current, error: error.message, loading: false }));
        }
      });
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    writeShopCache(user?.id, shopData);
  }, [shopData, user?.id]);

  useEffect(() => {
    if (!user?.id) return undefined;
    const cacheKey = `${SHOP_CACHE_PREFIX}${user.id}`;
    const syncFromOtherTab = (event) => {
      if (event.key !== cacheKey) return;
      const cachedShop = readShopCache(user.id);
      const isAlreadyCurrent = cachedShop
        && cachedShop.balance === shopData.balance
        && JSON.stringify(cachedShop.missions) === JSON.stringify(shopData.missions)
        && JSON.stringify(cachedShop.ownedIds) === JSON.stringify(shopData.ownedIds)
        && JSON.stringify(cachedShop.decorations) === JSON.stringify(shopData.decorations);
      if (cachedShop && !isAlreadyCurrent) {
        shopRefreshSequenceRef.current += 1;
        setShopData({ ...cachedShop, error: "", loading: false });
      }
    };
    window.addEventListener("storage", syncFromOtherTab);
    return () => window.removeEventListener("storage", syncFromOtherTab);
  }, [shopData, user?.id]);

  const refreshShopData = async () => {
    const requestSequence = ++shopRefreshSequenceRef.current;
    const result = await apiRequest("/api/shop", { authenticated: Boolean(user), dedupe: false });
    if (requestSequence === shopRefreshSequenceRef.current) {
      setShopData({ ...result, error: "", loading: false });
    }
    return result;
  };

  const adjustMissionProgress = (missionKey, change) => {
    setShopData((current) => ({
      ...current,
      missions: (current.missions ?? []).map((mission) => {
        if (mission.key !== missionKey) return mission;
        const progress = Math.min(mission.target, Math.max(0, mission.progress + change));
        return { ...mission, progress, completed: progress >= mission.target };
      })
    }));
  };

  const setMissionProgress = (missionKey, progress) => {
    setShopData((current) => ({
      ...current,
      missions: (current.missions ?? []).map((mission) => mission.key === missionKey
        ? { ...mission, progress: Math.min(mission.target, Math.max(0, progress)), completed: progress >= mission.target }
        : mission)
    }));
  };

  const loadProjects = async () => {
    const { projects: records } = await apiRequest("/api/projects");
    writePublicDataCache({ projects: records });
    setProjects(records.map(toProject));
  };

  const loadPublicUpdates = async () => {
    const viewer = user?.id ?? "guest";
    const localDismissed = JSON.parse(window.localStorage.getItem(`aftercode-dismissed-announcements:${viewer}`) || "[]");
    setIsLoadingAnnouncements(true);
    setAnnouncementError("");
    const announcementsPromise = apiRequest(
      user ? "/api/announcements?viewer=auth" : "/api/announcements",
      { authenticated: Boolean(user) }
    ).then((announcementResult) => {
      writePublicDataCache({ announcements: announcementResult.announcements });
      setAnnouncements(announcementResult.announcements);
      setDismissedAnnouncementIds([...new Set([
        ...(announcementResult.dismissedIds ?? []).map(String),
        ...localDismissed.map(String)
      ])]);
    }).catch((error) => {
      setAnnouncementError(error.message);
      throw error;
    }).finally(() => setIsLoadingAnnouncements(false));
    const eventsPromise = apiRequest("/api/events").then((eventResult) => {
      writePublicDataCache({ events: eventResult.events });
      setEvents(eventResult.events);
    });
    await Promise.all([announcementsPromise, eventsPromise]);
  };

  const dismissAnnouncement = async (announcementId) => {
    const id = String(announcementId);
    const viewer = user?.id ?? "guest";
    setDismissedAnnouncementIds((current) => {
      const next = [...new Set([...current.map(String), id])];
      window.localStorage.setItem(`aftercode-dismissed-announcements:${viewer}`, JSON.stringify(next));
      return next;
    });
    if (user) {
      try {
        await apiRequest(`/api/announcements/${encodeURIComponent(id)}`, { method: "PATCH", authenticated: true });
      } catch (error) {
        setDataError(error.message);
      }
    }
  };

  const loadActivities = async () => {
    if (!user) {
      setActivities([]);
      return;
    }
    const { activities: records } = await apiRequest("/api/activity", { authenticated: true });
    setActivities(records);
  };

  const loadNotifications = async () => {
    if (!user) return;
    setIsLoadingNotifications(true);
    try {
      const { notifications: records } = await apiRequest("/api/notifications", { authenticated: true });
      setNotifications(records);
    } finally {
      setIsLoadingNotifications(false);
    }
  };

  const markNotificationsRead = async () => {
    if (!user) return;
    await apiRequest("/api/notifications", { method: "PATCH", authenticated: true });
    setNotifications((current) => current.map((notification) => ({ ...notification, is_read: true })));
  };

  const loadProjectInteraction = useCallback(async (project) => {
    if (!project.databaseId) return;
    const { interaction } = await apiRequest(
      `/api/project-interactions?projectId=${encodeURIComponent(project.databaseId)}`,
      { authenticated: Boolean(user) }
    );
    setProjectInteractions((current) => ({ ...current, [project.databaseId]: interaction }));
  }, [user]);

  const handleAuthentication = (authenticatedUser) => {
    setUser(authenticatedUser);
    setIsAuthModalOpen(false);
    setAuthError("");
  };

  const toggleProjectFeatured = async (project) => {
    try {
      const { project: updated } = await apiRequest(`/api/projects/${project.databaseId}`, {
        method: "PATCH",
        authenticated: true,
        body: { isFeatured: !project.isFeatured }
      });
      setProjects((current) => current.map((item) => item.databaseId === updated.id
        ? { ...item, isFeatured: updated.is_featured }
        : item));
    } catch (error) {
      setDataError(error.message);
    }
  };

  const handleSignOut = async () => {
    if (!supabase) {
      setAuthError("Supabase is not configured. Unable to sign out.");
      return;
    }

    setAuthError("");
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        setAuthError(`Unable to sign out: ${error.message}`);
        return;
      }
      setIsProfileMenuOpen(false);
      setIsCustomizeOpen(false);
      setPage("home");
      setSelectedProject(null);
      setSelectedUserId(null);
      setProfileRouteUsername("");
      setPeopleListRoute(null);
      const url = new URL(window.location.href);
      setRouteOnUrl(url, appRoutePath("/"));
      url.hash = USE_HASH_ROUTING ? "#/" : url.hash;
      url.searchParams.delete("projectId");
      url.searchParams.delete("project");
      window.history.replaceState({}, "", url);
    } catch (error) {
      setAuthError(`Unable to sign out: ${error.message}`);
    }
  };

  const openAuthModal = (mode = "sign-in") => {
    setAuthError("");
    setAuthModalMode(typeof mode === "string" ? mode : "sign-in");
    setIsAuthModalOpen(true);
  };

  const navigateTo = (nextPage, options = {}) => {
    setPage(nextPage);
    setSelectedProject(options.project ?? null);
    setSelectedUserId(options.userId ?? null);
    setPeopleListRoute(null);

    const ownUsername = String(customization.username || "").trim().replace(/^@/, "");
    const routeUsername = nextPage === "profile"
      ? ownUsername
      : nextPage === "user"
        ? (options.username || (options.userId ? "" : profileRouteUsername))
        : "";
    const nextIsEggProfile = (nextPage === "user" || nextPage === "profile")
      && routeUsername.toLocaleLowerCase() === "username666";
    const isNavigatingToProjectFromEgg = nextPage === "project" && isEggRoute;
    if (nextIsEggProfile) {
      const savedReloadCount = user?.id
        ? Number(window.localStorage.getItem(`${RAW_FLESH_RELOAD_PREFIX}${user.id}`) || 0)
        : rawFleshReloadCount;
      setRawFleshReloadCount(savedReloadCount);
      setRawFleshEggStage(rawFleshStageForReloads(savedReloadCount));
      if (savedReloadCount >= 16) setTheme("raw-flesh");
    } else if (isNavigatingToProjectFromEgg) {
      // Keep egg context active while viewing a project from the username666 profile.
    } else {
      setRawFleshEggStage(null);
      if (theme === "raw-flesh") setTheme(savedTheme || "classic");
    }
    let pathname = appRoutePath("/");
    if (nextPage === "notifications") pathname = appRoutePath("/notification");
    else if (nextPage === "chat") pathname = appRoutePath("/chat");
    else if (nextPage === "shop") pathname = appRoutePath("/shop");
    else if (nextPage === "explore") pathname = appRoutePath("/explorer");
    else if (nextPage === "user" || nextPage === "profile") pathname = userPagePath(routeUsername || options.userId);
    setProfileRouteUsername(routeUsername || "");
    const url = new URL(window.location.href);
    setRouteOnUrl(url, pathname);
    url.searchParams.delete("projectId");
    url.searchParams.delete("project");
    window.history.pushState({}, "", url);

  };

  const navigateToPeopleList = (list) => {
    const username = profileRouteUsername || String(customization.username || "").trim().replace(/^@/, "");
    setPeopleListRoute(list);
    const url = new URL(window.location.href);
    setRouteOnUrl(url, userPagePath(username, list));
    window.history.pushState({}, "", url);
  };

  const openProject = (project) => {
    setSelectedProject(project);
    setSelectedUserId(null);
    setPage("project");
    window.history.pushState({}, "", projectShareUrl(project.projectNumber ?? project.databaseId));
    setDataError("");
    loadProjectInteraction(project).catch((error) => setDataError(error.message));
  };

  useEffect(() => {
    const projectId = page === "project" ? selectedProject?.databaseId : null;
    if (!projectId) return undefined;

    const lastRequestedAt = viewRequestTimesRef.current.get(projectId) ?? 0;
    if (Date.now() - lastRequestedAt < 10 * 60 * 1000) return undefined;
    viewRequestTimesRef.current.set(projectId, Date.now());

    let active = true;
    apiRequest(`/api/projects/${encodeURIComponent(projectId)}/view`, {
      method: "POST",
      authenticated: Boolean(user),
      body: {}
    }).then(({ views }) => {
      if (!active || !Number.isFinite(views)) return;
      setSelectedProject((current) => current?.databaseId === projectId ? { ...current, views } : current);
      setProjects((current) => current.map((project) => project.databaseId === projectId ? { ...project, views } : project));
    }).catch(() => {
      viewRequestTimesRef.current.delete(projectId);
    });

    return () => { active = false; };
  }, [page, selectedProject?.databaseId, user]);

  useEffect(() => {
    if (page !== "project" || !selectedProject?.databaseId) return undefined;
    const refreshProjectComments = () => {
      if (document.visibilityState === "hidden") return;
      loadProjectInteraction(selectedProject).catch(() => {});
    };
    const timer = window.setInterval(refreshProjectComments, 15000);
    document.addEventListener("visibilitychange", refreshProjectComments);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshProjectComments);
    };
  }, [loadProjectInteraction, page, selectedProject?.databaseId]);

  useEffect(() => {
    const projectId = getProjectIdFromUrl(window.location.href);
    if (!projectId || page !== "project" || selectedProject?.databaseId === projectId) return undefined;
    let isActive = true;
    apiRequest(`/api/projects/${encodeURIComponent(projectId)}`, { authenticated: Boolean(user) })
      .then(({ project: record }) => {
        if (!isActive) return;
        const project = toProject({ ...record, likes: 0 });
        setSelectedProject(project);
        setPage("project");
        loadProjectInteraction(project).catch((error) => setDataError(error.message));
      })
      .catch((error) => {
        if (isActive) setDataError(error.message);
      });
    return () => { isActive = false; };
  }, [loadProjectInteraction, user, page, selectedProject?.databaseId]);

  const openUserProfile = (userId, username = "") => {
    if (!userId) return;
    navigateTo("user", { userId, username });
  };

  const handlePublicProfileLoaded = (username) => {
    const normalized = String(username || "").trim().replace(/^@/, "");
    if (!normalized || (page !== "user" && page !== "profile") || normalized === profileRouteUsername) return;
    setProfileRouteUsername(normalized);
    const url = new URL(window.location.href);
    setRouteOnUrl(url, userPagePath(normalized, peopleListRoute));
    window.history.replaceState({}, "", url);
  };

  const openNotificationProject = async (notification) => {
    if (!notification.project_id) return;
    const existingProject = projects.find((item) => item.databaseId === notification.project_id);
    if (existingProject) {
      openProject(existingProject);
      return;
    }
    try {
      const { project: record } = await apiRequest(`/api/projects/${encodeURIComponent(notification.project_id)}`, {
        authenticated: Boolean(user)
      });
      openProject(toProject({ ...record, likes: record.likes ?? 0 }));
    } catch (error) {
      setDataError(error.message);
    }
  };

  useEffect(() => {
    if (!USE_HASH_ROUTING || window.location.hash.startsWith("#/") || getProjectIdFromUrl(window.location.href)) return;
    const route = routePathFromLocation(window.location.pathname, "");
    if (route === "/") return;
    const url = new URL(window.location.href);
    setRouteOnUrl(url, appRoutePath(route));
    window.history.replaceState({}, "", url);
  }, []);

  useEffect(() => {
    const restoreRoute = () => {
      const route = getInitialRoute();
      const isEggProfile = (route.page === "user" || route.page === "profile")
        && route.username.toLocaleLowerCase() === "username666";
      if (isEggProfile) {
        const savedReloadCount = user?.id
          ? Number(window.localStorage.getItem(`${RAW_FLESH_RELOAD_PREFIX}${user.id}`) || 0)
          : rawFleshReloadCount;
        setRawFleshReloadCount(savedReloadCount);
        setRawFleshEggStage(rawFleshStageForReloads(savedReloadCount));
        if (savedReloadCount >= 16) setTheme("raw-flesh");
      }
      setPage(route.page);
      setSelectedProject(null);
      setSelectedUserId(null);
      setProfileRouteUsername(route.username);
      setPeopleListRoute(route.peopleList);
    };
    window.addEventListener("popstate", restoreRoute);
    return () => window.removeEventListener("popstate", restoreRoute);
  }, [rawFleshReloadCount, user?.id]);

  useEffect(() => {
    if (!profileRouteUsername || (page !== "user" && page !== "profile")) return undefined;
    if (profileRouteUsername.toLocaleLowerCase() === "username666") {
      setDataError("");
      return undefined;
    }
    if (selectedUserId) return undefined;
    let isActive = true;
    apiRequest(`/api/profiles/lookup?username=${encodeURIComponent(profileRouteUsername)}`)
      .then(({ userId }) => {
        if (!isActive) return;
        if (!userId) {
          setDataError("");
          setSelectedUserId(null);
          setPage("not-found");
          return;
        }
        setSelectedUserId(userId);
        setPage(userId === user?.id ? "profile" : "user");
      })
      .catch((error) => {
        if (!isActive) return;
        const missingProfile = error.status === 404
          || /profile not found/i.test(error.message || "")
          || (error.status === 500 && !String(error.message || "").trim());
        if (missingProfile) {
          setDataError("");
          setSelectedUserId(null);
          setPage("not-found");
          return;
        }
        setDataError(error.message);
      });
    return () => { isActive = false; };
  }, [profileRouteUsername, page, selectedUserId, user?.id]);

  const updateProjectInteraction = async (project, action, details = {}) => {
    if (!user) {
      openAuthModal();
      return false;
    }
    if (!project.databaseId) {
      setDataError("This project is not connected to the database.");
      return false;
    }
    const projectId = project.databaseId;
    const previous = projectInteractions[projectId] ?? { likes: 0, liked: false, favorited: false, comments: [] };
    const next = { ...previous, comments: [...(previous.comments ?? [])] };
    if (action === "like") {
      next.liked = Boolean(details.enabled);
      next.likes = Math.max(0, (previous.likes ?? 0) + (details.enabled ? 1 : -1));
    } else if (action === "favorite") {
      next.favorited = Boolean(details.enabled);
      next.favorites = Math.max(0, (previous.favorites ?? 0) + (details.enabled ? 1 : -1));
    } else if (action === "comment") {
      next.comments.push({
        id: `pending-${Date.now()}`,
        userId: user.id,
        author: customization.displayName || user.user_metadata?.display_name || user.email?.split("@")[0] || "You",
        avatarUrl: customization.avatarUrl || user.user_metadata?.avatar_url || "",
        avatarFrame: customization.avatarFrame || "none",
        text: details.text,
        createdAt: new Date().toISOString(),
        pending: true
      });
    }
    setProjectInteractions((current) => ({ ...current, [projectId]: next }));
    try {
      await apiRequest(
        `/api/project-interactions?projectId=${encodeURIComponent(project.databaseId)}`,
        { method: "POST", authenticated: true, body: { action, ...details } }
      );
      if (action === "comment") {
        setProjectInteractions((current) => ({
          ...current,
          [projectId]: {
            ...current[projectId],
            comments: current[projectId].comments.map((comment) => comment.pending
              ? { ...comment, pending: false }
              : comment)
          }
        }));
      }
      if (action === "like" || action === "favorite") {
        adjustMissionProgress(action === "like" ? "daily_like" : "daily_fav", details.enabled ? 1 : -1);
      }
      Promise.all([loadActivities(), loadNotifications()]).catch(() => {});
      setDataError("");
      return true;
    } catch (error) {
      setProjectInteractions((current) => ({ ...current, [projectId]: previous }));
      setDataError(error.message);
      return false;
    }
  };

  const openCustomizer = () => {
    setIsCustomizeOpen(true);
  };

  const handleSaveCustomization = async (nextCustomization) => {
    setCustomizationError("");
    try {
      await persistCustomization(nextCustomization);
      setCustomization(nextCustomization);
      writeCustomizationCache(user?.id, nextCustomization);
      setIsCustomizeOpen(false);
      setMissionProgress("milestone_profile", nextCustomization.bio?.trim() && nextCustomization.avatarUrl?.trim() ? 1 : 0);

      // Reset raw flesh state if changing frame away from raw-flesh
      if (rawFleshEggStage) {
        setRawFleshEggStage(null);
        if (theme === "raw-flesh") setTheme(savedTheme || "classic");
      }

      return true;
    } catch (error) {
      setCustomizationError(`Unable to save settings: ${error.message}`);
    }
    return false;
  };

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    if (theme !== "raw-flesh") {
      const key = siteStyle === "classic" ? AERO_THEME_STORAGE_KEY : BRUTALIST_THEME_STORAGE_KEY;
      window.localStorage.setItem(key, theme);
    }
  }, [siteStyle, theme]);

  useEffect(() => {
    document.documentElement.dataset.siteStyle = siteStyle;
    window.localStorage.setItem(SITE_STYLE_STORAGE_KEY, siteStyle);
  }, [siteStyle]);

  useEffect(() => {
    document.documentElement.dataset.compatibilityMode = compatibilityMode ? "true" : "false";
    window.localStorage.setItem(COMPATIBILITY_MODE_STORAGE_KEY, String(compatibilityMode));
  }, [compatibilityMode]);

  useEffect(() => {
    if (siteStyle === "classic" && theme !== "light") setTheme("light");
  }, [siteStyle, theme]);

  useEffect(() => {
    document.documentElement.style.setProperty("--custom-background-image", customBackground ? `url("${customBackground}")` : "none");
    try {
      if (customBackground) window.localStorage.setItem(CUSTOM_BACKGROUND_STORAGE_KEY, customBackground);
      else window.localStorage.removeItem(CUSTOM_BACKGROUND_STORAGE_KEY);
    } catch {
      setBackgroundError("Could not save this image in browser storage. Try a smaller file.");
    }
  }, [customBackground]);

  useEffect(() => {
    if (!supabase) {
      return undefined;
    }

    let isActive = true;
    supabase.auth.getSession().then(({ data, error }) => {
      if (!isActive) return;
      if (error) {
        setAuthError(`Unable to restore your session: ${error.message}`);
        setUser(null);
        setIsRestoringSession(false);
        return;
      }
      setUser(data.session?.user ?? null);
      setIsRestoringSession(false);
    }).catch((error) => {
      if (!isActive) return;
      setAuthError(`Unable to restore your session: ${error.message}`);
      setIsRestoringSession(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        setAuthModalMode("reset-password");
        setIsAuthModalOpen(true);
      }
      setUser(session?.user ?? null);
    });

    return () => {
      isActive = false;
      subscription.unsubscribe();
    };
  }, []);

  // Global presence heartbeat: appear online site-wide (not just chat/profile).
  useEffect(() => {
    if (!user?.id) return undefined;
    const ping = () => {
      apiRequest("/api/chat/presence", { method: "POST", authenticated: true }).catch(() => {});
    };
    ping();
    const interval = window.setInterval(ping, 8000);
    const onVisible = () => { if (document.visibilityState === "visible") ping(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user?.id]);

  useEffect(() => {
    if (isRestoringSession) return undefined;

    let isActive = true;
    const userId = user?.id;
    const isFirstDataLoad = !hasCompletedInitialDataLoad.current;
    setDataError("");
    const publicUpdatesPromise = loadPublicUpdates().catch((error) => {
      if (isActive) setDataError(error.message);
    });
    const projectsPromise = apiRequest("/api/projects")
      .then(({ projects: records }) => {
        if (!isActive) return;
        setProjects(records.map(toProject));
        writePublicDataCache({ projects: records });
      })
      .catch((error) => {
        if (isActive) setDataError(error.message);
      })
      .finally(() => {
        if (isActive) setIsLoadingProjects(false);
      });

    let accountDataPromise = Promise.resolve();
    if (userId) {
      accountDataPromise = Promise.all([
        apiRequest("/api/activity", { authenticated: true }),
        apiRequest("/api/notifications", { authenticated: true })
      ]).then(([activityResult, notificationResult]) => {
        if (!isActive) return;
        setActivities(activityResult.activities);
        setNotifications(notificationResult.notifications);
      }).catch((error) => {
        if (isActive) setDataError(error.message);
      });
    } else {
      setActivities([]);
      setNotifications([]);
    }

    const customizationPromise = userId ? (async () => {
      const cachedCustomization = readCustomizationCache(userId);
      setCustomization(cachedCustomization ?? DEFAULT_CUSTOMIZATION);
      try {
        const saved = await loadCustomization();
        if (!isActive) return;
        if (saved) {
          let normalized = normalizeCustomization({
            ...cachedCustomization,
            ...saved,
            displayName: saved.displayName || cachedCustomization?.displayName || user?.user_metadata?.display_name
              || user?.user_metadata?.full_name || user?.email?.split("@")[0] || DEFAULT_CUSTOMIZATION.displayName,
            username: saved.username || cachedCustomization?.username || user?.user_metadata?.username || DEFAULT_CUSTOMIZATION.username
          });
          setCustomization(normalized);
          writeCustomizationCache(userId, normalized);
          /*
          if (window.localStorage.getItem(`${RAW_FLESH_REWARD_PREFIX}${userId}`) === "true"
            && normalized.avatarFrame !== RAW_FLESH_FRAME_ID) {
            normalized = { ...normalized, avatarFrame: RAW_FLESH_FRAME_ID };
            setCustomization(normalized);
            writeCustomizationCache(userId, normalized);
            try {
              await persistCustomization(normalized);
            } catch {
              // Keep the loaded account profile visible even if the bonus frame sync fails.
            }
          }
          */
          setCustomization(normalized);
          writeCustomizationCache(userId, normalized);
          return;
        }

        if (cachedCustomization) {
          setCustomization(cachedCustomization);
          return;
        }

        const legacySaved = window.localStorage.getItem(CUSTOMIZATION_STORAGE_KEY);
        if (legacySaved) {
          const migrated = normalizeCustomization(JSON.parse(legacySaved));
          await persistCustomization(migrated);
          if (isActive) {
            setCustomization(migrated);
            writeCustomizationCache(userId, migrated);
          }
        } else if (isActive && (user?.user_metadata?.display_name || user?.user_metadata?.full_name || user?.email)) {
          const metadataCustomization = normalizeCustomization({
            displayName: user.user_metadata?.display_name || user.user_metadata?.full_name || user.email?.split("@")[0],
            username: user.user_metadata?.username || DEFAULT_CUSTOMIZATION.username
          });
          setCustomization(metadataCustomization);
          writeCustomizationCache(userId, metadataCustomization);
        }
      } catch (error) {
        if (isActive) setCustomizationError(`Unable to load settings: ${error.message}`);
      }
    })() : Promise.resolve();

    Promise.allSettled([publicUpdatesPromise, projectsPromise, accountDataPromise, customizationPromise])
      .then(() => {
        if (!isActive || !isFirstDataLoad) return;
        hasCompletedInitialDataLoad.current = true;
        setIsInitialDataLoading(false);
      });

    return () => {
      isActive = false;
    };
  }, [isRestoringSession, user?.id]);

  useEffect(() => {
    if (!user) return undefined;
    let isRefreshing = false;
    const refreshSocialData = async () => {
      if (isRefreshing || document.visibilityState === "hidden") return;
      isRefreshing = true;
      try {
        const [notificationResult, activityResult] = await Promise.all([
          apiRequest("/api/notifications", { authenticated: true }),
          apiRequest("/api/activity", { authenticated: true })
        ]);
        setNotifications(notificationResult.notifications);
        setActivities(activityResult.activities);
      } catch {
        // Keep the last known badge count if a background refresh temporarily fails.
      } finally {
        isRefreshing = false;
      }
    };
    const timer = window.setInterval(refreshSocialData, 15000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refreshSocialData();
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [user?.id]);

  const activeAccentColor = siteStyle === "brutalist" ? customization.accentColor : "#2679b9";
  const isUsername666Route = (page === "user" || page === "profile")
    && profileRouteUsername.toLocaleLowerCase() === "username666";
  const isEggRoute = profileRouteUsername.toLocaleLowerCase() === "username666" && rawFleshEggStage !== null;

  if (isRestoringSession || isInitialDataLoading) return <LoadingScreen siteStyle={siteStyle} eggTheme={isEggRoute} />;

  if (accountBanNotice) {
    return (
      <main style={{ minHeight: "100vh", display: "grid", placeContent: "center", gap: "1rem", padding: "2rem", textAlign: "center", background: "#111", color: "#fff" }}>
        <h1>Account banned</h1>
        <p>{accountBanNotice}</p>
        <p>You have been signed out and can no longer use Aftercode with this account.</p>
      </main>
    );
  }

  const showEggErrLogo = isUsername666Route && rawFleshEggStage !== "not-found";
  const isFleshNotFound = isUsername666Route && (rawFleshEggStage === "haunted" || rawFleshEggStage === "glitch");
  const isGlitchNotFound = isUsername666Route && rawFleshEggStage === "glitch";
  const showSiteNotFound = page === "not-found"
    || (isUsername666Route && (rawFleshEggStage === "not-found" || isFleshNotFound));

  return (
      <div
        className={`app-layout${isRawFleshTheme ? " raw-flesh-active" : ""}`}
        data-egg-project={isEggRoute && page === "project" ? "true" : undefined}
      style={{
        "--accent-yellow": activeAccentColor,
        "--accent-orange": activeAccentColor,
        "--accent-color": activeAccentColor,
        "--brutal-yellow": activeAccentColor,
        "--brutal-orange": activeAccentColor,
        "--yellow": activeAccentColor,
        "--raw-flesh-background": `url("${RawFleshBackground}")`,
        "--egg-contrast": Math.min(2.2, 1 + Math.max(0, rawFleshReloadCount - 10) * 0.12),
        "--custom-home-background": theme === "dark"
          ? "var(--bg-main)"
          : customization.homeBackground
      }}
    >
      {isRawFleshTheme && <RawFleshExperience elapsed={rawFleshElapsed} onCrash={() => {
        if (user?.id) {
          window.localStorage.setItem(`${RAW_FLESH_REWARD_PREFIX}${user.id}`, "true");
          window.localStorage.removeItem(`${RAW_FLESH_RELOAD_PREFIX}${user.id}`);
          window.localStorage.removeItem(`${RAW_FLESH_UNLOCK_PREFIX}${user.id}`);
          // Frame removal requested: skipping reward assignment
          /*
          const rewardCustomization = { ...customization, avatarFrame: RAW_FLESH_FRAME_ID };
          setCustomization(rewardCustomization);
          writeCustomizationCache(user.id, rewardCustomization);
          persistCustomization(rewardCustomization).then((saved) => {
            const normalized = normalizeCustomization(saved);
            setCustomization(normalized);
            writeCustomizationCache(user.id, normalized);
            Promise.all([
              loadActivities(),
              selectedProject ? loadProjectInteraction(selectedProject) : Promise.resolve()
            ]).catch(() => {});
          }).catch(() => {
          });
          */
        }
        window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
        const url = new URL(window.location.href);
        setRouteOnUrl(url, appRoutePath("/"));
        if (USE_HASH_ROUTING) url.hash = "#/";
        url.searchParams.delete("projectId");
        url.searchParams.delete("project");
        window.history.replaceState({}, "", url);
      }} onCrashComplete={() => {
        setTheme("dark");
        setRawFleshEggStage(null);
        setRawFleshReloadCount(0);
        setRawFleshElapsed(0);
        setPage("home");
        setSelectedProject(null);
        setSelectedUserId(null);
        setProfileRouteUsername("");
        setPeopleListRoute(null);
        setDataError("");
      }} reloadCount={rawFleshReloadCount} />}
      <div className="workspace">
        <header className="header">
          <div className="header-left">
            <button className="topbar-brand" type="button" onClick={() => navigateTo("home")}>
                <img
                  className="logo"
                  src={showEggErrLogo ? ErrLogo : LogoIcon}
                alt="Aftercode"
                width="180"
                height="59"
                draggable={false}
              />
            </button>
          </div>

          <nav className="topbar-nav" aria-label="Project navigation">
            <a
              className="icon-btn"
              href="https://aftercode-official.github.io/aftercode-editor/editor.html"
              target="_blank"
              rel="noreferrer"
            >
              Create
            </a>
            <button className="icon-btn" type="button" onClick={() => navigateTo("explore")}>Explore</button>
            <button className={`icon-btn${page === "chat" ? " is-active" : ""}`} type="button" onClick={() => navigateTo("chat")}>Chat</button>
            <button className={`icon-btn${page === "shop" ? " is-active" : ""}`} type="button" onClick={() => navigateTo("shop")}>Shop</button>
          </nav>

          <label className="header-center header-search">
            <span className="visually-hidden">Search projects</span>
            <input
              className="search-input"
              type="text"
              role="searchbox"
              autoComplete="new-password"
              placeholder="Search projects, descriptions, #tags..."
              value={projectSearch}
              onChange={(event) => setProjectSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") navigateTo("explore");
              }}
            />
          </label>

          <div className="header-right">
          {isLoggedIn && <div className="header-appearance-wrap">
            <button
              className={`icon-btn appearance-trigger${isAppearanceMenuOpen ? " is-active" : ""}`}
              type="button"
              aria-label="Appearance settings"
              aria-haspopup="true"
              aria-expanded={isAppearanceMenuOpen}
              onClick={() => {
                setIsProfileMenuOpen(false);
                setIsAppearanceMenuOpen((open) => !open);
              }}
            >
              <span aria-hidden="true">{theme === "dark" ? "☾" : "☀"}</span>
            </button>
            {isAppearanceMenuOpen && (
              <div className="appearance-dropdown" aria-label="Appearance settings">
                <fieldset className="appearance-option">
                  <legend>Color mode</legend>
                  <div className={siteStyle === "classic" ? "is-single-option" : ""}>
                    {siteStyle !== "classic" && <button type="button" aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>Dark</button>}
                    <button type="button" aria-pressed={theme === "light"} onClick={() => setTheme("light")}>Light</button>
                  </div>
                </fieldset>
                <fieldset className="appearance-option">
                  <legend>Interface</legend>
                  <div>
                    <button type="button" aria-pressed={siteStyle === "brutalist"} onClick={() => {
                      setSiteStyle("brutalist");
                      const savedTheme = window.localStorage.getItem(BRUTALIST_THEME_STORAGE_KEY);
                      setTheme(savedTheme === "light" ? "light" : "dark");
                    }}>Brutalist</button>
                    <button type="button" aria-pressed={siteStyle === "classic"} onClick={() => { setSiteStyle("classic"); setTheme("light"); }}>Aero</button>
                  </div>
                </fieldset>
                {isLoggedIn && <fieldset className="appearance-option">
                  <legend>Custom background</legend>
                  <label className="appearance-background-upload">
                    Upload image
                    <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      if (!["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"].includes(file.type)) {
                        setBackgroundError("Choose an image file.");
                        return;
                      }
                      if (file.size > 2 * 1024 * 1024) {
                        setBackgroundError("Images must be 2 MB or smaller.");
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = () => {
                        setBackgroundError("");
                        setCustomBackground(String(reader.result || ""));
                      };
                      reader.onerror = () => setBackgroundError("Could not read this image.");
                      reader.readAsDataURL(file);
                      event.target.value = "";
                    }} />
                  </label>
                  {customBackground && <button type="button" onClick={() => { setBackgroundError(""); setCustomBackground(""); }}>Remove background</button>}
                  {backgroundError && <small className="appearance-background-error" role="status">{backgroundError}</small>}
                </fieldset>}
              </div>
            )}
          </div>}
          {isLoggedIn && (
            <>
              <button
                className="icon-btn notifications-trigger"
                type="button"
                aria-label={unreadNotificationCount > 0
                  ? `Notifications, ${unreadNotificationCount} unread`
                  : "Notifications"}
                onClick={() => {
                  navigateTo("notifications");
                  loadNotifications().catch((error) => setDataError(error.message));
                }}
              >
                <span aria-hidden="true">✉</span>
                {unreadNotificationCount > 0 && (
                  <span
                    className="notification-count-badge"
                    role="status"
                    aria-live="polite"
                    aria-label={`${unreadNotificationCount} unread notifications`}
                  >
                    {unreadNotificationCount > 99 ? "99+" : unreadNotificationCount}
                  </span>
                )}
              </button>
              <button
                className="icon-btn upload-project-trigger"
                type="button"
                aria-label="Upload project"
                onClick={() => setIsUploadModalOpen(true)}
              >
                <span aria-hidden="true">▱</span>
              </button>
            </>
          )}

          {!isLoggedIn && (
            <div className="header-auth-actions">
              <button className="signin-btn" type="button" onClick={openAuthModal}>
                Sign In
              </button>
            </div>
          )}

          {(authError || dataError) && <p className="auth-global-error" role="alert">{authError || dataError}</p>}
          {isLoggedIn && (
            <div className="header-profile-menu-wrap">
              <button
                className={`icon-btn header-profile${isProfileMenuOpen ? " is-active" : ""}`}
                type="button"
                data-avatar-frame={customization.avatarFrame}
                aria-label="Open profile menu"
                aria-haspopup="menu"
                aria-expanded={isProfileMenuOpen}
                onClick={() => setIsProfileMenuOpen((open) => !open)}
              >
                {customization.avatarUrl
                  ? <img src={customization.avatarUrl} alt="" />
                  : <span>{customization.displayName.slice(0, 1).toUpperCase()}</span>}
                {customization.avatarFrame === "bear" && <img className="header-avatar-frame is-bear-avatar-frame" src={BearAvatarFrame} alt="" aria-hidden="true" />}
                {equippedDecoration && <img className={`header-avatar-frame${isDragonAvatarFrame(customization.avatarFrame) ? " is-dragon-avatar-frame" : getShopAvatarFrameClass(customization.avatarFrame)}`} src={equippedDecoration.imageUrl} alt="" aria-hidden="true" />}
              </button>
              {isProfileMenuOpen && (
                <div className="profile-dropdown" role="menu">
                  <button type="button" role="menuitem" onClick={() => {
                    setIsProfileMenuOpen(false);
                    navigateTo("profile");
                  }}>
                    My Profile
                  </button>
                  <button type="button" role="menuitem" onClick={() => {
                    setIsProfileMenuOpen(false);
                    navigateTo("profile");
                    setIsCustomizeOpen(true);
                  }}>
                    Account Settings
                  </button>
                  {isProjectAdmin && (
                    <button type="button" role="menuitem" onClick={() => {
                      setIsProfileMenuOpen(false);
                      navigateTo("admin");
                    }}>
                      Admin Panel
                    </button>
                  )}
                  <button type="button" role="menuitem" className="profile-dropdown-signout" onClick={handleSignOut}>
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          )}
          </div>
        </header>
        <main
          className={`main-feed-container${page === "home" ? ` scratch-home${!isLoggedIn ? " guest-home" : ""}${events.length ? " has-home-events" : ""}` : ""}${!showSiteNotFound && (page === "profile" || page === "user") ? " profile-page" : ""}${page === "project" ? " project-page-container" : ""}${page === "chat" ? " chat-page-container" : ""}${page === "shop" ? " shop-page-container" : ""}`}
        >
          {showSiteNotFound ? (
            <NotFoundPage
              searchQuery={projectSearch}
              onSearchQueryChange={setProjectSearch}
              onSearchSubmit={() => navigateTo("explore")}
              fleshBackground={isFleshNotFound ? RawFleshBackground : null}
              glitch666={isGlitchNotFound}
            />
          ) : (
            <>
{rawFleshEggStage && isUsername666Route
  && <RawFleshProfileStage stage={rawFleshEggStage} projects={projects} reloadCount={rawFleshReloadCount} onOpenProject={openProject} />}
          <Suspense fallback={siteStyle === "classic"
            ? <LoadingScreen siteStyle={siteStyle} inline eggTheme={isEggRoute} />
            : <p className="featured-empty">Loading page...</p>}>
          {rawFleshEggStage ? null : <User
          key={`${page}-${isCustomizeOpen}-${selectedUserId ?? ""}`}
          page={page}
          user={user}
          customization={customization}
          decorations={shopData.decorations}
          ownedDecorationIds={shopData.ownedIds}
          hasRawFleshFrame={hasRawFleshFrame}
          customizationError={customizationError}
          isCustomizeOpen={isCustomizeOpen}
          onOpenCustomizer={openCustomizer}
          onCloseCustomizer={() => setIsCustomizeOpen(false)}
          onSaveCustomization={handleSaveCustomization}
          compatibilityMode={compatibilityMode}
          onCompatibilityModeChange={setCompatibilityMode}
          projects={projects}
          onProjectOpen={openProject}
          selectedUserId={selectedUserId}
          onOpenUserProfile={openUserProfile}
          onSignIn={openAuthModal}
          peopleListRoute={peopleListRoute}
          onPeopleListNavigate={navigateToPeopleList}
          onPublicProfileLoaded={handlePublicProfileLoaded}
        />}

          {(page === "explore" || page === "project") && (
            <ProjectPages
              view={page}
              projects={projects}
              selectedProject={selectedProject}
              searchQuery={projectSearch}
              onSearchQueryChange={setProjectSearch}
              onOpenProject={openProject}
              onBack={() => navigateTo("explore")}
              user={user}
              decorations={shopData.decorations}
              onOpenUserProfile={openUserProfile}
              onProjectDeleted={async () => {
                await loadProjects();
                setPage("explore");
                setSelectedProject(null);
              }}
              onProjectUpdated={async (record) => {
                setSelectedProject((current) => current?.databaseId === record.id
                  ? {
                    ...current,
                    title: record.title,
                    author: record.author,
                    description: record.description,
                    category: record.category,
                    tags: record.tags,
                    isPublic: record.is_public,
                    thumbnailPath: record.thumbnail_url || "",
                    thumb: record.thumbnail_url
                      ? (record.thumbnail_url.startsWith("http")
                        ? record.thumbnail_url
                        : supabase.storage.from("project-files").getPublicUrl(record.thumbnail_url).data.publicUrl)
                      : (record.scratch_project_id
                        ? `https://uploads.scratch.mit.edu/get_image/project/${record.scratch_project_id}_480x360.png`
                        : null),
                    scratchProjectId: record.scratch_project_id,
                    assetPath: record.asset_path,
                    projectUrl: record.asset_path
                      ? supabase.storage.from("project-files").getPublicUrl(record.asset_path).data.publicUrl
                      : (record.scratch_project_id
                        ? `https://projects.scratch.mit.edu/${record.scratch_project_id}`
                        : null)
                  }
                  : current);
                try {
                  await loadProjects();
                } catch (error) {
                  setDataError(error.message);
                }
              }}
              interaction={selectedProject
                ? projectInteractions[selectedProject.databaseId] ?? {
                  liked: false,
                  favorited: false,
                  favorites: 0,
                  likes: selectedProject.likes,
                  comments: []
                }
                : undefined}
              onInteractionChange={selectedProject
                ? (action, details) => updateProjectInteraction(selectedProject, action, details)
                : undefined}
              onSignIn={openAuthModal}
              profile={customization}
            />
          )}

          {page === "home" && (
            <>
              {events.slice(0, 1).map((event) => {
                const eventScope = `home-event-${String(event.id).replace(/[^a-zA-Z0-9_-]/g, "")}`;
                const thumbnailUrl = event.thumbnail_url && supabase
                  ? supabase.storage.from("project-files").getPublicUrl(event.thumbnail_url).data.publicUrl
                  : "";
                return (
                  <article className="home-event-card" data-event-scope={eventScope} key={event.id}>
                    {event.custom_css && (
                      <style>{`[data-event-scope="${eventScope}"] { ${event.custom_css} }`}</style>
                    )}
                    {thumbnailUrl && <img className="home-event-image" src={thumbnailUrl} alt="" />}
                    <div className="home-event-copy">
                      <span className="home-event-label">EVENT</span>
                      <h2 className="home-event-title">{event.title}</h2>
                      {event.description && <p>{event.description}</p>}
                      <div className="home-event-meta">
                        <time dateTime={event.starts_at}>{new Date(event.starts_at).toLocaleString()}</time>
                        {event.location && <span>{event.location}</span>}
                      </div>
                    </div>
                  </article>
                );
              })}

              {!isLoggedIn && customization.showWelcome && (
                <section className="welcome-card">
                  <div className="welcome-card-copy">
                    <span className="welcome-eyebrow">WELCOME TO AFTERCODE</span>
                    <h1>Discover and share creative projects</h1>
                    <p>
                      Sign in to follow activity, save your favorite projects, and connect
                      with the community.
                    </p>
                    <button className="signin-btn" type="button" onClick={openAuthModal}>
                      Get Started
                    </button>
                  </div>
                  <img className="welcome-card-icon" src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" aria-hidden="true" />
                </section>
              )}

              {isLoggedIn && customization.showFeed && (
                <section className="timeline-card">
                  <div className="timeline-header">
                    <h3>What's Happening?</h3>
                    <span className="status-badge">{isLoggedIn ? "Signed In" : "Community"}</span>
                  </div>
                  {dataError
                    ? <p className="feed-empty">{dataError}</p>
                    : activities.length > 0
                      ? <div className="feed-list">
                        {activities.map((activity) => {
                          const frameId = activity.actor_avatar_frame || "none";
                          const frameImage = frameId === "bear"
                            ? BearAvatarFrame
                            : shopData.decorations.find((item) => item.id === frameId)?.imageUrl;
                          const frameClass = frameId === "bear"
                            ? " is-bear-avatar-frame"
                            : isDragonAvatarFrame(frameId) ? " is-dragon-avatar-frame" : getShopAvatarFrameClass(frameId);
                          return (
                            <button
                              type="button"
                              className={`feed-item feed-item-button${frameId === "gold" ? " gold-frame-card" : ""}`}
                              key={activity.id}
                              onClick={() => {
                                if (activity.actor_id) openUserProfile(activity.actor_id);
                              }}
                            >
                              <span className="feed-avatar-frame-wrap" data-avatar-frame={frameId}>
                                {activity.actor_avatar
                                  ? <img className="avatar avatar-img" src={activity.actor_avatar} alt="" loading="lazy" decoding="async" />
                                  : <span className="avatar">{activity.actor_name.slice(0, 1).toUpperCase()}</span>}
                                {frameImage && <img className={`feed-avatar-frame-overlay${frameClass}`} src={frameImage} alt="" aria-hidden="true" />}
                              </span>
                              <div>
                                <p className="feed-text">
                                  <strong>{activity.actor_name}</strong>{" "}
                                  {activity.activity_type === "follow"
                                    ? "started following someone"
                                    : activity.activity_type === "project_created"
                                      ? <>shared <em>{activity.project_title}</em></>
                                      : activity.activity_type === "project_liked"
                                        ? <>liked <em>{activity.project_title}</em></>
                                        : activity.activity_type === "project_favorited"
                                          ? <>added <em>{activity.project_title}</em> to favorites</>
                                          : <>commented on <em>{activity.project_title}</em></>}
                                </p>
                                <span className="feed-time">{new Date(activity.created_at).toLocaleString()}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                      : (
                        <div className="feed-list">
                          <div className="feed-item feed-item-button"><div className="avatar">A</div><div><p className="feed-text"><strong>Aftercode</strong> community projects are ready</p></div></div>
                          <div className="feed-item feed-item-button"><div className="avatar">S</div><div><p className="feed-text"><strong>Scratch</strong> style layout is active</p></div></div>
                        </div>
                      )}
                </section>
              )}

              {isLoggedIn && (
                <section className="home-announcements-section" aria-labelledby="aftercode-news-title">
                  <h2 className="section-title" id="aftercode-news-title">Aftercode News</h2>
                  <div className="home-announcement-list">
                    {visibleAnnouncements.length > 0
                      ? visibleAnnouncements.slice(0, 4).map((item) => (
                          <article className="home-announcement-card" key={item.id}>
                            <div className="home-announcement-copy">
                              <span className="home-update-label">AFTERCODE UPDATE</span>
                              <h3>{item.title}</h3>
                              <p>{item.message}</p>
                            </div>
                          </article>
                        ))
                      : <p className="home-announcement-empty" role={announcementError ? "alert" : "status"}>
                          {announcementError || (isLoadingAnnouncements
                            ? "Loading announcements..."
                            : "No announcements yet.")}
                        </p>}
                  </div>
                </section>
              )}

              {customization.showFeatured && (
                <section className="featured-hero" id="featured-projects">
                  <ProjectRail
                    title="Featured Projects"
                    onViewAll={() => navigateTo("explore")}
                  >
                    {featuredProjects.length > 0 ? (
                      <div className="featured-grid">
                        {featuredProjects.map((project, index) => (
                          <ProjectCard
                            key={project.id}
                            project={project}
                            index={index}
                            onOpenProject={openProject}
                            showFeaturedBadge
                          />
                        ))}
                      </div>
                    ) : (
                      <p className="featured-empty">
                        {dataError || (isLoadingProjects
                          ? "Loading projects..."
                          : isProjectAdmin
                            ? "No featured projects yet. Choose projects in Recent Projects below."
                            : "No featured projects have been selected yet.")}
                      </p>
                    )}
                  </ProjectRail>
                </section>
              )}

              <section className="featured-hero recent-projects-section" id="recent-projects">
                <ProjectRail
                  title="Recent Projects"
                  onViewAll={() => navigateTo("explore")}
                >
                  {projects.length > 0 ? (
                    <div className="featured-grid">
                      {projects.map((project, index) => (
                        <ProjectCard
                          key={project.id}
                          project={project}
                          index={index}
                          onOpenProject={openProject}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="featured-empty">{dataError || (isLoadingProjects ? "Loading projects..." : "No projects have been uploaded yet.")}</p>
                  )}
                </ProjectRail>
              </section>
            </>
          )}
          {page === "chat" && <ChatCenter user={user} avatarFrame={customization.avatarFrame} decorations={shopData.decorations} onSignIn={openAuthModal} onOpenProject={openProject} onOpenUserProfile={openUserProfile} onMessageSent={() => {
            adjustMissionProgress("daily_chat", 1);
          }} />}
          {page === "shop" && (
            <ProfileShop
              user={user}
              shopData={shopData}
              onRefreshShop={refreshShopData}
              onMissionClaimSuccess={(missionKey, balance) => setShopData((current) => ({
                ...current,
                balance: Number.isFinite(balance) ? balance : current.balance,
                missions: (current.missions ?? []).map((mission) => mission.key === missionKey
                  ? { ...mission, claimed: true }
                  : mission)
              }))}
              onPurchaseSuccess={(item, balance) => setShopData((current) => ({
                ...current,
                balance: Number.isFinite(balance) ? balance : current.balance,
                ownedIds: [...new Set([...(current.ownedIds ?? []), item.id])]
              }))}
              equippedFrame={customization.avatarFrame}
              onEquipFrame={(frame) => handleSaveCustomization({ ...customization, avatarFrame: frame })}
              onSignIn={openAuthModal}
            />
          )}
          {page === "notifications" && user && (
            <NotificationsPage
              notifications={notifications}
              isLoading={isLoadingNotifications}
              onMarkAllRead={() => markNotificationsRead().catch((error) => setDataError(error.message))}
              onOpenProject={openNotificationProject}
              onOpenUserProfile={openUserProfile}
            />
          )}
          {page === "admin" && isProjectAdmin && (
            <AdminPanel
              projects={projects}
              events={events}
              user={user}
              onToggleFeatured={toggleProjectFeatured}
              onOpenProject={openProject}
              onDecorationAdded={() => refreshShopData()}
              onKatCoinGrant={(balance) => setShopData((current) => ({
                ...current,
                balance: Number.isFinite(balance) ? balance : current.balance,
                error: "",
                loading: false
              }))}
              onCreateAnnouncement={async (payload) => {
                const result = await apiRequest("/api/announcements", { method: "POST", authenticated: true, body: payload });
                if (result.announcement) {
                  setAnnouncements([result.announcement]);
                  writePublicDataCache({ announcements: [result.announcement] });
                  setDismissedAnnouncementIds([]);
                }
                return result;
              }}
              onCreateEvent={async (payload) => {
                const result = await apiRequest("/api/events", { method: "POST", authenticated: true, body: payload });
                if (result.event) {
                  const nextEvents = [result.event, ...events.filter((item) => item.id !== result.event.id)]
                    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
                  setEvents(nextEvents);
                  writePublicDataCache({ events: nextEvents });
                }
                loadNotifications().catch(() => {});
                return result;
              }}
              onDeleteEvent={async (event) => {
                await apiRequest(`/api/events/${encodeURIComponent(event.id)}`, { method: "DELETE", authenticated: true });
                const nextEvents = events.filter((item) => item.id !== event.id);
                setEvents(nextEvents);
                writePublicDataCache({ events: nextEvents });
                loadNotifications().catch(() => {});
              }}
              error={dataError}
            />
          )}
          </Suspense>
            </>
          )}
        </main>
        <footer className="site-footer">
          <span>© {new Date().getFullYear()} Aftercode</span>
          <span className="footer-divider" aria-hidden="true" />
          <a href="https://discord.gg/tnvj4YU2ZS" target="_blank" rel="noreferrer">
            <svg aria-hidden="true" viewBox="0 0 20 19"><use href={`${import.meta.env.BASE_URL}icons.svg#discord-icon`} /></svg>
            <span>Join our Discord</span>
          </a>
        </footer>
      </div>
      {isAuthModalOpen && (
        <Suspense fallback={null}>
          <AuthModal
            onClose={() => setIsAuthModalOpen(false)}
            onAuthenticated={handleAuthentication}
            initialMode={authModalMode}
          />
        </Suspense>
      )}
      {isUploadModalOpen && user && (
        <Suspense fallback={null}>
          <UploadProjectModal
            user={user}
            onClose={() => setIsUploadModalOpen(false)}
            onPublished={(record) => {
              if (record) {
                const project = toProject(record);
                setProjects((current) => [project, ...current.filter((item) => item.databaseId !== project.databaseId)]);
                setMissionProgress("daily_publish", 1);
              }
              setPage("explore");
              setSelectedProject(null);
              Promise.all([loadProjects(), loadActivities()]).catch((error) => setDataError(error.message));
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

function RawFleshProfileStage({ stage, projects, reloadCount, onOpenProject }) {
  if (stage === "guest") {
    return <section className="raw-egg-page raw-egg-not-found"><span>404</span><h1>Profile not found</h1><p>Sign in to view this profile.</p></section>;
  }
  return (
    <section className="raw-egg-page raw-egg-profile" style={{ "--egg-contrast": Math.min(2.2, 1 + Math.max(0, reloadCount - 10) * 0.12) }}>
      <div className="raw-egg-banner" style={{ backgroundImage: `url("${RawFleshBackground}")` }} />
      <div className="raw-egg-identity">
        <div className="raw-egg-avatar">666</div>
        <div><h1>username666</h1><p>@username666</p></div>
      </div>
      <p className="raw-egg-about">666</p>
      <div className="raw-egg-projects">
        {(projects.length ? projects.slice(0, 8) : [1, 2, 3]).map((project, index) => (
          <div className="raw-egg-project" key={project.id ?? index} onClick={() => onOpenProject?.(project)} role="button" tabIndex={0}>
            <img src={index % 2 ? RawRivGif : RawHorrorGif} alt="666" loading="lazy" />
            <strong>{project.title ?? "666"}</strong>
          </div>
        ))}
      </div>
    </section>
  );
}

function RawFleshExperience({ elapsed, onCrash, onCrashComplete, reloadCount }) {
  const crashed = elapsed >= 120;
  const crashHandled = useRef(false);

  useEffect(() => {
    if (crashed) return;
    document.body.classList.add("raw-flesh-active");
    const startedAt = Date.now();
    const heartbeat = new Audio(RawFleshHeartbeat);
    heartbeat.loop = true;
    heartbeat.preload = "auto";
    heartbeat.volume = 0;
    let playAttempted = false;
    const startHeartbeat = () => {
      if ((Date.now() - startedAt) / 1000 < 30) return;
      playAttempted = true;
      heartbeat.play().catch(() => {});
    };
    const updateHeartbeat = () => {
      const seconds = (Date.now() - startedAt) / 1000;
      if (seconds < 30) return;
      const intensity = Math.min(1, (seconds - 30) / 90);
      heartbeat.playbackRate = 0.65 + intensity * 1.35;
      heartbeat.volume = 0.15 + intensity * 0.65;
      if (!playAttempted) startHeartbeat();
    };
    const resumeHeartbeatAfterInteraction = () => {
      if (heartbeat.paused) startHeartbeat();
    };
    const ramp = window.setInterval(updateHeartbeat, 250);
    window.addEventListener("pointerdown", resumeHeartbeatAfterInteraction);
    window.addEventListener("keydown", resumeHeartbeatAfterInteraction);
    return () => {
      document.body.classList.remove("raw-flesh-active");
      window.clearInterval(ramp);
      window.removeEventListener("pointerdown", resumeHeartbeatAfterInteraction);
      window.removeEventListener("keydown", resumeHeartbeatAfterInteraction);
      heartbeat.loop = false;
      heartbeat.pause();
      heartbeat.src = "";
    };
  }, [crashed]);

  useEffect(() => {
    if (!crashed || crashHandled.current) return;
    crashHandled.current = true;
    onCrash();
    const file = new Blob(["666"], { type: "text/plain;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = "666.txt";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    window.setTimeout(onCrashComplete, 5000);
  }, [crashed, onCrash]);

  return (
    <div className={`raw-flesh-ambience${elapsed >= 60 ? " is-awakening" : ""}${crashed ? " is-crashed" : ""}`} style={{ "--flesh-intensity": Math.min(1, Math.max(0, (elapsed - 60) / 60)), filter: `contrast(${Math.min(2.2, 1 + Math.max(0, reloadCount - 10) * 0.12)})` }}>
      {elapsed >= 60 && <img className="raw-flesh-static" src={RawFleshStatic} alt="" style={{ opacity: Math.min(0.72, Math.max(0, (elapsed - 60) / 90 * 0.72)) }} />}
      <div className="raw-flesh-noise" aria-hidden="true" style={{ opacity: 0.04 + Math.min(1, Math.max(0, (elapsed - 60) / 60)) * 0.5 }} />
      {elapsed >= 60 && <img className="raw-flesh-hand" src={elapsed < 62 ? RawFleshHandMoving : RawFleshHand} alt="" />}
      <div className="raw-flesh-status">{crashed ? "666" : "666  •  666"}</div>
      {crashed && <div className="raw-flesh-crash"><img src={RawFleshEnd} alt="" /></div>}
    </div>
  );
}

function ProjectRail({ title, onViewAll, children }) {
  const railRef = useRef(null);

  const scrollRail = (direction) => {
    railRef.current?.scrollBy({
      left: direction * 360,
      behavior: "smooth"
    });
  };

  return (
    <div className="project-rail">
      <div className="project-rail-header">
        <h2 className="section-title">{title}</h2>
        <div className="project-rail-actions">
          <button className="project-scroll-btn" type="button" aria-label={`Scroll ${title} left`} onClick={() => scrollRail(-1)}>‹</button>
          <button className="project-scroll-btn" type="button" aria-label={`Scroll ${title} right`} onClick={() => scrollRail(1)}>›</button>
          <button className="project-view-all" type="button" onClick={onViewAll}>View All</button>
        </div>
      </div>
      <div className="project-scroll-wrapper" ref={railRef}>
        {children}
      </div>
    </div>
  );
}

function ProjectCard({ project, index, onOpenProject, showFeaturedBadge = false }) {
  return (
    <article className="featured-card home-project-card" style={{ "--delay": index + 1 }}>
      <button className="home-project-open" type="button" onClick={() => onOpenProject(project)}>
        <div className="featured-thumb-wrapper">
          <ProjectThumbnail
            project={project}
            alt={project.title}
            loading={index < 4 ? "eager" : "lazy"}
            fetchPriority={index < 4 ? "high" : "low"}
          />
          {showFeaturedBadge && <span className="featured-badge">FEATURED</span>}
        </div>
        <div className="featured-info">
          <h3>{project.title}</h3>
          <p className="featured-author">
            {project.authorAvatar
              ? <img className="avatar avatar-xs avatar-img" src={project.authorAvatar} alt="" loading="lazy" decoding="async" />
              : <span className="avatar avatar-xs">{project.author.slice(0, 1).toUpperCase()}</span>}
            <span>by {project.author}</span>
          </p>
        </div>
      </button>
    </article>
  );
}
