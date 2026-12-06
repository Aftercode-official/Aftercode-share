// Public user IDs only. Authorization is always enforced again by the server.
export const ADMIN_USER_IDS = Object.freeze([
  "e5fb3ec8-0177-488d-93f6-9702ee6aef38", // katboizz (MongoDB)
  "5c7667c5-7119-44fc-bd62-28ba3d4507d0", // katboizz (legacy)
  "e3d2ee4e-e24f-4f7d-9f31-f92fabc9a628", // thinh1234231t
  "f251ac34-c6e5-47e2-9fd4-5d5bf259f540" // Studio Dự Án Người Việt
]);

export function isAdminUserId(userId) {
  return ADMIN_USER_IDS.includes(userId);
}
