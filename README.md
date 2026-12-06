# Aftercode Share

Aftercode Share is a React + Vite app for discovering and sharing Scratch projects. GitHub Pages (or any static host) serves the frontend, and a Node.js + Express API backed by **MongoDB Atlas** provides authentication, projects, chat, profiles, events, and the Kat Coin shop.

## Architecture

- **Frontend**: React + Vite (`src/`). Talks to the API via `VITE_API_BASE_URL`.
- **Backend**: Node.js + Express (`server/`). Uses the MongoDB Node driver, `bcryptjs` for password hashing, `jsonwebtoken` for sessions, and GridFS for file storage (`.sb3` projects, thumbnails, chat media).
- **Auth**: Custom email/username + password auth. The server issues a JWT access token; the browser stores it and sends it as `Authorization: Bearer <token>`.
- **Storage**: Files are stored in MongoDB GridFS (`project-files` and `chat-media` buckets) and served from `${PUBLIC_BASE_URL}/files/<bucket>/<path>`.

## Running locally

1. Copy `.env.example` to `.env` and fill in the values:
   - `MONGODB_URI` — MongoDB Atlas connection string.
   - `MONGODB_DB` — database name (default `aftercode`).
   - `JWT_SECRET` — long random string used to sign access tokens.
   - `PUBLIC_BASE_URL` — public URL of the API server (used to build file URLs).
   - `ALLOWED_ORIGINS` — comma-separated list of allowed frontend origins.
   - `EVENT_ADMIN_USER_IDS` — comma-separated user IDs allowed to create events.
2. Install dependencies and start the API and frontend:

   ```sh
   npm install
   npm run dev:api   # Express API on http://localhost:3001
   npm run dev       # Vite frontend on http://localhost:5173
   ```

3. Set `VITE_API_BASE_URL=http://localhost:3001/api` in `.env` (or `.env.local`) for the frontend.

Use Node.js 22 LTS. The repository pins Node 22 in `.nvmrc` and `package.json`.

## Deploying

- **API**: Deploy the `server/` directory to any Node.js host (Render, Railway, a VPS, etc.). Set the environment variables above. Make sure `PUBLIC_BASE_URL` points at the deployed API so file URLs resolve.
- **Frontend**: Build with `npm run build` and publish `dist/` to GitHub Pages or any static host. Set the `VITE_API_BASE_URL` build variable to the deployed API URL (for GitHub Actions, add it as an Actions variable).

## API

All responses use JSON except a successful delete, which returns `204 No Content`. Authenticated requests must send the JWT access token using the Bearer scheme in the `Authorization` header.

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/api/auth/sign-up` | Create an account (email, password, displayName) |
| `POST` | `/api/auth/sign-in` | Sign in with username + password |
| `GET` | `/api/auth/me` | Validate the token and return the signed-in user |
| `GET` | `/api/profiles/me` | Get the signed-in user's profile |
| `PUT` | `/api/profiles/me` | Update the signed-in user's profile |
| `GET` | `/api/profiles/lookup` | Look up a user by username, or many by ID (POST) |
| `GET` | `/api/profiles/:id` | Get a public profile with projects and favorites |
| `GET` | `/api/projects` | List up to 100 public projects |
| `POST` | `/api/projects` | Create a project for the signed-in user |
| `GET` | `/api/projects/:id` | Get a public project (by UUID or project number) |
| `PATCH` | `/api/projects/:id` | Update a project owned by the signed-in user |
| `DELETE` | `/api/projects/:id` | Delete a project owned by the signed-in user |
| `POST` | `/api/projects/:id/view` | Record a project view |
| `GET` | `/api/project-interactions?projectId=:id` | Get likes, favorites, and comments |
| `POST` | `/api/project-interactions?projectId=:id` | Like/favorite/comment/donate |
| `GET` | `/api/activity` | Recent community activity (signed-in users) |
| `GET` | `/api/notifications` | Notifications for the signed-in user |
| `PATCH` | `/api/notifications` | Mark notifications as read |
| `GET` | `/api/follows?userId=:id` | Follower/following counts and lists |
| `POST` | `/api/follows` | Follow or unfollow a user |
| `GET` | `/api/chat` | Recent global chat messages |
| `POST` | `/api/chat` | Send a chat message |
| `DELETE` | `/api/chat` | Delete a chat message |
| `GET` | `/api/announcements` | Current global announcement |
| `POST` | `/api/announcements` | Publish an announcement (admin) |
| `GET` | `/api/events` | Upcoming public events |
| `POST` | `/api/events` | Create an event (configured admins) |
| `GET` | `/api/profile-comments?profileId=:id` | List profile comments |
| `POST` | `/api/profile-comments` | Post a profile comment |
| `GET` | `/api/shop` | Decorations, balance, and missions |
| `POST` | `/api/shop` | Purchase, claim mission, or claim daily reward |
| `*` | `/api/admin/*` | Bans, chat reports, decorations, Kat Coin grants (admin) |

## Uploading Scratch projects

Signed-in users upload a validated `.sb3` file (max 50 MB) to their own folder via `POST /api/uploads/project-files`, then create a project that references the stored `assetPath`. Uploaded projects are listed in Explore, run in an embedded TurboWarp player, and can be downloaded as `.sb3`.

## Kat Coin

Each user has a wallet (starting balance 500 KC). Users earn Kat Coin by completing daily missions and the profile milestone, spend it on profile decorations in the shop, and can donate Kat Coin to other users' projects.

## Testing

An end-to-end smoke test spins up an in-memory MongoDB and exercises the main API flows:

```sh
npm install -D mongodb-memory-server
node scripts/smoke.mjs
```