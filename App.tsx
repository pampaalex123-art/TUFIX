import React, { useState, useEffect, useRef } from 'react';
import Header from './components/common/Header';
import VideoSplash from './components/common/VideoSplash';
import NotificationsScreen from './components/shared/NotificationsScreen';
import BottomNavigation from './components/common/BottomNavigation';
import UserDashboard from './components/user/UserDashboard';
import WorkerProfile from './components/user/WorkerProfile';
import BookingScreen from './components/user/BookingScreen';
import LeaveReviewScreen from './components/user/LeaveReviewScreen';
// FIX: The file 'components/worker/JobRequestDetails.tsx' was missing. It has been created.
import JobRequestDetails from './components/worker/JobRequestDetails';
import WorkerDashboard from './components/worker/WorkerDashboard';
import WorkerProfileEdit from './components/worker/WorkerProfileEdit';
import UserProfileEdit from './components/user/UserProfileEdit';
import AuthScreen from './components/auth/AuthScreen';
import MessagingScreen from './components/shared/MessagingScreen';
import ConversationsScreen from './components/shared/ConversationsScreen';
import AdminDashboard from './components/admin/AdminDashboard';
import ClientProfileAdminView from './components/admin/ClientProfileAdminView';
import WorkerProfileAdminView from './components/admin/WorkerProfileAdminView';
import EarningsScreen from './components/worker/EarningsScreen';
// FIX: The file 'components/user/MyJobsScreen.tsx' was missing. It has been created.
import MyJobsScreen from './components/user/MyJobsScreen';
import LeaveReviewForUserScreen from './components/worker/LeaveReviewForUserScreen';
import CreateJobInvoice from './components/worker/CreateJobInvoice';
import RaiseDisputeScreen from './components/new/RaiseDisputeScreen';
import DisputeDetailsScreen from './components/new/DisputeDetailsScreen';
import AdminDisputeResolutionScreen from './components/new/AdminDisputeResolutionScreen';
import AdminTermsEditScreen from './components/new/AdminTermsEditScreen';
import PasswordRecoveryScreen from './components/new/PasswordRecoveryScreen';
import ClientProfileForWorkerView from './components/new/ClientProfileForWorkerView';
import { useLocalStorage } from './hooks/useLocalStorage';
import { useFirestoreCollection } from './hooks/useFirestoreCollection';
import { auth, db, messaging } from './firebase';
import { apiUrl } from './utils/api';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from 'firebase/auth';
import { getToken, onMessage } from 'firebase/messaging';
import { doc, updateDoc, setDoc, onSnapshot, deleteDoc, getDoc, collection, arrayUnion } from 'firebase/firestore';
import { documentIdOrNull, filtersForSession, incomingCallQuery, withDocumentId } from './utils/firestoreSafe';
import {
  dashboardScreenForRole,
  isDualRoleAccount,
  nextScreenForSession,
  sessionRoleAfterProfileSnapshot,
  sessionRoleForLogin,
} from './utils/roleSession';
import { useTranslations, Language } from './components/shared/LoginScreen';
import { Worker, User, JobRequest, ServiceCategory, UserType, AppNotification, Message, Conversation, Invoice, Review, InvoiceLineItem, Transaction, Dispute, DisputeMessage, Coordinates, CallSession } from './types';
import { DEFAULT_MARKET_COUNTRY, resolveSignupCountry } from './constants';
import AiSupportBubble from './components/shared/AiSupportBubble';
import { Content } from '@google/genai';
import WorkerVerificationScreen from './components/worker/WorkerVerificationScreen';
import VerificationPendingScreen from './components/auth/VerificationPendingScreen';
import AdminWorkerVerificationScreen from './components/admin/AdminWorkerVerificationScreen';
import ConfirmationPage from './components/shared/ConfirmationPage';
import OnboardingTour from './components/shared/OnboardingTour';
import MenuOnboardingTour from './components/shared/MenuOnboardingTour';
import { addWorkerToSpreadsheet, updateSpreadsheetVerificationStatus } from './services/spreadsheetService';
import { ToastProvider, useToast } from './components/common/Toast';
import { DialogProvider, useDialog } from './components/common/Dialog';
import { calculateInvoiceTotals } from './utils/platformFee';

const DUMMY_USERS: User[] = [];

const DUMMY_JOB_REQUESTS: JobRequest[] = [];

const DUMMY_NOTIFICATIONS: AppNotification[] = [];

const DUMMY_MESSAGES: Message[] = [];

const ADMIN_ID = 'admin-1';

type View =
  | { screen: 'AUTH' }
  | { screen: 'USER_DASHBOARD' }
  | { screen: 'WORKER_PROFILE'; worker: Worker }
  | { screen: 'BOOKING'; worker: Worker }
  | { screen: 'LEAVE_REVIEW'; job: JobRequest }
  | { screen: 'LEAVE_REVIEW_FOR_USER'; job: JobRequest }
  | { screen: 'WORKER_DASHBOARD' }
  | { screen: 'JOB_DETAILS'; job: JobRequest }
  | { screen: 'WORKER_PROFILE_EDIT' }
  | { screen: 'USER_PROFILE_EDIT' }
  | { screen: 'MESSAGING'; conversationId: string; backView?: View }
  | { screen: 'CONVERSATIONS' }
  | { screen: 'ADMIN_DASHBOARD' }
  | { screen: 'ADMIN_CLIENT_PROFILE', user: User }
  | { screen: 'ADMIN_WORKER_PROFILE', worker: Worker }
  | { screen: 'ADMIN_MESSAGING', conversationId: string }
  | { screen: 'EARNINGS' }
  | { screen: 'MY_JOBS' }
  | { screen: 'CREATE_INVOICE'; job: JobRequest }
  | { screen: 'RAISE_DISPUTE'; job: JobRequest }
  | { screen: 'DISPUTE_DETAILS'; disputeId: string }
  | { screen: 'ADMIN_DISPUTE_DETAILS'; dispute: Dispute }
  | { screen: 'ADMIN_EDIT_TERMS' }
  | { screen: 'CLIENT_PROFILE_VIEW_BY_WORKER'; user: User; fromJob: JobRequest }
  | { screen: 'PASSWORD_RECOVERY' }
  | { screen: 'WORKER_VERIFICATION'; workerId: string }
  | { screen: 'VERIFICATION_PENDING' }
  | { screen: 'NOTIFICATIONS' }
  | { screen: 'ADMIN_WORKER_VERIFICATION'; worker: Worker }
  | { screen: 'CONFIRMATION' }
  | { screen: 'ROLE_SELECTOR'; user: User | Worker };

// Audio Synthesizer variables for VoIP calling
let ringtoneInterval: any = null;
let ringtoneAudioContext: AudioContext | null = null;
let dialtoneInterval: any = null;
let dialtoneAudioContext: AudioContext | null = null;

const startRingtone = () => {
  if (ringtoneInterval) return;
  try {
    ringtoneAudioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
    const playRingSequence = () => {
      if (!ringtoneAudioContext) return;
      const now = ringtoneAudioContext.currentTime;
      const osc1 = ringtoneAudioContext.createOscillator();
      const osc2 = ringtoneAudioContext.createOscillator();
      const gainNode = ringtoneAudioContext.createGain();
      osc1.frequency.value = 440;
      osc2.frequency.value = 480;
      osc1.connect(gainNode);
      osc2.connect(gainNode);
      gainNode.connect(ringtoneAudioContext.destination);
      gainNode.gain.setValueAtTime(0, now);
      gainNode.gain.linearRampToValueAtTime(0.15, now + 0.1);
      gainNode.gain.setValueAtTime(0.15, now + 1.2);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + 1.3);
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 1.4);
      osc2.stop(now + 1.4);
    };
    playRingSequence();
    ringtoneInterval = setInterval(playRingSequence, 3000);
  } catch (e) {
    console.error("Failed to play ringtone", e);
  }
};

const stopRingtone = () => {
  if (ringtoneInterval) {
    clearInterval(ringtoneInterval);
    ringtoneInterval = null;
  }
  if (ringtoneAudioContext) {
    ringtoneAudioContext.close().catch(console.error);
    ringtoneAudioContext = null;
  }
};

const startDialtone = () => {
  if (dialtoneInterval) return;
  try {
    dialtoneAudioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
    const playDialtoneSequence = () => {
      if (!dialtoneAudioContext) return;
      const now = dialtoneAudioContext.currentTime;
      const osc1 = dialtoneAudioContext.createOscillator();
      const osc2 = dialtoneAudioContext.createOscillator();
      const gainNode = dialtoneAudioContext.createGain();
      osc1.frequency.value = 350;
      osc2.frequency.value = 440;
      osc1.connect(gainNode);
      osc2.connect(gainNode);
      gainNode.connect(dialtoneAudioContext.destination);
      gainNode.gain.setValueAtTime(0, now);
      gainNode.gain.linearRampToValueAtTime(0.1, now + 0.05);
      gainNode.gain.setValueAtTime(0.1, now + 1.0);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 1.2);
      osc2.stop(now + 1.2);
    };
    playDialtoneSequence();
    dialtoneInterval = setInterval(playDialtoneSequence, 4000);
  } catch (e) {
    console.error("Failed to play dialtone", e);
  }
};

const stopDialtone = () => {
  if (dialtoneInterval) {
    clearInterval(dialtoneInterval);
    dialtoneInterval = null;
  }
  if (dialtoneAudioContext) {
    dialtoneAudioContext.close().catch(console.error);
    dialtoneAudioContext = null;
  }
};

const AppInner: React.FC = () => {
  const { language, setLanguage, t } = useTranslations();
  const { showAlert, showConfirm, showPrompt } = useDialog();
  const { showToast, showLoading, resolveToast } = useToast();

  // Show video splash only when there is no active logged-in session.
  // sessionStorage flag means: if the tab is still open, don't replay.
  const [showVideo, setShowVideo] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('currentUser_v5');
      // Only skip if there is a real non-null session stored
      const hasRealSession = !!stored && stored !== 'null' && stored !== 'undefined' && stored.length > 10;
      const alreadyPlayed = !!sessionStorage.getItem('tufix_video_played');
      return !hasRealSession && !alreadyPlayed;
    } catch {
      return true;
    }
  });

  const handleVideoComplete = () => {
    try { sessionStorage.setItem('tufix_video_played', '1'); } catch {}
    setShowVideo(false);
  };
  const [currentUser, setCurrentUser] = useLocalStorage<User | Worker | null>('currentUser_v5', null);
  const [authIdentity, setAuthIdentity] = useState<{ uid: string; email: string | null } | null>(() => (
    auth.currentUser ? { uid: auth.currentUser.uid, email: auth.currentUser.email } : null
  ));
  const [userType, setUserType] = useLocalStorage<UserType | null>('userType_v5', null);
  const [currentSessionId, setCurrentSessionId] = useLocalStorage<string | null>('activeSessionId_v5', null);
  const [view, setView] = useState<View>({ screen: 'AUTH' });

  // A restored currentUser_v5 document can be missing `id` (the field is dropped when it
  // was undefined). Fill it from the signed-in Firebase uid, which is the Firestore doc id,
  // before any where()/doc() listener reads currentUser.id.
  useEffect(() => {
    return auth.onAuthStateChanged((user) => {
      setAuthIdentity(user ? { uid: user.uid, email: user.email } : null);
    });
  }, []);

  useEffect(() => {
    const recoveredId = documentIdOrNull(authIdentity?.uid);
    if (!recoveredId || !currentUser) return;
    if (documentIdOrNull(currentUser.id)) return;
    const storedEmail = typeof currentUser.email === 'string' ? currentUser.email.trim().toLowerCase() : '';
    const authEmail = (authIdentity?.email || '').trim().toLowerCase();
    if (storedEmail && authEmail && storedEmail !== authEmail) return;
    setCurrentUser({ ...currentUser, id: recoveredId });
  }, [authIdentity, currentUser]);

  // VoIP call state
  const [activeCall, setActiveCall] = useState<CallSession | null>(null);
  const [callDuration, setCallDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeaker, setIsSpeaker] = useState(false);

  // WebRTC calling refs and configuration
  const localStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const addedCandidatesRef = useRef<Set<string>>(new Set());

  const peerConnectionConfig = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' }
    ]
  };

  const checkVoiceFeatures = () => {
    if (typeof window === 'undefined') return;
    
    // Check if secure context (getUserMedia requires secure context on mobile browsers)
    if (!window.isSecureContext && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      throw new Error("El micrófono no se puede activar en conexiones HTTP no seguras en móviles. Por favor accede por HTTPS o localhost.");
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Las funciones de voz no son compatibles con este navegador o dispositivo. Habilita los permisos del micrófono.");
    }
  };

  const cleanUpCall = () => {
    stopRingtone();
    stopDialtone();
    setIsMuted(false);
    setIsSpeaker(false);
    
    if (localStreamRef.current) {
      try {
        localStreamRef.current.getTracks().forEach(track => track.stop());
      } catch (e) {
        console.error("Error stopping local tracks:", e);
      }
      localStreamRef.current = null;
    }
    
    if (peerConnectionRef.current) {
      try {
        peerConnectionRef.current.close();
      } catch (e) {
        console.error("Error closing peer connection:", e);
      }
      peerConnectionRef.current = null;
    }
    
    const audio = document.getElementById('remoteAudio');
    if (audio) {
      try {
        (audio as HTMLAudioElement).srcObject = null;
        audio.remove();
      } catch (e) {
        console.error("Error removing remote audio element:", e);
      }
    }
    remoteAudioRef.current = null;
    addedCandidatesRef.current.clear();
  };

  const handleCandidatesUpdate = async (candidates: string[]) => {
    const pc = peerConnectionRef.current;
    if (!pc || !pc.remoteDescription) return;
    
    for (const candidateStr of candidates) {
      if (!addedCandidatesRef.current.has(candidateStr)) {
        addedCandidatesRef.current.add(candidateStr);
        try {
          const candidateData = JSON.parse(candidateStr);
          await pc.addIceCandidate(new RTCIceCandidate(candidateData));
        } catch (e) {
          console.error("Error adding ICE candidate:", e);
        }
      }
    }
  };

  const initPeerConnection = async (callId: string, isCaller: boolean) => {
    const safeCallId = documentIdOrNull(callId);
    if (!safeCallId) return;

    // 1. Validate voice capabilities
    checkVoiceFeatures();

    // 2. Get mic access
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    localStreamRef.current = stream;

    // 3. Create peer connection
    const pc = new RTCPeerConnection(peerConnectionConfig);
    peerConnectionRef.current = pc;

    // 4. Add tracks
    stream.getTracks().forEach(track => pc.addTrack(track, stream));

    // 5. Handle ICE candidates
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        const candidateStr = JSON.stringify(event.candidate.toJSON());
        const fieldName = isCaller ? 'callerCandidates' : 'receiverCandidates';
        updateDoc(doc(db, 'messages', safeCallId), {
          [fieldName]: arrayUnion(candidateStr)
        }).catch(e => console.error("Error saving ICE candidate to Firestore:", e));
      }
    };

    // 6. Handle remote stream with mobile-optimized autoplay handling
    pc.ontrack = (event) => {
      console.log("WebRTC Remote track received:", event.streams);
      const remoteStream = event.streams[0] || new MediaStream([event.track]);
      
      let audio = document.getElementById('remoteAudio') as HTMLAudioElement;
      if (!audio) {
        audio = document.createElement('audio');
        audio.id = 'remoteAudio';
        audio.autoplay = true;
        // Styled to be visually hidden but present in DOM to bypass mobile autoplay rules
        audio.style.position = 'absolute';
        audio.style.width = '1px';
        audio.style.height = '1px';
        audio.style.opacity = '0.01';
        audio.style.pointerEvents = 'none';
        document.body.appendChild(audio);
      }
      
      remoteAudioRef.current = audio;
      audio.srcObject = remoteStream;
      
      // Force play and handle mobile browser autoplay rules
      const playPromise = audio.play();
      if (playPromise !== undefined) {
        playPromise.catch(e => {
          console.warn("Auto-play blocked or failed for remote audio:", e);
          showToast("Toca la pantalla para activar el audio de la llamada", "info");
          
          const enableAudio = () => {
             audio.play().then(() => {
               document.removeEventListener('click', enableAudio);
               document.removeEventListener('touchstart', enableAudio);
             }).catch(console.error);
          };
          document.addEventListener('click', enableAudio);
          document.addEventListener('touchstart', enableAudio);
        });
      }
    };

    return pc;
  };

  const handleToggleMute = () => {
    if (localStreamRef.current) {
      const audioTracks = localStreamRef.current.getAudioTracks();
      if (audioTracks.length > 0) {
        const nextMuted = !isMuted;
        audioTracks.forEach(track => {
          track.enabled = !nextMuted;
        });
        setIsMuted(nextMuted);
        showToast(nextMuted ? "Micrófono silenciado" : "Micrófono activado", "info");
      }
    }
  };

  const handleToggleSpeaker = async () => {
    const audioEl = remoteAudioRef.current || document.getElementById('remoteAudio') as HTMLAudioElement;
    if (!audioEl) {
      showToast("Audio de llamada no disponible todavía", "info");
      return;
    }
    
    const nextSpeaker = !isSpeaker;
    setIsSpeaker(nextSpeaker);

    if ('setSinkId' in audioEl) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioOutputs = devices.filter(device => device.kind === 'audiooutput');
        
        const speakerDevice = audioOutputs.find(device => 
          device.label.toLowerCase().includes('speaker') || 
          device.label.toLowerCase().includes('altavoz') || 
          device.label.toLowerCase().includes('external')
        ) || audioOutputs[0];

        if (speakerDevice && nextSpeaker) {
          await (audioEl as any).setSinkId(speakerDevice.deviceId);
          showToast("Audio redirigido al altavoz", "info");
        } else {
          await (audioEl as any).setSinkId('');
          showToast("Audio en auricular/predeterminado", "info");
        }
      } catch (e) {
        console.error("Error setting audio output device:", e);
        showToast(nextSpeaker ? "Altavoz activado (simulado)" : "Altavoz desactivado (simulado)", "info");
      }
    } else {
      showToast(nextSpeaker ? "Altavoz activado" : "Altavoz desactivado", "info");
    }
  };

  // Listen for incoming calls targeting current user
  useEffect(() => {
    const q = incomingCallQuery(collection(db, 'messages'), currentUser?.id);
    if (!q) {
      setActiveCall(null);
      return;
    }

    const unsubscribe = onSnapshot(q, (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const callData = withDocumentId(change.doc.data() as CallSession, change.doc.id);
          if (!callData) return;
          setActiveCall((prev) => {
            if (prev) {
              // We are busy, automatically reject incoming call
              updateDoc(doc(db, 'messages', change.doc.id), { status: 'rejected' });
              return prev;
            }
            startRingtone();
            return callData;
          });
        }
      });
    });

    return () => unsubscribe();
  }, [currentUser?.id]);

  // Listen to active call updates
  useEffect(() => {
    const callId = documentIdOrNull(activeCall?.id);
    if (!callId) {
      cleanUpCall();
      return;
    }

    const callRef = doc(db, 'messages', callId);
    const unsubscribe = onSnapshot(callRef, async (snapshot) => {
      if (snapshot.exists()) {
        const callData = withDocumentId(snapshot.data() as CallSession, snapshot.id);
        if (!callData) return;
        setActiveCall(callData);

        if (callData.status === 'ringing') {
          if (callData.callerId === currentUser?.id) {
            startDialtone();
          } else {
            startRingtone();
          }
        } else if (callData.status === 'connected') {
          stopRingtone();
          stopDialtone();

          // WebRTC signaling
          const pc = peerConnectionRef.current;
          if (pc) {
            const isCaller = callData.callerId === currentUser?.id;
            if (isCaller) {
              // Caller: set remote description when receiver answers
              if (callData.answer && !pc.remoteDescription) {
                try {
                  const answerDescription = new RTCSessionDescription(callData.answer as RTCSessionDescriptionInit);
                  await pc.setRemoteDescription(answerDescription);
                } catch (e) {
                  console.error("Error setting remote answer description:", e);
                }
              }
              // Caller: add receiver candidates
              if (callData.receiverCandidates && callData.receiverCandidates.length > 0) {
                await handleCandidatesUpdate(callData.receiverCandidates);
              }
            } else {
              // Receiver: add caller candidates
              if (callData.callerCandidates && callData.callerCandidates.length > 0) {
                await handleCandidatesUpdate(callData.callerCandidates);
              }
            }
          }
        } else {
          cleanUpCall();
          
          if (callData.status === 'rejected') {
            showToast(t('Llamada rechazada'), 'info');
          } else if (callData.status === 'ended') {
            showToast(t('Llamada terminada'), 'info');
          } else if (callData.status === 'cancelled') {
            showToast(t('Llamada cancelada'), 'info');
          }

          const timeout = setTimeout(() => {
            setActiveCall(prev => prev?.id === callData.id ? null : prev);
          }, 1500);
          return () => clearTimeout(timeout);
        }
      } else {
        setActiveCall(null);
        cleanUpCall();
      }
    });

    return () => unsubscribe();
  }, [activeCall?.id, currentUser?.id]);

  // Call duration counter
  useEffect(() => {
    let timer: any = null;
    if (activeCall?.status === 'connected') {
      timer = setInterval(() => {
        setCallDuration(prev => prev + 1);
      }, 1000);
    } else {
      setCallDuration(0);
    }
    return () => clearInterval(timer);
  }, [activeCall?.status]);

  const handleStartCall = async (receiver: User | Worker) => {
    if (!currentUser) return;
    const callId = `call-${Date.now()}`;
    try {
      const pc = await initPeerConnection(callId, true);
      const offerDescription = await pc.createOffer();
      await pc.setLocalDescription(offerDescription);
      
      const offer = {
        sdp: offerDescription.sdp,
        type: offerDescription.type
      };

      const newCall: CallSession = {
        id: callId,
        callerId: currentUser.id,
        callerName: currentUser.name || currentUser.email || 'Usuario',
        callerAvatarUrl: currentUser.avatarUrl || 'https://picsum.photos/seed/avatar/200',
        receiverId: receiver.id,
        receiverName: receiver.name || (receiver as any).email || 'Usuario',
        receiverAvatarUrl: receiver.avatarUrl || 'https://picsum.photos/seed/avatar/200',
        status: 'ringing',
        createdAt: new Date().toISOString(),
        offer,
        callerCandidates: [],
        receiverCandidates: []
      };

      await setDoc(doc(db, 'messages', callId), newCall);
      setActiveCall(newCall);
      startDialtone();
      sendNotification(receiver.id, 'status_update', `Llamada entrante de ${currentUser.name || 'Usuario'}...`, callId);
    } catch (err: any) {
      console.error("Failed to start call:", err);
      showToast("Error al iniciar llamada: " + (err?.message || err), "error");
      cleanUpCall();
    }
  };

  const handleAnswerCall = async () => {
    if (!activeCall) return;
    stopRingtone();
    try {
      const pc = await initPeerConnection(activeCall.id, false);
      if (!activeCall.offer) {
        throw new Error("No call offer from caller.");
      }
      
      const offerDescription = new RTCSessionDescription(activeCall.offer as RTCSessionDescriptionInit);
      await pc.setRemoteDescription(offerDescription);

      const answerDescription = await pc.createAnswer();
      await pc.setLocalDescription(answerDescription);

      const answer = {
        sdp: answerDescription.sdp,
        type: answerDescription.type
      };

      await updateDoc(doc(db, 'messages', activeCall.id), {
        answer,
        status: 'connected',
        answeredAt: new Date().toISOString()
      });

      if (activeCall.callerCandidates && activeCall.callerCandidates.length > 0) {
        await handleCandidatesUpdate(activeCall.callerCandidates);
      }
    } catch (err: any) {
      console.error("Failed to answer call:", err);
      showToast("Error al contestar la llamada: " + (err?.message || err), "error");
      cleanUpCall();
    }
  };

  const handleDeclineCall = async () => {
    if (!activeCall) return;
    cleanUpCall();
    try {
      await updateDoc(doc(db, 'messages', activeCall.id), {
        status: 'rejected',
        endedAt: new Date().toISOString()
      });
      setActiveCall(null);
    } catch (err) {
      console.error("Failed to decline call:", err);
    }
  };

  const handleCancelCall = async () => {
    if (!activeCall) return;
    cleanUpCall();
    try {
      await updateDoc(doc(db, 'messages', activeCall.id), {
        status: 'cancelled',
        endedAt: new Date().toISOString()
      });
      setActiveCall(null);
    } catch (err) {
      console.error("Failed to cancel call:", err);
    }
  };

  const handleEndCall = async () => {
    if (!activeCall) return;
    cleanUpCall();
    try {
      await updateDoc(doc(db, 'messages', activeCall.id), {
        status: 'ended',
        endedAt: new Date().toISOString()
      });
      setActiveCall(null);
    } catch (err) {
      console.error("Failed to end call:", err);
    }
  };

  useEffect(() => {
    // Handle Mercado Pago confirmation redirect
    if (window.location.pathname === '/confirmation' || window.location.pathname === '/payment-status') {
      setView({ screen: 'CONFIRMATION' });
    }
  }, []);

  // Handle hardware back button
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      if (currentUser) {
        let targetScreen: View['screen'] | null = null;
        if (userType === 'user') targetScreen = 'MY_JOBS';
        else if (userType === 'worker') targetScreen = 'WORKER_DASHBOARD';
        else if (userType === 'admin') targetScreen = 'ADMIN_DASHBOARD';

        if (targetScreen && view.screen !== targetScreen) {
          // Prevent going back, instead go to the jobs panel
          setView({ screen: targetScreen as any });
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [currentUser, userType, view.screen]);

  // Ensure there's a history state to pop when not on the main screen
  useEffect(() => {
    const isJobsPanel = 
        !currentUser ||
        (userType === 'user' && view.screen === 'MY_JOBS') ||
        (userType === 'worker' && view.screen === 'WORKER_DASHBOARD') ||
        (userType === 'admin' && view.screen === 'ADMIN_DASHBOARD');

    if (!isJobsPanel) {
      if (window.history.state?.level !== 'app') {
        window.history.pushState({ level: 'app' }, '', window.location.href);
      }
    }
  }, [view.screen, currentUser, userType]);
  
  const sessionFilters = filtersForSession(userType, currentUser?.id);
  const [workers, setWorkers] = useFirestoreCollection<Worker>('workers', []);
  const [jobRequests, setJobRequests] = useFirestoreCollection<JobRequest>('jobRequests', DUMMY_JOB_REQUESTS);
  const [users, setUsers] = useFirestoreCollection<User>('users', DUMMY_USERS);
  const [notifications, setNotifications] = useFirestoreCollection<AppNotification>(
    'notifications',
    DUMMY_NOTIFICATIONS,
    sessionFilters.notifications.field,
    sessionFilters.notifications.value,
    sessionFilters.notifications.queryType,
  );

  // Admin Claim Sync: Ensure system admins have the correct custom claims
  useEffect(() => {
    const syncAdminClaim = async () => {
      if (!currentUser || !auth.currentUser) return;
      
      const isSystemAdmin = currentUser.email === 'alejandro.finochietti@yahoo.com.ar';
      
      if (isSystemAdmin) {
        try {
          const idToken = await auth.currentUser.getIdToken(true); // Force refresh to check claims
          const decodedToken = JSON.parse(atob(idToken.split('.')[1]));
          
          if (!decodedToken.admin) {
            console.log('Admin claim missing for system admin. Syncing...');
            const response = await fetch(apiUrl('/api/admin/promote'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${idToken}`
              },
              body: JSON.stringify({ uid: currentUser.id })
            });
            
            if (response.ok) {
              console.log('Admin claim synced successfully. Refreshing token...');
              await auth.currentUser.getIdToken(true);
            }
          }
        } catch (error) {
          console.error('Error syncing admin claim:', error);
        }
      }
    };

    if (currentUser) {
      syncAdminClaim();
    }
  }, [currentUser]);
  const [messages, setMessages] = useFirestoreCollection<Message>(
    'messages',
    DUMMY_MESSAGES,
    sessionFilters.messages.field,
    sessionFilters.messages.value,
    sessionFilters.messages.queryType,
  );
  const [invoices, setInvoices] = useFirestoreCollection<Invoice>(
    'invoices',
    [],
    sessionFilters.invoices.field,
    sessionFilters.invoices.value,
    sessionFilters.invoices.queryType,
  );
  const [transactions, setTransactions] = useFirestoreCollection<Transaction>(
    'transactions',
    [],
    sessionFilters.transactions.field,
    sessionFilters.transactions.value,
    sessionFilters.transactions.queryType,
  );
  const [disputes, setDisputes] = useFirestoreCollection<Dispute>(
    'disputes',
    [],
    sessionFilters.disputes.field,
    sessionFilters.disputes.value,
    sessionFilters.disputes.queryType,
  );
  const [termsContentArr, setTermsContentArr] = useFirestoreCollection<{id: string, termsContent: string}>('systemConfig', [{id: 'termsAndServices', termsContent: 'Welcome to TUFIX!\n\nThese are the default terms and services. An administrator can edit this content from the Admin Dashboard.\n\n1. Introduction\nBy using our application, you agree to be bound by these Terms of Service. Please read them carefully.\n\n2. Services\nOur platform connects users seeking services with independent professional service providers. We are not a party to the service agreements between users and providers.\n\n3. User Accounts\nTo access most features, you must register for an account. You agree to provide accurate, current, and complete information during registration.\n\n4. Payments\nPayments for services are processed through our platform. We hold the funds in escrow until the client approves the payout after job completion. We charge a 10% platform fee on all transactions.\n\n5. Disputes\nIn case of a disagreement between a user and a provider, either party can raise a dispute. Our administrators will mediate and provide a final resolution.\n\n6. Limitation of Liability\nTUFIX is not liable for any damages arising from the services provided by the workers or the actions of the users. We are a platform to connect people.\n\n7. Changes to Terms\nWe may modify these terms at any time. We will notify you of any changes by posting the new Terms of Service on this page.'}]);
  const termsContent = termsContentArr[0]?.termsContent || '';
  const setTermsContent = (newContent: string) => setTermsContentArr([{id: 'termsAndServices', termsContent: newContent}]);

  // State for Password Recovery
  const [recoveryUser, setRecoveryUser] = useState<User | Worker | null>(null);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState('');

  const [selectedCategory, setSelectedCategory] = useState<ServiceCategory | null>(null);

  const updateCredentialsHistory = (oldUser: any, newUser: any) => {
    const history = newUser.credentialsHistory || oldUser.credentialsHistory || [];
    const hasEmailChanged = oldUser.email !== newUser.email;
    const hasPasswordChanged = oldUser.password !== newUser.password;

    if (hasEmailChanged || hasPasswordChanged || history.length === 0) {
      const entry = {
        email: newUser.email,
        password: newUser.password,
        updatedAt: new Date().toISOString()
      };
      return [...history, entry];
    }
    return history;
  };

  const sendNotification = async (userId: string, type: string, message: string, relatedEntityId: string = '') => {
    try {
      const response = await fetch(apiUrl('/api/notifications/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, type, message, relatedEntityId }),
      });
      if (!response.ok) {
        throw new Error('Failed to send notification via API');
      }
    } catch (error) {
      console.error('Error sending notification via API:', error);
      const notifId = `notif-${Date.now()}`;
      try {
        await setDoc(doc(db, 'notifications', notifId), {
          id: notifId,
          userId,
          type,
          message,
          isRead: false,
          timestamp: new Date().toISOString(),
          relatedEntityId
        });
      } catch (fsErr) {
        console.error('Failed fallback write of notification:', fsErr);
      }
    }
  };

  useEffect(() => {
    const userId = documentIdOrNull(currentUser?.id);
    if (!currentUser || !userId || !currentSessionId) return;

    const collectionName = userType === 'worker' ? 'workers' : 'users';
    const userDocRef = doc(db, collectionName, userId);

    const unsubscribe = onSnapshot(userDocRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.data();
        if (data.activeSessionId && data.activeSessionId !== currentSessionId) {
          console.log('Session invalidated. Logged in from another device.');
          showAlert('Se ha iniciado sesión en otro dispositivo. Se cerrará la sesión actual.', 'Sesión Cerrada');
          handleLogout();
          return;
        }

        // Sync profile data dynamically with local state and localStorage.
        // snapshot.id wins when the stored document body has no id.
        const updatedUser = withDocumentId(data, snapshot.id) as (User | Worker) | null;
        if (!updatedUser) return;
        // The dual-role profile document stays userType 'admin'. That field
        // must not replace the explicit session role or fill one in while
        // ROLE_SELECTOR is still open.
        const profileUserType = typeof data.userType === 'string' ? data.userType : null;
        const preservedRole = sessionRoleAfterProfileSnapshot(userType, profileUserType, updatedUser.email);
        if (preservedRole !== userType) setUserType(preservedRole);
        setCurrentUser(prev => {
          if (!prev) return null;
          if (JSON.stringify(prev) !== JSON.stringify(updatedUser)) {
            return updatedUser;
          }
          return prev;
        });
      }
    });

    return () => unsubscribe();
  }, [currentUser?.id, currentSessionId, userType]);

  const adminUser = users.find(u => u.userType === 'admin' || u.email === 'alejandro.finochietti@yahoo.com.ar');
  const currentAdminId = (currentUser?.email === 'alejandro.finochietti@yahoo.com.ar' || currentUser?.userType === 'admin' ? currentUser.id : null) || adminUser?.id || ADMIN_ID;

  const unreadNotificationsCount = currentUser 
    ? (notifications || []).filter(n => n.userId === currentUser.id && !n.isRead).length 
    : 0;

  const unreadMessagesCount = currentUser
    ? (messages || []).filter(m => m.receiverId === currentUser.id && !m.isRead && !(m.id || '').startsWith('call-')).length
    : 0;

  const prevUnreadCountRef = useRef(unreadNotificationsCount);

  useEffect(() => {
    if (unreadNotificationsCount > prevUnreadCountRef.current) {
      try {
        const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const playBeep = (time: number, freq: number) => {
            const oscillator = audioCtx.createOscillator();
            const gainNode = audioCtx.createGain();
            oscillator.connect(gainNode);
            gainNode.connect(audioCtx.destination);
            oscillator.type = 'sine';
            oscillator.frequency.value = freq;
            gainNode.gain.setValueAtTime(0, time);
            gainNode.gain.linearRampToValueAtTime(0.3, time + 0.02);
            gainNode.gain.exponentialRampToValueAtTime(0.01, time + 0.1);
            oscillator.start(time);
            oscillator.stop(time + 0.1);
        }
        
        playBeep(audioCtx.currentTime, 880);
        playBeep(audioCtx.currentTime + 0.15, 1108);
      } catch (e) {
        console.error("Could not play sound", e);
      }

      // Also trigger a browser system notification if permission is granted
      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          const latestNotif = (notifications || [])
            .filter(n => n.userId === currentUser?.id && !n.isRead)
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];
          if (latestNotif) {
            new Notification('TUFIX', {
              body: latestNotif.message,
              icon: currentUser?.avatarUrl || '/favicon.ico',
            });
          }
        }
      } catch (e) {
        console.error('Failed to trigger web notification:', e);
      }
    }
    prevUnreadCountRef.current = unreadNotificationsCount;
  }, [unreadNotificationsCount, notifications, currentUser]);

  useEffect(() => {
    if (currentUser && messaging && typeof Notification !== 'undefined') {
      const requestPermission = async () => {
        try {
          const permission = await Notification.requestPermission();
          if (permission === 'granted') {
            const token = await getToken(messaging, {
              vapidKey: 'BD9c686d3e552385458f1c' // This is a placeholder, usually provided by Firebase Console
            });
            if (token) {
              console.log('FCM Token:', token);
              const userId = documentIdOrNull(currentUser.id);
              if (!userId) return;
              // Update user/worker document with the token
              const collectionName = userType === 'worker' ? 'workers' : 'users';
              const userRef = doc(db, collectionName, userId);
              await setDoc(userRef, { fcmToken: token }, { merge: true });
            }
          }
        } catch (error) {
          console.error('Error getting FCM token:', error);
        }
      };

      requestPermission();

      const unsubscribe = onMessage(messaging, (payload) => {
        console.log('Foreground message received:', payload);
        // You could show a toast here if you want
      });

      return () => unsubscribe();
    }
  }, [currentUser, userType]);

  useEffect(() => {
    // Re-route only when the session identity changes (login, logout, an
    // explicit role choice, or a profile snapshot). view is read here but
    // not a dependency: including it would yank every in-app navigation
    // back to the home dashboard.
    const next = nextScreenForSession({
      hasUser: !!currentUser,
      email: currentUser?.email,
      sessionRole: userType,
      screen: view.screen,
      profileUserType: currentUser?.userType ?? null,
    });
    if (!next || next === view.screen) return;
    if (next === 'ROLE_SELECTOR') {
      if (currentUser) setView({ screen: 'ROLE_SELECTOR', user: currentUser });
      return;
    }
    if (next === 'AUTH') setView({ screen: 'AUTH' });
    else if (next === 'USER_DASHBOARD') setView({ screen: 'USER_DASHBOARD' });
    else if (next === 'WORKER_DASHBOARD') setView({ screen: 'WORKER_DASHBOARD' });
    else setView({ screen: 'ADMIN_DASHBOARD' });
  }, [currentUser, userType]);
  
  const updateUserOnboardingStatus = async () => {
    if (!currentUser || !userType) return;
    
    if (userType === 'user') {
      const updatedUser = { ...currentUser, has_completed_onboarding: true } as User;
      setCurrentUser(updatedUser);
    } else if (userType === 'worker') {
      const updatedUser = { ...currentUser, has_completed_onboarding: true } as Worker;
      setCurrentUser(updatedUser);
    }

    try {
      const userId = documentIdOrNull(currentUser.id);
      if (!userId) return;
      const collectionName = userType === 'user' ? 'users' : 'workers';
      await setDoc(doc(db, collectionName, userId), {
        has_completed_onboarding: true
      }, { merge: true });
    } catch (error) {
      console.error("Failed to update onboarding status", error);
    }
  };

  const updateMenuOnboardingStatus = async () => {
    if (!currentUser || !userType) return;
    
    if (userType === 'user') {
      const updatedUser = { ...currentUser, has_completed_menu_onboarding: true } as User;
      setCurrentUser(updatedUser);
    } else if (userType === 'worker') {
      const updatedUser = { ...currentUser, has_completed_menu_onboarding: true } as Worker;
      setCurrentUser(updatedUser);
    }

    try {
      const userId = documentIdOrNull(currentUser.id);
      if (!userId) return;
      const collectionName = userType === 'user' ? 'users' : 'workers';
      await setDoc(doc(db, collectionName, userId), {
        has_completed_menu_onboarding: true
      }, { merge: true });
    } catch (error) {
      console.error("Failed to update menu onboarding status", error);
    }
  };

  const handleLogin = async (type: UserType, formData: any): Promise<string | null> => {
    try {
      const userCredential = await signInWithEmailAndPassword(auth, formData.email, formData.password);
      const data = userCredential;
      const uid = data.user?.uid;
      if (!uid) throw new Error('No user UID returned from Firebase Auth');

      if (type === 'user') {
        const userDocRef = doc(db, 'users', uid);
        const userDoc = await getDoc(userDocRef);
        let user: User;

        if (userDoc.exists()) {
          const loaded = withDocumentId(userDoc.data() as User, userDoc.id);
          if (!loaded) throw new Error('User profile is missing an id');
          user = loaded;
        } else {
          // Recreate user if missing
          const isAdminEmail = isDualRoleAccount(formData.email);
          user = {
            id: uid,
            name: (formData.email || '').split('@')[0], // Fallback name
            email: formData.email,
            password: formData.password,
            location: '',
            avatarUrl: `https://picsum.photos/seed/${formData.email}/200`,
            signupDate: new Date().toISOString(),
            lastLoginDate: new Date().toISOString(),
            rating: 0,
            reviews: [],
            idNumber: '000-00-0000',
            phoneNumber: { code: '+1', number: '555-555-5555' },
            verificationStatus: 'approved',
            country: DEFAULT_MARKET_COUNTRY,
            userType: isAdminEmail ? 'admin' : 'user',
          };
          await setDoc(userDocRef, user);
        }

        if ((isDualRoleAccount(user.email) || isDualRoleAccount(formData.email)) && user.userType !== 'admin') {
          user.userType = 'admin';
          try {
            await updateDoc(doc(db, 'users', user.id), { userType: 'admin' });
          } catch (err) {
            console.error('Failed to set userType to admin in Firestore:', err);
          }
        }

        const newSessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2)}`;
        setCurrentSessionId(newSessionId);
        user.activeSessionId = newSessionId;
        try {
          await setDoc(doc(db, 'users', user.id), { activeSessionId: newSessionId }, { merge: true });
        } catch (e) {
          console.error("Failed to update activeSessionId on login:", e);
        }

        setCurrentUser(user);
        const loginEmail = user.email || formData.email;
        // Profile userType is 'admin' for this account. Do not copy it into the
        // session until the person picks Admin, Client, or Worker.
        const sessionRole = sessionRoleForLogin({
          accountKind: 'user',
          email: loginEmail,
          profileUserType: user.userType,
        });
        if (!sessionRole) {
          setUserType(null);
          setView({ screen: 'ROLE_SELECTOR', user });
          return null;
        }
        setUserType(sessionRole);
        return null;
      } else if (type === 'worker') {
        const workerDocRef = doc(db, 'workers', uid);
        const workerDoc = await getDoc(workerDocRef);
        let worker: Worker;

        if (workerDoc.exists()) {
          const loaded = withDocumentId(workerDoc.data() as Worker, workerDoc.id);
          if (!loaded) throw new Error('Worker profile is missing an id');
          worker = loaded;
        } else {
          // Recreate worker if missing
          worker = {
            id: uid,
            name: (formData.email || '').split('@')[0], // Fallback name
            email: formData.email,
            password: formData.password,
            service: ServiceCategory.HANDYMAN,
            jobTypes: ['General Repairs'],
            location: '',
            regions: ['Downtown'],
            avgJobCost: { amount: 100, currency: 'BOB' },
            bio: 'Restored service provider profile.',
            avatarUrl: `https://picsum.photos/seed/${formData.email}/200`,
            rating: 0,
            reviews: [],
            availability: {
              Monday: { start: '09:00', end: '17:00' },
              Tuesday: { start: '09:00', end: '17:00' },
              Wednesday: { start: '09:00', end: '17:00' },
              Thursday: { start: '09:00', end: '17:00' },
              Friday: { start: '09:00', end: '17:00' },
              Saturday: null,
              Sunday: null,
            },
            signupDate: new Date().toISOString(),
            lastLoginDate: new Date().toISOString(),
            idNumber: '000-00-0000',
            phoneNumber: { code: '+1', number: '555-555-5555' },
            verificationStatus: 'approved', // Auto-approve restored workers to avoid getting stuck
            country: DEFAULT_MARKET_COUNTRY,
            userType: 'worker',
          };
          await setDoc(workerDocRef, worker);
        }

        if (worker.verificationStatus === 'pending') {
            return "Your account is awaiting verification. You will be notified once it's approved.";
        }
        if (worker.verificationStatus === 'declined') {
            return `Your account application was declined. Reason: ${worker.declineReason || 'No reason provided.'}`;
        }

        const newSessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2)}`;
        setCurrentSessionId(newSessionId);
        worker.activeSessionId = newSessionId;
        try {
          await setDoc(doc(db, 'workers', worker.id), { activeSessionId: newSessionId }, { merge: true });
        } catch (e) {
          console.error("Failed to update activeSessionId on login:", e);
        }

        setCurrentUser(worker);
        const workerSessionRole = sessionRoleForLogin({
          accountKind: 'worker',
          email: worker.email || formData.email,
          profileUserType: worker.userType,
        });
        if (!workerSessionRole) {
          setUserType(null);
          setView({ screen: 'ROLE_SELECTOR', user: worker });
          return null;
        }
        setUserType(workerSessionRole);
        return null;
      }
    } catch (err: any) {
      return err.message || 'An error occurred during login.';
    }
    return 'An unexpected error occurred.';
  };
  
  const handleSignUp = async (type: UserType, formData: any): Promise<string | null> => {
    try {
      const userCredential = await createUserWithEmailAndPassword(auth, formData.email, formData.password);
      const data = userCredential;
      const uid = data.user?.uid;
      if (!uid) throw new Error('No user UID returned from Firebase Auth');

      if (type === 'user') {
        const isAdminEmail = isDualRoleAccount(formData.email);
        const signupCountry = resolveSignupCountry(formData.country);
        const newSessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2)}`;
        setCurrentSessionId(newSessionId);
        const newUser: User = {
          id: uid,
          name: formData.name,
          email: formData.email,
          password: formData.password,
          location: '',
          avatarUrl: `https://picsum.photos/seed/${formData.email}/200`,
          signupDate: new Date().toISOString(),
          lastLoginDate: new Date().toISOString(),
          rating: 0,
          reviews: [],
          idNumber: formData.idNumber,
          phoneNumber: { code: formData.countryCode, number: formData.phoneNumber },
          verificationStatus: 'approved',
          country: signupCountry,
          userType: isAdminEmail ? 'admin' : 'user',
          activeSessionId: newSessionId,
          credentialsHistory: [{ email: formData.email, password: formData.password, updatedAt: new Date().toISOString() }]
        };
        await setDoc(doc(db, 'users', uid), newUser);
        setUsers(prev => [...prev, newUser]);
        setCurrentUser(newUser);
        const signupRole = sessionRoleForLogin({
          accountKind: 'user',
          email: newUser.email,
          profileUserType: newUser.userType,
        });
        if (!signupRole) {
          setUserType(null);
          setView({ screen: 'ROLE_SELECTOR', user: newUser });
        } else {
          setUserType(signupRole);
        }
        sendNotification(currentAdminId, 'new_registration', `New client signed up: ${newUser.name}.`, newUser.id);
        return null;
      } else if (type === 'worker') {
        const signupCountry = resolveSignupCountry(formData.country);
        const newSessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2)}`;
        setCurrentSessionId(newSessionId);
        const newWorker: Worker = {
          id: uid,
          name: formData.name,
          email: formData.email,
          password: formData.password,
          service: ServiceCategory.HANDYMAN,
          jobTypes: ['General Repairs'],
          location: '',
          regions: ['Downtown'],
          avgJobCost: { amount: 100, currency: signupCountry === 'argentina' ? 'ARS' : 'BOB' },
          bio: t('newly registered service provider'),
          avatarUrl: `https://picsum.photos/seed/${formData.email}/200`,
          rating: 0,
          reviews: [],
          availability: {
            Monday: { start: '09:00', end: '17:00' },
            Tuesday: { start: '09:00', end: '17:00' },
            Wednesday: { start: '09:00', end: '17:00' },
            Thursday: { start: '09:00', end: '17:00' },
            Friday: { start: '09:00', end: '17:00' },
            Saturday: null,
            Sunday: null,
          },
          signupDate: new Date().toISOString(),
          lastLoginDate: new Date().toISOString(),
          idNumber: formData.idNumber,
          phoneNumber: { code: formData.countryCode, number: formData.phoneNumber },
          verificationStatus: 'pending',
          country: signupCountry,
          userType: 'worker',
          activeSessionId: newSessionId,
          credentialsHistory: [{ email: formData.email, password: formData.password, updatedAt: new Date().toISOString() }]
        };
        await setDoc(doc(db, 'workers', uid), newWorker);
        setWorkers(prev => [...prev, newWorker]);
        
        addWorkerToSpreadsheet(newWorker).catch(error => {
          console.error("Failed to add worker to spreadsheet:", error);
        });
        
        setView({ screen: 'WORKER_VERIFICATION', workerId: newWorker.id });
        return null;
      }
    } catch (err: any) {
      return err.message || 'An error occurred during sign up.';
    }
    return 'An unexpected error occurred during sign up.';
  };

  const handleLogout = () => {
    signOut(auth).catch(console.error);
    setCurrentUser(null);
    setUserType(null);
    setView({ screen: 'AUTH' });
  };

  const selectDualRole = (role: 'admin' | 'user' | 'worker') => {
    setUserType(role);
    setView({ screen: dashboardScreenForRole(role) });
  };

  const handleSwitchRole = () => {
    if (!currentUser || !isDualRoleAccount(currentUser.email)) return;
    setUserType(null);
    setView({ screen: 'ROLE_SELECTOR', user: currentUser });
  };
  
  // --- Password Recovery Handlers ---
  const handleForgotPassword = () => {
    setRecoveryError('');
    setView({ screen: 'PASSWORD_RECOVERY' });
  };

  const handleSendRecoveryCode = (emailOrPhone: string): boolean => {
    setRecoveryError('');
    const allUsersAndWorkers = [...users, ...workers];
    const foundUser = allUsersAndWorkers.find(u =>
        (u.email || '').toLowerCase() === (emailOrPhone || '').toLowerCase() ||
        `${u.phoneNumber?.code || ''}${u.phoneNumber?.number || ''}`.replace(/\D/g, '') === (emailOrPhone || '').replace(/\D/g, '')
    );

    if (foundUser) {
        const code = Math.floor(100000 + Math.random() * 900000).toString();
        setRecoveryUser(foundUser);
        setRecoveryCode(code);
        // Simulate sending code via alert
        setTimeout(() => showAlert(t('your tufix recovery code is', {code: code}), 'Código de Recuperación'), 100);
        return true;
    } else {
        setRecoveryError(t('user not found'));
        return false;
    }
  };

  const handleVerifyRecoveryCode = (code: string): boolean => {
    setRecoveryError('');
    if (code === recoveryCode) {
        return true;
    } else {
        setRecoveryError(t('invalid code'));
        return false;
    }
  };

  const handleResetPassword = async (password: string): Promise<boolean> => {
    setRecoveryError('');
    if (!recoveryUser) {
        setRecoveryError('An unexpected error occurred. Please start over.');
        return false;
    }

    const loadingId = showLoading('Restableciendo contraseña...');
    try {
      const collectionName = 'service' in recoveryUser ? 'workers' : 'users';
      
      const response = await fetch(apiUrl('/api/auth/reset-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: recoveryUser.id,
          password: password,
          collectionName: collectionName
        })
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to reset password');
      }

      const updateUserInStorage = (prev: (User | Worker)[]) => prev.map(u => u.id === recoveryUser.id ? { ...u, password } : u);

      let recoveredUserType: UserType;
      if ('service' in recoveryUser) { // It's a Worker
          setWorkers(updateUserInStorage as (prev: Worker[]) => Worker[]);
          recoveredUserType = 'worker';
      } else { // It's a User
          setUsers(updateUserInStorage as (prev: User[]) => User[]);
          recoveredUserType = 'user';
      }
      
      // Log the user in. Dual-role accounts still pick a role; password
      // recovery must not skip ROLE_SELECTOR or force the profile's admin type.
      const restoredAccount = { ...recoveryUser, password };
      setCurrentUser(restoredAccount);
      if (isDualRoleAccount(recoveryUser.email)) {
        setUserType(null);
        setView({ screen: 'ROLE_SELECTOR', user: restoredAccount });
      } else {
        setUserType(recoveredUserType);
      }

      // Clean up recovery state
      setRecoveryUser(null);
      setRecoveryCode(null);
      resolveToast(loadingId, true, t('password reset success'));
      return true;
    } catch (err: any) {
      console.error('Password reset failure:', err);
      resolveToast(loadingId, false, err.message || 'Error updating password');
      setRecoveryError(err.message || 'Error resetting password');
      return false;
    }
  };

  const handleVerificationSubmit = (workerId: string, idPhotoUrl: string, selfiePhotoUrl: string) => {
    let workerName = '';
    setWorkers(prev => prev.map(w => {
      if (w.id === workerId) {
        workerName = w.name;
        return { ...w, idPhotoUrl, selfiePhotoUrl };
      }
      return w;
    }));
    sendNotification(currentAdminId, 'new_registration', `New provider ${workerName} requires identity verification.`, workerId);
    setView({ screen: 'VERIFICATION_PENDING' });
  };

  const handleApproveWorker = (workerId: string) => {
    const adminId = currentUser!.id;
    const approvalTimestamp = new Date().toISOString();
    let approvedWorkerForSpreadsheet: Worker | null = null;

    setWorkers(prev => {
        const newWorkers = prev.map(w => {
            if (w.id === workerId) {
                const updatedWorker = {
                    ...w,
                    verificationStatus: 'approved' as const,
                    approvalDate: approvalTimestamp,
                    adminApproverId: adminId,
                };
                approvedWorkerForSpreadsheet = updatedWorker;
                return updatedWorker;
            }
            return w;
        });
        return newWorkers;
    });

    sendNotification(workerId, 'status_update', '¡Felicitaciones! Tu cuenta TUFIX fue aprobada. Ya podés iniciar sesión.', workerId);
    
    if (approvedWorkerForSpreadsheet) {
        showToast(t('account has been approved', {name: approvedWorkerForSpreadsheet.name}), 'success');
        updateSpreadsheetVerificationStatus(approvedWorkerForSpreadsheet).catch(error => {
            console.error("Failed to update spreadsheet for approved worker:", error);
        });
    }

    setView({ screen: 'ADMIN_DASHBOARD' });
  };

  const handleDeclineWorker = (workerId: string, reason: string) => {
    const adminId = currentUser!.id;
    const decisionTimestamp = new Date().toISOString();
    let declinedWorkerForSpreadsheet: Worker | null = null;

    setWorkers(prev => {
        const newWorkers = prev.map(w => {
            if (w.id === workerId) {
                const updatedWorker = {
                    ...w,
                    verificationStatus: 'declined' as const,
                    declineReason: reason,
                    approvalDate: decisionTimestamp,
                    adminApproverId: adminId,
                };
                declinedWorkerForSpreadsheet = updatedWorker;
                return updatedWorker;
            }
            return w;
        });
        return newWorkers;
    });

    sendNotification(workerId, 'status_update', `We're sorry, your TUFIX account application was not approved. Reason: ${reason}`, workerId);
    
    if (declinedWorkerForSpreadsheet) {
        showToast(t('account has been declined', {name: declinedWorkerForSpreadsheet.name}), 'warning');
        updateSpreadsheetVerificationStatus(declinedWorkerForSpreadsheet).catch(error => {
            console.error("Failed to update spreadsheet for declined worker:", error);
        });
    }

    setView({ screen: 'ADMIN_DASHBOARD' });
  };


  const handleBookNow = (worker: Worker) => {
    if (userType === 'user') {
      setView({ screen: 'BOOKING', worker });
    } else {
      showAlert(t('please log in as a user to book a service'));
    }
  };

  const handleBookingSubmit = (details: { worker: Worker; date: string; time: string; description: string; location: string; coordinates: Coordinates; }) => {
    const newJob: JobRequest = {
      id: `job-${Date.now()}`,
      user: currentUser as User,
      workerId: details.worker.id,
      service: details.worker.service,
      description: details.description,
      location: details.location,
      coordinates: details.coordinates,
      date: details.date,
      time: details.time,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    setJobRequests(prev => [newJob, ...prev]);
    sendNotification(details.worker.id, 'new_job', `Tenés una nueva solicitud de trabajo de ${currentUser!.name} para ${t(details.worker.service)}.`, newJob.id);
    setView({ screen: 'MY_JOBS' });
    showToast(t('booking request submitted successfully'), 'success');
  };

  const handleLeaveUserReview = (job: JobRequest) => {
    setView({ screen: 'LEAVE_REVIEW', job });
  };

  const handleLeaveWorkerReview = (job: JobRequest) => {
    setView({ screen: 'LEAVE_REVIEW_FOR_USER', job });
  };
  
  const handleUserReviewSubmit = async (jobId: string, reviewData: { rating: number; comment: string }) => {
    const newReview: Review = {
        author: currentUser!.name,
        date: new Date().toLocaleDateString('en-US', {month: 'long', year: 'numeric'}),
        ...reviewData
    };

    setJobRequests(prev => prev.map(job => 
        job.id === jobId ? { ...job, userReview: newReview } : job
    ));
    
    const job = jobRequests.find(j => j.id === jobId);
    if(job) {
        let updatedWorker: Worker | null = null;
        setWorkers(prev => prev.map(w => {
            if (w.id === job.workerId) {
                const currentReviews = w.reviews || [];
                const newRating = ((w.rating * currentReviews.length) + reviewData.rating) / (currentReviews.length + 1);
                updatedWorker = { ...w, rating: parseFloat(newRating.toFixed(2)), reviews: [...currentReviews, newReview] };
                return updatedWorker;
            }
            return w;
        }));

        try {
          await updateDoc(doc(db, 'jobRequests', jobId), { userReview: newReview });
          if (updatedWorker) {
            await updateDoc(doc(db, 'workers', job.workerId), {
              rating: (updatedWorker as Worker).rating,
              reviews: (updatedWorker as Worker).reviews
            });
          }
        } catch (err) {
          console.error('Failed to save user review to Firestore:', err);
        }
    }
    setView({ screen: 'MY_JOBS' });
  };

  const handleWorkerReviewSubmit = async (jobId: string, reviewData: { rating: number; comment: string }) => {
    const newReview: Review = {
        author: currentUser!.name,
        date: new Date().toLocaleDateString('en-US', {month: 'long', year: 'numeric'}),
        ...reviewData
    };

    setJobRequests(prev => prev.map(job => 
        job.id === jobId ? { ...job, workerReview: newReview } : job
    ));
    
    const job = jobRequests.find(j => j.id === jobId);
    if(job) {
        let updatedUser: User | null = null;
        setUsers(prev => prev.map(u => {
            if (u.id === job.user.id) {
                const currentReviews = u.reviews || [];
                const newRating = ((u.rating * currentReviews.length) + reviewData.rating) / (currentReviews.length + 1);
                updatedUser = { ...u, rating: parseFloat(newRating.toFixed(2)), reviews: [...currentReviews, newReview] };
                return updatedUser;
            }
            return u;
        }));

        try {
          await updateDoc(doc(db, 'jobRequests', jobId), { workerReview: newReview });
          if (updatedUser) {
            await updateDoc(doc(db, 'users', job.user.id), {
              rating: (updatedUser as User).rating,
              reviews: (updatedUser as User).reviews
            });
          }
        } catch (err) {
          console.error('Failed to save worker review to Firestore:', err);
        }
    }
    setView({ screen: 'WORKER_DASHBOARD' });
  };

  const handleCancelJob = (jobId: string, reason: string) => {
    const job = jobRequests.find(j => j.id === jobId);
    if (!job) return;

    setJobRequests(prev => prev.map(j => 
      j.id === jobId ? { ...j, status: 'cancelled', cancellationReason: reason } : j
    ));

    // Notify the other party
    const recipientId = userType === 'user' ? job.workerId : job.user.id;
    sendNotification(recipientId, 'status_update', `Tu solicitud de ${t(job.service)} del ${new Date(job.date + 'T00:00:00').toLocaleDateString()} fue cancelada.`, job.id);
  };
  
  const handleUpdateJobStatus = async (jobId: string, status: JobRequest['status']) => {
    const now = new Date().toISOString();
    
    // Optimistic update for UI responsiveness
    setJobRequests(prev => prev.map(job => {
        if (job.id === jobId) {
            const updatedJob = { ...job, status };
            if (status === 'in_progress') updatedJob.startedAt = now;
            if (status === 'worker_completed') {
              updatedJob.workerCompletedAt = now;
              updatedJob.worker_confirmed = true;
            }
            return updatedJob;
        }
        return job;
    }));

    const job = jobRequests.find(j => j.id === jobId);
    if (!job) return;

    try {
      // Update Firestore
      const jobRef = doc(db, 'jobRequests', jobId);
      const updateData: any = { status };
      if (status === 'in_progress') updateData.startedAt = now;
      if (status === 'worker_completed') {
        updateData.workerCompletedAt = now;
        updateData.worker_confirmed = true;
      }
      await updateDoc(jobRef, updateData);

      // No backend API needed — worker_completed is handled purely in Firestore
    } catch (error) {
      console.error("Error updating job status:", error);
    }

    let notificationMessage = '';
    let recipientId = job.user.id;

    switch (status) {
      case 'accepted':
        notificationMessage = `Tu solicitud de ${t(job.service)} fue aceptada.`;
        break;
      case 'declined':
        notificationMessage = `Tu solicitud de ${t(job.service)} fue rechazada.`;
        break;
      case 'in_progress':
        notificationMessage = `${currentUser!.name} comenzó a trabajar en tu solicitud de ${t(job.service)}.`;
        break;
      case 'worker_completed':
        notificationMessage = `${currentUser!.name} marcó el trabajo de ${t(job.service)} como finalizado. Confirmá para liberar el pago.`;
        break;
    }

    if (notificationMessage) {
        sendNotification(recipientId, 'status_update', notificationMessage, job.id);
    }
    
    // Navigate based on status
    if (status === 'accepted') {
        const updatedJob = { ...job, status };
        setView({ screen: 'CREATE_INVOICE', job: updatedJob });
    } else if (status === 'declined' || status === 'worker_completed' || status === 'in_progress') {
        setView({ screen: 'WORKER_DASHBOARD' });
    }
  };

  const handleConfirmAndReleasePayment = async (jobId: string) => {
    const job = jobRequests.find(j => j.id === jobId);
    if (!job) return;

    if (job.disputeId) {
        const dispute = disputes.find(d => d.id === job.disputeId);
        if (dispute && dispute.status !== 'resolved') {
            showAlert(t('cannot release payment while dispute is active'));
            return;
        }
    }

    // Find invoice by invoiceId OR by jobId as fallback
    const invoice = invoices.find(inv =>
      (job.invoiceId && inv.id === job.invoiceId) || inv.jobId === jobId
    );

    if (!invoice || (invoice.status !== 'held' && invoice.status !== 'pending')) {
        showAlert(t('error invoice is not in a payable state'));
        return;
    }

    const now = new Date().toISOString();
    const loadingId = showLoading('Confirmando trabajo...');

    try {
      const jobRef = doc(db, 'jobRequests', jobId);
      const invRef = doc(db, 'invoices', invoice.id);

      await updateDoc(jobRef, {
        status: 'completed',
        client_confirmed: true,
        clientConfirmedAt: now,
        finalPrice: invoice.total,
      });

      await updateDoc(invRef, {
        status: 'released',
        paidAt: now,
      });

      // Optimistic UI update so job moves to history immediately
      setJobRequests(prev => prev.map(j =>
        j.id === jobId
          ? { ...j, status: 'completed', client_confirmed: true, clientConfirmedAt: now, finalPrice: invoice.total }
          : j
      ));
      setInvoices(prev => prev.map(inv =>
        inv.id === invoice.id ? { ...inv, status: 'released', paidAt: now } : inv
      ));

      resolveToast(loadingId, true, t('job confirmed and payment release triggered'));
    } catch (error: any) {
      console.error('Error confirming job:', error);
      resolveToast(loadingId, false, t('error confirming job', { error: error.message }));
    }
  };

  const handleSaveWorkerProfile = async (updatedWorker: Worker) => {
    if (auth.currentUser && auth.currentUser.email !== updatedWorker.email) {
      try {
        const { updateEmail } = await import('firebase/auth');
        await updateEmail(auth.currentUser, updatedWorker.email);
      } catch (err: any) {
        console.error('Failed to update email in Firebase Auth:', err);
        showToast(`No se pudo actualizar el email en Auth: ${err.message}`, 'error');
      }
    }
    const oldWorker = workers.find(w => w.id === updatedWorker.id) || currentUser;
    const history = updateCredentialsHistory(oldWorker || {}, updatedWorker);
    updatedWorker.credentialsHistory = history;

    setWorkers(prev => prev.map(w => w.id === updatedWorker.id ? updatedWorker : w));
    try {
      await setDoc(doc(db, 'workers', updatedWorker.id), updatedWorker);
    } catch (err: any) {
      console.error('Failed to save worker profile to Firestore:', err);
    }
    setCurrentUser(updatedWorker);
    setView({ screen: 'WORKER_DASHBOARD' });
    showToast(t('profile updated successfully'), 'success');
  };
  
  const handleSaveUserProfile = async (updatedUser: User) => {
    if (auth.currentUser && auth.currentUser.email !== updatedUser.email) {
      try {
        const { updateEmail } = await import('firebase/auth');
        await updateEmail(auth.currentUser, updatedUser.email);
      } catch (err: any) {
        console.error('Failed to update email in Firebase Auth:', err);
        showToast(`No se pudo actualizar el email en Auth: ${err.message}`, 'error');
      }
    }
    const oldUser = users.find(u => u.id === updatedUser.id) || currentUser;
    const history = updateCredentialsHistory(oldUser || {}, updatedUser);
    updatedUser.credentialsHistory = history;

    setUsers(prev => prev.map(u => u.id === updatedUser.id ? updatedUser : u));
    try {
      await setDoc(doc(db, 'users', updatedUser.id), updatedUser);
    } catch (err: any) {
      console.error('Failed to save user profile to Firestore:', err);
    }
    setCurrentUser(updatedUser);
    setView({ screen: 'USER_DASHBOARD' });
    showToast(t('profile updated successfully'), 'success');
  };

  const handleMarkAllAsRead = () => {
    setNotifications(prev => prev.map(n => n.userId === currentUser?.id ? { ...n, isRead: true } : n));
  };
  
  const handleNotificationClick = (notification: AppNotification) => {
    setNotifications(prev => prev.map(n => n.id === notification.id ? { ...n, isRead: true } : n));
    
    if (notification.type === 'new_message') {
      setView({ screen: 'MESSAGING', conversationId: notification.relatedEntityId, backView: view });
      return;
    }

    if (notification.type === 'new_job' || notification.type === 'status_update') {
      const job = jobRequests.find(j => j.id === notification.relatedEntityId);
      if (!job) return;

      if (userType === 'worker') {
        setView({ screen: 'JOB_DETAILS', job });
      } else if (userType === 'user') {
        setView({ screen: 'MY_JOBS' });
      }
      return;
    }
    
    if (notification.type === 'new_support_chat' && userType === 'admin') {
      setView({ screen: 'MESSAGING', conversationId: notification.relatedEntityId, backView: view });
      return;
    }

    if (notification.type === 'new_registration' && userType === 'admin') {
      const user = users.find(u => u.id === notification.relatedEntityId);
      if (user) {
        setView({ screen: 'ADMIN_CLIENT_PROFILE', user });
        return;
      }
      const worker = workers.find(w => w.id === notification.relatedEntityId);
      if (worker) {
        if (worker.verificationStatus === 'pending' && worker.idPhotoUrl) {
          setView({ screen: 'ADMIN_WORKER_VERIFICATION', worker });
        } else {
          setView({ screen: 'ADMIN_WORKER_PROFILE', worker });
        }
        return;
      }
      return;
    }

    if ((notification.type === 'new_dispute' || notification.type === 'dispute_update') && userType === 'admin') {
      const dispute = disputes.find(d => d.id === notification.relatedEntityId);
      if (dispute) {
        setView({ screen: 'ADMIN_DISPUTE_DETAILS', dispute });
      } else {
        setView({ screen: 'ADMIN_DASHBOARD' });
      }
      return;
    }
    
    if (notification.type === 'dispute_update' && (userType === 'user' || userType === 'worker')) {
      setView({ screen: 'DISPUTE_DETAILS', disputeId: notification.relatedEntityId });
      return;
    }
  };
  
  const handleContact = (recipient: User | Worker) => {
    // simplified: find or create conversation and open messaging
    const conversationId = `conv_${[currentUser!.id, recipient.id].sort().join('_')}`;
    setView({ screen: 'MESSAGING', conversationId, backView: view });
  };
  
  const handleAdminViewConversation = (conversationId: string) => {
    if (userType === 'admin') {
      setView({ screen: 'ADMIN_MESSAGING', conversationId });
    }
  };

  const handleViewClientProfile = (user: User, fromJob: JobRequest) => {
    setView({ screen: 'CLIENT_PROFILE_VIEW_BY_WORKER', user, fromJob });
  };

  const handleViewParticipantProfile = (participant: User | Worker) => {
    if ('service' in participant) {
      // It's a Worker
      setView({ screen: 'WORKER_PROFILE', worker: participant as Worker });
    } else {
      // It's a User
      // If the current user is a worker, they might want to see the client profile.
      // However, the CLIENT_PROFILE_VIEW_BY_WORKER screen requires a 'fromJob'.
      // For now, if it's a user, we don't have a dedicated "User Profile" view for other users
      // unless it's the admin view.
      if (userType === 'admin') {
        setView({ screen: 'ADMIN_CLIENT_PROFILE', user: participant as User });
      } else if (userType === 'worker') {
        // Try to find a job associated with this user to satisfy the CLIENT_PROFILE_VIEW_BY_WORKER screen
        const associatedJob = jobRequests.find(j => j.user.id === participant.id && j.workerId === currentUser?.id);
        if (associatedJob) {
          setView({ screen: 'CLIENT_PROFILE_VIEW_BY_WORKER', user: participant as User, fromJob: associatedJob });
        } else {
          // If no job found, we can't easily show the profile with the current screen structure
          // but we can at least alert or do nothing.
          // For now, let's just not do anything if no job is found.
        }
      }
    }
  };

  const handleSendMessage = async (receiverId: string, content: { text?: string; imageUrl?: string; videoUrl?: string; }) => {
    if (!currentUser) return;
    const newMessage: Message = {
      id: `msg-${Date.now()}`,
      senderId: currentUser.id,
      receiverId,
      timestamp: new Date().toISOString(),
      isRead: false
    };

    if (content.text) {
      newMessage.text = content.text;
    } else if (content.imageUrl) {
      newMessage.imageUrl = content.imageUrl;
    } else if (content.videoUrl) {
      newMessage.videoUrl = content.videoUrl;
    }
    
    try {
      await setDoc(doc(db, 'messages', newMessage.id), newMessage);

      // Add notification for the receiver directly via sendNotification API
      const conversationId = `conv_${[currentUser.id, receiverId].sort().join('_')}`;
      sendNotification(receiverId, 'new_message', `Tenés un nuevo mensaje de ${currentUser.name}.`, conversationId);
    } catch (err) {
      console.error('Failed to send message:', err);
    }
  };

  const handleCreateAndSendInvoice = async (jobId: string, invoiceData: { items: InvoiceLineItem[], subtotal: number, platformFee: number, total: number }) => {
    const job = jobRequests.find(j => j.id === jobId);
    const worker = currentUser as Worker;
    if (!job || !worker) return;
    
    const priced = calculateInvoiceTotals(invoiceData.subtotal);
    const newInvoice: Invoice = {
        id: `inv-${Date.now()}`,
        jobId: job.id,
        workerId: auth.currentUser?.uid || worker.id,
        userId: job.user.id,
        ...invoiceData,
        platformFee: priced.platformFee,
        total: priced.total,
        currency: worker.avgJobCost.currency,
        status: 'pending',
        createdAt: new Date().toISOString(),
    };
    
    try {
      // Write invoice directly to Firestore
      const cleanInvoice = JSON.parse(JSON.stringify(newInvoice));
      await setDoc(doc(db, 'invoices', cleanInvoice.id), cleanInvoice);

      // Update the jobRequest in Firestore with the invoiceId
      await updateDoc(doc(db, 'jobRequests', jobId), {
        invoiceId: newInvoice.id,
        finalPrice: invoiceData.subtotal,
      });

      // Write notification directly via sendNotification API
      sendNotification(job.user.id, 'status_update', `${worker.name} envió una factura por ${newInvoice.total.toFixed(2)} ${newInvoice.currency}.`, job.id);

      // Navigate after successful writes
      const updatedJob = { ...job, invoiceId: newInvoice.id, finalPrice: invoiceData.subtotal };
      setView({ screen: 'JOB_DETAILS', job: updatedJob });
      showToast(t('invoice sent you can now start the job'), 'success');
    } catch (err: any) {
      console.error('Failed to create invoice:', err);
      showToast(`Error creating invoice: ${err?.message || err}`, 'error');
    }
  };
  
  const handlePayInvoice = async (invoiceId: string) => {
    const invoice = invoices.find(inv => inv.id === invoiceId);
    if (!invoice) return;

    const now = new Date().toISOString();
    const transactionId = `txn_${Date.now()}`;

    try {
      // Write paid status directly to Firestore
      await updateDoc(doc(db, 'invoices', invoiceId), {
        status: 'held',
        paidAt: now,
        transactionId,
      });

      // Keep job status as 'accepted' so the worker can click 'Start Job' to mark it as started
      // await updateDoc(doc(db, 'jobRequests', invoice.jobId), { status: 'in_progress' });

      // Create the transaction directly in Firestore
      const newTransaction: Transaction = {
        id: transactionId,
        invoiceId: invoice.id,
        jobId: invoice.jobId,
        clientId: invoice.userId,
        workerId: invoice.workerId,
        subtotal: invoice.subtotal,
        platformFee: invoice.platformFee,
        total: invoice.total,
        currency: invoice.currency,
        status: 'held',
        paidAt: now,
      };
      await setDoc(doc(db, 'transactions', transactionId), newTransaction);

      // Write notification directly via sendNotification API
      sendNotification(invoice.workerId, 'status_update', `El pago de la factura #${invoice.id.slice(-6)} fue asegurado. Esperando confirmación del cliente para liberar los fondos.`, invoice.jobId);

      showToast(t('payment successful funds held securely'), 'success');
    } catch (err: any) {
      console.error('Failed to process payment:', err);
      showToast(`Error processing payment: ${err?.message || err}`, 'error');
    }
  };

  const handleUpdateJobLocation = async (jobId: string, location: string, coordinates: Coordinates) => {
    setJobRequests(prev => prev.map(j => j.id === jobId ? { ...j, location, coordinates } : j));
    try {
      const jobRef = doc(db, 'jobRequests', jobId);
      await updateDoc(jobRef, { location, coordinates });
    } catch (error) {
      console.error("Failed to update job location", error);
    }
  };

  const handleRaiseDispute = (jobId: string, reason: string) => {
    const job = jobRequests.find(j => j.id === jobId);
    if (!job) return;
    
    const newDispute: Dispute = {
        id: `disp-${Date.now()}`,
        jobId,
        raisedById: currentUser!.id,
        raisedByType: userType as 'user' | 'worker',
        reason,
        status: 'open',
        messages: [],
        createdAt: new Date().toISOString(),
    };

    setDisputes(prev => [...prev, newDispute]);
    setJobRequests(prev => prev.map(j => j.id === jobId ? { ...j, disputeId: newDispute.id } : j));
    
    // Notify admin via sendNotification API
    sendNotification(currentAdminId, 'new_dispute', `${currentUser!.name} abrió una disputa para el trabajo #${jobId.slice(-6)}.`, newDispute.id);
    
    showAlert(t('provide dispute reason alert'));
    
    if (userType === 'user') setView({ screen: 'MY_JOBS' });
    else if (userType === 'worker') setView({ screen: 'WORKER_DASHBOARD' });
  };
  
  const handleAdminSendDisputeMessage = (disputeId: string, text: string) => {
    const dispute = disputes.find(d => d.id === disputeId);
    if (!dispute) return;

    const newMessage: DisputeMessage = {
        id: `disp-msg-${Date.now()}`,
        senderId: ADMIN_ID,
        text,
        timestamp: new Date().toISOString(),
    };

    setDisputes(prev => prev.map(d => 
        d.id === disputeId ? { ...d, messages: [...d.messages, newMessage], status: 'under_review' } : d
    ));

    const job = jobRequests.find(j => j.id === dispute.jobId);
    if (job) {
        // Notify both parties
        [job.user.id, job.workerId].forEach(userId => {
            sendNotification(userId, 'dispute_update', `Un administrador envió un mensaje sobre tu disputa del trabajo #${job.id.slice(-6)}.`, disputeId);
        });
    }
  };
  
  const handleAdminResolveDispute = (
    disputeId: string, 
    resolution: string, 
    fundAction: 'release_full' | 'refund_full' | 'refund_partial', 
    partialAmount?: number
  ) => {
      const dispute = disputes.find(d => d.id === disputeId);
      const job = jobRequests.find(j => j.id === dispute?.jobId);
      const invoice = invoices.find(i => i.id === job?.invoiceId);
      if (!dispute || !job || !invoice) {
          showAlert(t('error could not find all related records for this dispute'));
          return;
      }
      
      const now = new Date().toISOString();

      // Update Dispute
      setDisputes(prev => prev.map(d => d.id === disputeId ? { 
          ...d, 
          status: 'resolved', 
          resolution, 
          resolvedAt: now,
          fundResolution: { action: fundAction, refundAmount: partialAmount }
      } : d));
      
      let newInvoiceStatus: Invoice['status'] = invoice.status;
      let newTransactionStatus: Transaction['status'] = 'held';
      let refundAmount: number | undefined = undefined;

      // Update Invoice and Transaction based on action
      switch(fundAction) {
          case 'release_full':
              newInvoiceStatus = 'released';
              newTransactionStatus = 'released';
              break;
          case 'refund_full':
              newInvoiceStatus = 'refunded';
              newTransactionStatus = 'refunded';
              refundAmount = invoice.total;
              break;
          case 'refund_partial':
              newInvoiceStatus = 'partially_refunded';
              newTransactionStatus = 'partially_refunded';
              refundAmount = partialAmount;
              break;
      }
      
      setInvoices(prev => prev.map(i => i.id === invoice.id ? { ...i, status: newInvoiceStatus, releasedAt: now } : i));
      setTransactions(prev => prev.map(t => t.invoiceId === invoice.id ? { ...t, status: newTransactionStatus, releasedAt: now, refundAmount } : t));

      // Notify both parties
      [job.user.id, job.workerId].forEach(userId => {
        sendNotification(userId, 'dispute_update', `Tu disputa para el trabajo #${job.id.slice(-6)} fue resuelta.`, disputeId);
      });
      
      showToast(t('dispute has been resolved and funds have been processed'), 'success');
      setView({ screen: 'ADMIN_DASHBOARD' });
  };


  const handleMarkMessagesAsRead = async (otherParticipantId: string) => {
    // Update local state immediately for instant UI feedback
    setMessages(prev => prev.map(msg => {
      if (msg.senderId === otherParticipantId && !msg.isRead) {
        return { ...msg, isRead: true };
      }
      return msg;
    }));
    // Persist each message update directly to Firestore
    try {
      const msgsToMark = messages.filter(
        msg => msg.senderId === otherParticipantId && !msg.isRead
      );
      const batch = (await import('firebase/firestore')).writeBatch(db);
      const { doc: firestoreDoc } = await import('firebase/firestore');
      msgsToMark.forEach(msg => {
        batch.update(firestoreDoc(db, 'messages', msg.id), { isRead: true });
      });
      if (msgsToMark.length > 0) await batch.commit();
    } catch (err) {
      console.error('Failed to mark messages as read in Firestore:', err);
    }
  };

  const handleSaveTerms = (newContent: string) => {
    setTermsContent(newContent);
    setView({ screen: 'ADMIN_DASHBOARD' });
    showToast(t('terms and services updated successfully'), 'success');
  };

  const handleRequestHumanSupport = (chatHistory: Content[]) => {
    if (!currentUser) return;

    const conversationId = `conv_${[currentUser.id, currentAdminId].sort().join('_')}`;

    // Transform chat history and prepend it to the conversation
    const newMessages: Message[] = chatHistory.map((content, index) => {
        const senderId = content.role === 'user' ? currentUser.id : currentAdminId;
        const receiverId = content.role === 'user' ? currentAdminId : currentUser.id;
        return {
            id: `support-msg-${Date.now()}-${index}`,
            senderId: senderId,
            receiverId: receiverId,
            text: content.parts[0].text,
            timestamp: new Date(Date.now() + index).toISOString(), // ensure unique timestamps for sorting
            isRead: senderId === currentUser.id, // User's own messages are "read"
        };
    });

    setMessages(prev => [...prev, ...newMessages]);

    // Create notification for admin via sendNotification API
    sendNotification(currentAdminId, 'new_support_chat', `New live support request from ${currentUser.name}.`, conversationId);

    // Alert user and redirect to conversation
    showToast(t('you have been connected to a live support agent'), 'success');
    setView({ screen: 'MESSAGING', conversationId, backView: view });
  };

  const allWorkers = workers; // Pass all workers to UserDashboard

  const handleDeleteUser = async (userToDelete: User) => {
    if (userType !== 'admin') {
      showAlert(t('Permission Denied: Only admins can delete users.'));
      return;
    }

    console.log('handleDeleteUser initiated for:', userToDelete.id, userToDelete.email);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error(t('Not authenticated'));
      }

      const response = await fetch(apiUrl('/api/admin/delete-user'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        body: JSON.stringify({ uid: userToDelete.id, collectionName: 'users' }),
      });

      const data = await response.json();

      if (!response.ok) {
        const isNotFound = data.error && (data.error.includes('NOT_FOUND') || data.error.includes('not-found') || data.error.includes('5'));
        if (isNotFound) {
          console.warn('User not found in Auth/Firestore during delete, cleaning up UI/Firestore locally');
          try {
            await deleteDoc(doc(db, 'users', userToDelete.id));
          } catch (e) {
            console.error('Failed client-side delete doc fallback:', e);
          }
        } else {
          throw new Error(data.error || t('Failed to delete user'));
        }
      }

      // UI Feedback & Automatic Refresh
      setUsers(prev => (prev || []).filter(u => u.id !== userToDelete.id));
      // Also remove associated jobs from local state to keep UI in sync
      setJobRequests(prev => (prev || []).filter(j => j.user.id !== userToDelete.id));
      
      showToast(t('User Deleted Successfully'), 'success');
    } catch (error: any) {
      console.error('Delete User Error:', error);
      showToast(`${t('Error deleting user')}: ${error.message}`, 'error');
    }
  };

  const handleDeleteWorker = async (workerToDelete: Worker) => {
    if (userType !== 'admin') {
      showAlert(t('Permission Denied: Only admins can delete workers.'));
      return;
    }

    console.log('handleDeleteWorker initiated for:', workerToDelete.id, workerToDelete.email);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error(t('Not authenticated'));
      }

      const response = await fetch(apiUrl('/api/admin/delete-user'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        body: JSON.stringify({ uid: workerToDelete.id, collectionName: 'workers' }),
      });

      const data = await response.json();

      if (!response.ok) {
        const isNotFound = data.error && (data.error.includes('NOT_FOUND') || data.error.includes('not-found') || data.error.includes('5'));
        if (isNotFound) {
          console.warn('Worker not found in Auth/Firestore during delete, cleaning up UI/Firestore locally');
          try {
            await deleteDoc(doc(db, 'workers', workerToDelete.id));
          } catch (e) {
            console.error('Failed client-side delete doc fallback:', e);
          }
        } else {
          throw new Error(data.error || t('Failed to delete worker'));
        }
      }

      // UI Feedback & Automatic Refresh
      setWorkers(prev => (prev || []).filter(w => w.id !== workerToDelete.id));
      // Also remove associated jobs from local state
      setJobRequests(prev => (prev || []).filter(j => j.workerId !== workerToDelete.id));
      
      showToast(t('User Deleted Successfully'), 'success');
    } catch (error: any) {
      console.error('Delete Worker Error:', error);
      showToast(`${t('Error deleting worker')}: ${error.message}`, 'error');
    }
  };

  const handleClearAllData = async () => {
    // Keep the current admin user if they are in the users or workers list
    const adminInUsers = users.find(u => u.id === currentUser?.id);
    const adminInWorkers = workers.find(w => w.id === currentUser?.id);
    
    setUsers(adminInUsers ? [adminInUsers] : []);
    setWorkers(adminInWorkers ? [adminInWorkers] : []);
    setJobRequests([]);
    setNotifications([]);
    setMessages([]);
    setInvoices([]);
    setTransactions([]);
    setDisputes([]);
  };

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60).toString().padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const renderCallOverlay = () => {
    if (!activeCall) return null;
    const isCaller = activeCall.callerId === currentUser?.id;
    const peerName = isCaller ? activeCall.receiverName : activeCall.callerName;
    const peerAvatar = isCaller ? activeCall.receiverAvatarUrl : activeCall.callerAvatarUrl;
    
    let statusText = '';
    if (activeCall.status === 'ringing') {
      statusText = isCaller ? 'Llamando...' : 'Llamada entrante...';
    } else if (activeCall.status === 'connected') {
      statusText = formatDuration(callDuration);
    } else if (activeCall.status === 'rejected') {
      statusText = 'Llamada rechazada';
    } else if (activeCall.status === 'cancelled') {
      statusText = 'Llamada cancelada';
    } else if (activeCall.status === 'ended') {
      statusText = 'Llamada terminada';
    }

    return (
      <div className="fixed inset-0 z-[9999] flex flex-col items-center justify-between p-8 bg-slate-950/95 backdrop-blur-xl text-white select-none">
        <style>{`
          @keyframes ring-pulse {
            0% { transform: scale(0.95); opacity: 0.8; }
            50% { transform: scale(1.18); opacity: 0.4; }
            100% { transform: scale(1.4); opacity: 0; }
          }
          .animate-ring-1 { animation: ring-pulse 2s infinite ease-out; }
          .animate-ring-2 { animation: ring-pulse 2s infinite ease-out 0.6s; }
          .animate-ring-3 { animation: ring-pulse 2s infinite ease-out 1.2s; }
        `}</style>

        {/* Top bar */}
        <div className="flex flex-col items-center mt-12 space-y-2">
          <div className="flex items-center space-x-2 bg-white/10 px-4 py-1.5 rounded-full backdrop-blur-md">
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4 text-purple-400 animate-pulse">
              <path strokeLinecap="round" strokeLinejoin="round" d="M19.114 5.636a9 9 0 010 12.728M16.463 8.288a5.25 5.25 0 010 7.424M6.75 8.25l4.72-4.72a.75.75 0 011.28.53v15.88a.75.75 0 01-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.01 9.01 0 012.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75z" />
            </svg>
            <span className="text-xs font-semibold tracking-wider uppercase text-purple-200">Llamada de voz TUFIX</span>
          </div>
        </div>

        {/* Middle / Avatar area */}
        <div className="relative flex flex-col items-center justify-center my-auto">
          {/* Pulsating rings */}
          {activeCall.status === 'ringing' && (
            <>
              <div className="absolute w-44 h-44 rounded-full border border-purple-500/30 animate-ring-1" />
              <div className="absolute w-44 h-44 rounded-full border border-purple-400/20 animate-ring-2" />
              <div className="absolute w-44 h-44 rounded-full border border-purple-300/10 animate-ring-3" />
            </>
          )}

          <div className="relative w-40 h-40 rounded-full p-1 bg-gradient-to-tr from-purple-600 to-pink-500 shadow-2xl z-10">
            <img 
              src={peerAvatar} 
              alt={peerName} 
              className="w-full h-full object-cover rounded-full border-4 border-slate-950"
            />
            {activeCall.status === 'connected' && (
              <span className="absolute bottom-2 right-2 w-6 h-6 bg-emerald-500 rounded-full border-4 border-slate-950 flex items-center justify-center">
                <span className="w-2 h-2 bg-white rounded-full animate-ping" />
              </span>
            )}
          </div>

          <h3 className="mt-8 text-3xl font-extrabold tracking-tight text-white">{peerName}</h3>
          <p className={`mt-2 text-base font-semibold tracking-wide ${activeCall.status === 'connected' ? 'text-emerald-400 font-mono' : 'text-slate-400 animate-pulse'}`}>
            {statusText}
          </p>
        </div>

        {/* Action Button Bar */}
        <div className="flex flex-col items-center w-full max-w-sm mb-12 space-y-8">
          {/* Audio feature placeholders */}
          {activeCall.status === 'connected' && (
            <div className="flex items-center justify-center space-x-12 w-full">
              <button 
                onClick={handleToggleMute}
                className="flex flex-col items-center space-y-2 hover:scale-105 active:scale-95 transition-all duration-200"
              >
                <div className={`p-4 rounded-full shadow-md transition-all duration-200 ${isMuted ? 'bg-rose-600 text-white animate-pulse' : 'bg-white/10 text-slate-300 hover:bg-white/20'}`}>
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-6 h-6">
                    {isMuted ? (
                      <path strokeLinecap="round" strokeLinejoin="round" d="M17.25 9.75L19.5 12m0 0l2.25 2.25M19.5 12l2.25-2.25M19.5 12l-2.25 2.25m-10.5-6L4.5 9h-1.5v6h1.5l4.5 3.75V5.25z" />
                    ) : (
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z" />
                    )}
                  </svg>
                </div>
                <span className="text-xs font-semibold text-slate-300">{isMuted ? 'Silenciado' : 'Silenciar'}</span>
              </button>
              
              <button 
                onClick={handleToggleSpeaker}
                className="flex flex-col items-center space-y-2 hover:scale-105 active:scale-95 transition-all duration-200"
              >
                <div className={`p-4 rounded-full shadow-md transition-all duration-200 ${isSpeaker ? 'bg-purple-600 text-white' : 'bg-white/10 text-slate-300 hover:bg-white/20'}`}>
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-6 h-6">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.114 5.636a9 9 0 010 12.728M16.463 8.288a5.25 5.25 0 010 7.424M6.75 8.25l4.72-4.72a.75.75 0 011.28.53v15.88a.75.75 0 01-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.01 9.01 0 012.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75z" />
                  </svg>
                </div>
                <span className="text-xs font-semibold text-slate-300">{isSpeaker ? 'Altavoz: ON' : 'Altavoz'}</span>
              </button>
            </div>
          )}

          <div className="flex items-center justify-center space-x-8 w-full">
            {/* Answer / Decline buttons for Receiver */}
            {!isCaller && activeCall.status === 'ringing' ? (
              <>
                <button 
                  onClick={handleDeclineCall}
                  className="p-5 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white rounded-full transition-all shadow-lg flex items-center justify-center"
                  title="Rechazar"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-8 h-8 rotate-[135deg]">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 6.58c0-1.02.82-1.84 1.84-1.84h3c.89 0 1.63.63 1.78 1.5l.65 3.7a1.84 1.84 0 01-.89 1.93l-1.92 1.1a15.82 15.82 0 006.8 6.8l1.1-1.92a1.84 1.84 0 011.93-.89l3.7.65c.87.15 1.5.89 1.5 1.78v3c0 1.02-.82 1.84-1.84 1.84H20a17.84 17.84 0 01-17.84-17.84v-.24z" />
                  </svg>
                </button>

                <button 
                  onClick={handleAnswerCall}
                  className="p-5 bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white rounded-full transition-all shadow-lg flex items-center justify-center animate-bounce"
                  title="Contestar"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-8 h-8">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 6.58c0-1.02.82-1.84 1.84-1.84h3c.89 0 1.63.63 1.78 1.5l.65 3.7a1.84 1.84 0 01-.89 1.93l-1.92 1.1a15.82 15.82 0 006.8 6.8l1.1-1.92a1.84 1.84 0 011.93-.89l3.7.65c.87.15 1.5.89 1.5 1.78v3c0 1.02-.82 1.84-1.84 1.84H20a17.84 17.84 0 01-17.84-17.84v-.24z" />
                  </svg>
                </button>
              </>
            ) : (
              /* Hang Up button */
              (activeCall.status === 'ringing' || activeCall.status === 'connected') && (
                <button 
                  onClick={isCaller && activeCall.status === 'ringing' ? handleCancelCall : handleEndCall}
                  className="p-5 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white rounded-full transition-all shadow-lg flex items-center justify-center"
                  title="Colgar"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-8 h-8 rotate-[135deg]">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 6.58c0-1.02.82-1.84 1.84-1.84h3c.89 0 1.63.63 1.78 1.5l.65 3.7a1.84 1.84 0 01-.89 1.93l-1.92 1.1a15.82 15.82 0 006.8 6.8l1.1-1.92a1.84 1.84 0 011.93-.89l3.7.65c.87.15 1.5.89 1.5 1.78v3c0 1.02-.82 1.84-1.84 1.84H20a17.84 17.84 0 01-17.84-17.84v-.24z" />
                  </svg>
                </button>
              )
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderContent = () => {
    switch (view.screen) {
      case 'AUTH':
        return <AuthScreen onLogin={handleLogin} onSignUp={handleSignUp} onForgotPassword={handleForgotPassword} t={t} termsContent={termsContent} />;
      case 'ROLE_SELECTOR':
        return (
          <div className="min-h-screen bg-gradient-to-br from-purple-50 via-white to-blue-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl shadow-2xl p-8 max-w-sm w-full text-center">
              <div className="w-16 h-16 bg-purple-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-purple-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
              </div>
              <h2 className="text-2xl font-extrabold text-gray-900 mb-1">Bienvenido</h2>
              <p className="text-sm text-gray-500 mb-8">
                <span className="font-semibold text-gray-700">{view.user.name || view.user.email}</span>
                <br />¿Con qué rol deseas ingresar?
              </p>
              <div className="space-y-3">
                <button
                  onClick={() => selectDualRole('admin')}
                  className="w-full flex items-center gap-4 bg-purple-600 hover:bg-purple-700 text-white font-bold py-4 px-6 rounded-2xl transition-all shadow-md hover:shadow-lg active:scale-95"
                >
                  <div className="w-10 h-10 bg-purple-500 rounded-xl flex items-center justify-center flex-shrink-0">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                    </svg>
                  </div>
                  <div className="text-left">
                    <p className="font-extrabold text-base">Panel de Administrador</p>
                    <p className="text-purple-200 text-xs font-medium">Gestión completa de la plataforma</p>
                  </div>
                </button>
                <button
                  onClick={() => selectDualRole('user')}
                  className="w-full flex items-center gap-4 bg-white hover:bg-gray-50 text-gray-800 font-bold py-4 px-6 rounded-2xl transition-all shadow-sm border-2 border-gray-200 hover:border-purple-300 active:scale-95"
                >
                  <div className="w-10 h-10 bg-gray-100 rounded-xl flex items-center justify-center flex-shrink-0">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                    </svg>
                  </div>
                  <div className="text-left">
                    <p className="font-extrabold text-base">Cuenta de Usuario</p>
                    <p className="text-gray-400 text-xs font-medium">Acceder como cliente regular</p>
                  </div>
                </button>
                <button
                  onClick={() => selectDualRole('worker')}
                  className="w-full flex items-center gap-4 bg-white hover:bg-gray-50 text-gray-800 font-bold py-4 px-6 rounded-2xl transition-all shadow-sm border-2 border-gray-200 hover:border-purple-300 active:scale-95"
                >
                  <div className="w-10 h-10 bg-gray-100 rounded-xl flex items-center justify-center flex-shrink-0">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
                    </svg>
                  </div>
                  <div className="text-left">
                    <p className="font-extrabold text-base">Cuenta de Trabajador</p>
                    <p className="text-gray-400 text-xs font-medium">Acceder como proveedor</p>
                  </div>
                </button>
              </div>
              <button
                onClick={handleLogout}
                className="mt-6 text-sm text-gray-400 hover:text-gray-600 transition font-medium"
              >
                ← Cerrar sesión
              </button>
            </div>
          </div>
        );
      case 'PASSWORD_RECOVERY':
        return <PasswordRecoveryScreen
            error={recoveryError}
            onSendCode={handleSendRecoveryCode}
            onVerifyCode={handleVerifyRecoveryCode}
            onResetPassword={handleResetPassword}
            onBackToLogin={() => setView({ screen: 'AUTH' })}
            t={t}
        />;
      case 'WORKER_VERIFICATION':
        const worker = workers.find(w => w.id === view.workerId);
        return <WorkerVerificationScreen 
            workerId={view.workerId}
            phoneNumber={worker ? `${worker.phoneNumber.code} ${worker.phoneNumber.number}` : ''}
            onSubmit={handleVerificationSubmit}
            onBack={() => setView({ screen: 'AUTH' })}
            t={t}
        />;
      case 'VERIFICATION_PENDING':
        return <VerificationPendingScreen 
            onBackToHome={() => setView({ screen: 'AUTH' })}
            t={t}
        />;
      case 'USER_DASHBOARD':
        return <UserDashboard 
          workers={(allWorkers || []).filter(w => w.verificationStatus === 'approved')}
          jobRequests={jobRequests}
          currentUserCountry={currentUser?.country}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          onSelectWorker={(worker) => setView({ screen: 'WORKER_PROFILE', worker })}
          t={t}
        />;
      case 'WORKER_PROFILE':
        const liveWorker = workers.find(w => w.id === view.worker.id) || view.worker;
        return <WorkerProfile 
          worker={liveWorker} 
          onBack={() => setView({ screen: 'USER_DASHBOARD' })}
          onContact={handleContact}
          onBookNow={handleBookNow} 
          t={t}
        />;
      case 'BOOKING':
        return <BookingScreen 
          worker={view.worker} 
          user={currentUser as User}
          allJobRequests={jobRequests}
          onBack={() => setView({ screen: 'WORKER_PROFILE', worker: view.worker })} 
          onSubmit={handleBookingSubmit}
          t={t}
        />;
       case 'LEAVE_REVIEW':
         const workerForReview = workers.find(w => w.id === view.job.workerId);
         if (!workerForReview) return <div>Worker not found</div>;
         return <LeaveReviewScreen
            job={view.job}
            worker={workerForReview}
            onBack={() => setView({ screen: 'MY_JOBS' })}
            onSubmit={handleUserReviewSubmit}
            t={t}
         />
      case 'LEAVE_REVIEW_FOR_USER':
         return <LeaveReviewForUserScreen
            job={view.job}
            user={view.job.user}
            onBack={() => setView({ screen: 'WORKER_DASHBOARD' })}
            onSubmit={handleWorkerReviewSubmit}
            t={t}
         />
      case 'WORKER_DASHBOARD':
        return <WorkerDashboard 
          worker={currentUser as Worker} 
          jobRequests={(jobRequests || []).filter(j => j.workerId === currentUser?.id || j.workerId === auth.currentUser?.uid)}
          invoices={invoices}
          onSelectJob={(job) => setView({ screen: 'JOB_DETAILS', job })}
          onEditProfile={() => setView({ screen: 'WORKER_PROFILE_EDIT' })}
          onContactClient={handleContact}
          onRaiseDispute={(job) => setView({ screen: 'RAISE_DISPUTE', job })}
          onViewDispute={(disputeId) => setView({ screen: 'DISPUTE_DETAILS', disputeId })}
          t={t}
        />;
      case 'JOB_DETAILS':
        const clientUser = users.find(u => u.id === view.job.user.id);
        const jobInvoice = invoices.find(i => i.jobId === view.job.id);
        return <JobRequestDetails
            job={view.job}
            invoice={jobInvoice}
            client={clientUser || view.job.user} // Use updated user data if available
            worker={currentUser as Worker}
            onBack={() => setView({ screen: 'WORKER_DASHBOARD' })}
            onContactClient={handleContact}
            onUpdateStatus={handleUpdateJobStatus}
            onCancelJob={handleCancelJob}
            onLeaveReview={handleLeaveWorkerReview}
            onCreateInvoice={(job) => setView({ screen: 'CREATE_INVOICE', job })}
            onViewClientProfile={handleViewClientProfile}
            t={t}
        />
      case 'WORKER_PROFILE_EDIT':
        return <WorkerProfileEdit
            worker={currentUser as Worker}
            onSave={handleSaveWorkerProfile}
            onBack={() => setView({ screen: 'WORKER_DASHBOARD' })}
            t={t}
            language={language}
        />
      case 'USER_PROFILE_EDIT':
        return <UserProfileEdit
            user={currentUser as User}
            onSave={handleSaveUserProfile}
            onBack={() => setView({ screen: 'USER_DASHBOARD' })}
            t={t}
        />
      case 'MESSAGING': {
        const conversationParticipants = view.conversationId.replace('conv_', '').split('_');
        const otherParticipantId = conversationParticipants.find(id => id !== currentUser!.id && id !== 'admin-1' && id !== currentAdminId) || conversationParticipants.find(id => id !== currentUser!.id);
        const allUsersAndWorkers = [...users, ...workers, {id: currentAdminId, name: 'Support', avatarUrl: 'https://picsum.photos/seed/admin/200', userType: 'admin'}, {id: 'admin-1', name: 'Support', avatarUrl: 'https://picsum.photos/seed/admin/200', userType: 'admin'}];
        const otherParticipant = allUsersAndWorkers.find(p => p.id === otherParticipantId);
        if(!otherParticipant) return <div>Participant not found.</div>;
        
        // Filter messages for this conversation, including legacy admin ID
        const conversationMessages = (messages || []).filter(m => {
            if ((m.id || '').startsWith('call-') || (m as any).status) return false;
            const isMe = m.senderId === currentUser!.id || (userType === 'admin' && (m.senderId === currentAdminId || m.senderId === 'admin-1'));
            const isOther = m.receiverId === otherParticipant.id || (otherParticipant.id === currentAdminId && (m.receiverId === currentAdminId || m.receiverId === 'admin-1')) || (otherParticipant.id === 'admin-1' && (m.receiverId === currentAdminId || m.receiverId === 'admin-1'));
            
            const isMeReceiver = m.receiverId === currentUser!.id || (userType === 'admin' && (m.receiverId === currentAdminId || m.receiverId === 'admin-1'));
            const isOtherSender = m.senderId === otherParticipant.id || (otherParticipant.id === currentAdminId && (m.senderId === currentAdminId || m.senderId === 'admin-1')) || (otherParticipant.id === 'admin-1' && (m.senderId === currentAdminId || m.senderId === 'admin-1'));
            
            return (isMe && isOther) || (isMeReceiver && isOtherSender);
        });

        return <MessagingScreen
            currentUser={currentUser as User | Worker}
            otherParticipant={otherParticipant as User | Worker}
            messages={conversationMessages}
            invoices={invoices}
            jobRequests={jobRequests}
            onSendMessage={handleSendMessage}
            onPayInvoice={handlePayInvoice}
            onUpdateJobLocation={handleUpdateJobLocation}
            onMarkAsRead={handleMarkMessagesAsRead}
            onViewProfile={handleViewParticipantProfile}
            onStartCall={() => handleStartCall(otherParticipant as User | Worker)}
            onBack={() => {
              if (view.backView) {
                setView(view.backView);
              } else if (userType === 'admin') {
                setView({ screen: 'ADMIN_DASHBOARD' });
              } else {
                setView({ screen: 'CONVERSATIONS' });
              }
            }}
            t={t}
        />
      }
      case 'CONVERSATIONS':
          const userConversations = Array.from(new Set((messages || []).filter(m => !(m.id || '').startsWith('call-') && (m.senderId === currentUser!.id || m.receiverId === currentUser!.id)).map(m => `conv_${[m.senderId, m.receiverId].sort().join('_')}`)));
          const allUsersAndWorkersForConvo = [...users, ...workers, {id: currentAdminId, name: 'TUFIX Support', avatarUrl: 'https://picsum.photos/seed/admin/200', userType: 'admin'}, {id: 'admin-1', name: 'TUFIX Support', avatarUrl: 'https://picsum.photos/seed/admin/200', userType: 'admin'}];
          const conversations: Conversation[] = userConversations.map(convId => {
             const participantIds = convId.replace('conv_', '').split('_');
             const participantA = allUsersAndWorkersForConvo.find(p => p.id === participantIds[0])! as User | Worker;
             const participantB = allUsersAndWorkersForConvo.find(p => p.id === participantIds[1])! as User | Worker;
             const lastMessage = (messages || []).filter(m => !(m.id || '').startsWith('call-') && ((m.senderId === participantA?.id && m.receiverId === participantB?.id) || (m.senderId === participantB?.id && m.receiverId === participantA?.id))).sort((a,b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];
             return { id: convId, participantA, participantB, lastMessage };
          }).filter(c => c.participantA && c.participantB && c.lastMessage);

        return <ConversationsScreen
            currentUser={currentUser!}
            conversations={conversations}
            onSelectConversation={(conv) => setView({ screen: 'MESSAGING', conversationId: conv.id })}
            onBack={() => userType === 'user' ? setView({screen: 'USER_DASHBOARD'}) : setView({screen: 'WORKER_DASHBOARD'})}
            t={t}
        />
      case 'ADMIN_DASHBOARD':
        const usersWithUpdatedData = users.map(u => {
            const jobData = (jobRequests || []).filter(j => j.user?.id === u.id);
            const reviewsFromWorkers = jobData.map(j => j.workerReview).filter((r): r is Review => !!r);
            return { ...u, reviews: reviewsFromWorkers };
        });
        const pendingWorkers = (workers || []).filter(w => w.verificationStatus === 'pending');
        return <AdminDashboard 
            users={usersWithUpdatedData} 
            workers={workers} 
            allJobs={jobRequests}
            transactions={transactions}
            disputes={disputes}
            notifications={notifications}
            messages={messages}
            invoices={invoices}
            pendingVerifications={pendingWorkers}
            onSelectUser={(user) => setView({ screen: 'ADMIN_CLIENT_PROFILE', user })}
            onDeleteUser={handleDeleteUser}
            onSelectWorker={(worker) => setView({ screen: 'ADMIN_WORKER_PROFILE', worker })}
            onDeleteWorker={handleDeleteWorker}
            onSelectDispute={(dispute) => setView({ screen: 'ADMIN_DISPUTE_DETAILS', dispute })}
            onSelectSupportConversation={(conversationId) => setView({ screen: 'MESSAGING', conversationId })}
            onMarkMessagesRead={(participantId) => handleMarkMessagesAsRead(participantId)}
            onSelectVerification={(worker) => setView({ screen: 'ADMIN_WORKER_VERIFICATION', worker })}
            onEditTerms={() => setView({ screen: 'ADMIN_EDIT_TERMS' })}
            onClearAllData={handleClearAllData}
            t={t}
            adminId={currentAdminId}
        />
      case 'ADMIN_CLIENT_PROFILE':
        const liveClient = users.find(u => u.id === view.user.id) || view.user;
        return <ClientProfileAdminView
            user={liveClient}
            jobs={(jobRequests || []).filter(j => j.user.id === view.user.id)}
            workers={workers}
            messages={messages}
            invoices={invoices}
            onViewConversation={handleAdminViewConversation}
            onBack={() => setView({ screen: 'ADMIN_DASHBOARD' })}
            t={t}
        />
      case 'ADMIN_WORKER_PROFILE':
        const liveAdminWorker = workers.find(w => w.id === view.worker.id) || view.worker;
        return <WorkerProfileAdminView
            worker={liveAdminWorker}
            jobs={(jobRequests || []).filter(j => j.workerId === view.worker.id)}
            users={users}
            messages={messages}
            invoices={invoices}
            onViewConversation={handleAdminViewConversation}
            onBack={() => setView({ screen: 'ADMIN_DASHBOARD' })}
            t={t}
        />
      case 'ADMIN_WORKER_VERIFICATION':
          return <AdminWorkerVerificationScreen
              worker={view.worker}
              onApprove={handleApproveWorker}
              onDecline={handleDeclineWorker}
              onBack={() => setView({ screen: 'ADMIN_DASHBOARD' })}
              t={t}
          />
      case 'ADMIN_MESSAGING': {
        const participantIds = view.conversationId.replace('conv_', '').split('_');
        const allUsersAndWorkersList = [...users, ...workers];
        const participant1 = allUsersAndWorkersList.find(p => p.id === participantIds[0]);
        const participant2 = allUsersAndWorkersList.find(p => p.id === participantIds[1]);
        if (!participant1 || !participant2) return <div>Conversation not found.</div>;

        return <MessagingScreen
            currentUser={participant1}
            otherParticipant={participant2}
            messages={(messages || []).filter(m => (m.senderId === participant1.id && m.receiverId === participant2.id) || (m.senderId === participant2.id && m.receiverId === participant1.id))}
            invoices={invoices}
            jobRequests={jobRequests}
            onSendMessage={() => {}}
            onPayInvoice={() => {}}
            onMarkAsRead={() => {}}
            onViewProfile={handleViewParticipantProfile}
            onBack={() => setView({ screen: 'ADMIN_DASHBOARD' })}
            isReadOnly={true}
            t={t}
        />
      }
      case 'EARNINGS':
        return <EarningsScreen
          worker={currentUser as Worker}
          jobRequests={(jobRequests || []).filter(j => j.workerId === currentUser?.id || j.workerId === auth.currentUser?.uid)}
          invoices={invoices}
          onBack={() => setView({ screen: 'WORKER_DASHBOARD' })}
          t={t}
          language={language}
        />
      case 'MY_JOBS': {
        const phoneCode = (currentUser as any)?.phoneNumber?.code || '';
        const storedCountry = currentUser?.country;
        // Prefer the saved country. Phone prefix is only a fallback for older
        // accounts. Anyone else defaults to Bolivia, the launch market.
        const userCountry: 'bolivia' | 'argentina' =
          storedCountry === 'argentina' || (storedCountry !== 'bolivia' && phoneCode === '+54')
            ? 'argentina'
            : 'bolivia';
        return <MyJobsScreen
          jobRequests={(jobRequests || []).filter(j => j.user?.id === currentUser?.id || j.user?.id === auth.currentUser?.uid)}
          invoices={invoices}
          workers={workers}
          userCountry={userCountry}
          onLeaveReview={handleLeaveUserReview}
          onCancelJob={handleCancelJob}
          onBack={() => setView({ screen: 'USER_DASHBOARD' })}
          onPayInvoice={handlePayInvoice}
          onUpdateJobLocation={handleUpdateJobLocation}
          onConfirmAndReleasePayment={handleConfirmAndReleasePayment}
          onRaiseDispute={(job) => setView({ screen: 'RAISE_DISPUTE', job })}
          onViewDispute={(disputeId) => setView({ screen: 'DISPUTE_DETAILS', disputeId })}
          t={t}
        />
      }
      case 'CREATE_INVOICE':
        return <CreateJobInvoice
          job={view.job}
          worker={currentUser as Worker}
          onBack={() => setView({ screen: 'JOB_DETAILS', job: view.job })}
          onSubmit={handleCreateAndSendInvoice}
          t={t}
        />
      case 'RAISE_DISPUTE':
        return <RaiseDisputeScreen
            job={view.job}
            onBack={() => userType === 'user' ? setView({ screen: 'MY_JOBS' }) : setView({ screen: 'WORKER_DASHBOARD' })}
            onSubmit={handleRaiseDispute}
            t={t}
        />
      case 'DISPUTE_DETAILS': {
        const dispute = disputes.find(d => d.id === view.disputeId);
        if (!dispute) return <div>Dispute not found.</div>;
        const job = jobRequests.find(j => j.id === dispute.jobId);
        if (!job) return <div>Associated job not found.</div>;
        return <DisputeDetailsScreen
            dispute={dispute}
            job={job}
            currentUser={currentUser!}
            onBack={() => userType === 'user' ? setView({ screen: 'MY_JOBS' }) : setView({ screen: 'WORKER_DASHBOARD' })}
            t={t}
        />
      }
      case 'ADMIN_DISPUTE_DETAILS': {
        const job = jobRequests.find(j => j.id === view.dispute.jobId);
        const client = users.find(u => u.id === job?.user.id);
        const worker = workers.find(w => w.id === job?.workerId);
        const invoice = invoices.find(i => i.id === job?.invoiceId);
        if (!job || !client || !worker || !invoice) return <div>Dispute data incomplete.</div>;

        return <AdminDisputeResolutionScreen 
            dispute={view.dispute}
            job={job}
            client={client}
            worker={worker}
            invoice={invoice}
            onBack={() => setView({ screen: 'ADMIN_DASHBOARD' })}
            onSendMessage={handleAdminSendDisputeMessage}
            onResolve={handleAdminResolveDispute}
            t={t}
        />
      }
      case 'ADMIN_EDIT_TERMS':
        return <AdminTermsEditScreen
            initialContent={termsContent}
            onSave={handleSaveTerms}
            onBack={() => setView({ screen: 'ADMIN_DASHBOARD' })}
            t={t}
        />
       case 'CLIENT_PROFILE_VIEW_BY_WORKER':
        return <ClientProfileForWorkerView
            client={view.user}
            onBack={() => setView({ screen: 'JOB_DETAILS', job: view.fromJob })}
            t={t}
        />
      case 'NOTIFICATIONS':
        return (
          <NotificationsScreen 
            notifications={(notifications || []).filter(n => n.userId === currentUser?.id)}
            onNotificationClick={handleNotificationClick}
            onMarkAllAsRead={handleMarkAllAsRead}
            t={t}
          />
        );
      case 'CONFIRMATION':
        return (
          <ConfirmationPage 
            onBack={() => {
              window.history.replaceState({}, '', '/');
              if (userType === 'user') setView({ screen: 'USER_DASHBOARD' });
              else if (userType === 'worker') setView({ screen: 'WORKER_DASHBOARD' });
              else setView({ screen: 'AUTH' });
            }}
          />
        );
      default:
        return <div>{t('not_found')}</div>;
    }
  };

  return (
    <div className="min-h-screen font-sans bg-white text-black">
      {showVideo && <VideoSplash onComplete={handleVideoComplete} />}
      <OnboardingTour 
        currentUser={currentUser} 
        userType={userType} 
        onComplete={updateUserOnboardingStatus} 
      />
      <MenuOnboardingTour 
        currentUser={currentUser} 
        userType={userType} 
        onComplete={updateMenuOnboardingStatus} 
      />
      <Header
        user={currentUser}
        userType={userType}
        onLogout={handleLogout}
        onSwitchRole={currentUser && userType && isDualRoleAccount(currentUser.email) ? handleSwitchRole : undefined}
        notifications={(notifications || []).filter(n => n.userId === currentUser?.id)}
        onNotificationClick={handleNotificationClick}
        onMarkAllAsRead={handleMarkAllAsRead}
        onNavigate={(screen) => {
            if (screen === 'dashboard') {
                if(userType === 'user') setView({ screen: 'USER_DASHBOARD' });
                else if(userType === 'worker') setView({ screen: 'WORKER_DASHBOARD' });
                else if(userType === 'admin') setView({ screen: 'ADMIN_DASHBOARD' });
            }
        }}
        language={language}
        setLanguage={setLanguage}
        t={t}
      />
      <main className={view.screen === 'AUTH' ? "flex flex-col justify-center min-h-[calc(100dvh-64px)] p-4 sm:p-6 lg:p-8" : "p-4 sm:p-6 lg:p-8 pt-24 pb-24 sm:pb-8"}>
        {renderContent()}
      </main>
      <BottomNavigation 
        userType={userType}
        activeScreen={view.screen}
        unreadNotificationsCount={unreadNotificationsCount}
        unreadMessagesCount={unreadMessagesCount}
        t={t}
        onNavigate={(screen) => {
            if (screen === 'messages') setView({ screen: 'CONVERSATIONS' });
            else if (screen === 'profile') {
                if (userType === 'worker') setView({ screen: 'WORKER_PROFILE_EDIT' });
                else if (userType === 'user') setView({ screen: 'USER_PROFILE_EDIT' });
            }
            else if (screen === 'earnings') setView({ screen: 'EARNINGS' });
            else if (screen === 'my-jobs') setView({ screen: 'MY_JOBS' });
            else if (screen === 'job-requests') {
                if(userType === 'user') setView({ screen: 'USER_DASHBOARD' });
                else if(userType === 'worker') setView({ screen: 'WORKER_DASHBOARD' });
            }
            else if (screen === 'notifications') setView({ screen: 'NOTIFICATIONS' });
        }}
      />
      {userType !== 'admin' && (
        <AiSupportBubble 
          t={t} 
          onRequestHumanSupport={handleRequestHumanSupport} 
          currentUser={currentUser} 
          userType={userType} 
          jobRequests={jobRequests} 
          transactions={transactions} 
          workers={workers} 
          users={users}
          simple={true}
        />
      )}
      {renderCallOverlay()}
    </div>
  );
};

const App: React.FC = () => (
  <ToastProvider>
    <DialogProvider>
      <AppInner />
    </DialogProvider>
  </ToastProvider>
);

export default App;