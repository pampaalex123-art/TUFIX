import type { VercelRequest, VercelResponse } from '@vercel/node';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

const initFirebase = () => {
  if (!getApps().length) {
    initializeApp({
      credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}')),
    });
  }
  return { db: getFirestore(), messaging: getMessaging() };
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const { db, messaging } = initFirebase();
    const { userId, type, message, relatedEntityId } = req.body;

    if (!userId || !type || !message) {
      return res.status(400).json({ error: 'userId, type, and message are required' });
    }

    // 1. Create and save notification to Firestore
    const notifId = `notif-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const notificationDoc = {
      id: notifId,
      userId,
      type,
      message,
      isRead: false,
      timestamp: new Date().toISOString(),
      relatedEntityId: relatedEntityId || '',
    };

    await db.collection('notifications').doc(notifId).set(notificationDoc);

    // 2. Look up fcmToken for the recipient in 'users' and 'workers'
    let fcmToken: string | undefined = undefined;
    
    // Check users collection first
    const userDoc = await db.collection('users').doc(userId).get();
    if (userDoc.exists) {
      fcmToken = userDoc.data()?.fcmToken;
    }

    // If not found, check workers collection
    if (!fcmToken) {
      const workerDoc = await db.collection('workers').doc(userId).get();
      if (workerDoc.exists) {
        fcmToken = workerDoc.data()?.fcmToken;
      }
    }

    // 3. Send push notification if token exists
    if (fcmToken) {
      console.log(`Sending FCM notification to user ${userId} using token ${fcmToken}`);
      try {
        await messaging.send({
          token: fcmToken,
          notification: {
            title: 'TUFIX',
            body: message,
          },
          data: {
            type,
            relatedEntityId: relatedEntityId || '',
          },
          android: {
            priority: 'high',
            notification: {
              sound: 'default',
            }
          },
          apns: {
            payload: {
              aps: {
                sound: 'default',
                badge: 1
              }
            }
          }
        });
      } catch (fcmError) {
        console.error('Failed to send FCM message:', fcmError);
      }
    } else {
      console.log(`No FCM token found for user ${userId}, saved in Firestore only`);
    }

    return res.status(200).json({ success: true, notification: notificationDoc });
  } catch (error: any) {
    console.error('Send Notification Error:', error);
    return res.status(500).json({ error: error.message || 'Failed to send notification' });
  }
}
