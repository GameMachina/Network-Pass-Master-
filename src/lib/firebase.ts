import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId); /* CRITICAL: The app will break without this line */
export const auth = getAuth(app);

// CRITICAL: Validate connection to Firestore as per instructions
async function testConnection() {
  try {
    // Attempt to get a dummy doc from partners to test connection (which is allowed for signed-in users)
    // Using a non-existent doc in a valid collection is fine for testing connection
    await getDocFromServer(doc(db, 'partners', 'connection_test'));
    console.log("[Firebase] Firestore connection check: OK");
  } catch (error: any) {
    if (error.code === 'permission-denied') {
      console.warn("[Firebase] Firestore connection pending auth...");
    } else if (error.message.includes('the client is offline')) {
      console.error("[Firebase] Client is offline. Please check your Firebase configuration.");
    } else {
      console.error("[Firebase] Firestore check failed:", error);
    }
  }
}

testConnection();
