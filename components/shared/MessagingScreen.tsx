// FIX: Replaced placeholder content with a functional MessagingScreen component.
import React, { useState, useRef, useEffect } from 'react';
import { User, Worker, Message, Invoice, JobRequest, Coordinates } from '../../types';
import { formatDistanceToNow } from '../../utils/time';
import { inferMarketplaceCountry } from '../../constants';
import PaymentModal from './PaymentModal';
import BoliviaPaymentModal from './BoliviaPaymentModal';
import ReceiptModal from './ReceiptModal';
import InvoiceCard from './InvoiceCard';
import { storage } from '../../firebase';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';

interface MessagingScreenProps {
  currentUser: User | Worker;
  otherParticipant: User | Worker;
  messages: Message[];
  invoices: Invoice[];
  jobRequests?: JobRequest[];
  onSendMessage: (receiverId: string, content: { text?: string; imageUrl?: string; videoUrl?: string; }) => void;
  onPayInvoice: (invoiceId: string) => void;
  onUpdateJobLocation?: (jobId: string, location: string, coordinates: Coordinates) => Promise<void>;
  onMarkAsRead: (otherParticipantId: string) => void;
  onViewProfile?: (participant: User | Worker) => void;
  onStartCall?: () => void;
  onBack: () => void;
  isReadOnly?: boolean;
  t: (key: string, replacements?: Record<string, string | number>) => string;
}

const compressImageToBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        const MAX_DIM = 600;
        if (width > height) {
          if (width > MAX_DIM) {
            height = Math.round((height * MAX_DIM) / width);
            width = MAX_DIM;
          }
        } else {
          if (height > MAX_DIM) {
            width = Math.round((width * MAX_DIM) / height);
            height = MAX_DIM;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(e.target?.result as string);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.6);
        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error('Failed to load image for compression'));
      img.src = e.target?.result as string;
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
};

const readVideoAsBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      resolve(e.target?.result as string);
    };
    reader.onerror = () => reject(new Error('Failed to read video file'));
    reader.readAsDataURL(file);
  });
};

const uploadToTmpFiles = (file: File, onProgress: (progress: number) => void): Promise<string> => {
  const formData = new FormData();
  formData.append('file', file);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', 'https://tmpfiles.org/api/v1/upload', true);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        const progress = Math.round((event.loaded / event.total) * 100);
        onProgress(progress);
      }
    };

    xhr.onload = () => {
      if (xhr.status === 200) {
        try {
          const response = JSON.parse(xhr.responseText);
          if (response.status === 'success' && response.data?.url) {
            const url = response.data.url;
            const directUrl = url.replace('https://tmpfiles.org/', 'https://tmpfiles.org/dl/');
            resolve(directUrl);
          } else {
            reject(new Error('Unexpected response format from tmpfiles.org'));
          }
        } catch (e) {
          reject(new Error('Failed to parse response from tmpfiles.org'));
        }
      } else {
        reject(new Error(`Upload failed with status ${xhr.status}`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error during upload to tmpfiles.org'));
    };

    xhr.send(formData);
  });
};

const uploadToPixeldrain = (file: File, onProgress: (progress: number) => void): Promise<string> => {
  const formData = new FormData();
  formData.append('file', file);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', 'https://pixeldrain.com/api/file', true);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        const progress = Math.round((event.loaded / event.total) * 100);
        onProgress(progress);
      }
    };

    xhr.onload = () => {
      if (xhr.status === 200 || xhr.status === 201) {
        try {
          const response = JSON.parse(xhr.responseText);
          if (response.success && response.id) {
            resolve(`https://pixeldrain.com/api/file/${response.id}`);
          } else {
            reject(new Error('Unexpected response format from pixeldrain.com'));
          }
        } catch (e) {
          reject(new Error('Failed to parse response from pixeldrain.com'));
        }
      } else {
        reject(new Error(`Upload failed with status ${xhr.status}`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error during upload to pixeldrain.com'));
    };

    xhr.send(formData);
  });
};

const MessagingScreen: React.FC<MessagingScreenProps> = ({ currentUser, otherParticipant, messages, invoices, jobRequests = [], onSendMessage, onPayInvoice, onUpdateJobLocation, onMarkAsRead, onViewProfile, onStartCall, onBack, isReadOnly = false, t }) => {
  const [newMessage, setNewMessage] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [mediaPreview, setMediaPreview] = useState<{ url: string; type: 'image' | 'video' } | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [isPaymentModalOpen, setPaymentModalOpen] = useState(false);
  const [isReceiptModalOpen, setReceiptModalOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isCurrentUserWorker = 'service' in currentUser;

  const hasUnreadMessages = (messages ?? []).some(m => !m.isRead && m.receiverId === currentUser.id);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(scrollToBottom, [messages]);

  useEffect(() => {
    if (!isReadOnly && hasUnreadMessages) {
      onMarkAsRead(otherParticipant.id);
    }
  }, [hasUnreadMessages, isReadOnly, onMarkAsRead, otherParticipant.id]);

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (newMessage.trim()) {
      onSendMessage(otherParticipant.id, { text: newMessage.trim() });
      setNewMessage('');
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSelectedFile(file);
      const url = URL.createObjectURL(file);
      setMediaPreview({
        url,
        type: file.type.startsWith('video/') ? 'video' : 'image',
      });
    }
  };

  const handleSendMedia = async () => {
    if (!selectedFile) return;
    setIsUploading(true);
    setUploadProgress(0);
    try {
      const isVideo = selectedFile.type.startsWith('video/');
      
      if (isVideo) {
        if (selectedFile.size > 10 * 1024 * 1024) {
          alert('El video es demasiado grande. Por favor, selecciona un video de menos de 10 MB.');
          setIsUploading(false);
          setUploadProgress(null);
          return;
        }
        
        // Upload to Firebase Storage with a public upload fallback if it fails or hangs
        const fileExtension = selectedFile.name.split('.').pop() || 'mp4';
        const storageRef = ref(storage, `chat_videos/${Date.now()}_${Math.random().toString(36).substring(7)}.${fileExtension}`);
        const uploadTask = uploadBytesResumable(storageRef, selectedFile);
        
        let downloadUrl = '';
        try {
          let didProgress = false;
          const timeoutId = setTimeout(() => {
            if (!didProgress) {
              console.log("Firebase storage upload timed out at 0%. Cancelling and falling back.");
              uploadTask.cancel();
            }
          }, 2500);

          await new Promise<void>((resolve, reject) => {
            uploadTask.on(
              'state_changed',
              (snapshot) => {
                if (snapshot.bytesTransferred > 0) {
                  didProgress = true;
                  clearTimeout(timeoutId);
                }
                const progress = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100);
                setUploadProgress(progress);
              },
              (error) => {
                clearTimeout(timeoutId);
                reject(error);
              },
              () => {
                clearTimeout(timeoutId);
                resolve();
              }
            );
          });
          downloadUrl = await getDownloadURL(uploadTask.snapshot.ref);
        } catch (err: any) {
          console.warn("Firebase Storage upload failed or was canceled. Trying pixeldrain.com fallback...", err);
          setUploadProgress(0);
          try {
            downloadUrl = await uploadToPixeldrain(selectedFile, (progress) => {
              setUploadProgress(progress);
            });
          } catch (pxErr) {
            console.warn("Pixeldrain upload failed. Trying tmpfiles.org fallback...", pxErr);
            setUploadProgress(0);
            downloadUrl = await uploadToTmpFiles(selectedFile, (progress) => {
              setUploadProgress(progress);
            });
          }
        }
        
        onSendMessage(otherParticipant.id, { videoUrl: downloadUrl });
      } else {
        // Simulate progress for smooth UI experience
        let progress = 0;
        const interval = setInterval(() => {
          progress += 15;
          if (progress >= 90) clearInterval(interval);
          setUploadProgress(progress);
        }, 80);

        const base64Image = await compressImageToBase64(selectedFile);
        clearInterval(interval);
        setUploadProgress(100);
        
        onSendMessage(otherParticipant.id, { imageUrl: base64Image });
      }
      
      if (mediaPreview?.url) {
        URL.revokeObjectURL(mediaPreview.url);
      }
      setSelectedFile(null);
      setMediaPreview(null);
    } catch (err: any) {
      console.error('Failed to send media:', err);
      alert('Error al enviar archivo: ' + err.message);
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
    }
  };
  
  const handlePay = (invoice: Invoice) => {
    setSelectedInvoice(invoice);
    setPaymentModalOpen(true);
  };

  const handleConfirmPayment = () => {
    if(selectedInvoice) {
        onPayInvoice(selectedInvoice.id);
    }
    setPaymentModalOpen(false);
    setSelectedInvoice(null);
  };

  const handleViewReceipt = (invoice: Invoice) => {
    setSelectedInvoice(invoice);
    setReceiptModalOpen(true);
  };

  const renderMessageContent = (message: Message) => {
    if (message.imageUrl) {
        return <img src={message.imageUrl} alt="User upload" className="mt-2 rounded-lg max-w-xs" />;
    }
    if (message.videoUrl) {
        return <video src={message.videoUrl} controls className="mt-2 rounded-lg max-w-xs w-full max-h-60" />;
    }
    if (message.invoiceId) {
        const invoice = (invoices ?? []).find(inv => inv.id === message.invoiceId);
        if (!invoice) return <div className="italic text-gray-400">{t('invoice not found')}</div>;
        return <InvoiceCard 
                    invoice={invoice} 
                    userType={isCurrentUserWorker ? 'worker' : 'user'}
                    onPay={handlePay}
                    onViewReceipt={handleViewReceipt}
                    t={t}
                />;
    }
    return <p>{message.text}</p>;
  };

  return (
    <>
      <div className="container mx-auto max-w-3xl w-full min-w-0 overflow-x-hidden">
         <button onClick={onBack} className="flex items-center text-black hover:text-purple-600 font-semibold mb-4">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5 mr-2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
          </svg>
          {t('back')}
        </button>

        <div className="bg-white rounded-xl shadow-lg flex flex-col w-full min-w-0 overflow-hidden" style={{height: 'calc(100dvh - 260px)'}}>
          {isReadOnly && (
            <div className="bg-yellow-100 text-yellow-800 text-sm font-semibold p-2 text-center flex items-center justify-center space-x-2">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path d="M10 12a2 2 0 100-4 2 2 0 000 4z" /><path fillRule="evenodd" d="M.458 10C1.732 5.943 5.522 3 10 3s8.268 2.943 9.542 7c-1.274 4.057-5.022 7-9.542 7S1.732 14.057.458 10zM14 10a4 4 0 11-8 0 4 4 0 018 0z" clipRule="evenodd" /></svg>
              <span>{t('viewing as admin')}</span>
            </div>
          )}
          {/* Header */}
          <div className="flex items-center justify-between p-4 border-b">
            <div 
              className={`flex items-center ${onViewProfile ? 'cursor-pointer hover:opacity-80 transition-opacity' : ''}`}
              onClick={() => onViewProfile && onViewProfile(otherParticipant)}
            >
              <img className="w-10 h-10 rounded-full object-cover mr-4" src={otherParticipant.avatarUrl} alt={otherParticipant.name} />
              <div>
                <h2 className="text-xl font-bold text-black">{otherParticipant.name}</h2>
                {isReadOnly && <p className="text-xs text-black">{t('in conversation with', { name: currentUser.name })}</p>}
              </div>
            </div>
            <div className="flex items-center space-x-3">
              {!isReadOnly && hasUnreadMessages && (
                  <button 
                      onClick={() => onMarkAsRead(otherParticipant.id)} 
                      className="text-sm font-semibold text-purple-600 hover:underline focus:outline-none"
                  >
                      {t('mark_all_as_read')}
                  </button>
              )}
              {!isReadOnly && onStartCall && (
                <button 
                  onClick={onStartCall}
                  className="p-2 bg-purple-100 hover:bg-purple-200 text-purple-600 rounded-full transition-all flex items-center justify-center shadow-sm"
                  title="Llamar"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 6.58c0-1.02.82-1.84 1.84-1.84h3c.89 0 1.63.63 1.78 1.5l.65 3.7a1.84 1.84 0 01-.89 1.93l-1.92 1.1a15.82 15.82 0 006.8 6.8l1.1-1.92a1.84 1.84 0 011.93-.89l3.7.65c.87.15 1.5.89 1.5 1.78v3c0 1.02-.82 1.84-1.84 1.84H20a17.84 17.84 0 01-17.84-17.84v-.24z" />
                  </svg>
                </button>
              )}
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 p-4 overflow-y-auto">
            <div className="space-y-4">
              {messages.sort((a,b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()).map(message => {
                const isAdminSender = message.senderId === 'admin-1' || message.senderId === 'admin' || (currentUser.userType === 'admin' && message.senderId === currentUser.id) || (otherParticipant.userType === 'admin' && message.senderId === otherParticipant.id);
                
                // If current user is admin, all admin messages (including AI) should be on the right
                // If current user is NOT admin, only their own messages should be on the right
                const isOnRight = currentUser.userType === 'admin' 
                  ? isAdminSender 
                  : message.senderId === currentUser.id;

                const isMessageFromAdmin = isAdminSender;

                return (
                  <div key={message.id} className={`flex items-end gap-2 ${isOnRight ? 'justify-end' : 'justify-start'}`}>
                    {!isOnRight && <img src={otherParticipant.avatarUrl} className="w-6 h-6 rounded-full" alt="" />}
                    <div className={`max-w-md p-3 rounded-lg ${isMessageFromAdmin ? 'bg-purple-600 text-white' : 'bg-slate-200 text-black'}`}>
                      {renderMessageContent(message)}
                      <p className={`text-xs mt-1 ${isMessageFromAdmin ? 'text-purple-200' : 'text-slate-500'}`}>
                        {formatDistanceToNow(message.timestamp, t)}
                      </p>
                    </div>
                     {isOnRight && <img src={message.senderId === currentUser.id ? currentUser.avatarUrl : 'https://picsum.photos/seed/admin/200'} className="w-6 h-6 rounded-full" alt="" />}
                  </div>
                );
              })}
            </div>
            <div ref={messagesEndRef} />
          </div>

          {/* Input Form */}
          {!isReadOnly && (
            <div className="p-3 sm:p-4 border-t min-w-0">
              {mediaPreview ? (
                  <div className="flex items-center space-x-3 mb-2">
                      {mediaPreview.type === 'video' ? (
                          <video src={mediaPreview.url} className="w-20 h-20 object-cover rounded-lg animate-pulse" controls={false} muted />
                      ) : (
                          <img src={mediaPreview.url} alt="preview" className="w-20 h-20 object-cover rounded-lg" />
                      )}
                      <div className="flex-grow">
                          <p className="text-sm font-semibold text-black">
                              {isUploading 
                                ? (uploadProgress === 100 ? '✅ ¡Listo! Completado' : `Subiendo: ${uploadProgress ?? 0}%`)
                                : (mediaPreview.type === 'video' ? 'Video seleccionado listo para enviar' : 'Imagen seleccionada lista para enviar')}
                          </p>
                          {isUploading && (
                              <div className="w-full bg-slate-100 rounded-full h-2.5 mt-2 overflow-hidden border border-slate-200">
                                  <div 
                                      className="h-2.5 rounded-full transition-all duration-300" 
                                      style={{ 
                                          width: `${uploadProgress ?? 0}%`, 
                                          backgroundColor: `hsl(${((uploadProgress ?? 0) * 1.2).toFixed(0)}, 85%, 45%)` 
                                      }}
                                  />
                              </div>
                          )}
                          {!isUploading && (
                            <div className="flex space-x-2 mt-2">
                              <button 
                                onClick={handleSendMedia} 
                                className="bg-purple-600 text-white font-bold py-2 px-4 rounded-lg hover:bg-purple-700 transition text-sm"
                              >
                                {mediaPreview.type === 'video' ? 'Enviar Video' : 'Enviar Imagen'}
                              </button>
                              <button 
                                onClick={() => { setSelectedFile(null); setMediaPreview(null); }} 
                                className="bg-slate-200 text-black font-bold py-2 px-4 rounded-lg hover:bg-slate-300 transition text-sm"
                              >
                                {t('cancel')}
                              </button>
                            </div>
                          )}
                      </div>
                  </div>
              ) : (
                  <form onSubmit={handleTextSubmit} className="flex items-center gap-2 min-w-0 w-full">
                    <input type="file" ref={fileInputRef} onChange={handleFileSelect} accept="image/*,video/*" className="hidden" />
                    <button type="button" onClick={() => fileInputRef.current?.click()} className="p-2 text-black hover:text-purple-600 rounded-full hover:bg-slate-100 transition flex-shrink-0">
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                    </button>
                    <input
                      type="text"
                      value={newMessage}
                      onChange={(e) => setNewMessage(e.target.value)}
                      placeholder={t('ask placeholder')}
                      className="min-w-0 flex-1 p-3 border border-slate-300 rounded-full focus:ring-2 focus:ring-purple-500 focus:border-purple-500 transition bg-white text-black placeholder-slate-400"
                    />
                    <button type="submit" className="bg-purple-600 text-white font-bold p-3 rounded-full hover:bg-purple-700 transition flex-shrink-0">
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M13 5l7 7-7 7M5 5l7 7-7 7" transform="rotate(-45 12 12) translate(-2 -2)" /></svg>
                    </button>
                  </form>
              )}
            </div>
          )}
        </div>
      </div>
      
      {isPaymentModalOpen && selectedInvoice && (() => {
        const job = (jobRequests ?? []).find(j => j.id === selectedInvoice.jobId);
        const worker = isCurrentUserWorker ? currentUser as Worker : otherParticipant as Worker;
        const country = inferMarketplaceCountry({
          country: (currentUser as User | Worker)?.country,
          location: (currentUser as User | Worker)?.location,
          phoneCode: (currentUser as User | Worker)?.phoneNumber?.code,
        });
        if (country === 'bolivia') {
          return (
            <BoliviaPaymentModal
              invoice={selectedInvoice}
              worker={worker}
              job={job}
              onClose={() => { setPaymentModalOpen(false); setSelectedInvoice(null); }}
              onConfirm={handleConfirmPayment}
              t={t}
            />
          );
        }
        return (
          <PaymentModal
            invoice={selectedInvoice}
            job={job}
            onClose={() => { setPaymentModalOpen(false); setSelectedInvoice(null); }}
            onConfirm={handleConfirmPayment}
            onUpdateLocation={async (location, coordinates) => {
              if (onUpdateJobLocation) {
                await onUpdateJobLocation(selectedInvoice.jobId, location, coordinates);
              }
            }}
// FIX: The 't' prop was missing and is required by the PaymentModal component.
            t={t}
          />
        );
      })()}
      
      {isReceiptModalOpen && selectedInvoice && (
        <ReceiptModal
            invoice={selectedInvoice}
            clientName={isCurrentUserWorker ? otherParticipant.name : currentUser.name}
            workerName={isCurrentUserWorker ? currentUser.name : otherParticipant.name}
            onClose={() => { setReceiptModalOpen(false); setSelectedInvoice(null); }}
            t={t}
        />
      )}
    </>
  );
};

export default MessagingScreen;