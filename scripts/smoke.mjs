import { MongoMemoryServer } from "mongodb-memory-server";
import { connectDb, closeDb } from "../server/db.js";
import { createApp } from "../server/app.js";

const mongod = await MongoMemoryServer.create();
process.env.MONGODB_URI = mongod.getUri();
process.env.MONGODB_DB = "aftercode_test";
process.env.JWT_SECRET = "testsecret";
process.env.PUBLIC_BASE_URL = "http://localhost:3999";

await connectDb();
const app = createApp();
const server = app.listen(3999);
const base = "http://localhost:3999";

function req(path, { method = "GET", body, token } = {}) {
  const headers = {};
  if (body) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
}

let passed = 0;
let failed = 0;
function check(name, cond, extra = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${extra}`); }
}

try {
  // sign up
  let r = await req("/api/auth/sign-up", { method: "POST", body: { email: "a@b.com", password: "secret1", displayName: "Alice", username: "alice" } });
  let j = await r.json();
  check("sign-up 201", r.status === 201, JSON.stringify(j));
  const token = j.session?.access_token;
  check("sign-up token", Boolean(token));

  // me
  r = await req("/api/auth/me", { token });
  j = await r.json();
  check("me 200", r.status === 200 && j.id, JSON.stringify(j));

  // duplicate sign-up
  r = await req("/api/auth/sign-up", { method: "POST", body: { email: "a@b.com", password: "secret1", displayName: "Alice2", username: "alice2" } });
  check("dup sign-up 409", r.status === 409);

  // sign-in wrong
  r = await req("/api/auth/sign-in", { method: "POST", body: { username: "alice", password: "wrong" } });
  check("sign-in wrong 401", r.status === 401);

  // sign-in ok
  r = await req("/api/auth/sign-in", { method: "POST", body: { username: "alice", password: "secret1" } });
  j = await r.json();
  check("sign-in 200", r.status === 200 && j.session?.access_token, JSON.stringify(j));

  // profiles/me GET
  r = await req("/api/profiles/me", { token });
  j = await r.json();
  check("profiles/me 200", r.status === 200 && j.profile?.display_name === "Alice", JSON.stringify(j));

  // profiles/me PUT
  r = await req("/api/profiles/me", { method: "PUT", token, body: { bio: "hello world", avatarUrl: "http://x/y.png" } });
  j = await r.json();
  check("profiles/me PUT", r.status === 200 && j.profile?.bio === "hello world", JSON.stringify(j));

  // create project (scratch id)
  r = await req("/api/projects", { method: "POST", token, body: { title: "Game", scratchProjectId: "123456", category: "Games", tags: ["g"], description: "d" } });
  j = await r.json();
  check("create project 201", r.status === 201 && j.project?.project_number, JSON.stringify(j));
  const projectId = j.project?.id;

  // list projects
  r = await req("/api/projects");
  j = await r.json();
  check("list projects", r.status === 200 && j.projects?.length === 1 && j.projects[0].likes === 0, JSON.stringify(j));

  // get project by number
  r = await req("/api/projects/1");
  j = await r.json();
  check("get project by number", r.status === 200 && j.project?.id === projectId, JSON.stringify(j));

  // like
  r = await req("/api/project-interactions?projectId=" + projectId, { method: "POST", token, body: { action: "like", enabled: true } });
  check("like", r.status === 200);
  r = await req("/api/project-interactions?projectId=" + projectId, { token });
  j = await r.json();
  check("interactions like count", j.interaction?.likes === 1 && j.interaction?.liked === true, JSON.stringify(j));

  // comment
  r = await req("/api/project-interactions?projectId=" + projectId, { method: "POST", token, body: { action: "comment", text: "nice" } });
  check("comment", r.status === 200);

  // view (self -> not counted)
  r = await req("/api/projects/" + projectId + "/view", { method: "POST", token });
  j = await r.json();
  check("view self not counted", r.status === 200 && j.counted === false, JSON.stringify(j));

  // second user + follow
  r = await req("/api/auth/sign-up", { method: "POST", body: { email: "c@d.com", password: "secret2", displayName: "Bob", username: "bob" } });
  j = await r.json();
  const bobToken = j.session?.access_token;
  const bobId = j.user?.id;
  r = await req("/api/follows", { method: "POST", token: bobToken, body: { userId: j.user?.id ? (await (await req("/api/auth/me", { token })).json()).id : "", enabled: true } });
  // fix: follow alice id
  const aliceId = (await (await req("/api/auth/me", { token })).json()).id;
  r = await req("/api/follows", { method: "POST", token: bobToken, body: { userId: aliceId, enabled: true } });
  j = await r.json();
  check("follow", r.status === 200 && j.isFollowing === true && j.followersCount === 1, JSON.stringify(j));

  // view by bob (counted)
  r = await req("/api/projects/" + projectId + "/view", { method: "POST", token: bobToken });
  j = await r.json();
  check("view counted", r.status === 200 && j.counted === true && j.views === 1, JSON.stringify(j));

  // chat
  r = await req("/api/chat", { method: "POST", token, body: { text: "hi" } });
  j = await r.json();
  check("chat post", r.status === 201 && j.message?.text === "hi", JSON.stringify(j));
  r = await req("/api/chat");
  j = await r.json();
  check("chat list", r.status === 200 && j.messages?.length === 1, JSON.stringify(j));

  // shop
  r = await req("/api/shop", { token });
  j = await r.json();
  check("shop GET", r.status === 200 && j.balance === 500 && Array.isArray(j.missions), JSON.stringify(j).slice(0, 200));

  // claim daily checkin
  r = await req("/api/shop", { method: "POST", token, body: { action: "claim_daily" } });
  j = await r.json();
  check("claim daily", r.status === 200 && j.balance === 600 && j.reward === 100, JSON.stringify(j));
  // claim again -> 409
  r = await req("/api/shop", { method: "POST", token, body: { action: "claim_daily" } });
  check("claim daily again 409", r.status === 409);

  // notifications (bob follows alice -> alice has notification)
  r = await req("/api/notifications", { token });
  j = await r.json();
  check("notifications", r.status === 200 && j.notifications?.length >= 1, JSON.stringify(j).slice(0,200));

  // activity
  r = await req("/api/activity", { token });
  j = await r.json();
  check("activity", r.status === 200 && Array.isArray(j.activities), JSON.stringify(j).slice(0,120));

  // upload file (multipart)
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array([1,2,3])]), "test.sb3");
  r = await fetch(base + "/api/uploads/project-files", { method: "POST", headers: { Authorization: `Bearer ${token}`, "x-file-path": `${aliceId}/x.sb3` }, body: form });
  j = await r.json();
  check("upload", r.status === 201 && j.url, JSON.stringify(j));
  const fileUrl = j.url;
  r = await fetch(fileUrl);
  check("download file", r.status === 200 && (await r.arrayBuffer()).byteLength === 3);

  // delete project
  r = await req("/api/projects/" + projectId, { method: "DELETE", token });
  check("delete project 204", r.status === 204, "status=" + r.status);
  r = await req("/api/projects/" + projectId);
  check("project gone 404", r.status === 404);

  console.log(`\nRESULT passed=${passed} failed=${failed}`);
} catch (e) {
  console.error("TEST ERROR", e);
  failed++;
} finally {
  server.close();
  await closeDb();
  await mongod.stop();
  process.exit(failed ? 1 : 0);
}