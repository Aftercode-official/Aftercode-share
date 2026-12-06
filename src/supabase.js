// Compatibility client that talks to the Aftercode MongoDB/Express API.
// Replaces the previous @supabase/supabase-js client with a small shim that
// implements only the surface used by the frontend (auth + storage + no-op realtime).

const rawApiBase = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
const API_BASE = rawApiBase && !rawApiBase.endsWith("/api") ? `${rawApiBase}/api` : rawApiBase;
const FILE_BASE = API_BASE.replace(/\/api$/, "");
const STORAGE_KEY = "aftercode-auth-v1";

export const isSupabaseConfigured = Boolean(API_BASE);

function readSession() {
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "null");
  } catch {
    return null;
  }
}

function writeSession(session) {
  try {
    if (session) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage failures (private mode etc.).
  }
}

function currentUser() {
  return readSession()?.user ?? null;
}

async function request(path, { method = "GET", body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const error = new Error(payload?.error || `Request failed with status ${response.status}.`);
    error.status = response.status;
    error.code = payload?.code;
    throw error;
  }
  return payload;
}

const auth = {
  async getSession() {
    const session = readSession();
    return { data: { session: session?.access_token ? session : null } };
  },
  async getUser() {
    return { data: { user: currentUser() } };
  },
  async signUp({ email, password, options }) {
    const metadata = options?.data ?? {};
    try {
      const data = await request("/auth/sign-up", {
        method: "POST",
        body: {
          email,
          password,
          displayName: metadata.display_name ?? "",
          username: metadata.username ?? metadata.display_name ?? ""
        }
      });
      if (data?.session?.access_token) {
        writeSession({ access_token: data.session.access_token, user: data.user });
      }
      return { data: { user: data?.user ?? null, session: data?.session ?? null } };
    } catch (error) {
      return { data: { user: null, session: null }, error };
    }
  },
  async setSession({ access_token }) {
    try {
      if (!access_token) throw new Error("Missing access token.");
      const data = await request("/auth/me", { token: access_token });
      writeSession({ access_token, user: { id: data.id, email: data.email, user_metadata: data.metadata } });
      return { error: null };
    } catch (error) {
      return { error };
    }
  },
  async signOut() {
    writeSession(null);
    return { error: null };
  },
  async resetPasswordForEmail() {
    // Password reset by email is not available without an email provider.
    return { error: null };
  },
  async updateUser() {
    return { error: null };
  },
  onAuthStateChange(callback) {
    const listeners = new Set([callback]);
    const emit = (event, session) => listeners.forEach((cb) => cb(event, session));
    window.addEventListener("aftercode:auth-changed", (event) => emit(event.detail.event, event.detail.session));
    return {
      data: {
        subscription: {
          unsubscribe() {
            listeners.clear();
          }
        }
      }
    };
  }
};

function makeBucket(bucketName) {
  return {
    getPublicUrl(path) {
      return { data: { publicUrl: `${FILE_BASE}/files/${bucketName}/${encodeURI(path)}` } };
    },
    async upload(path, file) {
      try {
        const token = readSession()?.access_token;
        if (!token) throw new Error("Sign in to upload files.");
        const form = new FormData();
        form.append("file", file);
        const headers = { Authorization: `Bearer ${token}`, "x-file-path": path };
        const response = await fetch(`${API_BASE}/uploads/${bucketName}`, {
          method: "POST",
          headers,
          body: form
        });
        if (!response.ok) {
          let message = `Upload failed (${response.status})`;
          try {
            const parsed = await response.json();
            if (parsed.error) message = parsed.error;
          } catch {
            message = `Upload failed (${response.status})`;
          }
          throw new Error(message);
        }
        return { error: null };
      } catch (error) {
        return { error };
      }
    },
    async remove(paths) {
      try {
        const token = readSession()?.access_token;
        if (!token) throw new Error("Sign in to delete files.");
        await fetch(`${API_BASE}/uploads/${bucketName}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ paths })
        });
        return { error: null };
      } catch (error) {
        return { error };
      }
    }
  };
}

const storage = {
  from(bucketName) {
    return makeBucket(bucketName);
  }
};

// Realtime channels are not available without Supabase. Chat falls back to the
// existing periodic refresh; presence/online status is disabled.
function makeChannel() {
  const channel = {
    on() { return channel; },
    subscribe() { return channel; },
    async track() { return "ok"; },
    async untrack() { return "ok"; },
    presenceState() { return {}; }
  };
  return channel;
}

export const supabase = isSupabaseConfigured
  ? {
      auth,
      storage,
      channel: () => makeChannel(),
      removeChannel: () => {}
    }
  : null;

export function notifyAuthChanged(user) {
  const session = user ? readSession() : null;
  window.dispatchEvent(new CustomEvent("aftercode:auth-changed", {
    detail: { event: user ? "SIGNED_IN" : "SIGNED_OUT", session }
  }));
}