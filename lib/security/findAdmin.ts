import { getAdminAuth } from '../firebaseAdmin';

let cached: { uid: string; at: number } | null = null;
const CACHE_MS = 5 * 60 * 1000;

/** First Firebase Auth user whose custom claims include `{ admin: true }`. */
export async function findAdminUid(): Promise<string | null> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.uid;
  const auth = getAdminAuth();
  let pageToken: string | undefined;
  do {
    const page = await auth.listUsers(1000, pageToken);
    const match = page.users.find((user) => user.customClaims?.admin === true);
    if (match) {
      cached = { uid: match.uid, at: Date.now() };
      return match.uid;
    }
    pageToken = page.pageToken;
  } while (pageToken);
  return null;
}
