import { useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';

interface VoiceData {
  time: string;
  pitch: {
    value: number;
    raw: number;
  };
  energy: {
    value: number;
    raw: number;
  };
  speakingRate: {
    value: number;
    raw: number;
  };
  emotion: string;
  is_speech: boolean;
  engagement_level?: string;
  hnr?: string;
  shimmer?: string;
  tension?: string;
}

interface EmotionData {
  emotion: string;
  prob: number;
  timestamp: string;
  speaker: 'agent' | 'customer';
  transcript?: string;
}

interface TranscriptEmotionData {
  emotion: string;
  timestamp: string;
  speaker: 'agent' | 'customer';
  text?: string; // Add transcript text
}

interface VoiceAnalysisState {
  isConnected: boolean;
  isRecording: boolean;
  voiceData: VoiceData | null;
  pitchData: Array<{ time: string; value: number }>;
  energyData: Array<{ time: string; value: number }>;
  speakingRateData: Array<{ time: string; value: number }>;
  emotion: string;
  emotionData: EmotionData[];
  transcriptEmotions: TranscriptEmotionData[];
  startRecording: () => void;
  stopRecording: () => void;
  clearData: () => void;
  addTranscriptEmotion: (emotion: string, speaker: 'agent' | 'customer') => void;
  engagement_level: string;
  hnr: string;
  shimmer: string;
  tension: string;
  guidance: string;
}

// Updated configuration
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5989';
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5989';
const SOCKET_PATH = import.meta.env.VITE_SOCKET_PATH || '/socket.io/';

export { BACKEND_URL };

// Updated hook interface
export function useVoiceAnalysis(accessToken?: string, sessionId?: string): VoiceAnalysisState {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [voiceData, setVoiceData] = useState<VoiceData | null>(null);
  const [pitchData, setPitchData] = useState<Array<{ time: string; value: number }>>([]);
  const [energyData, setEnergyData] = useState<Array<{ time: string; value: number }>>([]);
  const [speakingRateData, setSpeakingRateData] = useState<Array<{ time: string; value: number }>>([]);
  const [emotion, setEmotion] = useState('Neutral');
  const [emotionData, setEmotionData] = useState<EmotionData[]>([]);
  const [transcriptEmotions, setTranscriptEmotions] = useState<TranscriptEmotionData[]>([]);
  const [engagement_level, setEngagementLevel] = useState('Low');


  // Commented out quick responses state
  // const [quickResponses, setQuickResponses] = useState<string[]>([]);

  const [agentAudioCapture, setAgentAudioCapture] = useState<AgentAudioCapture | null>(null);
  const [hnr, setHnr] = useState<string>('NA');
  const [shimmer, setShimmer] = useState<string>('NA');
  const [tension, setTension] = useState<string>('NA');

  // AI Guidance state
  const [guidance, setGuidance] = useState<string>('');

  // Limit data points to prevent performance issues
  const MAX_DATA_POINTS = 20;
  const MAX_EMOTION_DATA = 50;

  useEffect(() => {
    // Initialize socket connection with separate socket URL
    const newSocket = io(SOCKET_URL, {
      path: SOCKET_PATH,
      transports: ['polling', 'websocket'],
      // Pass JWT token if provided
      auth: accessToken ? { token: accessToken } : undefined,
      // Pass session_id in query params for session isolation
      query: sessionId ? { session_id: sessionId } : undefined
    });

    newSocket.on('connect', () => {
      console.log('Connected to voice analysis server');
      setIsConnected(true);
      const audioCapture = new AgentAudioCapture(newSocket, sessionId);
      setAgentAudioCapture(audioCapture);
    });

    newSocket.on('disconnect', () => {
      console.log('Disconnected from voice analysis server');
      setIsConnected(false);
      setIsRecording(false);
    });

    // Handle graph data (separate from emotion)
    newSocket.on('graph_data', (data: VoiceData) => {
      //console.log('Received graph data:', data);
      setVoiceData(data);

      // Update engagement level if present in data
      if (data.engagement_level) {
        setEngagementLevel(data.engagement_level);
      }

      // Update chart data arrays for graphs
      // ── When Silero VAD says no speech → push 0 so needles return to silence zone ──
      const isSpeech = data.is_speech === true;

      if (data.time && data.pitch) {
        setPitchData(prev => {
          const arr = [...prev, { time: data.time, value: isSpeech ? (data.pitch.raw ?? 0) : 0 }];
          return arr.slice(-MAX_DATA_POINTS);
        });
      }
      if (data.time && data.energy) {
        setEnergyData(prev => {
          const arr = [...prev, { time: data.time, value: isSpeech ? (data.energy.raw ?? 0) : 0 }];
          return arr.slice(-MAX_DATA_POINTS);
        });
      }
      if (data.time && data.speakingRate) {
        setSpeakingRateData(prev => {
          const arr = [...prev, { time: data.time, value: isSpeech ? (data.speakingRate.raw ?? 0) : 0 }];
          return arr.slice(-MAX_DATA_POINTS);
        });
      }

      // HNR, Shimmer, Tension
      setHnr(data.hnr ?? 'NA');
      setShimmer(data.shimmer ?? 'NA');
      setTension(data.tension ?? 'NA');
    });

    // Handle emotion data from live transcription
    newSocket.on('emotion_data', (data: { emotion: string; prob: number; transcript?: string; speaker?: string }) => {
      console.log('Received emotion data:', data);

      // Determine speaker — backend sends 'agent'; fall back gracefully
      const speaker = (data.speaker === 'customer' ? 'customer' : 'agent') as 'agent' | 'customer';

      // Always update current emotion display (even for silence)
      if (data.emotion !== 'silence') {
        setEmotion(data.emotion);
      }

      const timestamp = new Date().toISOString();
      const newEmotionData: EmotionData = {
        emotion: data.emotion,
        prob: data.prob,
        timestamp,
        speaker,
        transcript: data.transcript
      };
      setEmotionData(prev => {
        const newData = [...prev, newEmotionData];
        return newData.slice(-MAX_EMOTION_DATA);
      });

      // Add to transcriptEmotions for the sentiment analysis graphs (TimeAnalysis).
      // Rules:
      //   • Silence events  → always included (with text: ''), TimeAnalysis needs them
      //                        for graph continuity. The conversation panel (messages)
      //                        already filters out entries with empty text, so they
      //                        will never appear as bubbles in the panel.
      //   • Non-silence     → only included when there is real transcript text; also
      //                        deduplicated per-speaker to avoid identical repeat bubbles.
      const isSilence = data.emotion === 'silence';

      if (!isSilence && (!data.transcript || data.transcript.trim() === '')) return;

      setTranscriptEmotions(prev => {
        // Dedup for non-silence: skip if last entry for this speaker has identical text
        if (!isSilence) {
          const lastSame = prev.slice().reverse().find(e => e.speaker === speaker);
          if (lastSame && lastSame.text === data.transcript!.trim()) return prev;
        }

        return [
          ...prev,
          {
            emotion: data.emotion,
            timestamp,
            speaker,
            text: isSilence ? '' : data.transcript!.trim()
          }
        ];
      });
    });

    // Commented out quick response socket listener
    // newSocket.on('quick_response', (data: { suggestions: string[]; suggestion: string }) => {
    //   console.log('Received quick response:', data);
    //   if (data && data.suggestions && Array.isArray(data.suggestions)) {
    //     setQuickResponses(data.suggestions.slice(0, 3)); // Keep only latest 3
    //   } else if (data && data.suggestion) {
    //     // Fallback for single suggestion format
    //     setQuickResponses([data.suggestion]);
    //   }
    // });

    // Listen for AI guidance messages
    newSocket.on('guidance_message', (data: { guidance: string; context: string; kb: string; ticket_id: string }) => {
      console.log('[Guidance] Received guidance:', data.guidance);
      if (data && data.guidance) {
        setGuidance(data.guidance);
      }
    });

    setSocket(newSocket);

    return () => {
      // Clean up agent audio capture
      if (agentAudioCapture) {
        agentAudioCapture.stopRecording();
      }
      newSocket.disconnect();
    };
  }, [accessToken]);

  const startRecording = async () => {
    if (socket && isConnected && agentAudioCapture) {
      console.log('Starting voice recording...');

      try {
        // Start agent audio capture
        await agentAudioCapture.startRecording();

        // Emit start_recording to enable employee processing too
        socket.emit('start_recording', { session_id: sessionId });
        setIsRecording(true);
      } catch (error) {
        console.error('Failed to start agent audio recording:', error);
      }
    } else {
      console.log('Cannot start recording: socket not connected or audio capture not ready');
    }
  };

  const stopRecording = () => {
    if (socket && isConnected && agentAudioCapture) {
      console.log('Stopping voice recording...');

      // Stop agent audio capture
      agentAudioCapture.stopRecording();

      // Emit stop_recording to disable employee processing too
      socket.emit('stop_recording');
      setIsRecording(false);
    } else {
      console.log('Cannot stop recording: socket not connected');
    }
  };

  const clearData = () => {
    setPitchData([]);
    setEnergyData([]);
    setSpeakingRateData([]);
    setEmotion('Neutral');
    setEmotionData([]);
    setTranscriptEmotions([]);
    setEngagementLevel('');
  };

  const addTranscriptEmotion = (emotion: string, speaker: 'agent' | 'customer') => {
    const timestamp = new Date().toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });

    const newEmotion: TranscriptEmotionData = {
      emotion,
      timestamp,
      speaker
    };

    setTranscriptEmotions(prev => [...prev, newEmotion]);
  };

  class AgentAudioCapture {
    private socket: Socket | null = null;
    private mediaRecorder: MediaRecorder | null = null;
    private audioContext: AudioContext | null = null;
    private stream: MediaStream | null = null;
    private isRecording: boolean = false;
    private readonly sampleRate = 16000;
    private sessionId?: string;

    constructor(socket: Socket, sessionId?: string) {
      this.socket = socket;
      this.sessionId = sessionId;
    }

    async startRecording(): Promise<void> {
      try {
        // Get microphone access
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            sampleRate: this.sampleRate,
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true
          }
        });

        // Create audio context for processing
        this.audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({
          sampleRate: this.sampleRate
        });

        const source = this.audioContext.createMediaStreamSource(this.stream);

        // Create ScriptProcessorNode for real-time audio processing
        const processor = this.audioContext.createScriptProcessor(4096, 1, 1);

        processor.onaudioprocess = (event) => {
          if (!this.isRecording || !this.socket) return;

          const inputBuffer = event.inputBuffer;
          const inputData = inputBuffer.getChannelData(0);

          // Convert Float32 to Int16
          const int16Data = new Int16Array(inputData.length);
          for (let i = 0; i < inputData.length; i++) {
            const sample = Math.max(-1, Math.min(1, inputData[i]));
            int16Data[i] = sample * 32767;
          }

          // Send to backend via socket with session_id
          if (this.sessionId) {
            this.socket.emit('agent_audio_chunk', {
              session_id: this.sessionId,
              audio: int16Data.buffer
            });
          } else {
            // Fallback for backward compatibility
            this.socket.emit('agent_audio_chunk', int16Data.buffer);
          }
        };

        source.connect(processor);
        processor.connect(this.audioContext.destination);

        this.isRecording = true;
        console.log('Agent audio recording started');

      } catch (error) {
        console.error('Error starting agent audio recording:', error);
        throw error;
      }
    }

    stopRecording(): void {
      this.isRecording = false;

      if (this.stream) {
        this.stream.getTracks().forEach(track => track.stop());
        this.stream = null;
      }

      if (this.audioContext) {
        this.audioContext.close();
        this.audioContext = null;
      }

      console.log('Agent audio recording stopped');
    }
  }

  return {
    isConnected,
    isRecording,
    voiceData,
    pitchData,
    energyData,
    speakingRateData,
    emotion,
    emotionData,
    transcriptEmotions,
    startRecording,
    stopRecording,
    clearData,
    addTranscriptEmotion,
    engagement_level,
    hnr,
    shimmer,
    tension,
    guidance
    // Commented out quickResponses from return object
    // quickResponses
  };
}
