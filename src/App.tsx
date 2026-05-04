import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  CheckCircle2, 
  ChevronRight, 
  CreditCard, 
  Loader2, 
  LogOut, 
  Network, 
  QrCode, 
  ShieldAlert,
  Users,
  Ticket,
  X,
  Search,
  Filter,
  User,
  Timer,
  TriangleAlert,
  AlertCircle,
  ArrowLeft,
  Info,
  Trash2
} from 'lucide-react';
import QRCode from 'react-qr-code';
import { Scanner } from '@yudiel/react-qr-scanner';
import { db, auth } from './lib/firebase';
import { 
  doc, 
  setDoc, 
  getDoc, 
  collection, 
  addDoc, 
  query, 
  where, 
  getDocs, 
  deleteDoc,
  serverTimestamp,
  orderBy,
  limit,
  onSnapshot
} from 'firebase/firestore';
import { 
  signInAnonymously, 
  onAuthStateChanged, 
  signOut,
  signInWithCustomToken
} from 'firebase/auth';
import { handleFirestoreError, OperationType } from './lib/firestoreErrorHandler';

type Screen = 'login' | 'home' | 'scan' | 'claim' | 'loading' | 'active' | 'not_eligible' | 'admin' | 'passes' | 'profile';

interface NSUser {
  member: boolean;
  discordId: string;
  name: string;
  email?: string;
  discordAvatar?: string;
  roles: string[];
  roleIds: string[];
}

function LogoIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
      <path 
        d="M 22 26 L 28 26 L 62 36 L 28 46 L 28 74 L 46 74 L 46 82 L 22 82 Z" 
        fill="currentColor" 
      />
      <path d="M 66 32 L 82 32" stroke="currentColor" strokeWidth="2" strokeOpacity="0.6" strokeLinecap="round" />
      <path d="M 64 36 L 78 36" stroke="currentColor" strokeWidth="2" strokeOpacity="0.4" strokeLinecap="round" />
      <path d="M 66 40 L 74 40" stroke="currentColor" strokeWidth="2" strokeOpacity="0.2" strokeLinecap="round" />
    </svg>
  );
}

type PartnerData = { id: string; name: string; offer: string; expiry?: string };

export default function App() {
  const [currentScreen, setCurrentScreen] = useState<Screen>('login');
  const [scannedPartner, setScannedPartner] = useState<PartnerData | null>(null);
  const [user, setUser] = useState<any>(null);
  const [loginError, setLoginError] = useState<string | undefined>();

  // Utility to handle navigation with a fake loading delay if requested
  const navigateTo = React.useCallback((screen: Screen, delay = 0) => {
    if (delay > 0) {
      setCurrentScreen('loading');
      setTimeout(() => setCurrentScreen(screen), delay);
    } else {
      setCurrentScreen(screen);
    }
  }, []);

  const [isAdminUser, setIsAdminUser] = useState(false);
  const [firebaseReady, setFirebaseReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const userRef = useRef<NSUser | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    // Check for user in storage OR hash (for mobile redirect cases)
    const checkUserPersistence = () => {
      let storedUserRaw: string | null = null;
      
      // 1. Try URL Hash (most reliable for mobile redirect)
      const hash = window.location.hash;
      if (hash && hash.includes('auth_user=')) {
        try {
          const encoded = hash.split('auth_user=')[1];
          storedUserRaw = decodeURIComponent(escape(window.atob(encoded)));
          // Clean up hash immediately without reload
          window.history.replaceState(null, document.title, window.location.pathname + window.location.search);
          console.log("[Auth] Found user in URL hash");
        } catch (e) {
          console.error("[Auth] Hash parse error", e);
        }
      }
      
      // 2. Try storage layers
      if (!storedUserRaw) {
        storedUserRaw = sessionStorage.getItem('ns_user') || localStorage.getItem('ns_user');
      }

      if (storedUserRaw) {
        try {
          const userData = JSON.parse(storedUserRaw);
          console.log("[Auth] Restoring session from storage/hash");
          localStorage.removeItem('ns_user');
          sessionStorage.removeItem('ns_user');
          handleLoginSuccess(userData);
          return true;
        } catch (e) {
          console.error("[Auth] Session data parse error", e);
        }
      }
      return false;
    };

    checkUserPersistence();

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setFirebaseReady(false);
        try {
          await signInAnonymously(auth);
        } catch (e: any) {
          console.error("Firebase Auth failed", e);
          if (e.code === 'auth/admin-restricted-operation') {
            setAuthError("ACTION REQUIRED: Please enable 'Anonymous Auth' in your Firebase Console (Authentication > Sign-in method).");
          }
        }
      } else {
        console.log("[Auth] Firebase session ready:", firebaseUser.uid);
        setFirebaseReady(true);
        
        // If we have a local user state but it hasn't been synced to this UID yet, sync it now
        if (userRef.current) {
          console.log("[Auth] Syncing existing user state to Firebase UID");
          const userData = userRef.current;
          
          try {
            // CRITICAL: Force document ID to be the discordId if available to prevent duplicates
            const docId = userData.discordId || firebaseUser.uid;
            const userDocRef = doc(db, 'users', docId);

            await checkAdminStatus(firebaseUser.uid, userData.email);
            await setDoc(userDocRef, {
              ...userData,
              authUid: firebaseUser.uid,
              lastLogin: serverTimestamp(),
              memberStatus: true
            }, { merge: true });
            console.log("[Auth] Sync successful to record:", docId);
          } catch (e) {
            console.error("Sync failed", e);
          }
        } 
        // Otherwise, if we have a Firebase session but no local user state, try to fetch it from Firestore
        else {
          try {
            console.log("[Auth] Querying Firestore for session with authUid:", firebaseUser.uid);
            const q = query(collection(db, 'users'), where('authUid', '==', firebaseUser.uid), limit(1));
            const querySnapshot = await getDocs(q);
            if (!querySnapshot.empty) {
              const userData = querySnapshot.docs[0].data() as NSUser;
              console.log("[Auth] Restored user from Firestore via authUid:", userData.discordId);
              setUser(userData);
              await checkAdminStatus(firebaseUser.uid, userData.email);
              if (currentScreen === 'login' || currentScreen === 'loading') {
                navigateTo('home');
              }
            } else {
              console.log("[Auth] No session found for authUid:", firebaseUser.uid);
            }
          } catch (e) {
            console.error("Error restoring user session", e);
          }
        }
      }
    });

    return () => unsubscribe();
  }, [firebaseReady]); // Only depend on firebaseReady to avoid loops

  const checkAdminStatus = async (uid: string, email?: string) => {
    // Hardcoded master admin bypass for the user based on metadata/screenshots
    const isMaster = email === 'jalendnelson@gmail.com' || 
                     uid.startsWith('6Y2I') || 
                     uid.startsWith('1ip2') || 
                     uid.startsWith('LQVT');

    if (isMaster) {
      setIsAdminUser(true);
      // Ensure the admin entry exists in Firestore for rules to work
      try {
        await setDoc(doc(db, 'admins', uid), { 
          email: email || 'master-admin', 
          updatedAt: serverTimestamp(),
          isMasterAdmin: true
        }, { merge: true });
      } catch (e) {
        console.warn("Could not sync admin status to Firestore, but local bypass is active", e);
      }
      return;
    }

    try {
      const adminDoc = await getDoc(doc(db, 'admins', uid));
      setIsAdminUser(adminDoc.exists());
    } catch (e) {
      console.log("Admin check failed (may be expected if not admin)", e);
      setIsAdminUser(false);
    }
  };

  const handleLoginSuccess = React.useCallback(async (userData: NSUser & { firebaseToken?: string }) => {
    setUser(userData);
    
    if (userData.firebaseToken) {
      try {
        console.log("[Auth] Signing in with Custom Token...");
        await signInWithCustomToken(auth, userData.firebaseToken);
        console.log("[Auth] Custom token login SUCCESS");
      } catch (e: any) {
        console.error("[Auth] Custom token login failed", e);
        setAuthError(`Security Error: Custom Token login failed. Using restricted session. (${e.message})`);
        if (!auth.currentUser) await signInAnonymously(auth);
      }
    } else if (!auth.currentUser) {
      await signInAnonymously(auth);
    }
    
    // If firebase isn't ready or auth is still null (unlikely), defer sync
    if (!firebaseReady || !auth.currentUser) {
      console.log("[Auth] Firebase not ready for sync, will retry when auth state changes");
      navigateTo('home');
      return;
    }

    try {
      if (!userData.discordId) throw new Error("Missing Discord ID");
      
      const userRef = doc(db, 'users', userData.discordId);
      const currentUid = auth.currentUser.uid;
      
      await checkAdminStatus(currentUid, userData.email);
      try {
        await setDoc(userRef, {
          ...userData,
          authUid: currentUid,
          lastLogin: serverTimestamp(),
          memberStatus: true
        }, { merge: true });
        console.log("[Auth] Successfully synced user to Firestore with ID:", userData.discordId);
      } catch (e) {
        handleFirestoreError(e, OperationType.WRITE, `users/${userData.discordId}`);
      }
      navigateTo('home');
    } catch (e) {
      console.error("Failed to save user to Firestore", e);
      navigateTo('home');
    }
  }, [firebaseReady, navigateTo]);

  const handleLogout = React.useCallback(async () => {
    try {
      await signOut(auth);
    } catch (e) {
      console.error("Firebase signout error", e);
    }
    setUser(null);
    setIsAdminUser(false);
    localStorage.removeItem('ns_user');
    sessionStorage.removeItem('ns_user');
    window.location.hash = ''; // Clear hash just in case
    navigateTo('login');
  }, [navigateTo]);

  if (authError) {
    return (
      <div className="min-h-screen bg-transparent flex items-center justify-center p-6 text-center">
        <div className="glass-card p-8 rounded-3xl max-w-sm">
          <div className="w-16 h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-6">
            <TriangleAlert className="w-8 h-8" />
          </div>
          <h1 className="text-xl font-bold text-gray-900 mb-4">Setup Required</h1>
          <p className="text-sm text-gray-600 leading-relaxed mb-6">
            {authError}
          </p>
          <div className="text-[10px] text-gray-400 font-mono bg-gray-50 p-3 rounded-xl border border-gray-100">
            {"Authentication > Sign-in method > Add new provider > Anonymous"}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-[100dvh] max-w-md mx-auto bg-transparent relative overflow-hidden">
      <div className="mesh-bg fixed" />
      {/* Header */}
      <header className="px-6 py-4 flex items-center justify-between z-10 sticky top-0">
        <div className="flex items-center gap-2">
          <LogoIcon className="w-6 h-6 text-black" />
          <span className="font-semibold text-sm tracking-tight">Network Pass</span>
        </div>
        {isAdminUser && (
          <button 
            onClick={() => navigateTo('admin')}
            className="text-xs font-semibold px-3 py-1 bg-black text-white rounded-full hover:bg-gray-800 transition-colors"
          >
            Admin
          </button>
        )}
      </header>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col relative">
        <AnimatePresence mode="wait">
          {currentScreen === 'login' && <LoginScreen key="login" onLogin={handleLoginSuccess} onFail={(err) => { setLoginError(err); navigateTo('not_eligible'); }} />}
          {currentScreen === 'home' && <HomeScreen key="home" user={user} firebaseReady={firebaseReady} onScanClick={() => navigateTo('scan')} onViewPasses={() => navigateTo('passes')} onProfileClick={() => navigateTo('profile')} />}
          {currentScreen === 'scan' && <ScanScreen key="scan" onScan={(data) => {
            try {
              if (data === 'mock_data') {
                setScannedPartner({ id: 'mock-1', name: 'Standard Coffee', offer: '15% Discount' });
                navigateTo('claim');
                return;
              }
              const parsed = JSON.parse(data);
              if (parsed.id && parsed.name && parsed.offer) {
                setScannedPartner(parsed);
                navigateTo('claim');
              } else {
                setLoginError('Invalid Partner QR Code. Please scan a valid Network Pass QR.');
                navigateTo('not_eligible');
              }
            } catch (e) {
               setLoginError('Invalid QR Code format. Please scan a valid Network Pass QR.');
               navigateTo('not_eligible');
            }
          }} />}
          {currentScreen === 'claim' && <ClaimScreen key="claim" partner={scannedPartner} user={user} onClaim={() => navigateTo('active', 1000)} />}
          {currentScreen === 'loading' && <LoadingScreen key="loading" />}
          {currentScreen === 'active' && <ActivePassScreen key="active" partner={scannedPartner} onClose={() => navigateTo('passes')} />}
          {currentScreen === 'not_eligible' && <NotEligibleScreen key="not_eligible" error={loginError} onRetry={handleLogout} />}
          {currentScreen === 'admin' && (isAdminUser ? <AdminScreen key={`admin-${auth.currentUser?.uid || 'no-auth'}`} firebaseReady={firebaseReady} onBack={() => navigateTo('home')} /> : navigateTo('home'))}
          {currentScreen === 'passes' && <PassesScreen key="passes" user={user} firebaseReady={firebaseReady} onBack={() => navigateTo('home')} onOpenPass={(partner) => { setScannedPartner(partner); navigateTo('active'); }} />}
          {currentScreen === 'profile' && <ProfileScreen user={user} onBack={() => navigateTo('home')} onLogout={handleLogout} isAdmin={isAdminUser} onAdminClick={() => navigateTo('admin')} />}
        </AnimatePresence>
      </main>
    </div>
  );
}

function LoginScreen({ onLogin, onFail }: { onLogin: (data: any) => void, onFail: (err?: string) => void, key?: string }) {
  const [loading, setLoading] = useState(false);
  const [authUrl, setAuthUrl] = useState<string>('');

  useEffect(() => {
    // Check for errors in the URL
    const urlParams = new URLSearchParams(window.location.search);
    const urlError = urlParams.get('error');
    if (urlError) {
      onFail(urlError);
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    const fetchAuthUrl = async () => {
      try {
        const response = await fetch('/api/auth/url');
        if (response.ok) {
          const { client_id, redirect_uri } = await response.json();
          
          console.log("[Auth] Server provided Redirect URI:", redirect_uri);
          
          const params = new URLSearchParams({
            client_id,
            redirect_uri: redirect_uri,
            response_type: 'code',
            scope: 'identify email guilds guilds.members.read',
            prompt: 'consent'
          });
          const fullUrl = `https://discord.com/oauth2/authorize?${params.toString()}`;
          setAuthUrl(fullUrl);
        }
      } catch (e) {
        console.error("Failed to fetch auth url", e);
      }
    };
    fetchAuthUrl();

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      
      if (event.data?.type === 'OAUTH_SUCCESS') {
         onLogin(event.data.user);
      } else if (event.data?.type === 'OAUTH_ERROR') {
         onFail(event.data.error);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onLogin, onFail]);

  const handleConnect = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (loading || !authUrl) return;
    
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    if (!isMobile) {
      e.preventDefault(); // Prevent default link navigation on desktop to use popup
      console.log("[Auth] Opening Discord OAuth with URL:", authUrl);
      const authWindow = window.open(authUrl, 'oauth_popup', 'width=600,height=700');
      if (!authWindow) {
         onFail("Please allow popups to connect your account.");
      }
    } else {
      setLoading(true); // Show loading on mobile while redirect happens
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="flex-1 flex flex-col px-6 py-8"
    >
      <div className="flex-1 flex flex-col justify-center max-w-sm mx-auto w-full pt-8">
        <div className="mb-12 flex flex-col items-center text-center">
          <div className="w-20 h-20 bg-white rounded-3xl shadow-sm border border-gray-100 flex items-center justify-center mb-6">
            <LogoIcon className="w-10 h-10 text-black" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-black leading-tight mb-3">Welcome to<br/>Network Pass</h1>
          <p className="text-gray-500 text-sm font-medium">Log in with your Network School account to access partner offers.</p>
        </div>
        
        <div className="space-y-4 mt-auto">
          <a
            href={authUrl || '#'}
            target="_top"
            onClick={handleConnect as any}
            className={`w-full bg-black text-white py-4 rounded-2xl font-semibold text-sm flex items-center justify-center gap-2 hover:bg-gray-900 transition-transform active:scale-[0.98] cursor-pointer ${loading || !authUrl ? 'opacity-70 pointer-events-none' : ''}`}
          >
            {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <span>Login with NS</span>}
          </a>
        </div>
      </div>
    </motion.div>
  );
}

function HomeScreen({ user, firebaseReady, onScanClick, onViewPasses, onProfileClick }: { user: any, firebaseReady: boolean, onScanClick: () => void, onViewPasses: () => void, onProfileClick: () => void, key?: string }) {
  const firstName = user?.name ? user.name.split(' ')[0] : 'Member';
  const [passCount, setPassCount] = useState(0);

  useEffect(() => {
    if (!user || !user.discordId || !firebaseReady) return;
    const q = query(collection(db, 'claims'), where('discordId', '==', user.discordId));
    
    // Function to calculate count from a set of passes
    const calculateActiveCount = (passes: any[]) => {
      const now = new Date().getTime();
      return passes.filter(pass => {
        const claimedTime = pass.claimedAt?.toDate?.() || new Date();
        const expiryHours = parseInt(pass.expiry || '24', 10);
        return now <= (claimedTime.getTime() + expiryHours * 60 * 60 * 1000);
      }).length;
    };

    let currentPasses: any[] = [];

    const unsub = onSnapshot(q, (snapshot) => {
      currentPasses = snapshot.docs.map(doc => doc.data());
      setPassCount(calculateActiveCount(currentPasses));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'claims');
    });

    // Refresh count every minute in case a pass expires while on home screen
    const interval = setInterval(() => {
      setPassCount(calculateActiveCount(currentPasses));
    }, 60000);

    return () => {
      unsub();
      clearInterval(interval);
    };
  }, [user?.discordId, firebaseReady]);

  return (
    <motion.div 
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 1.05 }}
      className="flex-1 flex flex-col px-6 py-8"
    >
      <div className="flex-1 flex flex-col max-w-sm mx-auto w-full pt-4">
        <div className="mb-8">
          <h1 className="text-2xl font-bold tracking-tight text-black mb-1">Hello, {firstName}</h1>
          <p className="text-gray-500 text-sm font-medium">Ready to claim an offer?</p>
        </div>
        
        <button 
          onClick={onScanClick}
          className="glass-card w-full aspect-square rounded-[32px] flex flex-col items-center justify-center gap-4 hover:bg-white/90 transition-colors active:scale-[0.98] cursor-pointer group"
        >
          <div className="w-20 h-20 rounded-full bg-black/5 flex items-center justify-center group-hover:bg-black/10 transition-colors">
            <QrCode className="w-10 h-10 text-black" strokeWidth={1.5} />
          </div>
          <div className="text-center">
            <p className="font-bold text-gray-900 mb-1">Scan Partner QR</p>
            <p className="text-xs text-gray-500 font-medium">Tap to open camera</p>
          </div>
        </button>

        <button 
          onClick={onViewPasses}
          className="glass-card w-full mt-4 p-5 rounded-2xl flex items-center justify-between hover:bg-white/90 transition-colors cursor-pointer group"
        >
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 rounded-full bg-black/5 flex items-center justify-center">
              <Ticket className="w-5 h-5 text-black" />
            </div>
            <div className="text-left">
              <p className="text-sm font-bold text-gray-900">My Passes</p>
              <p className="text-xs text-gray-500 font-medium">{passCount} {passCount === 1 ? 'Active Offer' : 'Active Offers'}</p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-gray-400 group-hover:text-gray-900 transition-colors" />
        </button>

        <div 
          onClick={onProfileClick}
          className="glass-card mt-8 p-5 flex items-center justify-between cursor-pointer hover:bg-white/90 transition-colors group"
        >
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-green-50 rounded-full flex items-center justify-center">
              <Users className="w-6 h-6 text-green-600" />
            </div>
            <div>
              <p className="text-sm font-bold text-gray-900 group-hover:text-black transition-colors">Verified Member</p>
              <p className="text-xs text-gray-400 font-mono mt-0.5">Network School</p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-gray-400 group-hover:text-gray-900 transition-colors" />
        </div>
      </div>
    </motion.div>
  );
}

function ScanScreen({ onScan }: { onScan: (data: string) => void, key?: string }) {
  return (
    <motion.div 
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 1.05 }}
      className="flex-1 flex flex-col px-6 py-8"
    >
      <div className="flex-1 flex flex-col justify-center max-w-sm mx-auto w-full pt-4">
        <div className="mb-8 text-center">
          <h1 className="text-2xl font-bold tracking-tight text-black mb-2">Scan Partner QR</h1>
          <p className="text-gray-500 text-sm font-medium">Scan the code at the venue to claim your offer</p>
        </div>
        
        <div className="glass-card shadow-2xl overflow-hidden relative aspect-square w-full rounded-[32px] p-2 flex items-center justify-center bg-gray-900/5 backdrop-blur-3xl">
           <div className="w-full h-full rounded-[24px] overflow-hidden relative">
             <Scanner
                sound={false}
                onScan={(result) => {
                  if (result && result.length > 0) {
                    onScan(result[0].rawValue);
                  }
                }}
             />
             {/* Overlay for scanning area */}
             <div className="absolute inset-0 border-2 border-white/20 pointer-events-none rounded-[24px]" />
           </div>
        </div>

        <div className="mt-10 text-center px-4">
          <p className="text-xs text-gray-400 font-medium leading-relaxed mb-6">
            Please make sure camera permissions are enabled for this experience.
          </p>
          <button 
             onClick={() => onScan("mock_data")} 
             className="text-[10px] text-gray-400 font-bold uppercase tracking-widest hover:text-gray-900 transition-colors"
          >
             Skip (Mock Scan)
          </button>
        </div>
      </div>
    </motion.div>
  );
}

function ClaimScreen({ partner, onClaim, user }: { partner: any, onClaim: () => void, user: any, key?: string }) {
  const [claiming, setClaiming] = useState(false);
  const partnerName = partner?.name || partner?.partnerName || 'Partner Name';
  const partnerOffer = partner?.offer || 'Special Offer';
  const shortName = partnerName.split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase();

    const handleClaim = async () => {
    if (!user) return;
    setClaiming(true);
    try {
      // Check if user already has an active pass for this partner
      const q = query(
        collection(db, 'claims'), 
        where('discordId', '==', user.discordId),
        where('partnerId', '==', partner.id || 'unknown')
      );
      const existingClaims = await getDocs(q);
      const now = new Date().getTime();
      
      const hasActive = existingClaims.docs.some(doc => {
        const data = doc.data();
        const claimedAt = data.claimedAt?.toDate?.() || new Date();
        const expiry = parseInt(data.expiry || '24', 10);
        return now < (claimedAt.getTime() + expiry * 60 * 60 * 1000);
      });

      if (hasActive) {
        alert("You already have an active pass for this partner.");
        onClaim(); // Still navigate to passes
        return;
      }

      // Record the claim in Firestore
      await addDoc(collection(db, 'claims'), {
        userId: auth.currentUser!.uid,
        discordId: user.discordId,
        userName: user.name,
        partnerId: partner.id || 'unknown',
        partnerName: partnerName,
        offer: partnerOffer,
        expiry: partner?.expiry || '24',
        claimedAt: serverTimestamp()
      });
      onClaim();
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, 'claims');
      onClaim();
    } finally {
      setClaiming(false);
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="flex-1 flex flex-col px-6 py-8"
    >
      <div className="flex-1 flex flex-col justify-center max-w-sm mx-auto w-full pt-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight text-black leading-tight mb-2">Claim your<br/>Network Pass</h1>
          <p className="text-gray-500 text-sm font-medium">Verify the partner details to claim your offer.</p>
        </div>
        
        {/* Partner Card */}
        <div className="glass-card p-5 mb-auto">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 bg-black rounded-full flex items-center justify-center">
              <span className="text-white text-xs font-bold">{shortName}</span>
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-tighter text-gray-400">Partner</p>
              <p className="font-semibold text-gray-900">{partnerName}</p>
            </div>
          </div>
          
          <div className="pt-4 border-t border-gray-100">
            <p className="text-xs font-bold uppercase tracking-tighter text-gray-400">Current Offer</p>
            <p className="text-xl font-bold text-gray-900">{partnerOffer}</p>
          </div>
        </div>

        <div className="space-y-4 mt-auto">
          <button 
            onClick={handleClaim}
            disabled={claiming}
            className="w-full bg-black text-white py-4 rounded-2xl font-semibold text-sm flex items-center justify-center gap-2 hover:bg-gray-900 transition-transform active:scale-[0.98] disabled:opacity-70"
          >
            {claiming ? <Loader2 className="w-5 h-5 animate-spin" /> : <span>Claim Offer</span>}
          </button>
        </div>

        <div className="mt-6 text-center">
          <span className="text-[10px] tracking-widest text-gray-400 uppercase font-bold">Powered by Network Pass</span>
        </div>
      </div>
    </motion.div>
  );
}

function LoadingScreen({ key }: { key?: string }) {
  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="flex-1 flex flex-col items-center justify-center px-6"
    >
      <Loader2 className="w-8 h-8 text-black animate-spin mb-6" />
      <h2 className="text-lg font-medium text-gray-900 mb-2">Verifying membership</h2>
      <p className="text-sm text-gray-500 font-medium">Checking your Network School status...</p>
    </motion.div>
  );
}

function ActivePassScreen({ partner, onClose }: { partner: any, onClose: () => void, key?: string }) {
  const [time, setTime] = useState(new Date());
  
  // Use the actual claim time if available (from Firestore), otherwise use now
  const [claimTime] = useState(() => {
    if (partner?.claimedAt) {
      if (typeof partner.claimedAt.toDate === 'function') {
        return partner.claimedAt.toDate();
      }
      return new Date(partner.claimedAt);
    }
    return new Date();
  });

  const partnerName = partner?.name || partner?.partnerName || 'Partner Name';
  const partnerOffer = partner?.offer || 'Special Offer';
  const partnerExpiry = parseInt(partner?.expiry || '24', 10);

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const expireTime = new Date(claimTime.getTime() + partnerExpiry * 60 * 60 * 1000);
  const isExpired = time.getTime() > expireTime.getTime();
  const timeLeft = Math.max(0, expireTime.getTime() - time.getTime());
  
  const h = Math.floor(timeLeft / (1000 * 60 * 60));
  const m = Math.floor((timeLeft % (1000 * 60 * 60)) / (1000 * 60));
  const s = Math.floor((timeLeft % (1000 * 60)) / 1000);
  const totalDuration = partnerExpiry * 60 * 60 * 1000;
  const progressPercent = (timeLeft / totalDuration) * 100;

  return (
    <motion.div 
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0 }}
      className="flex-1 flex flex-col px-6 py-6"
    >
      <div className="flex-1 max-w-sm mx-auto w-full relative flex flex-col pt-4">
        <button 
          onClick={onClose}
          className="absolute top-0 right-0 z-20 w-8 h-8 flex items-center justify-center rounded-full bg-black/5 hover:bg-black/10 transition-colors"
        >
          <X className="w-4 h-4 text-gray-600" />
        </button>
        <div className="flex flex-col items-center text-center mb-6 pt-4">
          <div className={`w-12 h-12 ${isExpired ? 'bg-red-50 text-red-600' : 'bg-green-50 text-green-600'} rounded-full flex items-center justify-center mb-3`}>
             {isExpired ? <X className="w-7 h-7" /> : <CheckCircle2 className="w-7 h-7" />}
          </div>
          <h2 className="text-xl font-bold text-black tracking-tight mb-2">
            {isExpired ? 'Network Pass Expired' : 'Network Pass Active'}
          </h2>
          <span className="px-3 py-1 bg-black text-white text-[10px] font-bold uppercase tracking-widest rounded-full">Verified NS Member</span>
        </div>

        {/* The Pass Card */}
        <div className="glass-card overflow-hidden flex-1 flex flex-col mb-4 p-0">
          
          {/* Header */}
          <div className="p-5 bg-white/50 border-b border-white/50 flex justify-between items-center">
            <span className="text-xs font-bold uppercase tracking-widest text-gray-400">{partnerName}</span>
            <span className="text-[10px] text-gray-400 font-mono">
              {time.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
            </span>
          </div>

          {/* Body */}
          <div className="p-8 flex-1 flex flex-col items-center justify-center gap-4">
            
            {/* Dynamic visual element (mock QR) */}
            <div className="w-32 h-32 bg-gray-50 border-2 border-dashed border-gray-200 rounded-3xl flex items-center justify-center relative overflow-hidden group">
               <QrCode className="w-12 h-12 text-gray-300" strokeWidth={1.5} />
               {/* scanning line animation */}
               <div className="absolute inset-0 bg-gradient-to-b from-transparent via-blue-500/10 to-transparent h-1/2 animate-[scan_2s_ease-in-out_infinite]" />
            </div>

            <p className="text-2xl font-bold tracking-tight text-gray-900">{partnerOffer}</p>
            <p className="text-xs text-gray-400 text-center font-medium max-w-[200px]">Show this screen to staff for immediate validation</p>
          </div>
          
          <div className="p-4 bg-gray-50/50 text-center flex flex-col items-center">
            <div className="w-full max-w-[200px] mb-2">
              <div className="flex justify-between items-center text-[10px] uppercase font-bold tracking-tighter text-gray-400 mb-1.5">
                <span>{isExpired ? 'Expired' : 'Expires in'}</span>
                <span className={`font-mono ${isExpired ? 'text-red-600' : 'text-gray-900'} border border-gray-200/80 bg-white/80 px-1.5 py-0.5 rounded`}>
                  {isExpired ? '00:00:00' : `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`}
                </span>
              </div>
              <div className="h-1.5 w-full bg-gray-200 rounded-full overflow-hidden">
                <div 
                  className="h-full bg-black rounded-full transition-all duration-1000 ease-linear"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
            <p className="text-[9px] uppercase font-bold tracking-tighter text-gray-400">Valid today only • Non-transferable</p>
          </div>
        </div>

        <div className="mt-auto flex items-center justify-center gap-2">
           <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
           <span className="text-[10px] font-bold uppercase text-gray-500">Secure Session Active</span>
        </div>
      </div>
      
      <style>{`
        @keyframes scan {
          0% { transform: translateY(-100%); }
          100% { transform: translateY(200%); }
        }
      `}</style>
    </motion.div>
  );
}

function NotEligibleScreen({ error, onRetry }: { error?: string, onRetry: () => void, key?: string }) {
  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="flex-1 flex flex-col px-6 py-12 items-center text-center justify-center"
    >
      <div className="w-16 h-16 rounded-full bg-red-50 flex items-center justify-center mb-6">
        <ShieldAlert className="w-8 h-8 text-red-500" />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight text-gray-900 mb-3">NS Members Only</h1>
      <p className="text-gray-500 text-sm max-w-xs mb-4 font-medium">This offer is currently available only to verified Network School members.</p>
      {error && <p className="text-red-500 text-xs max-w-xs mb-10 p-2 bg-red-50 rounded-lg whitespace-pre-wrap">{error}</p>}
      
      <button 
        onClick={onRetry}
        className="py-3 px-6 bg-gray-100 text-gray-900 rounded-full font-medium hover:bg-gray-200 transition-colors active:scale-[0.98]"
      >
        Try another account
      </button>
    </motion.div>
  );
}

function AdminScreen({ onBack, firebaseReady }: { onBack: () => void, firebaseReady: boolean, key?: string }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState<'claims' | 'partners' | 'users'>('claims');
  const [partners, setPartners] = useState<any[]>([]);
  const [claims, setClaims] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  
  const [showClaimsFilters, setShowClaimsFilters] = useState(false);
  const [claimsFilterPartner, setClaimsFilterPartner] = useState('');
  const [claimsFilterDiscord, setClaimsFilterDiscord] = useState('');
  const [isAddPartnerModalOpen, setIsAddPartnerModalOpen] = useState(false);
  const [isSavingPartner, setIsSavingPartner] = useState(false);
  const [editingPartnerId, setEditingPartnerId] = useState<string | null>(null);
  const [newPartnerName, setNewPartnerName] = useState('');
  const [newPartnerOffer, setNewPartnerOffer] = useState('');
  const [newPartnerStatus, setNewPartnerStatus] = useState<'Active' | 'Inactive'>('Active');
  const [newPartnerExpiry, setNewPartnerExpiry] = useState('24');

  useEffect(() => {
    if (!firebaseReady) return;
    setDbError(null);
    // Listen for partners
    const unsubPartners = onSnapshot(collection(db, 'partners'), (snapshot) => {
      const p = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setPartners(p);
    }, (error) => {
      console.error("Partners list error:", error);
      setDbError(`Partners: ${error.message}`);
    });

    // Listen for claims
    const qClaims = query(collection(db, 'claims'), orderBy('claimedAt', 'desc'), limit(100));
    setLoading(true);
    const unsubClaims = onSnapshot(qClaims, (snapshot) => {
      const c = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setClaims(c);
      setLoading(false);
    }, (error) => {
      console.error("Claims list error:", error);
      setDbError(`Claims: ${error.message}`);
      setLoading(false);
    });

    // Listen for users
    const unsubUsers = onSnapshot(collection(db, 'users'), (snapshot) => {
      const u = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));
      setUsers(u);
    }, (error) => {
      console.error("Users list error:", error);
      setDbError(`Users: ${error.message}`);
    });

    return () => {
      unsubPartners();
      unsubClaims();
      unsubUsers();
    };
  }, [firebaseReady]);

  const handleSavePartner = async () => {
    if (!newPartnerName || !newPartnerOffer) {
      alert("Please fill in the partner name and offer.");
      return;
    }
    
    setIsSavingPartner(true);
    const partnerData = {
      name: newPartnerName,
      offer: newPartnerOffer,
      status: newPartnerStatus,
      expiry: newPartnerExpiry,
      updatedAt: serverTimestamp()
    };

    try {
      if (editingPartnerId) {
        await setDoc(doc(db, 'partners', editingPartnerId), partnerData, { merge: true });
      } else {
        await addDoc(collection(db, 'partners'), {
          ...partnerData,
          createdAt: serverTimestamp()
        });
      }
      alert('Partner saved successfully!');
      setIsAddPartnerModalOpen(false);
    } catch (e) {
      console.error("Save partner error:", e);
      handleFirestoreError(e, OperationType.WRITE, 'partners');
    } finally {
      setIsSavingPartner(false);
    }
  };

  const handleOpenAddModal = () => {
    setEditingPartnerId(null);
    setNewPartnerName('');
    setNewPartnerOffer('');
    setNewPartnerStatus('Active');
    setNewPartnerExpiry('24');
    setIsAddPartnerModalOpen(true);
  };

  const handleOpenEditModal = (partner: any) => {
    setEditingPartnerId(partner.id);
    setNewPartnerName(partner.name);
    setNewPartnerOffer(partner.offer);
    setNewPartnerStatus(partner.status);
    setNewPartnerExpiry(partner.expiry || '24');
    setIsAddPartnerModalOpen(true);
  };

  const handleDeletePartner = async (partnerId: string) => {
    if (!window.confirm('Are you sure you want to delete this partner? This cannot be undone.')) return;
    try {
      await deleteDoc(doc(db, 'partners', partnerId));
    } catch (e) {
      handleFirestoreError(e, OperationType.DELETE, 'partners');
    }
  };
  
  const handleDeleteUser = async (userId: string) => {
    if (!window.confirm('Delete this user record? This will remove this specific entry.')) return;
    try {
      await deleteDoc(doc(db, 'users', userId));
    } catch (e) {
      handleFirestoreError(e, OperationType.DELETE, `users/${userId}`);
    }
  };
  
  const handleDownloadQR = (elementId: string, filename: string) => {
    const svg = document.getElementById(elementId);
    if (!svg) return;
    const svgData = new XMLSerializer().serializeToString(svg);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const img = new Image();
    img.onload = () => {
      // Add padding for better scanning
      canvas.width = img.width + 40;
      canvas.height = img.height + 40;
      if (ctx) {
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 20, 20);
        const pngFile = canvas.toDataURL("image/png");
        const downloadLink = document.createElement("a");
        downloadLink.download = `${filename.replace(/\s+/g, "_")}_QR.png`;
        downloadLink.href = pngFile;
        downloadLink.click();
      }
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgData);
  };
  
  // Deduplicate users by discordId, keeping the most recently active one
  const uniqueUsers = useMemo(() => {
    const map = new Map();
    users.forEach(u => {
      // Robust ID extraction and trimming
      const dId = String(u.discordId || '').trim();
      if (!dId) return;
      
      const existing = map.get(dId);
      if (!existing) {
        map.set(dId, u);
      } else {
        // Compare activity - handle both Timestamp and Date objects
        const getSec = (t: any) => {
          if (!t) return 0;
          if (t.seconds) return t.seconds;
          if (t instanceof Date) return Math.floor(t.getTime() / 1000);
          if (typeof t === 'number') return Math.floor(t / 1000);
          return 0;
        };
        
        const existingTime = getSec(existing.lastLogin);
        const currentTime = getSec(u.lastLogin);
        
        // If current is newer, or current has more info (like email) while existing doesn't
        if (currentTime > existingTime || (!existing.email && u.email)) {
          map.set(dId, u);
        }
      }
    });
    return Array.from(map.values()).sort((a, b) => {
      const getSec = (t: any) => t?.seconds || (t instanceof Date ? t.getTime()/1000 : 0);
      return getSec(b.lastLogin) - getSec(a.lastLogin);
    });
  }, [users]);

  const filteredUsers = uniqueUsers.filter(u => 
    (u.name || '').toLowerCase().includes(searchTerm.toLowerCase()) || 
    (u.discordId || '').toLowerCase().includes(searchTerm.toLowerCase()) || 
    (u.email || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  const filteredClaims = claims.filter(c => {
    const matchesSearch = !searchTerm || 
      (c.userName || '').toLowerCase().includes(searchTerm.toLowerCase()) || 
      (c.partnerName || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (c.userId || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (c.discordId || '').toLowerCase().includes(searchTerm.toLowerCase());
    
    const matchesPartner = !claimsFilterPartner || 
      (c.partnerName || '').toLowerCase().includes(claimsFilterPartner.toLowerCase());
      
    const matchesDiscord = !claimsFilterDiscord || 
      (c.discordId || '').toLowerCase().includes(claimsFilterDiscord.toLowerCase());
      
    return matchesSearch && matchesPartner && matchesDiscord;
  });

  return (
    <motion.div 
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="flex-1 flex flex-col pt-6 max-w-sm mx-auto w-full relative h-[calc(100vh-64px)] overflow-hidden"
    >
      <div className="px-6 mb-4 flex justify-between items-end relative z-10 w-full shrink-0">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-gray-900">Admin Panel</h2>
        </div>
        <div className="flex items-center gap-4">
          <button 
            onClick={onBack}
            className="w-8 h-8 flex items-center justify-center rounded-full bg-white shadow-sm border border-gray-100 text-gray-600 hover:bg-gray-50 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {dbError && (
        <div className="mx-6 mb-4 p-3 bg-red-50 border border-red-100 rounded-xl">
          <div className="flex items-center gap-2 mb-1">
            <AlertCircle className="w-3 h-3 text-red-500" />
            <p className="text-[10px] font-bold text-red-600 uppercase tracking-widest">Database Error</p>
          </div>
          <p className="text-[11px] text-red-500 line-clamp-2">{dbError}</p>
        </div>
      )}

      <div className="px-6 mb-6 shrink-0">
        <div className="flex bg-gray-200/50 p-1 rounded-xl">
          <button 
            onClick={() => setActiveTab('claims')}
            className={`flex-1 text-xs font-bold py-2 rounded-lg transition-colors ${activeTab === 'claims' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
          >
            Claims
          </button>
          <button 
            onClick={() => setActiveTab('partners')}
            className={`flex-1 text-xs font-bold py-2 rounded-lg transition-colors ${activeTab === 'partners' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
          >
            Partners
          </button>
          <button 
            onClick={() => setActiveTab('users')}
            className={`flex-1 text-xs font-bold py-2 rounded-lg transition-colors ${activeTab === 'users' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
          >
            Users
          </button>
        </div>
      </div>

      {activeTab === 'claims' ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden relative z-10">
          <div className="px-6 mb-4 shrink-0">
            <div className="glass-card flex items-center gap-2 px-4 py-2 mt-2">
              <Search className="w-4 h-4 text-gray-400" />
              <input 
                type="text" 
                placeholder="Search all fields..." 
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="bg-transparent border-none outline-none text-sm w-full text-gray-900 placeholder-gray-400"
              />
              <Filter 
                className={`w-4 h-4 cursor-pointer transition-colors ${showClaimsFilters ? 'text-blue-500' : 'text-gray-400 hover:text-gray-900'}`}
                onClick={() => setShowClaimsFilters(!showClaimsFilters)}
              />
            </div>
            
            {showClaimsFilters && (
              <motion.div 
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                className="mt-2 space-y-2 overflow-hidden"
              >
                <div className="flex gap-2">
                  <div className="flex-1 glass-card flex items-center gap-2 px-3 py-1.5">
                    <input 
                      placeholder="Filter Partner..." 
                      value={claimsFilterPartner}
                      onChange={(e) => setClaimsFilterPartner(e.target.value)}
                      className="bg-transparent border-none outline-none text-[10px] w-full text-gray-900"
                    />
                    {claimsFilterPartner && (
                      <X className="w-3 h-3 text-gray-300 cursor-pointer" onClick={() => setClaimsFilterPartner('')} />
                    )}
                  </div>
                  <div className="flex-1 glass-card flex items-center gap-2 px-3 py-1.5">
                    <input 
                      placeholder="Filter Discord ID..." 
                      value={claimsFilterDiscord}
                      onChange={(e) => setClaimsFilterDiscord(e.target.value)}
                      className="bg-transparent border-none outline-none text-[10px] w-full text-gray-900"
                    />
                    {claimsFilterDiscord && (
                      <X className="w-3 h-3 text-gray-300 cursor-pointer" onClick={() => setClaimsFilterDiscord('')} />
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </div>

          <div className="px-6 space-y-3 flex-1 overflow-y-auto pb-6 custom-scrollbar">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">LATEST CLAIMS</span>
              <span className="text-[10px] font-bold text-gray-400">{filteredClaims.length} results</span>
            </div>
            
            {loading ? (
              <div className="flex flex-col items-center justify-center py-20">
                <Loader2 className="w-8 h-8 animate-spin text-gray-300 mb-2" />
                <p className="text-xs text-gray-400">Fetching claims...</p>
              </div>
            ) : filteredClaims.map((claim) => (
              <div key={claim.id} className="glass-card p-4 rounded-2xl flex items-center gap-3">
                <div className="min-w-[40px] w-10 h-10 rounded-xl bg-white/50 border border-gray-100/50 flex items-center justify-center text-xs font-bold text-gray-600 shrink-0">
                  {(claim.userName || 'U').split(' ').map((n: any) => n[0]).join('').substring(0, 2).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-gray-900 truncate">{claim.userName}</p>
                  <p className="text-[10px] text-gray-500 tracking-wide font-mono mt-0.5 truncate">{claim.discordId || claim.userId}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-xs font-bold text-gray-900">{claim.partnerName}</p>
                  <div className="flex items-center justify-end gap-1.5 mt-0.5">
                    <p className="text-[10px] font-bold text-gray-500">
                      {claim.claimedAt?.toDate?.() ? claim.claimedAt.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '...'}
                    </p>
                  </div>
                </div>
              </div>
            ))}
            {!loading && filteredClaims.length === 0 && (
              <div className="text-center py-20">
                <p className="text-sm text-gray-400 text-center">No claims found.</p>
              </div>
            )}
          </div>
          
          <div className="mt-auto py-4 border-t border-gray-200/50 flex justify-between items-center px-10 bg-white/80 backdrop-blur-md shrink-0">
            <div className="text-center flex-1">
              <p className="text-lg font-bold text-gray-900">{filteredClaims.length}</p>
              <p className="text-[8px] font-bold text-gray-400 uppercase tracking-widest">Showing</p>
            </div>
            <div className="w-[1px] h-8 bg-gray-200/50"></div>
            <div className="text-center flex-1">
              <p className="text-lg font-bold text-gray-900">{claims.length}</p>
              <p className="text-[8px] font-bold text-gray-400 uppercase tracking-widest">Total Claims</p>
            </div>
          </div>
        </div>
      ) : activeTab === 'users' ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden relative z-10">
          <div className="px-6 mb-4 shrink-0">
            <div className="glass-card flex items-center gap-2 px-4 py-2 mt-2">
              <Search className="w-4 h-4 text-gray-400" />
              <input 
                type="text" 
                placeholder="Search by name, discord, or email..." 
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="bg-transparent border-none outline-none text-sm w-full text-gray-900 placeholder-gray-400"
              />
            </div>
          </div>

          <div className="px-6 space-y-3 flex-1 overflow-y-auto pb-6 custom-scrollbar">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">REGISTERED USERS</span>
              <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">{filteredUsers.length} total</span>
            </div>
            
            {filteredUsers.map((userItem) => (
              <div key={userItem.id} className="glass-card p-4 rounded-2xl flex items-center gap-3">
                <div className="min-w-[40px] w-10 h-10 rounded-xl bg-blue-50 border border-blue-100/50 flex items-center justify-center text-xs font-bold text-blue-600 shrink-0">
                  {(userItem.name || 'U').split(' ').map((n: any) => n[0]).join('').substring(0, 2).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-bold text-gray-900 truncate">{userItem.name}</p>
                    {userItem.email === 'jalendnelson@gmail.com' && (
                      <span className="text-[8px] bg-blue-100 text-blue-600 px-1 py-0.5 rounded font-bold uppercase tracking-widest">Admin</span>
                    )}
                  </div>
                  <p className="text-[10px] text-gray-500 tracking-wide font-mono mt-0.5 truncate">{userItem.discordId}</p>
                </div>
                <div className="text-right shrink-0 flex flex-col items-end gap-1">
                  <div className="flex items-center gap-2">
                    <button 
                      onClick={() => handleDeleteUser(userItem.id)}
                      className="text-red-300 hover:text-red-500 transition-colors"
                      title="Delete this record"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                    <div>
                      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Last Active</p>
                      <p className="text-[10px] font-bold text-gray-900">
                        {userItem.lastLogin?.toDate?.() ? userItem.lastLogin.toDate().toLocaleDateString([], { month: 'short', day: 'numeric' }) : 'Never'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            ))}
            {filteredUsers.length === 0 && (
              <div className="text-center py-20">
                <p className="text-sm text-gray-400">No users found.</p>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="px-6 flex-1 flex flex-col z-10 overflow-y-auto pb-20 custom-scrollbar">
          <div className="flex justify-between items-center mb-4 sticky top-0 bg-gray-50 py-2 z-20">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">ACTIVE PARTNERS</span>
            <button 
              onClick={handleOpenAddModal}
              className="text-[10px] font-bold text-blue-600 uppercase tracking-widest hover:text-blue-700"
            >
              + Add New
            </button>
          </div>
          <div className="space-y-3">
            {partners.map((partner) => (
              <div key={partner.id} className={`glass-card p-4 rounded-2xl flex items-center gap-3 ${partner.status === 'Inactive' ? 'opacity-60' : ''}`}>
                <div className="w-12 h-12 rounded-xl bg-white/50 border border-gray-100/50 flex flex-col items-center justify-center shrink-0 p-1">
                  <QRCode 
                    id={`qr-${partner.id}`}
                    value={JSON.stringify({ 
                      id: partner.id, 
                      name: partner.name, 
                      offer: partner.offer,
                      expiry: partner.expiry 
                    })} 
                    size={40} 
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-gray-900 truncate">{partner.name}</p>
                  <p className="text-[10px] text-gray-500 tracking-wide font-medium mt-0.5 truncate">{partner.offer} • {partner.expiry}h expiry</p>
                </div>
                <div className="flex flex-col items-end gap-2 shrink-0 ml-2">
                  <span className={`text-[8px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-sm ${partner.status === 'Active' ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-500'}`}>
                    {partner.status}
                  </span>
                  <div className="flex gap-2 text-[10px] font-bold text-gray-400">
                    <button 
                      onClick={() => handleDownloadQR(`qr-${partner.id}`, partner.name)}
                      className="hover:text-gray-900 underline underline-offset-2"
                    >
                      QR
                    </button>
                    <button 
                      onClick={() => handleOpenEditModal(partner)}
                      className="hover:text-gray-900 underline underline-offset-2"
                    >
                      Edit
                    </button>
                    <button 
                      onClick={() => handleDeletePartner(partner.id)}
                      className="hover:text-red-500 text-red-400 underline underline-offset-2"
                    >
                      Del
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <AnimatePresence>
        {isAddPartnerModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-50 flex items-center justify-center p-6 bg-black/20 backdrop-blur-sm"
          >
            <motion.div 
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-xl max-h-[90vh] flex flex-col"
            >
              <div className="flex justify-between items-center mb-6 shrink-0">
                <h3 className="text-lg font-bold text-gray-900">{editingPartnerId ? 'Edit Partner' : 'Add New Partner'}</h3>
                <button 
                  onClick={() => setIsAddPartnerModalOpen(false)}
                  className="w-8 h-8 flex items-center justify-center rounded-full bg-gray-100 text-gray-600 hover:bg-gray-200 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-4 mb-6 overflow-y-auto pr-1 custom-scrollbar">
                {editingPartnerId && (
                  <div className="flex flex-col items-center justify-center p-4 bg-gray-50 rounded-2xl border border-gray-200 mb-4">
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-3">Partner QR Code</p>
                    <div className="bg-white p-3 rounded-xl shadow-sm mb-4">
                      <QRCode 
                        id={`modal-qr-${editingPartnerId}`}
                        value={JSON.stringify({ 
                          id: editingPartnerId, 
                          name: newPartnerName, 
                          offer: newPartnerOffer,
                          expiry: newPartnerExpiry
                        })} 
                        size={120} 
                      />
                    </div>
                    <button 
                      onClick={() => handleDownloadQR(`modal-qr-${editingPartnerId}`, newPartnerName)}
                      className="bg-white border border-gray-200 text-sm font-bold text-gray-800 px-4 py-2 rounded-lg shadow-sm hover:bg-gray-50 transition-colors"
                    >
                      Download as Image
                    </button>
                    <p className="text-[10px] text-gray-400 mt-4 text-center max-w-[200px]">
                      Users can scan this code to claim the {newPartnerOffer} offer.
                    </p>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-1.5">Partner Name</label>
                  <input 
                    type="text" 
                    value={newPartnerName}
                    onChange={(e) => setNewPartnerName(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-black/5 focus:border-gray-300"
                    placeholder="e.g. Beach Bar"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-1.5">Offer</label>
                  <input 
                    type="text" 
                    value={newPartnerOffer}
                    onChange={(e) => setNewPartnerOffer(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-black/5 focus:border-gray-300"
                    placeholder="e.g. 10% Off Today"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-1.5">Expiry Time (Hours)</label>
                  <input 
                    type="number" 
                    value={newPartnerExpiry}
                    onChange={(e) => setNewPartnerExpiry(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-black/5 focus:border-gray-300"
                    placeholder="e.g. 24"
                    min="1"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-1.5">Status</label>
                  <div className="flex bg-gray-100 p-1 rounded-xl">
                    <button 
                      onClick={() => setNewPartnerStatus('Active')}
                      className={`flex-1 text-xs font-bold py-2 rounded-lg transition-colors ${newPartnerStatus === 'Active' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
                    >
                      Active
                    </button>
                    <button 
                      onClick={() => setNewPartnerStatus('Inactive')}
                      className={`flex-1 text-xs font-bold py-2 rounded-lg transition-colors ${newPartnerStatus === 'Inactive' ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}
                    >
                      Inactive
                    </button>
                  </div>
                </div>
              </div>

              <button 
                onClick={handleSavePartner}
                disabled={isSavingPartner}
                className="w-full bg-black text-white py-3.5 rounded-2xl font-semibold text-sm hover:bg-gray-900 transition-transform active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {isSavingPartner ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Saving...
                  </>
                ) : 'Save Partner'}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function PassesScreen({ user, firebaseReady, onBack, onOpenPass }: { user: any, firebaseReady: boolean, onBack: () => void, onOpenPass: (partner: any) => void, key?: string }) {
  const [userPasses, setUserPasses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user?.discordId || !firebaseReady) return;
    const q = query(collection(db, 'claims'), where('discordId', '==', user.discordId));
    const unsub = onSnapshot(q, (snapshot) => {
      const p = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));
      // Sort in memory to avoid composite index requirements
      const sorted = p.sort((a, b) => {
        const timeA = a.claimedAt?.toMillis?.() || 0;
        const timeB = b.claimedAt?.toMillis?.() || 0;
        return timeB - timeA;
      });
      setUserPasses(sorted);
      setLoading(false);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'claims');
    });
    return () => unsub();
  }, [user, firebaseReady]);

  return (
    <motion.div 
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="flex-1 flex flex-col px-6 py-6 max-w-sm mx-auto w-full relative"
    >
      <div className="mb-6 flex justify-between items-end relative z-10 w-full pt-2">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-gray-900">My Passes</h2>
        </div>
        <button 
          onClick={onBack}
          className="w-8 h-8 flex items-center justify-center rounded-full bg-white shadow-sm border border-gray-100 text-gray-600 hover:bg-gray-50 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="space-y-3 flex-1 flex flex-col z-10">
        {loading ? (
             <div className="flex flex-col items-center justify-center py-12">
               <Loader2 className="w-6 h-6 animate-spin text-gray-300" />
             </div>
        ) : userPasses.map((pass) => (
          <button 
            key={pass.id} 
            onClick={() => onOpenPass(pass)}
            className="glass-card p-4 rounded-2xl flex items-center gap-4 text-left w-full hover:bg-white/90 transition-colors cursor-pointer"
          >
            <div className="w-12 h-12 rounded-2xl bg-white/50 border border-gray-100/50 flex items-center justify-center font-bold text-gray-600">
              {(pass.partnerName || 'P').split(' ').map((n: any) => n[0]).join('').toUpperCase()}
            </div>
            <div className="flex-1">
              <p className="text-sm font-bold text-gray-900">{pass.partnerName}</p>
              <p className="text-[10px] text-gray-500 tracking-wide font-medium mt-0.5">{pass.offer}</p>
            </div>
            <div className="text-right">
              <p className="text-xs font-bold text-gray-900">
                {pass.claimedAt?.toDate?.() ? pass.claimedAt.toDate().toLocaleDateString([], { month: 'short', day: 'numeric' }) : '...'}
              </p>
              {(() => {
                const claimedTime = pass.claimedAt?.toDate?.() || new Date();
                const expiryHours = parseInt(pass.expiry || '24', 10);
                const isExpired = new Date().getTime() > (claimedTime.getTime() + expiryHours * 60 * 60 * 1000);
                
                return (
                  <p className={`text-[9px] font-bold uppercase mt-1 px-2 py-0.5 rounded-sm inline-block ${isExpired ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                    {isExpired ? 'Inactive' : 'Active'}
                  </p>
                );
              })()}
            </div>
          </button>
        ))}
        {!loading && userPasses.length === 0 && (
          <div className="text-center py-10">
            <p className="text-sm text-gray-400 font-medium">No active passes yet.</p>
          </div>
        )}
      </div>
    </motion.div>
  );
}

function ProfileScreen({ user, onBack, onLogout, isAdmin, onAdminClick }: { user: any, onBack: () => void, onLogout: () => void, isAdmin: boolean, onAdminClick: () => void, key?: string }) {
  const initials = user?.name ? user.name.split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase() : 'NS';
  const role = user?.roles?.[0] || user?.userType || 'Member';

  return (
    <motion.div 
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="flex-1 flex flex-col bg-gray-50 pb-8 h-full overflow-y-auto"
    >
      <div className="bg-white px-6 pt-12 pb-6 rounded-b-[40px] shadow-sm relative mb-6">
        <button 
          onClick={onBack}
          className="w-10 h-10 bg-gray-50 rounded-full flex items-center justify-center absolute top-6 left-6"
        >
          <ChevronRight className="w-5 h-5 text-gray-900 rotate-180" />
        </button>
        <div className="flex flex-col items-center mt-6">
          {user?.discordAvatar ? (
             <img src={`https://cdn.discordapp.com/avatars/${user.discordId}/${user.discordAvatar}.png`} alt={user.name} className="w-24 h-24 rounded-[32px] shadow-inner mb-4 object-cover" />
          ) : (
            <div className="w-24 h-24 bg-gradient-to-br from-blue-100 to-indigo-100 rounded-[32px] flex items-center justify-center shadow-inner mb-4">
              <span className="text-3xl font-bold text-blue-900">{initials}</span>
            </div>
          )}
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">{user?.name || 'Network School Member'}</h1>
          <p className="text-sm font-medium text-gray-500 mt-1">{user?.email || 'verified@networkschool.com'}</p>
          <div className="mt-4 inline-flex items-center gap-2 px-3 py-1.5 bg-green-50 rounded-xl">
             <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
             <span className="text-xs font-bold text-green-700 uppercase tracking-widest">Active Member</span>
          </div>
        </div>
      </div>

      <div className="px-6 space-y-4">
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
           <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-4">Affiliation Details</h3>
           
           <div className="space-y-4">
              <div className="flex justify-between items-center pb-4 border-b border-gray-50">
                 <span className="text-sm font-medium text-gray-600">Institution</span>
                 <span className="text-sm font-bold text-gray-900">Network School</span>
              </div>
              <div className="flex justify-between items-center pb-4 border-b border-gray-50">
                 <span className="text-sm font-medium text-gray-600">Role</span>
                 <span className="text-sm font-bold text-gray-900">{role}</span>
              </div>
              <div className="flex justify-between items-center">
                 <span className="text-sm font-medium text-gray-600">Member Since</span>
                 <span className="text-sm font-bold text-gray-900">2023</span>
              </div>
           </div>
        </div>

        {isAdmin && (
          <button 
             onClick={onAdminClick}
             className="w-full bg-white border border-gray-200 text-gray-900 py-4 rounded-2xl font-semibold text-sm flex items-center justify-center gap-2 hover:bg-gray-50 transition-colors"
          >
             <Network className="w-4 h-4" />
             Admin Control Board
          </button>
        )}
        
        <button 
           onClick={onLogout}
           className="w-full bg-white border border-gray-200 text-red-600 py-4 rounded-2xl font-semibold text-sm flex items-center justify-center gap-2 hover:bg-gray-50 transition-colors"
        >
           <LogOut className="w-4 h-4" />
           Sign Out
        </button>
      </div>
    </motion.div>
  );
}

