
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { UserProfile, LogEntry, SystemState, AppConfig } from './types';
import { analyzeFaceMatch } from './services/geminiService';
import { ArgentinaFlag } from './components/ArgentinaFlag';

const App: React.FC = () => {
  // State
  const [activeTab, setActiveTab] = useState<'main' | 'config' | 'users' | 'scanner'>('main');
  const [systemState, setSystemState] = useState<SystemState>(SystemState.IDLE);
  const [config, setConfig] = useState<AppConfig>(() => {
    const saved = localStorage.getItem('tutti_seg_config');
    return saved ? JSON.parse(saved) : {
      masterPin: '1234',
      graceTime: 30,
      matchThreshold: 60,
      recovery: { motherName: '', petName: '', ownerDni: '' }
    };
  });
  
  const [users, setUsers] = useState<UserProfile[]>(() => {
    const saved = localStorage.getItem('tutti_seg_users');
    return saved ? JSON.parse(saved) : [];
  });
  
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  
  // User Creation State
  const [newUserName, setNewUserName] = useState('');
  const [newUserPhoto, setNewUserPhoto] = useState<string | null>(null);
  const [isCameraActiveForUser, setIsCameraActiveForUser] = useState(false);

  // Config UI State
  const [currentPinCheck, setCurrentPinCheck] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');

  // Scanning State
  const [scannerResult, setScannerResult] = useState<{ matched: boolean, name: string | null, confidence: number }>({ matched: false, name: null, confidence: 0 });
  const [graceCounter, setGraceCounter] = useState(0);
  const [softAlertActive, setSoftAlertActive] = useState(false);

  // Refs
  const videoRef = useRef<HTMLVideoElement>(null);
  const userVideoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioAlarmRef = useRef<HTMLAudioElement | null>(null);
  const audioSoftRef = useRef<HTMLAudioElement | null>(null);
  const scanIntervalRef = useRef<number | null>(null);

  // Persistence
  useEffect(() => {
    localStorage.setItem('tutti_seg_config', JSON.stringify(config));
  }, [config]);

  useEffect(() => {
    localStorage.setItem('tutti_seg_users', JSON.stringify(users));
  }, [users]);

  // Logs
  const addLog = (event: string, status: LogEntry['status']) => {
    const newLog: LogEntry = {
      id: Math.random().toString(36).substr(2, 9),
      timestamp: new Date().toLocaleString(),
      event,
      status
    };
    setLogs(prev => [newLog, ...prev].slice(0, 100));
  };

  const sendHwCommand = async (command: 'LOCK' | 'UNLOCK') => {
    console.log(`[HARDWARE] Sending ${command} to ESP8266 Relay...`);
    addLog(`Comando HW enviado: ${command}`, 'SYSTEM');
  };

  const speak = (text: string) => {
    const msg = new SpeechSynthesisUtterance(text);
    msg.lang = 'es-AR';
    window.speechSynthesis.speak(msg);
  };

  const handlePinSubmit = () => {
    if (pinInput === config.masterPin) {
      if (pendingAction) pendingAction();
      setIsPinModalOpen(false);
      setPinInput('');
      setPendingAction(null);
      if (systemState === SystemState.LOCKED || systemState === SystemState.ALARM_ACTIVE) {
        setSystemState(SystemState.IDLE);
        sendHwCommand('UNLOCK');
        if (audioAlarmRef.current) audioAlarmRef.current.pause();
      }
    } else {
      addLog('Intento de PIN fallido', 'FAILURE');
      alert('PIN Incorrecto');
    }
  };

  const requestActionWithPin = (action: () => void) => {
    setPendingAction(() => action);
    setIsPinModalOpen(true);
  };

  const startCamera = async (targetVideoRef: React.RefObject<HTMLVideoElement>) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
      if (targetVideoRef.current) {
        targetVideoRef.current.srcObject = stream;
      }
      return stream;
    } catch (err) {
      console.error("Error camera:", err);
      addLog('Error de cámara', 'FAILURE');
    }
  };

  const captureFrame = (videoElement: HTMLVideoElement | null) => {
    if (!videoElement || !canvasRef.current) return null;
    const canvas = canvasRef.current;
    canvas.width = videoElement.videoWidth;
    canvas.height = videoElement.videoHeight;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(videoElement, 0, 0);
      return canvas.toDataURL('image/jpeg', 0.8);
    }
    return null;
  };

  const handleGalleryUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setNewUserPhoto(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const addUser = () => {
    if (!newUserName || !newUserPhoto) {
      alert("Por favor ingrese nombre y foto");
      return;
    }
    const newUser: UserProfile = { 
      id: Date.now().toString(), 
      name: newUserName, 
      photoBase64: newUserPhoto 
    };
    setUsers([...users, newUser]);
    setNewUserName('');
    setNewUserPhoto(null);
    addLog(`Usuario agregado: ${newUserName}`, 'SUCCESS');
  };

  const handleUpdatePin = () => {
    if (currentPinCheck !== config.masterPin) { alert("PIN actual incorrecto"); return; }
    if (newPin !== confirmPin) { alert("Los nuevos PIN no coinciden"); return; }
    setConfig({ ...config, masterPin: newPin });
    setNewPin(''); setConfirmPin(''); setCurrentPinCheck('');
    alert("PIN actualizado correctamente");
  };

  // Main Recognition Loop (CONTINUOUS & DYNAMIC)
  useEffect(() => {
    if (activeTab === 'scanner' && (systemState === SystemState.ARMED || systemState === SystemState.ALARM_GRACE)) {
      scanIntervalRef.current = window.setInterval(async () => {
        const frame = captureFrame(videoRef.current);
        if (frame) {
          const userNames = users.map(u => u.name);
          const result = await analyzeFaceMatch(frame, userNames.length > 0 ? userNames : ["Default"]);
          setScannerResult(result);
          
          // DYNAMIC REARMING LOGIC
          if (result.matched && result.confidence >= config.matchThreshold) {
            // Usuario detectado y válido: Rearmar sistema / Detener cuenta regresiva
            if (systemState === SystemState.ALARM_GRACE) {
               addLog(`Usuario ${result.name} detectado. Sistema rearmado.`, 'SUCCESS');
            }
            setSystemState(SystemState.ARMED);
            setGraceCounter(0);
            setSoftAlertActive(false);
            if (audioSoftRef.current) audioSoftRef.current.pause();
          } else {
            // Usuario no detectado o no coincide: Iniciar o mantener gracia
            if (systemState === SystemState.ARMED) {
              setSystemState(SystemState.ALARM_GRACE);
              addLog('Conductor no identificado o ausente. Iniciando tiempo de gracia.', 'FAILURE');
            }
          }
        }
      }, 3000) as unknown as number; // 3s interval for faster response
    } else {
      if (scanIntervalRef.current) clearInterval(scanIntervalRef.current);
    }
    return () => { if (scanIntervalRef.current) clearInterval(scanIntervalRef.current); };
  }, [activeTab, systemState, users, config.matchThreshold]);

  // Grace Period Logic
  useEffect(() => {
    let timer: number | undefined;
    if (systemState === SystemState.ALARM_GRACE) {
      timer = window.setInterval(() => {
        setGraceCounter(prev => {
          const next = prev + 1;
          // Alerta sonora suave a los 5 segundos de no reconocimiento
          if (next === 5) {
            setSoftAlertActive(true);
            if (audioSoftRef.current) audioSoftRef.current.play();
          }
          // Si llega al límite configurado sin rearmar: BLOQUEO
          if (next >= config.graceTime) {
            setSystemState(SystemState.ALARM_ACTIVE);
            return next;
          }
          return next;
        });
      }, 1000);
    } else {
      setGraceCounter(0);
      setSoftAlertActive(false);
      if (audioSoftRef.current) audioSoftRef.current.pause();
    }
    return () => clearInterval(timer);
  }, [systemState, config.graceTime]);

  // Final Alarm / Lock Action
  useEffect(() => {
    if (systemState === SystemState.ALARM_ACTIVE) {
      setSystemState(SystemState.LOCKED);
      sendHwCommand('LOCK');
      speak("AUTO BLOQUEADO – NO SE RECONOCIÓ EL USUARIO");
      if (audioAlarmRef.current) { 
        audioAlarmRef.current.loop = true; 
        audioAlarmRef.current.play(); 
      }
      addLog('Bloqueo total activado por falta de reconocimiento continuo.', 'ALARM');
    }
  }, [systemState]);

  return (
    <div className={`min-h-screen flex flex-col ${systemState === SystemState.LOCKED ? 'alarm-active' : ''}`}>
      <audio ref={audioAlarmRef} src="https://actions.google.com/sounds/v1/alarms/alarm_clock.ogg" />
      <audio ref={audioSoftRef} src="https://actions.google.com/sounds/v1/alarms/digital_watch_alarm_long.ogg" />
      <canvas ref={canvasRef} className="hidden" />

      {isPinModalOpen && (
        <div className="fixed inset-0 bg-black/90 z-50 flex items-center justify-center p-4">
          <div className="military-panel p-8 rounded-xl w-full max-w-sm text-center border-2 border-[#00f2ff]">
            <h2 className="text-xl font-bold mb-4 text-[#00f2ff]">INGRESE PIN MAESTRO</h2>
            <input type="password" value={pinInput} onChange={(e) => setPinInput(e.target.value)} className="bg-black border border-gray-600 rounded p-3 w-full text-center text-2xl tracking-widest mb-4 outline-none focus:border-[#00f2ff]" maxLength={6} autoFocus />
            <div className="grid grid-cols-2 gap-4">
              <button onClick={() => setIsPinModalOpen(false)} className="p-3 bg-gray-800 rounded">CANCELAR</button>
              <button onClick={handlePinSubmit} className="p-3 bg-[#00f2ff] text-black font-bold rounded">VALIDAR</button>
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto pb-24">
        {activeTab === 'main' && (
          <div className="flex flex-col items-center justify-center pt-20 px-6 text-center">
            <ArgentinaFlag />
            <h1 className="text-4xl font-black tracking-tighter mb-2 italic">TUTTI-SEG <span className="text-[#00f2ff]">IA</span></h1>
            <p className="text-gray-400 tracking-[0.2em] text-xs mb-12 uppercase font-semibold">Seguridad biométrica de grado militar</p>
            <div className="military-panel p-6 rounded-2xl w-full max-w-md border-t-4 border-[#00f2ff] shadow-2xl">
              <div className="mb-8">
                <span className={`px-4 py-1 rounded-full text-[10px] font-bold border ${systemState === SystemState.IDLE ? 'border-gray-500 text-gray-500' : 'border-[#00ff88] text-[#00ff88]'}`}>
                  {systemState === SystemState.IDLE ? 'SISTEMA DESARMADO' : 'SISTEMA OPERATIVO'}
                </span>
                <div className="mt-4 flex justify-center">
                  <div className={`w-32 h-32 rounded-full border-4 flex items-center justify-center ${systemState === SystemState.IDLE ? 'border-gray-700' : (systemState === SystemState.ALARM_GRACE ? 'border-yellow-500 animate-pulse' : 'border-[#00ff88] neon-green')}`}>
                     <i className={`fas ${systemState === SystemState.IDLE ? 'fa-shield-alt' : (systemState === SystemState.LOCKED ? 'fa-skull-crossbones' : 'fa-lock')} text-4xl`}></i>
                  </div>
                </div>
              </div>
              <button onClick={() => systemState === SystemState.IDLE ? requestActionWithPin(() => { setSystemState(SystemState.ARMED); setActiveTab('scanner'); startCamera(videoRef); }) : requestActionWithPin(() => setSystemState(SystemState.IDLE))} className={`w-full py-5 rounded-lg font-black text-xl ${systemState === SystemState.IDLE ? 'bg-[#00f2ff] text-black' : 'bg-red-600 text-white'}`}>
                {systemState === SystemState.IDLE ? 'ACTIVAR SISTEMA' : 'DESACTIVAR SISTEMA'}
              </button>
            </div>
          </div>
        )}

        {activeTab === 'config' && (
          <div className="p-6 pb-32">
            <h2 className="text-2xl font-bold mb-6 flex items-center gap-2">
                <i className="fas fa-cog text-[#00f2ff]"></i> CONFIGURACIÓN
            </h2>
            
            <div className="space-y-6">
                <section className="military-panel p-5 rounded-xl border-l-4 border-[#00f2ff]">
                    <h3 className="text-sm font-bold mb-4 opacity-70">CAMBIO DE PIN MAESTRO</h3>
                    <input type="password" placeholder="PIN Actual" value={currentPinCheck} onChange={(e) => setCurrentPinCheck(e.target.value)} className="w-full bg-black border border-gray-700 p-2 mb-2 rounded" />
                    <input type="password" placeholder="Nuevo PIN" value={newPin} onChange={(e) => setNewPin(e.target.value)} className="w-full bg-black border border-gray-700 p-2 mb-2 rounded" />
                    <input type="password" placeholder="Confirmación" value={confirmPin} onChange={(e) => setConfirmPin(e.target.value)} className="w-full bg-black border border-gray-700 p-2 mb-4 rounded" />
                    <button onClick={handleUpdatePin} className="w-full py-2 bg-[#00f2ff] text-black font-bold rounded text-xs uppercase">Cambiar PIN</button>
                </section>

                <section className="military-panel p-5 rounded-xl border-l-4 border-yellow-500">
                    <h3 className="text-sm font-bold mb-4 opacity-70">PARÁMETROS DE SEGURIDAD</h3>
                    <div className="mb-4">
                        <div className="flex justify-between text-xs mb-2">
                            <span>TIEMPO DE GRACIA</span>
                            <span className="text-yellow-500">{config.graceTime} SEG</span>
                        </div>
                        <input type="range" min="0" max="1000" value={config.graceTime} onChange={(e) => setConfig({...config, graceTime: parseInt(e.target.value)})} className="w-full h-1 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-yellow-500" />
                    </div>
                    <div>
                        <div className="flex justify-between text-xs mb-2">
                            <span>PORCENTAJE MÍNIMO DE COINCIDENCIA</span>
                            <span className="text-[#00ff88]">{config.matchThreshold}%</span>
                        </div>
                        <input type="range" min="0" max="100" value={config.matchThreshold} onChange={(e) => setConfig({...config, matchThreshold: parseInt(e.target.value)})} className="w-full h-1 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-[#00ff88]" />
                    </div>
                </section>

                <section className="military-panel p-5 rounded-xl border-l-4 border-white">
                    <h3 className="text-sm font-bold mb-4 opacity-70">PREGUNTAS SECRETAS</h3>
                    <div className="space-y-3">
                        <input type="text" placeholder="Nombre de la Madre" value={config.recovery.motherName} onChange={(e) => setConfig({...config, recovery: {...config.recovery, motherName: e.target.value}})} className="w-full bg-black border border-gray-700 p-2 rounded text-sm" />
                        <input type="text" placeholder="Nombre de la Mascota" value={config.recovery.petName} onChange={(e) => setConfig({...config, recovery: {...config.recovery, petName: e.target.value}})} className="w-full bg-black border border-gray-700 p-2 rounded text-sm" />
                        <input type="text" placeholder="DNI del Propietario" value={config.recovery.ownerDni} onChange={(e) => setConfig({...config, recovery: {...config.recovery, ownerDni: e.target.value}})} className="w-full bg-black border border-gray-700 p-2 rounded text-sm" />
                    </div>
                </section>
            </div>
          </div>
        )}

        {activeTab === 'users' && (
          <div className="p-6">
            <h2 className="text-2xl font-bold mb-6 flex items-center gap-2">
                <i className="fas fa-users text-[#00f2ff]"></i> USUARIOS Y BITÁCORA
            </h2>
            
            <div className="military-panel p-5 rounded-xl mb-8 border-t-2 border-[#00f2ff]">
                <h3 className="text-xs font-black uppercase text-gray-500 mb-4 tracking-widest">AGREGAR USUARIO</h3>
                <div className="space-y-4">
                    <div className="flex gap-4">
                        <div className="w-24 h-24 bg-gray-900 rounded-lg border-2 border-gray-700 overflow-hidden flex items-center justify-center relative">
                            {newUserPhoto ? (
                                <img src={newUserPhoto} className="w-full h-full object-cover" />
                            ) : (
                                <i className="fas fa-user-plus text-2xl text-gray-700"></i>
                            )}
                            {isCameraActiveForUser && (
                                <video ref={userVideoRef} autoPlay playsInline muted className="absolute inset-0 w-full h-full object-cover z-10 scale-x-[-1]" />
                            )}
                        </div>
                        <div className="flex-1 flex flex-col justify-center gap-2">
                            <input 
                                type="text" 
                                placeholder="NOMBRE COMPLETO" 
                                value={newUserName}
                                onChange={(e) => setNewUserName(e.target.value)}
                                className="w-full bg-black border border-gray-700 p-2 rounded text-sm outline-none focus:border-[#00f2ff]" 
                            />
                            <div className="grid grid-cols-2 gap-2">
                                <button 
                                    onClick={async () => {
                                        if (isCameraActiveForUser) {
                                            const photo = captureFrame(userVideoRef.current);
                                            if (photo) setNewUserPhoto(photo);
                                            setIsCameraActiveForUser(false);
                                            if (userVideoRef.current?.srcObject) {
                                                (userVideoRef.current.srcObject as MediaStream).getTracks().forEach(t => t.stop());
                                            }
                                        } else {
                                            setIsCameraActiveForUser(true);
                                            setTimeout(() => startCamera(userVideoRef), 100);
                                        }
                                    }}
                                    className="py-2 bg-gray-800 text-[#00f2ff] text-[9px] font-bold uppercase rounded border border-[#00f2ff]/30"
                                >
                                    <i className="fas fa-camera mr-1"></i> {isCameraActiveForUser ? 'CAPTURAR' : 'CÁMARA'}
                                </button>
                                <label className="py-2 bg-gray-800 text-white text-[9px] font-bold uppercase rounded border border-gray-600 text-center cursor-pointer">
                                    <i className="fas fa-image mr-1"></i> GALERÍA
                                    <input type="file" accept="image/*" className="hidden" onChange={handleGalleryUpload} />
                                </label>
                            </div>
                        </div>
                    </div>
                    <button onClick={addUser} className="w-full py-3 bg-[#00f2ff] text-black font-black rounded-lg text-xs uppercase shadow-lg shadow-[#00f2ff]/20">
                        REGISTRAR USUARIO
                    </button>
                </div>
                
                {users.length > 0 && (
                  <div className="mt-6 pt-6 border-t border-gray-800">
                    <p className="text-[10px] text-gray-500 mb-4 uppercase tracking-widest font-bold">USUARIOS AUTORIZADOS</p>
                    <div className="space-y-3">
                      {users.map(u => (
                        <div key={u.id} className="bg-black/50 p-3 rounded-lg flex items-center justify-between border border-gray-800">
                          <div className="flex items-center gap-3">
                            <img src={u.photoBase64} className="w-10 h-10 rounded-full border border-[#00f2ff]/30 object-cover" />
                            <p className="text-xs font-bold text-white uppercase">{u.name}</p>
                          </div>
                          <button onClick={() => setUsers(users.filter(usr => usr.id !== u.id))} className="text-gray-700 hover:text-red-500 transition-colors p-2">
                             <i className="fas fa-trash-alt"></i>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </div>

            <h3 className="text-xs font-black uppercase text-gray-500 mb-4 tracking-widest">BITÁCORA</h3>
            <div className="space-y-2 max-h-40 overflow-y-auto pr-2 custom-scrollbar">
                {logs.map(log => (
                    <div key={log.id} className="military-panel p-3 rounded flex justify-between items-center text-[10px] border-l-2 border-gray-800">
                        <div className="flex flex-col"><span className="text-gray-500 font-mono">{log.timestamp}</span><span className="font-bold uppercase">{log.event}</span></div>
                        <span className={`px-2 py-1 rounded font-bold ${log.status === 'SUCCESS' ? 'text-[#00ff88]' : 'text-red-500'}`}>{log.status}</span>
                    </div>
                ))}
            </div>
          </div>
        )}

        {activeTab === 'scanner' && (
          <div className="relative flex-1 flex flex-col h-full bg-black overflow-hidden">
            <video ref={videoRef} autoPlay playsInline muted className="w-full h-[70vh] object-cover scale-x-[-1]" />
            <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-between p-10">
                <div className="w-full flex justify-between items-start">
                    <div className="military-panel p-2 rounded border border-[#00f2ff] bg-black/50 backdrop-blur-sm">
                        <p className="text-[10px] text-gray-400">STATUS</p>
                        <p className={`text-xs font-black ${systemState === SystemState.ARMED ? 'text-[#00ff88]' : (systemState === SystemState.ALARM_GRACE ? 'text-yellow-500 animate-pulse' : 'text-red-500')}`}>
                            {systemState === SystemState.ARMED ? 'PROTEGIDO' : (systemState === SystemState.ALARM_GRACE ? 'VALIDANDO...' : 'ALERTA')}
                        </p>
                    </div>
                    <div className="military-panel p-2 rounded border border-[#00f2ff] bg-black/50 text-right"><p className="text-[10px] text-gray-400">IA SCAN</p><p className="text-xs font-black text-[#00f2ff]">CONTÍNUO (3s)</p></div>
                </div>
                
                {/* Marco de enfoque dinámico */}
                <div className={`w-64 h-64 border-2 rounded-2xl relative flex flex-col items-center justify-end pb-4 transition-all duration-300 ${scannerResult.matched && scannerResult.confidence >= config.matchThreshold ? 'neon-green border-[#00ff88]' : 'neon-red border-red-500'}`}>
                    <div className="absolute top-0 left-0 w-8 h-8 border-t-4 border-l-4 rounded-tl-xl border-current"></div>
                    <div className="absolute top-0 right-0 w-8 h-8 border-t-4 border-r-4 rounded-tr-xl border-current"></div>
                    <div className="absolute bottom-0 left-0 w-8 h-8 border-b-4 border-l-4 rounded-bl-xl border-current"></div>
                    <div className="absolute bottom-0 right-0 w-8 h-8 border-b-4 border-r-4 rounded-br-xl border-current"></div>
                    
                    <div className="bg-black/80 px-4 py-1 rounded-full text-center border border-white/20">
                         <p className="text-[8px] text-gray-400 uppercase tracking-tighter">
                            {scannerResult.name || 'CONDUCTOR NO DETECTADO'}
                         </p>
                         <p className="text-xs font-bold">{scannerResult.confidence}% COINCIDENCIA</p>
                    </div>
                </div>

                {systemState === SystemState.ALARM_GRACE && (
                    <div className="absolute inset-0 bg-red-900/40 flex flex-col items-center justify-center pointer-events-none">
                        <i className="fas fa-exclamation-triangle text-6xl text-red-500 mb-4 animate-bounce"></i>
                        <h3 className="text-2xl font-black text-white text-center px-6">USUARIO NO IDENTIFICADO O AUSENTE</h3>
                        <p className="text-xs text-gray-300 mt-2 uppercase tracking-widest">Identifíquese para cancelar bloqueo</p>
                        <div className="text-6xl font-mono mt-6"><span className="text-red-500">{Math.max(0, config.graceTime - graceCounter)}</span><span className="text-xs ml-2">S</span></div>
                    </div>
                )}

                <div className="w-full text-center">
                    <div className="h-1 bg-gray-900 w-full rounded-full overflow-hidden">
                        <div className={`h-full bg-[#00f2ff] transition-all duration-300 ${systemState === SystemState.ARMED ? 'w-full' : 'w-1/3 animate-pulse'}`}></div>
                    </div>
                    <p className="text-[8px] mt-2 text-gray-500 tracking-[0.5em] font-black uppercase">Seguridad Activa • Monitoreo Facial 24/7</p>
                </div>
            </div>
          </div>
        )}
      </div>

      <div className="fixed bottom-0 left-0 right-0 h-20 military-panel border-t border-gray-800 grid grid-cols-4 z-40 bg-black/95 backdrop-blur-md">
        <button onClick={() => setActiveTab('main')} className={`flex flex-col items-center justify-center ${activeTab === 'main' ? 'text-[#00f2ff]' : 'text-gray-600'}`}><i className="fas fa-home text-xl mb-1"></i><span className="text-[10px] font-bold">INICIO</span></button>
        <button onClick={() => {setActiveTab('scanner'); startCamera(videoRef);}} className={`flex flex-col items-center justify-center ${activeTab === 'scanner' ? 'text-[#00f2ff]' : 'text-gray-600'}`}><i className="fas fa-expand text-xl mb-1"></i><span className="text-[10px] font-bold">ESCANEO</span></button>
        <button onClick={() => setActiveTab('users')} className={`flex flex-col items-center justify-center ${activeTab === 'users' ? 'text-[#00f2ff]' : 'text-gray-600'}`}><i className="fas fa-history text-xl mb-1"></i><span className="text-[10px] font-bold">BITÁCORA</span></button>
        <button onClick={() => setActiveTab('config')} className={`flex flex-col items-center justify-center ${activeTab === 'config' ? 'text-[#00f2ff]' : 'text-gray-600'}`}><i className="fas fa-user-shield text-xl mb-1"></i><span className="text-[10px] font-bold">PERFIL</span></button>
      </div>
    </div>
  );
};

export default App;
