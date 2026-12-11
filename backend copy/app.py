#ai via with soniox  
import os
import json
from datetime import datetime, timedelta
import asyncio
import numpy as np
import pyodbc
# import multiprocessing
# ✅ ADD THESE 3 LINES HERE - LOAD ENVIRONMENT VARIABLES
from dotenv import load_dotenv
load_dotenv(override=True)  # This loads your .env file and overrides system vars
# Load STT Provider
STT_PROVIDER = os.getenv('STT_PROVIDER', 'azure').lower().strip()
print(f"DEBUG: Active STT Provider: {STT_PROVIDER}")

if STT_PROVIDER == 'soniox':
    soniox_key_val = os.getenv('SONIOX_API_KEY', '')
    if soniox_key_val: os.environ['SONIOX_API_KEY'] = soniox_key_val.strip()
    print(f"DEBUG: SONIOX_API_KEY loaded: {bool(os.getenv('SONIOX_API_KEY'))}")
else:
    api_key_val = os.getenv('AZURE_SPEECH_KEY', '')
    region_val = os.getenv('AZURE_SPEECH_REGION', '')
    if api_key_val: os.environ['AZURE_SPEECH_KEY'] = api_key_val.strip()
    if region_val: os.environ['AZURE_SPEECH_REGION'] = region_val.strip()
    print(f"DEBUG: AZURE_SPEECH_KEY loaded: {bool(os.getenv('AZURE_SPEECH_KEY'))}")
# # ✅ ADD THIS IMMEDIATELY
# multiprocessing.set_start_method("spawn", force=True)
from queue import Queue
from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS
from flask_socketio import SocketIO, emit
import torch
from scipy.signal import savgol_filter, find_peaks
import librosa
from collections import deque
import base64
from collections import defaultdict
import time
import tempfile
import wave
import threading
import requests
from pathlib import Path

from servicenow import search_users, get_open_tickets_by_email,close_incident_with_worknotes,create_incident_for_user
from langchain_phi_agent import analyze_and_execute
import concurrent.futures
from concurrent.futures import ThreadPoolExecutor  
import logging

# REPLACED: import whisper
if STT_PROVIDER == 'soniox':
    from soniox_transcribe import init_soniox as init_transcriber, transcribe_audio, SonioxModelManager as STTModelManager
else:
    from azure_transcribe import init_azure as init_transcriber, transcribe_audio, AzureModelManager as STTModelManager, AzureStreamingRecognizer
from transformers import AutoTokenizer, AutoModelForSequenceClassification
import mail
# In your main application file
from logger_config import get_logger
from config import PHI_API_URL, PHI_MODEL_NAME
from pii_redaction import PIIRedactor

# Initialize PII Redactor
pii_redactor = PIIRedactor()

# Production logger (async MySQL + error console)
logger = get_logger("AI_Voice_Logger")


# Development/debugging (verbose)
# debug_logger = get_debug_logger("DebugLogger")

logger.info("Production async logger started")


# ========================
# ✅ logging Setup
# ========================
logging.basicConfig(
    level=logging.DEBUG,  # 👈 Start at DEBUG so all levels are captured
    format="%(asctime)s [%(levelname)s] [%(filename)s:%(lineno)d - %(funcName)s()] %(message)s"
)


employee_recording = False


audio_thread_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="AudioProcessor")
transcription_thread_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="TranscriptionProcessor")
logger.info("Thread pools initialized: Audio=%d workers, Transcription=%d workers", 4, 2)

recording_sessions = defaultdict(lambda: {
    'agent_audio': [],
    'employee_audio': [],
    'transcript_data': [],
    'start_time': None,
    'is_recording': False
})
logger.debug("Recording sessions structure initialized")

recording_lock = threading.Lock()
parselmouth_lock = threading.Lock()
vad_lock = threading.Lock()
emotion_lock = threading.Lock()
current_session_id = None
# ========================
# ✅ Flask App Setup
# ========================
app = Flask(__name__, static_folder='../dist')
CORS(app, resources={r"/*": {"origins": "*"}}, supports_credentials=True)
socketio = SocketIO(
    app, 
    cors_allowed_origins="*",
    async_mode='threading',  # ✅ CRITICAL: Specify async mode
    ping_timeout=120,        # ✅ Increase ping timeout for long sessions (2 mins)
    ping_interval=45,        # ✅ Heartbeat interval
    upgrade=True,            # ✅ Allow WebSocket upgrade
    logger=True,             # ✅ Enable debug logging
    engineio_logger=True     # ✅ Enable engine.io logging
)
logger.info("Flask app and Socket.IO initialized")

# ========================
# ✅ Session Management Classes
# ========================
class Session:
    """Manages state for a single user session"""
    def __init__(self, session_id):
        self.session_id = session_id
        self.is_recording = False
        
        # Azure streaming recognizers
        self.agent_recognizer = None
        self.employee_recognizer = None
        
        # Audio buffers (session-specific)
        self.agent_audio_buffer = bytearray()
        self.agent_graph_buffer = bytearray()
        self.employee_audio_buffer = bytearray()
        
        # Conversation and transcript
        self.conversation_messages = []
        self.last_agent_transcript = {'transcript': ''}
        self.last_customer_transcript = {'transcript': ''}
        
        # Graph data windows
        self.pitch_window = deque([0.001] * 5, maxlen=10)
        self.energy_window = deque([0.001] * 5, maxlen=10)
        self.rate_window = deque([0.001] * 5, maxlen=10)
        self.hnr_window = deque(maxlen=5)
        self.shimmer_window = deque(maxlen=5)
        self.tension_window = deque(maxlen=5)
        self.x_counter = 0
        # 1.5-second rolling audio buffer for stable pitch/rate analysis
        # At 16kHz float32: 1.5s = 24000 samples
        self.rolling_audio = deque(maxlen=int(16000 * 1.5))
        
        # Emotion and sentiment
        self.whisper_emotion = {"emotion": "neutral", "prob": 0.0, "transcript": ""}
        
        # Recording data
        self.recording_data = {
            'agent_audio': [],
            'employee_audio': [],
            'transcript_data': [],
            'start_time': None
        }
        
        # Guidance tracking
        self.last_guidance_turn_count = 0
        
        # Per-session emotion processing
        self.audio_queue = Queue()  # Per-session BUFFER for emotion processing
        self.emotion_thread = None  # Per-session emotion thread
        self.emotion_thread_running = False
        self.transcript_buffer = []
        
        # Lock for thread safety
        self.lock = threading.Lock()
        
        logger.info(f"[Session] Created new session: {session_id}")

class SessionManager:
    """Manages multiple concurrent sessions"""
    def __init__(self):
        self.sessions = {}
        self.lock = threading.Lock()
    
    def get_session(self, session_id):
        """Get or create a session"""
        if session_id not in self.sessions:
            with self.lock:
                if session_id not in self.sessions:  # Double-check locking
                    self.sessions[session_id] = Session(session_id)
        return self.sessions[session_id]
    
    def remove_session(self, session_id):
        """Remove a session when client disconnects"""
        if session_id in self.sessions:
            with self.lock:
                if session_id in self.sessions:
                    del self.sessions[session_id]
                    logger.info(f"[SessionManager] Removed session: {session_id}")

# Initialize global session manager
session_manager = SessionManager()
logger.info("SessionManager initialized")

# ✅ Global State Variables (DEPRECATED - use SessionManager instead)
# ========================
# REMOVED: conversation_messages, last_agent_transcript, last_customer_transcript
# All state is now stored in Session objects via SessionManager
logger.debug("Global state variables DEPRECATED - using SessionManager")

ENABLE_QUICK_RESPONSES = False 

# VAD, Whisper, Emotion, and Audio Analysis Globals
try:
    model_vad, utils = torch.hub.load(repo_or_dir='snakers4/silero-vad',
                                      model='silero_vad', force_reload=False, skip_validation=True, trust_repo=True)
    (get_speech_timestamps, _, read_audio, _, _) = utils
    logger.info("Silero VAD model loaded successfully")
except Exception as e:
    logger.error("Failed to load Silero VAD model. VAD will be disabled. Error:", exc_info=True)
    model_vad = None
    get_speech_timestamps = None

sample_rate = 16000
frame_duration = 0.5
frame_samples = int(sample_rate * frame_duration)
audio_buffer = Queue() # For graph processing
logger.debug(f"Audio buffer and parameters initialized (sample_rate={sample_rate}, frame_duration={frame_duration}, frame_samples={frame_samples})")

window_size = 20
pitch_window = deque([0.001]*5, maxlen=window_size)
energy_window = deque([0.001]*5, maxlen=window_size)
rate_window = deque([0.001]*5, maxlen=window_size)
logger.debug(f"Sliding windows initialized for pitch, energy, speaking rate (window_size={window_size})")

global_stream = None
running = False
x_counter = 0

# Whisper + Emotion setup
from transformers import AutoTokenizer, AutoModelForSequenceClassification
import torch.nn.functional as F

# --- GPU/CPU selection ---
device = 'cuda' if torch.cuda.is_available() else 'cpu'
force_cpu = False # New flag to force CPU after OOM
logger.info("Using device: %s (force_cpu=%s)", device, force_cpu)



@app.route('/api/check_transcript_complexity', methods=['POST'])
def check_transcript_complexity():
    """
    Check if employee transcript is complex (contains jargon, idioms, technical terms)
    Returns: {is_complex: bool, explanation: str, complex_terms: list}
    """
    try:
        data = request.get_json()
        text = data.get('text', '').strip()
        
        if not text:
            return jsonify({
                'success': False,
                'error': 'No text provided'
            }), 400
        
        # Skip very short messages
        if len(text) < 15:
            return jsonify({
                'success': True,
                'is_complex': False,
                'reason': 'Message too short to analyze',
                'complex_terms': [],
                'explanation': ''
            })
        
        try:
            # ✅ CORRECTED: Use conversation history format like your image
            phi_response = requests.post(
                PHI_API_URL,
                headers={'Content-Type': 'application/json'},
                json={
                    "model": PHI_MODEL_NAME,
                    "messages": [
                        {
                            "role": "system",
                            "content": "You are a helpful AI assistant. answer everything in a fastest, crisp and clear way with less words"
                        },
                        {
                            "role": "user",
                            "content": f"Analyze this IT support transcript and determine if it's complex (contains jargon, idioms, technical terms). Respond in EXACTLY this format:\nCOMPLEX: [YES or NO]\nREASON: [brief 5-word reason]\nTERMS: [comma-separated complex terms, or NONE]\n\nTranscript: \"{text}\""
                        }
                    ],
                    "temperature": 0.7,
                    "max_tokens": 512
                },
                timeout=10
            )
            
            if phi_response.ok:
                phi_data = phi_response.json()
                response_text = phi_data.get("choices", [{}])[0].get("message", {}).get("content", "")
                
                logger.info(f"[COMPLEXITY CHECK] Phi-3.5 response: {response_text}")
                
                # Parse response
                is_complex = False
                reason = ""
                complex_terms = []
                
                lines = response_text.strip().split('\n')
                for line in lines:
                    if 'COMPLEX:' in line.upper():
                        is_complex = 'YES' in line.upper()
                    elif 'REASON:' in line.upper():
                        reason = line.split(':', 1)[1].strip()
                    elif 'TERMS:' in line.upper():
                        terms_str = line.split(':', 1)[1].strip()
                        if terms_str.upper() != 'NONE':
                            complex_terms = [t.strip() for t in terms_str.split(',') if t.strip()]
                
                # Generate detailed explanation if complex
                explanation = ""
                if is_complex and complex_terms:
                    explanation = generate_complexity_explanation(text, complex_terms)
                
                return jsonify({
                    'success': True,
                    'is_complex': is_complex,
                    'reason': reason if reason else 'Analysis complete',
                    'complex_terms': complex_terms,
                    'explanation': explanation
                })
            else:
                logger.error(f"[COMPLEXITY CHECK] Phi-3.5 API error: {phi_response.status_code}")
                return jsonify({
                    'success': True,
                    'is_complex': False,
                    'reason': 'API unavailable',
                    'complex_terms': [],
                    'explanation': ''
                })
                
        except requests.exceptions.Timeout:
            logger.error("[COMPLEXITY CHECK] Phi-3.5 API timeout")
            return jsonify({
                'success': True,
                'is_complex': False,
                'reason': 'Analysis timeout',
                'complex_terms': [],
                'explanation': ''
            })
        except Exception as e:
            logger.error(f"[COMPLEXITY CHECK] Exception: {e}")
            return jsonify({
                'success': True,
                'is_complex': False,
                'reason': 'Analysis error',
                'complex_terms': [],
                'explanation': ''
            })
            
    except Exception as e:
        logger.error(f"[COMPLEXITY CHECK] Error: {e}")
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500


def generate_complexity_explanation(text: str, complex_terms: list) -> str:
    """
    Generate a detailed explanation of complex terms using Phi-3.5
    """
    try:
        # ✅ CORRECTED: Use conversation history format
        phi_response = requests.post(
            PHI_API_URL,
            headers={'Content-Type': 'application/json'},
            json={
                "model": PHI_MODEL_NAME,
                "messages": [
                    {
                        "role": "system",
                        "content": "You are a helpful AI assistant. answer everything in a fastest, crisp and clear way with less words"
                    },
                    {
                        "role": "user",
                        "content": f"Explain these complex IT terms in simple language (max 50 words):\n\nOriginal text: \"{text}\"\nComplex terms: {', '.join(complex_terms)}\n\nProvide a brief explanation that clarifies what the user meant."
                    }
                ],
                "temperature": 0.7,
                "max_tokens": 512
            },
            timeout=10
        )
        
        if phi_response.ok:
            phi_data = phi_response.json()
            explanation = phi_data.get("choices", [{}])[0].get("message", {}).get("content", "").strip()
            return explanation
        else:
            return "Complex technical language detected."
            
    except Exception as e:
        logger.error(f"[EXPLANATION] Error: {e}")
        return "Complex language detected."



def simplify_transcript(text: str) -> str:
    """
    Simplifies the input transcript into easy-to-understand, literal English using Gemini API.
    Args:
        text (str): The transcript to simplify.
    Returns:
        str: The simplified transcript.
    """
    if not text or not text.strip():
        logger.debug("Received empty transcript for simplification")
        return ""
    prompt = (
        "Rewrite the following sentence in much simpler, plain, easy-to-understand English. "
        "Always rephrase and simplify the sentence, even if it is already clear. "
        "Do not echo or repeat the input verbatim. Do not invent meaning. "
        "Keep the meaning unchanged, but use fewer and simpler words.\n"
        f"Sentence: {text.strip()}"
    )
    logger.debug("SimplifyTranscript prompt prepared: %s", prompt)
    response = call_gemini_api(prompt, model_name=PHI_MODEL_NAME)
    logger.debug("SimplifyTranscript Gemini response: %s", response)

    if response:
        simplified = response.strip()
        # Remove any repeated prompt text from output
        for prefix in [prompt, f"Sentence: {text.strip()}"]:
            if simplified.lower().startswith(prefix.lower()):
                simplified = simplified[len(prefix):].strip()
        # Always return Gemini's response, even if it's the same as input
        return simplified if simplified else text.strip()
    else:
        logger.warning("Gemini API returned empty response for transcript")
    return text.strip()

@app.route('/api/simplify_transcript', methods=['POST'])
def api_simplify_transcript():
    data = request.get_json()
    text = data.get('text', '') if data else ''
    if not text or not text.strip():
        logger.warning("SimplifyTranscript API called with empty transcript.")
        return jsonify({'error': 'No transcript provided.'}), 400
    try:
        logger.info("SimplifyTranscript API called with valid text.")
        simplified = simplify_transcript(text)
        logger.debug(f"SimplifyTranscript result: {simplified[:100]}...")
        return jsonify({'simplified': simplified})
    except Exception as e:
        logger.error(f"SimplifyTranscript API error: {e}", exc_info=True)
        return jsonify({'error': str(e)}), 500



# Audio buffer for Whisper (DEPRECATED - use session.audio_queue)
BLOCK_SECONDS = 2 # Used in emotion processing

# REMOVED: BUFFER, whisper_emotion, whisper_running, whisper_thread
# All audio processing state is now per-session via Session objects

stt_model = None # Will be loaded by load_whisper_model
emotion_model = None # Will be loaded by load_emotion_model
emotion_tokenizer = AutoTokenizer.from_pretrained("SamLowe/roberta-base-go_emotions")

# class ModelManager:
#     def __init__(self):
#         self.whisper_model = None
#         self.model_lock = threading.Lock()
#         logger.debug("ModelManager initialized with empty Whisper model.")
    
#     def get_whisper_model(self):
#         if self.whisper_model is None:
#             with self.model_lock:
#                 if self.whisper_model is None:
#                     logger.info("Loading shared Whisper model...")
#                     try:
#                         self.whisper_model = whisper.load_model("base", device=device)
#                         logger.info("Shared Whisper model loaded Successfully")
#                     except Exception as e:
#                         logger.error(f"Failed to load Whisper model: {e}", exc_info=True)
#         return self.whisper_model
    
#     def transcribe_safe(self, audio_path):
#         logger.debug(f"Transcribing audio safely: {audio_path}")
#         model = self.get_whisper_model()
#         with self.model_lock:
#             try:
#                 result = model.transcribe(audio_path, language="en", fp16=False)
#                 logger.debug(f"Transcription successful. Preview: {result.get('text','')[:80]}...")
#                 return result
#             except Exception as e:
#                 logger.error(f"Transcription failed for {audio_path}: {e}", exc_info=True)
#                 raise


# Initialize shared model manager
model_manager = STTModelManager()



# ========================
# ✅ Helper Functions
# ========================


# ==================== LANGCHAIN AGENT ENDPOINTS ====================

@app.route('/api/agent/analyze', methods=['POST'])
def agent_analyze():
    """
    LangChain agent endpoint - analyzes ticket and triggers automation
    Frontend sends: ticket_number, short_description
    """
    try:
        data = request.get_json()
        
        ticket_number = data.get('ticket_number')
        short_description = data.get('short_description')
        
        if not ticket_number or not short_description:
            return jsonify({
                'success': False,
                'error': 'Missing required fields: ticket_number and short_description'
            }), 400
        
        logger.info(f"[AGENT API] Received request for ticket {ticket_number}")
        
        # ✅ Call the imported LangChain agent function
        result = analyze_and_execute(
            ticket_number=ticket_number,
            short_description=short_description
        )
        
        logger.info(f"[AGENT API] Result: {result.get('decision', {}).get('action')}")
        
        return jsonify(result), 200
        
    except Exception as e:
        logger.error(f"[AGENT API] Error: {e}")
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500


@socketio.on('agent_analyze_realtime')
def handle_agent_realtime(data):
    """
    SocketIO handler for realtime agent updates
    Frontend emits: {ticket_number, short_description}
    """
    try:
        ticket_number = data.get('ticket_number')
        short_description = data.get('short_description')
        
        if not ticket_number or not short_description:
            emit('agent_progress', {
                'status': 'error',
                'message': 'Missing required fields'
            })
            return
        
        logger.info(f"[AGENT SOCKETIO] Analyzing ticket {ticket_number}")
        
        # Step 1: Initiating
        emit('agent_progress', {
            'status': 'initiating',
            'message': 'Initializing AI Agent Analysis',
            'details': [
                'Connecting to Phi-3.5 model...',
                'Loading automation workflows...'
            ]
        })
        time.sleep(0.8)
        
        # Step 2: Analyzing
        emit('agent_progress', {
            'status': 'analyzing',
            'message': 'Analyzing Ticket with AI',
            'details': [
                f'✓ Ticket: {ticket_number}',
                f'→ Issue: {short_description[:50]}...',
                '→ Determining automation strategy...'
            ]
        })
        time.sleep(1.0)
        
        # Step 3: Execute analysis using imported function
        result = analyze_and_execute(ticket_number, short_description)
        
        # Step 4: Send results
        if result['success'] and result['decision']['triggered']:
            # Automation was triggered
            details = []
            
            # Add analysis result
            details.append(f"✓ Decision: {result['decision']['action']}")
            details.append(f"✓ Reason: {result['decision']['reason']}")
            
            # Add execution details
            if result.get('execution') and result['execution'].get('metrics'):
                metrics = result['execution']['metrics']
                
                # Format metrics nicely
                if 'space_cleared' in metrics:
                    details.append(f"→ Space Cleared: {metrics['space_cleared']}")
                    details.append(f"→ Files Removed: {metrics['temp_files_removed']}")
                elif 'config_items_updated' in metrics:
                    details.append(f"→ Configs Updated: {metrics['config_items_updated']}")
                    details.append(f"→ Cache Cleared: {metrics['cache_cleared']}")
            
            details.append(f"✓ {result['execution']['message']}")
            
            emit('agent_progress', {
                'status': 'success',
                'message': 'Automation Completed Successfully',
                'details': details,
                'result': result
            })
            
        elif result['success'] and not result['decision']['triggered']:
            # No automation needed
            emit('agent_progress', {
                'status': 'info',
                'message': 'No Automation Required',
                'details': [
                    f"ℹ {result['decision']['reason']}",
                    "This ticket doesn't match any automation workflow",
                    "Manual intervention may be required"
                ],
                'result': result
            })
            
        else:
            # Error occurred
            emit('agent_progress', {
                'status': 'error',
                'message': 'Automation Failed',
                'details': [
                    f"✗ Error: {result.get('error', 'Unknown error')}",
                    "Please check logs for details"
                ],
                'result': result
            })
            
    except Exception as e:
        logger.error(f"[AGENT SOCKETIO] Error: {e}")
        emit('agent_progress', {
            'status': 'error',
            'message': 'Agent Execution Failed',
            'details': [f'✗ {str(e)}']
        })






# Quick Response API logic
def generate_quick_responses(context: str) -> list:
    logger.debug("Entered generate_quick_responses with context length=%d", len(context) if context else 0)
    # ✅ ADD FEATURE FLAG CHECK
    if not ENABLE_QUICK_RESPONSES:
        logger.warning("Quick responses requested but feature is disabled")
        return ["Quick responses are disabled"]
    
    prompt = f'''You are assisting a live support agent. Based on the following conversation context, generate exactly 3 different short responses the agent could say next. Each response must be polite, helpful, and straight to the point—no preamble, no explanations, no disclaimers, no repetition. Each response must be a single line, no more than 10 words, and should guide the conversation forward with clarity. DO NOT mention that you are an AI, or refer to this prompt or yourself in any way.

Respond in this format:
Response 1: ...
Response 2: ...
Response 3: ...

Conversation context:{context.strip()}'''
    
    logger.debug("QuickResponses prompt prepared: %.120s...", prompt)
    suggestions = call_gemini_api(prompt, model_name=PHI_MODEL_NAME)
    logger.debug("Gemini API response received (len=%d)", len(suggestions) if suggestions else 0)
    
    responses = []
    if suggestions:
        for line in suggestions.split('\n'):
            line = line.strip()
            if line.lower().startswith('response 1:') or line.lower().startswith('response1:'):
                resp = line.split(':', 1)[1].strip()
                responses.append(resp)
            elif line.lower().startswith('response 2:') or line.lower().startswith('response2:'):
                resp = line.split(':', 1)[1].strip()
                responses.append(resp)
            elif line.lower().startswith('response 3:') or line.lower().startswith('response3:'):
                resp = line.split(':', 1)[1].strip()
                responses.append(resp)
    
    if not responses and suggestions:
        import re
        logger.warning("QuickResponses fallback triggered: Gemini did not return expected format")
        sentences = re.split(r'[.?!]+', suggestions.strip())
        for s in sentences:
            s = s.strip()
            if not s:
                continue
            words = s.split()
            if len(words) > 15:
                continue
            responses.append(s)
            if len(responses) >= 3:
                break

    if responses:
        logger.info("QuickResponses generated successfully with %d responses", len(responses))
    else:
        logger.error("QuickResponses failed to generate suggestions, returning fallback")
    return responses if responses else ["Sorry, I can't help with that."]

# ========================
# ✅ API Endpoints
# ========================

@app.route('/search', methods=['GET'])
def search_employees():
    """
    Search for employees via ServiceNow
    Frontend expects: /search?q=keyword
    Returns: JSON array of employee objects
    """
    keyword = request.args.get('q', '').strip()
    if not keyword:
        return jsonify([])
    
    try:
        # Use existing function from servicenow.py
        users = search_users(keyword)
        return jsonify(users)
    except Exception as e:
        logger.error(f"Search API error: {e}")
        return jsonify([])


# New Quick Response endpoint
@app.route('/api/quick_response', methods=['POST'])
def api_quick_response():
    logger.debug("Entered /api/quick_response endpoint")
    # ✅ ADD FEATURE FLAG CHECK
    if not ENABLE_QUICK_RESPONSES:
        logger.warning("Quick responses requested but feature is disabled")
        return jsonify({'error': 'Quick responses are disabled'}), 503
    
    data = request.get_json()
    context = data.get('context', '') if data else '' 
    if not context or len(context.strip()) < 5:
        logger.warning("Quick response API received invalid or too short context.")
        return jsonify({'suggestions': ["No valid context provided."]}), 400
    
    try:
        logger.info("Generating quick responses for context length=%d", len(context))
        suggestions = generate_quick_responses(context)
        logger.debug("Quick response API returning suggestions: %s", suggestions)
        return jsonify({'suggestions': suggestions})
    except Exception as e:
        logger.error("QuickResponse API error: %s", e, exc_info=True)
        return jsonify({'suggestions': ["Error generating quick responses."]}), 500


def to_device(tensor):
    global device
    if isinstance(tensor, torch.Tensor):
        logger.debug("Moving tensor to device: %s", device)
        return tensor.to(device)
    return tensor


def load_stt_transcriber():
    '''Initialize the selected STT transcription service'''
    try:
        if STT_PROVIDER == 'soniox':
            api_key = os.getenv("SONIOX_API_KEY")
            if not api_key:
                raise ValueError("SONIOX_API_KEY environment variable required")
            init_transcriber(api_key=api_key, language="en")
            logger.info("[Soniox] Transcriber loaded successfully")
        else:
            api_key = os.getenv("AZURE_SPEECH_KEY")
            region = os.getenv("AZURE_SPEECH_REGION")
            if not api_key or not region:
                raise ValueError("AZURE_SPEECH_KEY and AZURE_SPEECH_REGION environment variables required")
            init_transcriber(api_key=api_key, region=region, language="en-US")
            logger.info("[Azure] Transcriber loaded successfully")
    except Exception as e:
        logger.error(f"[{STT_PROVIDER.capitalize()}] Failed to load transcriber: {e}", exc_info=True)
        raise

    

# --- Genesys Cloud Endpoint ---
@app.route('/api/genesys/token', methods=['POST'])
def get_genesys_token():
    """
    Fetch Genesys Cloud Access Token using Client Credentials.
    """
    logger.debug("Entered /api/genesys/token endpoint")
    try:
        url = "https://login.aps1.pure.cloud/oauth/token"
        payload = 'grant_type=client_credentials&client_id=b49f8857-37d8-4180-adc1-3bb753d6f1c6&client_secret=G98C__xC2WeGtMqfWEZFWg7Ch8zv71RRsU5Ydi-wRgvZ7O74sSUaXyMIUuXk'
        headers = {
            'Content-Type': 'application/x-www-form-urlencoded'
        }
        response = requests.post(url, headers=headers, data=payload, timeout=10)
        
        if response.status_code == 200:
            return jsonify(response.json())
        else:
            logger.error("Genesys Token error: %s", response.text)
            return jsonify({"error": "Failed to fetch Genesys token", "details": response.text}), response.status_code
    except Exception as e:
        logger.error("Genesys token exception: %s", e, exc_info=True)
        return jsonify({"error": str(e)}), 500

@app.route('/api/genesys/call', methods=['POST'])
def make_genesys_call():
    """
    Make an outbound call using Genesys Cloud API.
    """
    logger.debug("Entered /api/genesys/call endpoint")
    data = request.get_json()
    phone_number = data.get('phoneNumber')
    
    if not phone_number:
        return jsonify({"error": "phoneNumber is required"}), 400
        
    try:
        # 1. Fetch token
        token_url = "https://login.aps1.pure.cloud/oauth/token"
        payload = 'grant_type=client_credentials&client_id=b49f8857-37d8-4180-adc1-3bb753d6f1c6&client_secret=G98C__xC2WeGtMqfWEZFWg7Ch8zv71RRsU5Ydi-wRgvZ7O74sSUaXyMIUuXk'
        token_response = requests.post(token_url, headers={'Content-Type': 'application/x-www-form-urlencoded'}, data=payload, timeout=10)
        
        if token_response.status_code != 200:
            return jsonify({"error": "Failed to fetch Genesys token", "details": token_response.text}), token_response.status_code
            
        access_token = token_response.json().get('access_token')
        
        # 2. Make call
        call_url = "https://api.aps1.pure.cloud/api/v2/conversations/calls"
        call_headers = {
            'Authorization': f'Bearer {access_token}',
            'Content-Type': 'application/json'
        }
        call_payload = {
            "phoneNumber": phone_number
        }
        
        call_response = requests.post(call_url, headers=call_headers, json=call_payload, timeout=10)
        
        if call_response.status_code in [200, 201, 202]:
            return jsonify({"success": True, "call": call_response.json()})
        else:
            logger.error("Genesys Call error: %s", call_response.text)
            return jsonify({"error": "Failed to place call", "details": call_response.json()}), call_response.status_code
            
    except Exception as e:
        logger.error("Genesys call exception: %s", e, exc_info=True)
        return jsonify({"error": str(e)}), 500

# --- KB Articles Endpoint (moved here for correct placement) ---
@app.route('/api/ai_kb_search', methods=['POST'])
def ai_kb_search():
    """
    Search KB articles using ServiceNow AI Search API.
    Expects JSON: { "searchTerm": "..." }
    Returns: { "result": ... }
    """
    logger.debug("Entered /api/ai_kb_search endpoint")
    data = request.get_json()
    # Validate required fields
    required_fields = ["rpSysId", "searchContextConfigId", "searchTerm"]
    for field in required_fields:
        if field not in data or not str(data[field]).strip():
            logger.warning("KB Search request missing field: %s", field)
            return jsonify({"error": f"Missing or empty field: {field}"}), 400

    url = "https://wiprodemo4.service-now.com/api/now/aisa/search?sysparm_limit=5"
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "X-UserToken": os.getenv("SN_X_USERTOKEN", ""),
        "X-Transaction-Source": "Interface=Web,Interface-Type=Classic Environment,Interface-Name=Core UI"
    }
    payload = {
        "rpSysId": data["rpSysId"],
        "searchContextConfigId": data["searchContextConfigId"],
        "searchTerm": data["searchTerm"]
    }
    # Use only JSESSIONID and glide_session_store cookies as per latest user example
    cookies = {
        "JSESSIONID": "38A37BEADFA800EA780D93AD89D5E23E",
        "glide_session_store": "4365DAA433A5565056E7F0B19E5C7B04"
    }
    logger.info("AI KB Search request prepared with payload=%s", json.dumps(payload))
    try:
        response = requests.post(
            url,
            headers=headers,
            json=payload,
            auth=(os.getenv("SERVICENOW_USERNAME", ""), os.getenv("SERVICENOW_PASSWORD", "")),
            cookies=cookies,
            timeout=30
        )
        logger.info("AI KB Search response status=%d", response.status_code)

        if response.status_code == 200:
            result = response.json()
            # Return only the KB article titles for UI
            titles = [item.get("title") or item.get("name") or "Untitled" for item in result.get("searchResults", [])]
            logger.debug("AI KB Search successful, titles found: %s", titles)
            return jsonify({"titles": titles})
        else:
            logger.error("AI KB Search error: %s", response.text)
            return jsonify({"error": "ServiceNow AI Search error.", "details": response.text}), response.status_code
    except Exception as e:
        logger.error("AI KB Search exception: %s", e, exc_info=True)
        return jsonify({"error": str(e)}), 500
    



# ==== Nexthink Integration (top-level imports with your others) ====
import os, base64, requests, threading
from datetime import datetime, timedelta

# ==== Config ====
NEXTHINK_BASE_URL = os.getenv("NEXTHINK_BASE_URL", "https://uxmlive.api.meta.nexthink.cloud")
NEXTHINK_CLIENT_ID = os.getenv("NEXTHINK_CLIENT_ID", "a87096c06fc74142a1c4d6aad795316c")
NEXTHINK_CLIENT_SECRET = os.getenv("NEXTHINK_CLIENT_SECRET", "CDeYBWguPb5HR3-FQJJ87rooJ9KF727i7UxWfgWUuG8_k4gjG9Q3uFGoZwpUSO6h")

class NexthinkAPI:
    def __init__(self, client_id: str, client_secret: str, base_url: str = NEXTHINK_BASE_URL):
        self.client_id = client_id
        self.client_secret = client_secret
        self.base_url = base_url.rstrip("/")
        self.access_token = None
        self.token_expires_at = None
        self._token_lock = threading.Lock()
        self.auth_header = "Basic YzYwMGY1ZTMyYzljNGVjOGJhNjA2OGVjYjY0MWExNzY6bHE3NWdTOXh6eV9CWFpNZW13bVVDY084Y1pSRnVEQWdZUWhkZWdJTHdSbENZRklrQ2FZWUdxcDJzaHZ1VFdWVQ=="

    def get_access_token(self, force_refresh: bool = False):
        with self._token_lock:
            if not force_refresh and self.access_token and self.token_expires_at:
                if datetime.now() < self.token_expires_at:
                    return self.access_token
            url = f"{self.base_url}/api/v1/token"
            headers = {"Content-Type": "application/x-www-form-urlencoded", "Authorization": self.auth_header}
            data = {"grant_type": "client_credentials", "scope": "service:integration"}
            try:
                r = requests.post(url, headers=headers, data=data, timeout=30)
                r.raise_for_status()
                j = r.json()
                self.access_token = j.get("access_token")
                expires_in = j.get("expires_in", 3600)
                self.token_expires_at = datetime.now() + timedelta(seconds=max(60, expires_in - 300))
                return self.access_token
            except Exception as e:
                logger.error(f"Nexthink token error: {e}")
                self.access_token, self.token_expires_at = None, None
                return None

    def execute_remote_action(self, action_id: str, device_ids: list, expires_in_minutes: int = 60):
        token = self.get_access_token(force_refresh=True)
        if not token:
            return {"success": False, "error": "Failed to obtain access token"}
        url = f"{self.base_url}/api/v1/act/execute"
        headers = {"Accept": "application/json", "Authorization": f"Bearer {token}", "Content-Type": "application/json"}
        body = {"remoteActionId": action_id, "devices": device_ids, "expiresInMinutes": expires_in_minutes}
        try:
            r = requests.post(url, headers=headers, json=body, timeout=30)
            r.raise_for_status()
            return {"success": True, "data": r.json()}
        except requests.exceptions.HTTPError as e:
            return {"success": False, "error": f"HTTP {e.response.status_code}: {e.response.text}", "status_code": e.response.status_code}
        except Exception as e:
            return {"success": False, "error": str(e), "status_code": getattr(e, "response", None).status_code if getattr(e, "response", None) else None}

    def check_action_status(self, request_id: str):
        token = self.get_access_token(force_refresh=True)
        if not token:
            return {"success": False, "error": "Failed to obtain access token"}
        url = f"{self.base_url}/api/v1/nql/execute"
        headers = {"Accept": "application/json", "Authorization": f"Bearer {token}", "Content-Type": "application/json"}
        body = {"queryId": "#check_execution_status", "parameters": {"target_id": request_id}}
        try:
            r = requests.post(url, headers=headers, json=body, timeout=30)
            r.raise_for_status()
            return {"success": True, "data": r.json()}
        except requests.exceptions.HTTPError as e:
            return {"success": False, "error": f"HTTP {e.response.status_code}: {e.response.text}", "status_code": e.response.status_code}
        except Exception as e:
            return {"success": False, "error": str(e)}

    def get_device_id_by_name(self, device_name: str):
        token = self.get_access_token(force_refresh=True)
        if not token:
            return None
        url = f"{self.base_url}/api/v1/nql/execute"
        headers = {"Accept": "application/json", "Authorization": f"Bearer {token}", "Content-Type": "application/json"}
        body = {"queryId": "#device_id", "parameters": {"device_name": device_name}}
        try:
            r = requests.post(url, headers=headers, json=body, timeout=30)
            r.raise_for_status()
            data = r.json()
            if data.get("data") and len(data["data"]) > 0:
                first_row = data["data"][0]
                if isinstance(first_row, list) and len(first_row) > 0:
                    return first_row[0]
                elif isinstance(first_row, dict):
                    # Try to find a UUID string in the dict values
                    for k, v in first_row.items():
                        if isinstance(v, str) and "-" in v and len(v) == 36:
                            return v
                    return list(first_row.values())[0]
            return None
        except Exception as e:
            return None

    def execute_nql_query(self, query_id: str, parameters: dict = None, raw_query: str = None):
        """Execute an NQL query via Nexthink API using Okta OAuth2 token.
        Supports named queryId or raw NQL query strings.
        Auto-retries without parameters if the query doesn't accept them (error code 103).
        """
        try:
            from langchain_phi_agent import get_nexthink_token as get_nql_token
            token = get_nql_token()
            if not token:
                return {"success": False, "error": "Failed to obtain NQL access token"}

            url = f"{self.base_url}/api/v1/nql/execute"
            headers = {
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
                "Accept": "application/json"
            }

            def _call(params_to_send):
                body = {"queryId": query_id}
                if raw_query:
                    body["query"] = raw_query
                if params_to_send:
                    body["parameters"] = params_to_send
                logger.info(f"[NEXTHINK NQL] POST {query_id} params={list(params_to_send.keys()) if params_to_send else 'none'} raw_query={bool(raw_query)}")
                return requests.post(url, headers=headers, json=body, timeout=60)

            r = _call(parameters)

            # If query doesn't accept params (code 103), retry without any params
            if r.status_code == 400 and parameters:
                try:
                    err_body = r.json()
                    if err_body.get("code") == 103:
                        logger.warning(f"[NEXTHINK NQL] Query {query_id} rejected params (code 103), retrying without params")
                        r = _call(None)
                except Exception:
                    pass

            if r.ok:
                raw = r.json()
                logger.info(f"[NEXTHINK NQL] ✓ Query {query_id} succeeded. Response keys: {list(raw.keys()) if isinstance(raw, dict) else type(raw).__name__}")

                if isinstance(raw, dict):
                    # ── Real Nexthink NQL response format ────────────────────────
                    # raw['data']    = list of lists → [[val1, val2, ...], ...]
                    # raw['headers'] = list of strings → ['device.name', 'device.entity', ...]
                    # raw['rows']    = int (just a count)
                    data_rows = raw.get("data") or []
                    headers   = raw.get("headers") or []

                    if isinstance(data_rows, list) and data_rows:
                        if headers:
                            col_names = [str(h) for h in headers]
                        else:
                            row_len   = len(data_rows[0]) if data_rows and isinstance(data_rows[0], list) else 0
                            col_names = [f"col_{i}" for i in range(row_len)]

                        if data_rows and isinstance(data_rows[0], list):
                            # array-of-arrays → list-of-dicts
                            parsed = [dict(zip(col_names, row)) for row in data_rows]
                        elif data_rows and isinstance(data_rows[0], dict):
                            # already list-of-dicts
                            parsed = data_rows
                        else:
                            parsed = [dict(zip(col_names, data_rows))]

                        logger.info(f"[NEXTHINK NQL] Parsed {len(parsed)} rows, {len(col_names)} cols. Sample: {list(parsed[0].keys())[:5]}")
                        return {"success": True, "data": parsed, "headers": headers, "raw": raw}

                    # data key is empty — wrap whole dict as single record
                    return {"success": True, "data": [raw]}

                elif isinstance(raw, list):
                    return {"success": True, "data": raw}

                return {"success": True, "data": []}


            else:
                logger.error(f"[NEXTHINK NQL] ✗ {r.status_code} - {r.text}")
                return {"success": False, "error": f"HTTP {r.status_code}: {r.text}"}
        except Exception as e:
            logger.error(f"[NEXTHINK NQL] ✗ Exception: {e}", exc_info=True)
            return {"success": False, "error": str(e)}

nexthink_client = NexthinkAPI(NEXTHINK_CLIENT_ID, NEXTHINK_CLIENT_SECRET)

# ==== Routes (add where you define other routes) ====

@app.route("/api/nexthink/token/info", methods=["GET"])
def nexthink_token_info():
    info = {
        "has_token": bool(nexthink_client.access_token),
        "expires_at": nexthink_client.token_expires_at.isoformat() if nexthink_client.token_expires_at else None,
        "is_expired": (datetime.now() > nexthink_client.token_expires_at) if nexthink_client.token_expires_at else True,
        "preview": f"{nexthink_client.access_token[:16]}..." if nexthink_client.access_token else None
    }
    return jsonify({"success": True, "token": info})

@app.route("/api/nexthink/token/refresh", methods=["POST"])
def nexthink_token_refresh():
    ok = nexthink_client.get_access_token(force_refresh=True)
    if ok:
        return jsonify({"success": True, "message": "refreshed"})
    return jsonify({"success": False, "error": "refresh failed"}), 500

@app.route("/api/nexthink/act/execute", methods=["POST"])
def nexthink_act_execute():
    data = request.get_json()
    action_id = data.get("action_id")
    device_ids = data.get("device_ids", [])
    if not action_id or not device_ids:
        return jsonify({"success": False, "error": "Missing action_id or device_ids"}), 400
    
    resolved_ids = []
    for d in device_ids:
        if "-" not in d or len(d) != 36:
            uuid = nexthink_client.get_device_id_by_name(d)
            if uuid:
                resolved_ids.append(uuid)
            else:
                return jsonify({"success": False, "error": f"Could not resolve UUID for device: {d}"}), 400
        else:
            resolved_ids.append(d)

    res = nexthink_client.execute_remote_action(action_id, resolved_ids)
    return jsonify(res)

@app.route("/api/nexthink/act/status", methods=["POST"])
def nexthink_act_status():
    data = request.get_json()
    request_id = data.get("request_id")
    if not request_id:
        return jsonify({"success": False, "error": "Missing request_id"}), 400
    res = nexthink_client.check_action_status(request_id)
    return jsonify(res)

@app.route('/api/nexthink/nql/raw', methods=['POST'])
def nexthink_nql_raw():
    """Debug endpoint: returns the RAW Nexthink NQL response without any parsing."""
    try:
        from langchain_phi_agent import get_nexthink_token as get_nql_token
        req = request.get_json(silent=True) or {}
        query_id = req.get("queryId", "#device_information_properties")
        parameters = req.get("parameters", {})

        token = get_nql_token()
        if not token:
            return jsonify({"error": "no token"}), 500

        url = f"{NEXTHINK_BASE_URL}/api/v1/nql/execute"
        headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json", "Accept": "application/json"}
        body = {"queryId": query_id}
        if parameters:
            body["parameters"] = parameters

        r = requests.post(url, headers=headers, json=body, timeout=60)
        raw = r.json() if r.headers.get("content-type", "").startswith("application/json") else r.text
        return jsonify({
            "status_code": r.status_code,
            "raw": raw,
            "type": type(raw).__name__,
            "keys": list(raw.keys()) if isinstance(raw, dict) else None,
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route('/api/nexthink/nql', methods=['POST'])
def nexthink_nql_query():
    """Execute an NQL query on Nexthink.
    Accepts: { "queryId": "#device_performance", "query": "<optional raw NQL>", "parameters": { "device_name": "..." } }
    Returns: NQL response JSON
    """
    try:
        data = request.get_json(silent=True) or {}
        query_id = data.get("queryId")
        if not query_id:
            return jsonify({"success": False, "error": "queryId is required"}), 400
        parameters = data.get("parameters", {})
        raw_query = data.get("query")  # optional raw NQL string
        result = nexthink_client.execute_nql_query(query_id, parameters, raw_query=raw_query)
        if result.get("success"):
            return jsonify(result), 200
        else:
            return jsonify(result), 500
    except Exception as e:
        logger.error(f"[NEXTHINK NQL ROUTE] Error: {e}", exc_info=True)
        return jsonify({"success": False, "error": str(e)}), 500

@app.route('/api/nexthink/clear-bin', methods=['POST'])
def nexthink_clear_bin():
    """Clear recycle bin on specified devices via Nexthink"""
    try:
        data = request.get_json()
        if not data:
            return jsonify({"success": False, "error": "No JSON data provided"}), 400
       
        device_ids = data.get('device_ids', [])
        if not device_ids:
            device_ids = data.get('devices', [])
       
        if not device_ids:
            return jsonify({
                "success": False,
                "error": "No device IDs provided. Use 'device_ids' field."
            }), 400
       
        expires_in_minutes = data.get('expires_in_minutes', 60)
       
        logger.info(f"Nexthink clear bin requested for {len(device_ids)} devices")
       
        # ✅ FIX: Use the correct action ID that works in Postman
        result = nexthink_client.execute_remote_action("empty_recycle_bin", device_ids, expires_in_minutes)
        # OR try: "clear_recycle_bin" or whatever works in your Nexthink environment
       
        if result.get('success'):
            return jsonify(result)
        else:
            return jsonify(result), 500
           
    except Exception as e:
        logger.error(f"Error in Nexthink clear bin: {e}")
        return jsonify({"success": False, "error": str(e)}), 500

@app.route('/api/nexthink/disk-cleanup', methods=['POST'])
def nexthink_disk_cleanup():
    """Execute disk cleanup on specified devices via Nexthink"""
    try:
        data = request.get_json()
        if not data:
            return jsonify({"success": False, "error": "No JSON data provided"}), 400
       
        device_ids = data.get('device_ids', [])
        if not device_ids:
            device_ids = data.get('devices', [])
       
        if not device_ids:
            return jsonify({
                "success": False,
                "error": "No device IDs provided. Use 'device_ids' field."
            }), 400
       
        expires_in_minutes = data.get('expires_in_minutes', 60)
       
        logger.info(f"Nexthink disk cleanup requested for {len(device_ids)} devices")
       
        # ✅ This should already work since it matches your Postman
        result = nexthink_client.execute_remote_action("disk_cleanup", device_ids, expires_in_minutes)
       
        if result.get('success'):
            return jsonify(result)
        else:
            return jsonify(result), 500
           
    except Exception as e:
        logger.error(f"Error in Nexthink disk cleanup: {e}")
        return jsonify({"success": False, "error": str(e)}), 500

@app.route("/api/nexthink/remote-action", methods=["POST"])
def nexthink_remote_action():
    data = request.get_json(silent=True) or {}
    action_id = data.get("action_id")
    device_ids = data.get("device_ids") or data.get("devices") or []
    if not action_id:
        return jsonify({"success": False, "error": "action_id required"}), 400
    if not isinstance(device_ids, list) or not device_ids:
        return jsonify({"success": False, "error": "device_ids (array) required"}), 400
    minutes = int(data.get("expires_in_minutes", 60))
    res = nexthink_client.execute_remote_action(action_id, device_ids, minutes)
    return (jsonify(res), 200) if res.get("success") else (jsonify(res), 500)






@app.route('/api/create_ticket', methods=['POST'])
def create_ticket():
    """
    API endpoint to create a new ServiceNow ticket for a user
    """
    email = request.args.get("email")
    if not email:
        return jsonify({"error": "Email parameter required"}), 400
    
    ticket_fields = request.json or {}
    
    # Validate required field
    if not ticket_fields.get("short_description"):
        return jsonify({"error": "short_description is required"}), 400
    
    logger.info(f"Creating ticket for {email} with fields: {ticket_fields}")
    
    result = create_incident_for_user(email, ticket_fields)
    
    if result.get("error"):
        logger.error(f"Failed to create ticket: {result}")
        return jsonify(result), 500
    
    logger.info(f"Ticket created successfully: {result.get('ticket', {}).get('number')}")
    return jsonify(result), 201



@app.route('/api/save_call_data', methods=['POST'])
def save_call_data():
    try:
        data = request.get_json()
        logger.info(f"SaveCallData: Received data for call_id: {data.get('call_id')}")
        
        # Database connection
        from database import get_db_connection
        connection = get_db_connection()
        cursor = connection.cursor()
        
        # Create table if it doesn't exist
        create_table_query = """
        IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='call_data11' AND xtype='U')
        BEGIN
            CREATE TABLE call_data11 (
                id INT IDENTITY(1,1) PRIMARY KEY,
                call_id VARCHAR(255) UNIQUE NOT NULL,
                transcript_file TEXT,
                resolution_status VARCHAR(100),
                ticket_no VARCHAR(100),
                agent_audio_file TEXT,
                emp_audio_file TEXT,
                call_time_duration VARCHAR(20),
                speaking_rate_avg DECIMAL(10,2),
                energy_avg DECIMAL(10,2),
                pitch_avg DECIMAL(10,2),
                tension_avg DECIMAL(10,2),
                hnr_avg DECIMAL(10,2),
                shimmer_avg DECIMAL(10,2),
                created_at DATETIME DEFAULT GETDATE(),
                updated_at DATETIME DEFAULT GETDATE()
            );
            CREATE INDEX idx_call_id ON call_data11 (call_id);
            CREATE INDEX idx_ticket_no ON call_data11 (ticket_no);
            CREATE INDEX idx_created_at ON call_data11 (created_at);
        END
        """
        
        cursor.execute(create_table_query)
        connection.commit()
        logger.info("SaveCallData: Table call_data11 verified/created")
        
        # Extract values
        call_id = data.get('call_id')
        transcript_file = data.get('transcript_file')
        resolution_status = data.get('resolution_status')
        ticket_no = data.get('ticket_no')
        agent_audio_file = data.get('agent_audio_file')
        emp_audio_file = data.get('emp_audio_file')
        call_time_duration = data.get('call_time_duration')
        speaking_rate_avg = data.get('speaking_rate_avg')
        energy_avg = data.get('energy_avg')
        pitch_avg = data.get('pitch_avg')
        tension_avg = data.get('tension_avg')
        hnr_avg = data.get('hnr_avg')
        shimmer_avg = data.get('shimmer_avg')

        # Strategy: Try UPDATE first, if no rows affected, then INSERT
        
        update_query = """
        UPDATE call_data11 SET
            transcript_file = ?,
            resolution_status = ?,
            ticket_no = ?,
            agent_audio_file = ?,
            emp_audio_file = ?,
            call_time_duration = ?,
            speaking_rate_avg = ?,
            energy_avg = ?,
            pitch_avg = ?,
            tension_avg = ?,
            hnr_avg = ?,
            shimmer_avg = ?,
            updated_at = GETDATE()
        WHERE call_id = ?
        """
        
        cursor.execute(update_query, (
            transcript_file, resolution_status, ticket_no,
            agent_audio_file, emp_audio_file, call_time_duration,
            speaking_rate_avg, energy_avg, pitch_avg, tension_avg, hnr_avg, shimmer_avg,
            call_id
        ))
        
        if cursor.rowcount == 0:
            # No row updated, so INSERT
            insert_query = """
            INSERT INTO call_data11 
            (call_id, transcript_file, resolution_status, ticket_no, 
             agent_audio_file, emp_audio_file, call_time_duration,
             speaking_rate_avg, energy_avg, pitch_avg, tension_avg, hnr_avg, shimmer_avg)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """
            cursor.execute(insert_query, (
                call_id, transcript_file, resolution_status, ticket_no,
                agent_audio_file, emp_audio_file, call_time_duration,
                speaking_rate_avg, energy_avg, pitch_avg, tension_avg, hnr_avg, shimmer_avg
            ))
            logger.info(f"SaveCallData: Inserted new record for call_id: {call_id}")
        else:
            logger.info(f"SaveCallData: Updated existing record for call_id: {call_id}")

        connection.commit()
        cursor.close()
        connection.close()
        
        # Return success response
        return jsonify({
            'success': True,
            'message': 'Call data saved successfully',
            'call_id': call_id
        }), 200
        
    except Exception as e:
        logger.error(f'SaveCallData Error: {str(e)}')
        import traceback
        logger.error(f'SaveCallData Traceback: {traceback.format_exc()}')
        return jsonify({'success': False, 'error': str(e)}), 500







@app.route('/api/kb_articles', methods=['POST'])
def fetch_kb_articles():
    """
    Fetch KB articles using ServiceNow AI Search API (same logic as KB_articles.py).
    Expects JSON: { "searchTerm": "..." }
    Returns: { "articles": [...] }
    """
    import re
    from requests.auth import HTTPBasicAuth
    data = request.get_json()
    search_term = data.get('searchTerm', '').strip() if data else ''
    if not search_term:
        return jsonify({"error": "No searchTerm provided."}), 400
    logger.info(f"[KB API] Received searchTerm: '{search_term}'")

    SN_INSTANCE = os.getenv("SN_INSTANCE", "wiprodemo4")
    SN_USERNAME = os.getenv("SERVICENOW_USERNAME", "")
    SN_PASSWORD = os.getenv("SERVICENOW_PASSWORD", "")
    RP_SYS_ID = os.getenv("SN_RP_SYS_ID", "3f1dd0320a0a0b99000a53f7604a2ef9")
    SEARCH_CONTEXT_CONFIG_ID = os.getenv("SN_SEARCH_CONTEXT_CONFIG_ID", "2056f9de67621010b3d782f45685efd0")
    X_USERTOKEN = os.getenv("SN_X_USERTOKEN", "")
    X_TRANSACTION_SOURCE = "Interface=Web,Interface-Type=Classic Environment,Interface-Name=Core UI"

    url = f"https://{SN_INSTANCE}.service-now.com/api/now/aisa/search?sysparm_limit=5"
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "X-UserToken": X_USERTOKEN,
        "X-Transaction-Source": X_TRANSACTION_SOURCE
    }
    body = {
        "rpSysId": RP_SYS_ID,
        "searchContextConfigId": SEARCH_CONTEXT_CONFIG_ID,
        "searchTerm": search_term
    }
    try:
        response = requests.post(
            url,
            headers=headers,
            json=body,
            auth=HTTPBasicAuth(SN_USERNAME, SN_PASSWORD),
            timeout=20
        )
        logger.info(f"[KB AI Search] Status Code: {response.status_code}")
        result = response.json()
        search_results = result.get("result", {}).get("search", {}).get("searchResults", [])
        articles = []
        for item in search_results[:3]:
            title_raw = item.get("title", "No Title")
            title = re.sub(r"</?highlight>", "", title_raw, flags=re.IGNORECASE)
            content = "No Content"
            category = "Unknown"
            for col in item.get("columns", []):
                field_name = col.get("fieldName")
                if field_name == "text" and col.get("value"):
                    content = col["value"]
                elif field_name == "description" and content == "No Content":
                    content = col["value"]
                elif field_name == "short_description" and content == "No Content":
                    content = col["value"]
                elif field_name == "kb_category":
                    category = col.get("displayValue", "Unknown")
            articles.append({
                "title": title,
                "content": content,
                "category": category
            })
        return jsonify({"articles": articles})
    except Exception as e:
        logger.error(f"[KB AI Search] Exception: {e}", exc_info=True)
        return jsonify({"error": str(e)}), 500

def load_emotion_model():
    global emotion_model, device
    try:
        logger.info(f"[INFO] Loading Emotion model to {device}...")
        emotion_model = AutoModelForSequenceClassification.from_pretrained("SamLowe/roberta-base-go_emotions").to(device)
        emotion_model.eval()
        logger.info("[INFO] Emotion model loaded.")
    except Exception as e:
        logger.error(f"[ERROR] Failed to load emotion model. Emotion detection will be disabled. Error: {e}", exc_info=True)
        emotion_model = None

# Load models at startup
load_stt_transcriber()
load_emotion_model()

def recognize_emotion(text):
    global emotion_model, device, force_cpu
    if not text.strip():
        return "neutral", 0.0
    try:
        inputs = emotion_tokenizer(text, return_tensors="pt", truncation=True, padding=True)
        # Check if we need to force CPU for emotion model
        if force_cpu and device != 'cpu':
            logger.warning("⚠️ Force CPU for emotion model is active, reloading model to CPU...")
            device = 'cpu'
            emotion_model = AutoModelForSequenceClassification.from_pretrained("SamLowe/roberta-base-go_emotions").to(device)
            emotion_model.eval()
        inputs = {k: v.to(device) for k, v in inputs.items()}
        with emotion_lock:
            with torch.no_grad():
                logits = emotion_model(**inputs).logits
                probs = F.softmax(logits, dim=1)
            top_prob, top_idx = torch.max(probs, dim=1)
            label = emotion_model.config.id2label[top_idx.item()]
            confidence = top_prob.item()
        if confidence < 0.6: # Confidence threshold
            return "neutral", confidence
        return label, confidence
    except RuntimeError as e:
        if 'CUDA out of memory' in str(e):
            logger.warning("⚠️ CUDA OOM in emotion model, switching to CPU...")
            torch.cuda.empty_cache()
            device = 'cpu'
            force_cpu = True # Set flag to remember
            load_emotion_model() # Reload model to CPU
            return recognize_emotion(text) # Retry with CPU
        logger.error(f"⚠️ Emotion detection error: {e}", exc_info=True)
        return "error", 0.0
    except Exception as e:
        logger.error(f"⚠️ General error in emotion detection: {e}", exc_info=True)
        return "error", 0.0

def whisper_audio_callback(indata, frames, time_info, status):
    if status:
        logger.warning(f"⚠️ Whisper audio callback status: {status}")
    BUFFER.put(indata.copy())

def start_whisper_emotion():
    global whisper_running, whisper_thread
    if not whisper_running:
        whisper_running = True
        whisper_thread = threading.Thread(target=whisper_emotion_loop, daemon=True)
        whisper_thread.start()
        logger.info("[Whisper] Emotion analysis started.")

def stop_whisper_emotion():
    global whisper_running
    whisper_running = False
    if whisper_thread and whisper_thread.is_alive():
        whisper_thread.join(timeout=5)
        if whisper_thread.is_alive():
            logger.warning("[Whisper] Emotion analysis thread did not terminate gracefully.")
    logger.info("[Whisper] Emotion analysis stopped.")

# ──────────────────────────────────────────────────────────────────────────────
# Audio feature extraction
# ──────────────────────────────────────────────────────────────────────────────

def compute_pitch(audio: np.ndarray) -> float:
    """
    Return the median voiced F0 (Hz) using the YIN algorithm.
    Falls back to 0.001 on silence or estimation failure.
    Typical voiced speech: 85–255 Hz (male 85–180, female 165–255).
    """
    if np.max(np.abs(audio)) < 0.01:
        return 0.001
    try:
        audio_f = audio.astype(np.float32)
        # yin expects normalised float32
        audio_f = audio_f / (np.max(np.abs(audio_f)) + 1e-9)
        f0 = librosa.yin(
            audio_f,
            fmin=librosa.note_to_hz('C2'),   # ~65 Hz  – lowest voiced pitch
            fmax=librosa.note_to_hz('C7'),   # ~2093 Hz – above highest voice
            sr=sample_rate,
            frame_length=2048,
            hop_length=512,
        )
        voiced = f0[(f0 > 80) & (f0 < 400)]   # keep realistic F0 range
        if len(voiced) == 0:
            return 0.001
        return float(np.median(voiced))
    except Exception:
        return 0.001


def compute_energy(audio: np.ndarray) -> float:
    """RMS energy — unchanged (already correct)."""
    return float(np.sqrt(np.mean(audio.astype(np.float32) ** 2)))


def compute_speaking_rate(audio: np.ndarray, sr: int = 16000) -> float:
    """
    Estimate speaking rate (WPM) using librosa.onset_detect().
    Onsets correspond to syllable nuclei far more reliably than raw RMS peaks.
    Assumes an average of 1.4 syllables / word (typical English).
    """
    duration_s = len(audio) / sr
    if duration_s < 0.1 or np.max(np.abs(audio)) < 0.01:
        return 0.001
    try:
        audio_f = audio.astype(np.float32)
        audio_f = audio_f / (np.max(np.abs(audio_f)) + 1e-9)
        hop_length = 256   # ~16 ms at 16 kHz
        # onset_detect returns frame indices; unit='time' gives seconds
        onset_times = librosa.onset.onset_detect(
            y=audio_f,
            sr=sr,
            hop_length=hop_length,
            backtrack=True,
            units='time',
        )
        # Filter onsets too close together (< 80 ms) — merge micro-events
        MIN_ONSET_GAP = 0.08   # seconds
        if len(onset_times) > 1:
            filtered = [onset_times[0]]
            for t in onset_times[1:]:
                if t - filtered[-1] >= MIN_ONSET_GAP:
                    filtered.append(t)
            onset_times = filtered
        syllables = len(onset_times)
        if syllables == 0:
            return 0.001
        words   = syllables / 1.4
        minutes = duration_s / 60.0
        wpm     = words / minutes
        return float(np.clip(wpm, 60.0, 220.0))
    except Exception:
        return 0.001





def trigger_guidance(session_id):
    """Trigger AI guidance for a specific session (matching old working implementation)"""
    session = session_manager.get_session(session_id)
    
    try:
        logger.info(f"[Guidance] Session {session_id}: trigger_guidance called")
        
        # Get last 5 conversation turns (Agent/Employee only)
        last_5 = [m for m in session.conversation_messages if m.get('sender') in ['Agent', 'Employee']][-5:]
        
        if not last_5:
            logger.debug(f"[Guidance] Session {session_id}: No messages for guidance")
            return
        
        context = '\n'.join([f"{m['sender']}: {m['text']}" for m in last_5])
        logger.info(f"[Guidance] Session {session_id}: Context (first 150 chars): {context[:150]}...")
        
        # Use last employee message as KB search term (matching old implementation)
        emp_msgs = [m['text'] for m in reversed(last_5) if m.get('sender') == 'Employee']
        search_term = emp_msgs[0] if emp_msgs else ""
        ticket_id = "unknown"
        
        # Fetch KB article (using the old fetch logic inline)
        kb_content = None
        try:
            import requests
            from requests.auth import HTTPBasicAuth
            SN_INSTANCE = os.getenv("SN_INSTANCE", "wiprodemo4")
            SN_USERNAME = os.getenv("SERVICENOW_USERNAME", "")
            SN_PASSWORD = os.getenv("SERVICENOW_PASSWORD", "")
            RP_SYS_ID = os.getenv("SN_RP_SYS_ID", "3f1dd0320a0a0b99000a53f7604a2ef9")
            SEARCH_CONTEXT_CONFIG_ID = os.getenv("SN_SEARCH_CONTEXT_CONFIG_ID", "2056f9de67621010b3d782f45685efd0")
            X_USER_TOKEN = os.getenv("SN_X_USERTOKEN", "")
            X_TRANSACTION_SOURCE = "Interface=Web,Interface-Type=Classic Environment,Interface-Name=Core UI"
            
            url = f"https://{SN_INSTANCE}.service-now.com/api/now/ai/search?sysparm_limit=5"
            headers = {
                "Content-Type": "application/json",
                "Accept": "application/json",
                "X-UserToken": X_USER_TOKEN,
                "X-Transaction-Source": X_TRANSACTION_SOURCE
            }
            body = {
                "rpSysId": RP_SYS_ID,
                "searchContextConfigId": SEARCH_CONTEXT_CONFIG_ID,
                "searchTerm": search_term or "general"
            }
            
            response = requests.post(url, headers=headers, json=body, 
                                   auth=HTTPBasicAuth(SN_USERNAME, SN_PASSWORD), timeout=10)
            result = response.json()
            search_results = result.get("result", {}).get("search", {}).get("searchResults", [])
            
            if search_results:
                item = search_results[0]
                for col in item.get("columns", []):
                    if col.get("fieldName") == "text" and col.get("value"):
                        kb_content = col["value"]
                        break
                        
        except Exception as e:
            logger.warning(f"[Guidance] KB fetch error: {e}")
            kb_content = None
        
        # Create prompt (EXACT match to old working version)
        prompt = f'''You are a technical support assistant. Based on the following conversation and the provided knowledge base article, give one actionable technical guidance or tip that would help the agent handle the situation. Be concise, specific, and do not repeat the conversation.

Conversation (last 5 turns):
{context}

Knowledge Base Article for context:
{kb_content or "No KB content found."}

Guidance:'''
        
        logger.info(f"[Guidance] Session {session_id}: Calling call_gemini_api...")
        
        # Call Phi-3.5 using the CORRECT function (not analyze_and_execute!)
        guidance = call_gemini_api(prompt, model_name=PHI_MODEL_NAME)
        
        if guidance and guidance.strip():
            logger.info(f"[Guidance] Session {session_id}: Got response (first 100 chars): {guidance[:100]}")
            socketio.emit('guidance_message', {
                'guidance': guidance.strip(),
                'context': context,
                'kb': kb_content or "",
                'ticket_id': ticket_id
            }, room=session_id)
            logger.info(f"[Guidance] Session {session_id}: Emitted guidance successfully")
        else:
            logger.warning(f"[Guidance] Session {session_id}: Empty response from Phi-3.5")
            socketio.emit('guidance_message', {
                'guidance': "No guidance available",
                'context': context,
                'kb': kb_content or "",
                'ticket_id': ticket_id
            }, room=session_id)
            
    except Exception as e:
        logger.error(f"[Guidance] Session {session_id}: Error: {e}", exc_info=True)

def normalize(val, min_val, max_val):
    if max_val == min_val:
        return 0
    return min(max(0, ((val - min_val) / (max_val - min_val) * 100)), 100)

def get_latest_whisper_emotion():
    return whisper_emotion.get("emotion", "neutral"), whisper_emotion.get("prob", 0.0), whisper_emotion.get("transcript", "")

def call_gemini_api(prompt, model_name=PHI_MODEL_NAME, retries=3, delay=5):
    # Use your hosted API endpoint instead of Gemini
    url = PHI_API_URL
    
    headers = {"Content-Type": "application/json"}
    
    # Format the data for OpenAI-compatible chat completions API
    data = {
        "model": model_name,
        "messages": [
            {"role": "system", "content": "You are a helpful AI assistant. Answer everything in a fastest, crisp and clear way with less words"},
            {"role": "user", "content": prompt}
        ],
        "temperature": 0.7,
        "max_tokens": 512
    }
    
    for attempt in range(retries):
        try:
            response = requests.post(url, headers=headers, json=data, timeout=90)
            
            logger.debug(f"[Phi API Debug] Request to {url}")
            logger.debug(f"[Phi API Debug] Request Payload: {json.dumps(data, indent=2)}")
            logger.debug(f"[Phi API Debug] Response Status Code: {response.status_code}")
            logger.debug(f"[Phi API Debug] Response Headers: {response.headers}")
            logger.debug(f"[Phi API Debug] Raw Response Body: {response.text}")

            if response.status_code != 200:
                logger.error(f"[Phi] Non-200 status for {model_name}: {response.status_code}")
                logger.error(response.text)
                if 400 <= response.status_code < 500:
                    logger.error(f"[Phi] Client error ({response.status_code}), not retrying.")
                    return None
                time.sleep(delay)
                continue
            
            result = response.json()
            
            # Parse OpenAI-compatible response format
            choices = result.get("choices", [])
            if choices and "message" in choices[0]:
                content = choices[0]["message"].get("content", "")
                if content:
                    return content.strip()

            logger.warning(f"[Phi] No valid response structure for {model_name}. Full result: {json.dumps(result, indent=2)}")
            return None
            
        except requests.exceptions.RequestException as e:
            logger.error(f"[Phi] Attempt {attempt + 1}/{retries} failed for {model_name}:", e)
            time.sleep(delay)
        except json.JSONDecodeError as e:
            logger.error(f"[Phi] JSON decoding error: {e}. Response text: {response.text}")
            return None
    
    return None


def update_quick_response(transcript: str, emotion: str, prob: float) -> None:
    # ✅ ADD FEATURE FLAG CHECK AT THE TOP
    if not ENABLE_QUICK_RESPONSES:
        logger.info("[QuickResponse] Feature disabled via ENABLE_QUICK_RESPONSES flag")
        return
        
    if not transcript or len(transcript.strip()) < 5 or (emotion == "neutral" and (prob is None or prob < 0.95)):
        return
    
    try:
        optimized_prompt = f'''You are assisting a live support agent. Based on the latest customer message in the transcript, generate exactly 3 different short responses the agent could say next. Each response must be polite, helpful, and straight to the point—no preamble, no explanations, no disclaimers, no repetition. Each response must be a single line, no more than 10 words, and should guide the conversation forward with clarity. DO NOT mention that you are an AI, or refer to this prompt or yourself in any way.

Respond in this format:
Response 1: ...
Response 2: ...
Response 3: ...

Transcript:{transcript.strip()}'''

        logger.info("[QuickResponse] Generating 3 agent responses...")
        suggestions = call_gemini_api(optimized_prompt, model_name=PHI_MODEL_NAME)
        
        responses = []
        
        # Parse OpenAI-compatible response format
        if suggestions:
            for line in suggestions.split('\n'):
                orig_line = line
                line = line.strip()
                
                if line.lower().startswith('response 1:') or line.lower().startswith('response1:'):
                    resp = line.split(':', 1)[1].strip()
                    responses.append(resp)
                elif line.lower().startswith('response 2:') or line.lower().startswith('response2:'):
                    resp = line.split(':', 1)[1].strip()
                    responses.append(resp)
                elif line.lower().startswith('response 3:') or line.lower().startswith('response3:'):
                    resp = line.split(':', 1)[1].strip()
                    responses.append(resp)
        
        # Fallback: try to split sentences if not formatted
        if not responses:
            import re
            sentences = re.split(r'[.?!]+', suggestions.strip())
            for s in sentences:
                s = s.strip()
                if not s:
                    continue
                words = s.split()
                if len(words) > 15:
                    continue
                responses.append(s)
                if len(responses) >= 3:
                    break
        
        # Filter out meta-phrases and long responses
        meta_phrases = ["ai assistant", "based on", "responding to", "here's", "here is", "as an ai", 
                       "as your ai", "as a call center agent", "output only", "generate", "instruction",
                       "preamble", "meta-response", "sure!", "if you do not understand", "i am an ai"]
        
        filtered = []
        for resp in responses:
            resp_line = resp.split('\n')[0].strip()
            words = resp_line.split()
            if len(words) > 10:
                resp_line = ' '.join(words[:10])
            
            lowered = resp_line.lower()
            if any(phrase in lowered for phrase in meta_phrases) or resp_line.strip().startswith('a single line') or not resp_line:
                continue
            filtered.append(resp_line)
        
        if not suggestions:
            logger.warning("[QuickResponse] No output from Gemini. Emitting placeholder.")
            socketio.emit('quick_response', {'suggestions': ["No suggestions from Gemini"], 'suggestion': "No suggestions from Gemini"})
        elif not filtered:
            logger.warning("[QuickResponse] No direct answers found. Sending fallback message.")
            socketio.emit('quick_response', {'suggestions': ["Sorry, I can't help with that."], 'suggestion': "Sorry, I can't help with that."})
        else:
            logger.info("[QuickResponse] Suggestions accepted:")
            for idx, s in enumerate(filtered, 1):
                logger.info(f" \"{s}\"")
            socketio.emit('quick_response', {'suggestions': filtered, 'suggestion': ' | '.join(filtered)})
            
    except Exception as e:
        logger.error(f"[QuickResponse] Error: {e}")
        socketio.emit('quick_response', {'suggestions': [], 'suggestion': ""})



# ========================
# ✅ API Endpoints
# ========================

# Serve static files from the 'dist' directory
@app.route('/', defaults={'path': ''})
@app.route('/<path:path>')
def serve(path):
    if path != "" and os.path.exists(app.static_folder + '/' + path):
        return send_from_directory(app.static_folder, path)
    else:
        return send_from_directory(app.static_folder, 'index.html')

@app.route('/api/status')
def status():
    return jsonify({"status": "running"})

@app.route("/api/transcript", methods=["POST"])
def receive_transcript():
    data = request.json
    session_id = request.args.get('session_id') or (data.get('session_id') if data else None)
    
    if not session_id:
        return jsonify({"error": "session_id required"}), 400
    
    if data:
        session = session_manager.get_session(session_id)
        session.conversation_messages.append(data)
        return jsonify({"status": "Message received"}), 200
    return jsonify({"error": "No data received"}), 400

@app.route("/api/transcript", methods=["GET"])
def get_transcript():
    session_id = request.args.get('session_id')
    
    if not session_id:
        return jsonify({"error": "session_id required"}), 400
    
    session = session_manager.get_session(session_id)
    return jsonify(session.conversation_messages)

@app.route("/api/generate_summary", methods=["POST"])
def generate_summary():
    data = request.get_json()
    conversation_text = data.get('conversation', '') if data else ''
    
    if not conversation_text or len(conversation_text.strip()) < 10:
        return jsonify({"summary": "No meaningful conversation to summarize."})
    
    prompt = (
    "Analyze the following conversation and provide a summary in exactly 4 bullet points. "
    "Focus on: (1) main topic/issue discussed, (2) key points raised, "
    "(3) resolution or outcome, (4) overall tone/sentiment. "
    "Keep each point to one concise sentence:\n\n"
    f"{conversation_text}\n\n"
    "Format as:\n"
    "• [Main topic]\n"
    "• [Key points]\n" 
    "• [Resolution/outcome]\n"
    "• [Tone/sentiment]"
    )
    
    try:
        logger.info(f"[Summary] Generating summary for conversation:\n{conversation_text}")
        summary_text = call_gemini_api(prompt, model_name=PHI_MODEL_NAME) 
        if summary_text:
            logger.info(f"[Summary] Generated summary: {summary_text}")
            return jsonify({"summary": summary_text})
        else:
            logger.warning("[Summary] call_gemini_api returned None for summary generation.")
            return jsonify({"summary": "Failed to generate summary."}), 500
    except Exception as e:
        logger.error(f"[Summary] Error during summary generation: {e}")
        return jsonify({"error": str(e)}), 500

@app.route("/api/summary", methods=["GET"])
def get_summary():
    # Get session_id from query parameter
    session_id = request.args.get('session_id')
    
    if not session_id:
        logger.warning("[Summary] No session_id provided.")
        return jsonify({"error": "session_id parameter required"}), 400
    
    session = session_manager.get_session(session_id)
    
    if not session.conversation_messages:
        logger.warning(f"[Summary] No conversation messages for session {session_id}.")
        return jsonify({"summary": "No conversation to summarize."})
    
    conversation_text = "\n".join([
        f"{msg['sender']}: {msg['text']}" for msg in session.conversation_messages
    ])
    
    prompt = (
        "Summarize the following conversation between an agent and an employee in **exactly three concise lines**:\n\n"
        f"{conversation_text}"
    )
    
    try:
        logger.info(f"[Summary] Generating summary for session {session_id}")
        summary_text = call_gemini_api(prompt, model_name=PHI_MODEL_NAME) 
        if summary_text:
            logger.info(f"[Summary] Generated summary for session {session_id}: {summary_text}")
            return jsonify({"summary": summary_text})
        else:
            logger.warning(f"[Summary] call_gemini_api returned None for session {session_id}.")
            return jsonify({"summary": "Failed to generate summary."}), 500
    except Exception as e:
        logger.error(f"[Summary] Error for session {session_id}: {e}")
        return jsonify({"error": str(e)}), 500

@app.route('/api/conversation', methods=['GET'])
def get_conversation():
    # Get session_id from query parameter
    session_id = request.args.get('session_id')
    
    if not session_id:
        logger.warning("[Conversation] No session_id provided.")
        return jsonify({'error': 'session_id parameter required'}), 400
    
    session = session_manager.get_session(session_id)
    
    # Build transcript from session conversation messages
    agent_msgs = [m['text'] for m in session.conversation_messages if m.get('sender') == 'Agent']
    employee_msgs = [m['text'] for m in session.conversation_messages if m.get('sender') == 'Employee']
    
    return jsonify({
        'agent_chat': ' '.join(agent_msgs),
        'customer_chat': ' '.join(employee_msgs)
    })

# Gowtham's code for Issue Complexity Prediction
@app.route('/api/predict_severity', methods=['POST'])
def predict_severity():
    data = request.get_json()
    conversation = data.get('conversation', '')
    if not conversation or len(conversation.strip()) < 5:
        logger.warning("[Severity] No valid conversation provided.")
        return jsonify({"error": "No valid conversation provided."}), 400

    logger.info("[Severity] Predicting issue severity...")
    severity = get_issue_severity(conversation)
    logger.info(f"[Severity] Predicted severity: {severity}")
    return jsonify({"severity": severity})

def get_issue_severity(conversation):
    try:
        prompt = (
            "You are an expert support assistant. "
            "Analyze the following conversation between an agent and an employee. "
            "Based on the conversation only, classify the severity of the employee's issue as 'low', 'medium', or 'high'. "
            "Respond with only one word: low, medium, or high.\n\n"
            "Conversation:\n"
            f"{conversation.strip()}"
        )
        response = call_gemini_api(prompt, model_name=PHI_MODEL_NAME)
        if response:
            for word in ['low', 'medium', 'high']:
                if word in response.lower():
                    logger.debug(f"[Severity] Matched severity: {word}")
                    return word
        logger.warning("[Severity] Could not determine severity, returning 'unknown'.")
        return "unknown"
    except Exception as e:
        logger.error(f"[Severity] Error while predicting severity: {e}")
        return "unknown"



# ========================
# ✅ Escalation System
# ========================

# In-memory escalation store (persists for the server lifetime)
escalations_store = []  # List of escalation dicts
escalations_lock = threading.Lock()

MANAGER_EMAIL = "ravula.reddy3@lwpcoe.com"
MANAGER_ROOM = f"manager_{MANAGER_EMAIL}"

def init_db_escalations():
    global escalations_store
    try:
        from database import get_db_connection
        import json
        
        connection = get_db_connection()
        cursor = connection.cursor()
        
        create_table_query = """
        IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='escalations' AND xtype='U')
        BEGIN
            CREATE TABLE escalations (
                id VARCHAR(255) PRIMARY KEY,
                session_id VARCHAR(255),
                agent_name VARCHAR(255),
                agent_email VARCHAR(255),
                ticket_id VARCHAR(255),
                employee_name VARCHAR(255),
                employee_email VARCHAR(255),
                risk_level VARCHAR(100),
                conversation_snippet NVARCHAR(MAX),
                conversation_messages NVARCHAR(MAX),
                timestamp VARCHAR(100),
                status VARCHAR(50),
                chat_messages NVARCHAR(MAX),
                created_at DATETIME DEFAULT GETDATE(),
                updated_at DATETIME DEFAULT GETDATE()
            );
            CREATE INDEX idx_esc_ticket_id ON escalations (ticket_id);
            CREATE INDEX idx_esc_status ON escalations (status);
        END
        """
        cursor.execute(create_table_query)
        connection.commit()
        
        select_query = "SELECT id, session_id, agent_name, agent_email, ticket_id, employee_name, employee_email, risk_level, conversation_snippet, conversation_messages, timestamp, status, chat_messages FROM escalations"
        cursor.execute(select_query)
        rows = cursor.fetchall()
        
        loaded_escalations = []
        for row in rows:
            if isinstance(row, dict):
                row_dict = row
            else:
                try:
                    row_dict = {
                        'id': row.id,
                        'session_id': row.session_id,
                        'agent_name': row.agent_name,
                        'agent_email': row.agent_email,
                        'ticket_id': row.ticket_id,
                        'employee_name': row.employee_name,
                        'employee_email': row.employee_email,
                        'risk_level': row.risk_level,
                        'conversation_snippet': row.conversation_snippet,
                        'conversation_messages': row.conversation_messages,
                        'timestamp': row.timestamp,
                        'status': row.status,
                        'chat_messages': row.chat_messages
                    }
                except AttributeError:
                    row_dict = {
                        'id': row[0],
                        'session_id': row[1],
                        'agent_name': row[2],
                        'agent_email': row[3],
                        'ticket_id': row[4],
                        'employee_name': row[5],
                        'employee_email': row[6],
                        'risk_level': row[7],
                        'conversation_snippet': row[8],
                        'conversation_messages': row[9],
                        'timestamp': row[10],
                        'status': row[11],
                        'chat_messages': row[12]
                    }
            
            conversation_messages = []
            if row_dict.get('conversation_messages'):
                try:
                    conversation_messages = json.loads(row_dict['conversation_messages'])
                except Exception as e:
                    logger.error(f"Error parsing conversation_messages: {e}")
            
            chat_messages = []
            if row_dict.get('chat_messages'):
                try:
                    chat_messages = json.loads(row_dict['chat_messages'])
                except Exception as e:
                    logger.error(f"Error parsing chat_messages: {e}")
                    
            escalation = {
                'id': row_dict['id'],
                'session_id': row_dict['session_id'],
                'agent_name': row_dict['agent_name'],
                'agent_email': row_dict['agent_email'],
                'ticket_id': row_dict['ticket_id'],
                'employee_name': row_dict['employee_name'],
                'employee_email': row_dict['employee_email'],
                'risk_level': row_dict['risk_level'],
                'conversation_snippet': row_dict['conversation_snippet'],
                'conversation_messages': conversation_messages,
                'timestamp': row_dict['timestamp'],
                'status': row_dict['status'],
                'chat_messages': chat_messages
            }
            loaded_escalations.append(escalation)
            
        with escalations_lock:
            escalations_store.clear()
            escalations_store.extend(loaded_escalations)
            
        logger.info(f"Loaded {len(loaded_escalations)} escalations from database.")
        connection.close()
    except Exception as e:
        logger.error(f"Failed to initialize and load escalations from database: {e}", exc_info=True)

# Initialize database table and load escalations at module import time
init_db_escalations()


@app.route('/api/trigger-escalation', methods=['POST'])
def trigger_escalation():
    """
    Called when escalation risk is HIGH. Creates or updates an escalation record and
    notifies the manager via SocketIO.
    Body: { session_id, agent_name, agent_email, ticket_id, employee_name, 
            employee_email, risk_level, conversation_snippet, conversation_messages, timestamp }
    """
    try:
        data = request.get_json() or {}
        session_id = data.get('session_id', '')
        agent_name = data.get('agent_name', 'Unknown Agent')
        agent_email = data.get('agent_email', '')
        ticket_id = data.get('ticket_id', 'N/A')
        employee_name = data.get('employee_name', 'Unknown')
        employee_email = data.get('employee_email', '')
        risk_level = data.get('risk_level', 'High Risk')
        conversation_snippet = data.get('conversation_snippet', '')
        conversation_messages = data.get('conversation_messages', [])
        timestamp = data.get('timestamp') or datetime.utcnow().isoformat() + 'Z'

        existing_esc = None
        updated = False

        with escalations_lock:
            # Look for an existing escalation matching the ticket_id, or if not possible, the session_id
            for esc in escalations_store:
                if ticket_id not in ('N/A', 'no-ticket', ''):
                    if esc['ticket_id'] == ticket_id:
                        existing_esc = esc
                        break
                elif session_id and esc['session_id'] == session_id:
                    existing_esc = esc
                    break

            if existing_esc:
                existing_esc['risk_level'] = risk_level
                existing_esc['conversation_snippet'] = conversation_snippet
                existing_esc['conversation_messages'] = conversation_messages
                # Reset status to active if it was resolved/acknowledged to flag for manager again
                existing_esc['status'] = 'active'
                escalation = existing_esc
                updated = True
            else:
                escalation = {
                    'id': f"ESC-{int(time.time() * 1000)}",
                    'session_id': session_id,
                    'agent_name': agent_name,
                    'agent_email': agent_email,
                    'ticket_id': ticket_id,
                    'employee_name': employee_name,
                    'employee_email': employee_email,
                    'risk_level': risk_level,
                    'conversation_snippet': conversation_snippet,
                    'conversation_messages': conversation_messages,
                    'timestamp': timestamp,
                    'status': 'active',  # active | acknowledged | resolved
                    'chat_messages': []  # [{sender, text, timestamp}]
                }
                escalations_store.append(escalation)

        if updated:
            logger.info(f"[ESCALATION] Updated existing: {escalation['id']} for agent {agent_email}, ticket {ticket_id}")
        else:
            logger.info(f"[ESCALATION] Created new: {escalation['id']} for agent {agent_email}, ticket {ticket_id}")

        # Database save/update
        try:
            from database import get_db_connection
            import json
            conn = get_db_connection()
            curr = conn.cursor()
            conv_msgs_json = json.dumps(escalation['conversation_messages'])
            chat_msgs_json = json.dumps(escalation['chat_messages'])
            if updated:
                update_sql = """
                UPDATE escalations 
                SET risk_level = ?, conversation_snippet = ?, conversation_messages = ?, status = ?, updated_at = GETDATE()
                WHERE id = ?
                """
                curr.execute(update_sql, (escalation['risk_level'], escalation['conversation_snippet'], conv_msgs_json, escalation['status'], escalation['id']))
            else:
                insert_sql = """
                INSERT INTO escalations (id, session_id, agent_name, agent_email, ticket_id, employee_name, employee_email, risk_level, conversation_snippet, conversation_messages, timestamp, status, chat_messages)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """
                curr.execute(insert_sql, (
                    escalation['id'], escalation['session_id'], escalation['agent_name'], escalation['agent_email'], 
                    escalation['ticket_id'], escalation['employee_name'], escalation['employee_email'], 
                    escalation['risk_level'], escalation['conversation_snippet'], conv_msgs_json, 
                    escalation['timestamp'], escalation['status'], chat_msgs_json
                ))
            conn.commit()
            conn.close()
        except Exception as db_err:
            logger.error(f"[ESCALATION DB SAVE] Error: {db_err}", exc_info=True)

        # Notify manager via SocketIO broadcast to manager room with full/updated escalation info
        socketio.emit('new_escalation', escalation, room=MANAGER_ROOM)
        # Also broadcast to the session room so agent sees the updated escalation data in real-time
        socketio.emit('new_escalation', escalation, room=session_id)
        # Also broadcast to the session room so agent sees confirmation
        socketio.emit('escalation_triggered', {
            'id': escalation['id'],
            'message': f"Escalation {'updated' if updated else 'triggered'} for ticket {ticket_id}. Manager notified."
        }, room=session_id)

        return jsonify({'success': True, 'escalation': escalation, 'updated': updated}), 201 if not updated else 200

    except Exception as e:
        logger.error(f"[ESCALATION] trigger error: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/escalations', methods=['GET'])
def get_escalations():
    """Return escalations in the tenant. Manager sees all, agents see only their own."""
    try:
        user_email = request.args.get('user_email', '').strip().lower()
        with escalations_lock:
            if user_email == MANAGER_EMAIL.lower() or not user_email:
                result = list(escalations_store)
            else:
                result = [esc for esc in escalations_store if esc.get('agent_email', '').lower() == user_email]
        return jsonify({'success': True, 'escalations': result}), 200
    except Exception as e:
        logger.error(f"[ESCALATION] get error: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/escalation-chat', methods=['POST'])
def escalation_chat():
    """
    Send a chat message in an escalation thread.
    Body: { escalation_id, sender_name, sender_email, text, timestamp }
    """
    try:
        data = request.get_json() or {}
        esc_id = data.get('escalation_id')
        sender_name = data.get('sender_name', 'Unknown')
        sender_email = data.get('sender_email', '')
        text = data.get('text', '').strip()
        timestamp = data.get('timestamp') or datetime.utcnow().isoformat() + 'Z'
        is_manager = data.get('is_manager', False)

        if not esc_id or not text:
            return jsonify({'success': False, 'error': 'escalation_id and text required'}), 400

        message = {
            'sender_name': sender_name,
            'sender_email': sender_email,
            'text': text,
            'timestamp': timestamp,
            'is_manager': is_manager
        }

        session_id_to_notify = None
        updated_esc = None
        with escalations_lock:
            for esc in escalations_store:
                if esc['id'] == esc_id:
                    esc['chat_messages'].append(message)
                    session_id_to_notify = esc.get('session_id')
                    updated_esc = esc
                    break

        if updated_esc:
            try:
                from database import get_db_connection
                import json
                conn = get_db_connection()
                curr = conn.cursor()
                chat_msgs_json = json.dumps(updated_esc['chat_messages'])
                curr.execute("UPDATE escalations SET chat_messages = ?, updated_at = GETDATE() WHERE id = ?", (chat_msgs_json, esc_id))
                conn.commit()
                conn.close()
            except Exception as db_err:
                logger.error(f"[ESCALATION CHAT DB SAVE] Error: {db_err}", exc_info=True)

        # Real-time push via SocketIO to all parties
        chat_event = {'escalation_id': esc_id, 'message': message}
        socketio.emit('escalation_chat_message', chat_event, room=MANAGER_ROOM)
        if session_id_to_notify:
            socketio.emit('escalation_chat_message', chat_event, room=session_id_to_notify)

        return jsonify({'success': True, 'message': message}), 200

    except Exception as e:
        logger.error(f"[ESCALATION CHAT] error: {e}", exc_info=True)
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/escalation-acknowledge', methods=['POST'])
def acknowledge_escalation():
    """Mark an escalation as acknowledged by the manager."""
    try:
        data = request.get_json() or {}
        esc_id = data.get('escalation_id')
        status = data.get('status', 'acknowledged')
        with escalations_lock:
            for esc in escalations_store:
                if esc['id'] == esc_id:
                    esc['status'] = status
                    session_id = esc.get('session_id')
                    socketio.emit('escalation_status_update', {'escalation_id': esc_id, 'status': status}, room=session_id)
                    break
        
        try:
            from database import get_db_connection
            conn = get_db_connection()
            curr = conn.cursor()
            curr.execute("UPDATE escalations SET status = ?, updated_at = GETDATE() WHERE id = ?", (status, esc_id))
            conn.commit()
            conn.close()
        except Exception as db_err:
            logger.error(f"[ESCALATION ACK DB SAVE] Error: {db_err}", exc_info=True)
            
        socketio.emit('escalation_status_update', {'escalation_id': esc_id, 'status': status}, room=MANAGER_ROOM)
        return jsonify({'success': True}), 200
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500


# ========================
# ✅ SocketIO Event Handlers
# ========================

@socketio.on('connect')
def on_connect():
    # Extract session_id from query parameters
    session_id = request.args.get('session_id') or request.sid
    role = request.args.get('role', '')
    user_email = request.args.get('user_email', '')
    
    logger.info(f"[SocketIO] Client connected with session_id: {session_id}")
    
    # Join the session-specific room for isolated communication
    from flask_socketio import join_room
    join_room(session_id)
    
    # If manager, also join the manager broadcast room
    if role == 'manager' or user_email.lower() == MANAGER_EMAIL.lower():
        join_room(MANAGER_ROOM)
        logger.info(f"[SocketIO] Manager {user_email} joined manager room: {MANAGER_ROOM}")
        # Send current active escalations to newly connected manager
        with escalations_lock:
            emit('all_escalations', {'escalations': list(escalations_store)})
    
    # Initialize session in SessionManager
    session = session_manager.get_session(session_id)
    
    # Session-specific initialization is already handled by SessionManager
    # No need to clear global variables
    
    emit('connected', {'data': f'Connected to session {session_id}'})
    logger.info(f"[SocketIO] Session {session_id} initialized and joined room.")

@socketio.on('join_manager_room')
def handle_join_manager_room(data):
    """Allow manager clients to explicitly join the manager room."""
    from flask_socketio import join_room
    user_email = data.get('user_email', '').strip().lower()
    if user_email == MANAGER_EMAIL.lower():
        join_room(MANAGER_ROOM)
        logger.info(f"[SocketIO] Manager {user_email} joined manager escalation room")
        with escalations_lock:
            emit('all_escalations', {'escalations': list(escalations_store)})
    else:
        logger.warning(f"[SocketIO] Non-manager client {user_email} attempted to join manager room")

@socketio.on('agent_audio_chunk')
def handle_agent_audio_chunk(data):
    # Extract session_id from payload (if dict) or connection
    if isinstance(data, dict):
        audio_data = data.get('audio')
        session_id = data.get('session_id') or request.args.get('session_id') or request.sid
    else:
        audio_data = data
        session_id = request.args.get('session_id') or request.sid
    
    session = session_manager.get_session(session_id)
    if not session.is_recording:
        return
    
    # Submit to thread pool with session_id - non-blocking
    audio_thread_pool.submit(process_agent_audio_parallel, audio_data, session_id)

def process_agent_audio_parallel(data, session_id):
    SAMPLE_RATE = 16000
    BYTES_PER_SAMPLE = 2
    
    # Get session-specific state
    session = session_manager.get_session(session_id)
    
    # Convert data to bytearray
    if hasattr(data, 'tobytes'):
        data = bytearray(data.tobytes())
    elif isinstance(data, (bytes, bytearray)):
        data = bytearray(data)
    else:
        data = bytearray(data)
    
    # Use session-specific buffers
    buffer = session.agent_audio_buffer
    graph_buffer = session.agent_graph_buffer
    
    buffer.extend(data)
    graph_buffer.extend(data)
    
    # Process graphs in parallel
    GRAPH_CHUNK_SIZE = frame_samples * BYTES_PER_SAMPLE
    while len(graph_buffer) >= GRAPH_CHUNK_SIZE:
        audio_chunk = np.frombuffer(graph_buffer[:GRAPH_CHUNK_SIZE], dtype=np.int16)
        audio_thread_pool.submit(process_agent_audio_for_graphs, audio_chunk, session_id)
        graph_buffer = graph_buffer[GRAPH_CHUNK_SIZE:]
    
    # Process transcription in parallel (Semantic Chunking based on VAD)
    if STT_PROVIDER == 'azure' and getattr(session, 'agent_recognizer', None):
        session.agent_recognizer.write_audio(bytes(data))
    else:
        MIN_TRANSCRIPT_CHUNK = int(SAMPLE_RATE * BYTES_PER_SAMPLE * 0.5)
        MAX_TRANSCRIPT_CHUNK = int(SAMPLE_RATE * BYTES_PER_SAMPLE * 15)
        
        now = time.monotonic()
        last_speech_t = getattr(session, '_agent_last_speech_t', now)
        is_speaking = (now - last_speech_t) < 0.6
        
        while True:
            if len(buffer) >= MAX_TRANSCRIPT_CHUNK:
                process_size = MAX_TRANSCRIPT_CHUNK
            elif not is_speaking and len(buffer) >= MIN_TRANSCRIPT_CHUNK:
                process_size = len(buffer)
            else:
                break
                
            audio_chunk = np.frombuffer(buffer[:process_size], dtype=np.int16)
            audio_float = audio_chunk.astype(np.float32) / 32768.0
            session.audio_queue.put(audio_float.reshape(-1, 1))
            buffer = buffer[process_size:]
            logger.debug(f"[AgentAudio] Session {session_id}: Added semantic chunk to emotion processing queue.")
    
    # Update session buffers
    session.agent_audio_buffer = buffer
    session.agent_graph_buffer = graph_buffer

def process_agent_audio_for_graphs(audio_chunk, session_id):
    # Get session-specific state
    session = session_manager.get_session(session_id)

    try:
        # ── Normalize int16 → float32 [-1, +1] ───────────────────────────────
        # CRITICAL: audio_chunk is int16 (-32768..+32767).  Without /32768 the
        # RMS energy is ~120 instead of 0.001-0.1, the silence gate never
        # fires, and Silero VAD gets out-of-spec inputs → everything is "speech".
        audio_np = audio_chunk.astype(np.float32) / 32768.0
        # Convert stereo to mono if needed
        if audio_np.ndim > 1 and audio_np.shape[1] > 1:
            audio_np = np.mean(audio_np, axis=1)
        audio_tensor = torch.from_numpy(audio_np).unsqueeze(0)  # Shape [1, N]
        # Reset state if chunk too short
        if audio_tensor.shape[1] < frame_samples:
            logger.warning(f"[VAD] Audio chunk too short: {audio_tensor.shape[1]} < {frame_samples}. Resetting VAD state.")
            with vad_lock:
                try:
                    model_vad.reset_states()
                except:
                    model_vad._state = None
            return
        energy = np.sqrt(np.mean(audio_np ** 2))
        logger.debug(f"[VAD] Frame RMS energy: {energy:.5f}")
        if energy < 0.015:  # Lower gate (was 0.015) to be less aggressive with silence resets
            logger.info("[VAD] Silence detected, resetting VAD state.")
            with vad_lock:
                try:
                    model_vad.reset_states()
                except:
                    model_vad._state = None
            is_speech = False
        else:
            # Valid chunk, run VAD inference with more permissive params
            vad_params = {
                'sampling_rate': sample_rate,
                'min_speech_duration_ms': 150,  # Ignore bursts shorter than 150ms (avoids noise spikes)
                'min_silence_duration_ms': 80,
                'threshold': 0.5,               # Default Silero threshold - less sensitive to background noise
                'return_seconds': False
            }
            with vad_lock:
                try:
                    speech_timestamps = get_speech_timestamps(audio_tensor, model_vad, **vad_params)
                except TypeError:
                    # Fallback for older silero-vad versions
                    speech_timestamps = get_speech_timestamps(audio_tensor, model_vad, sampling_rate=sample_rate)
            logger.debug(f"[VAD] Speech timestamps detected: {speech_timestamps}")
            is_speech = len(speech_timestamps) > 0
            logger.debug(f"[VAD] Speech detected: {is_speech}")
        # ── Rolling 1.5 s audio buffer — accumulate frames for stable analysis ──
        session.rolling_audio.extend(audio_np.tolist())
        win_audio = np.array(session.rolling_audio, dtype=np.float32)

        if is_speech:
            session._agent_last_speech_t = time.monotonic()
            # Pitch & speaking rate: use the full rolling window for stability
            pitch        = compute_pitch(win_audio)
            energy       = compute_energy(audio_np)          # RMS on current frame is fine
            speaking_rate = compute_speaking_rate(win_audio, sr=sample_rate)
            # pitch is now real F0 in Hz (85–400) — no log transform needed
            pitch = float(np.clip(pitch, 0, 400))
        else:
            pitch = energy = speaking_rate = 0.001
        
        # Use session-specific windows
        session.pitch_window.append(pitch)
        session.energy_window.append(energy)
        session.rate_window.append(speaking_rate)
        p_score = normalize(pitch, min(session.pitch_window), max(session.pitch_window))
        e_score = normalize(energy, min(session.energy_window), max(session.energy_window))
        r_score = normalize(speaking_rate, min(session.rate_window), max(session.rate_window))
        # Engagement level logic — score-based, loose thresholds
        # Any ONE strong indicator is enough to lift engagement
        if not is_speech or (energy < 0.005 and speaking_rate < 1.0):
            engagement_level = "Low"   # true silence / mic off
        else:
            high_signals = 0
            normal_signals = 0
            if pitch > 140:        high_signals += 1
            elif pitch > 90:       normal_signals += 1
            if energy > 0.04:      high_signals += 1
            elif energy > 0.015:   normal_signals += 1
            if speaking_rate > 80: high_signals += 1
            elif speaking_rate > 40: normal_signals += 1
            total = high_signals + normal_signals
            if high_signals >= 2:
                engagement_level = "High"
            elif total >= 2:
                engagement_level = "Normal"
            elif total == 1:
                engagement_level = "Normal"   # any activity = at least Normal
            else:
                engagement_level = "Low"
        # --- HNR, Shimmer, Tension (Moving Average) ---
        # Use session-specific deque windows (initialized in Session.__init__)
        hnr_val = None
        shimmer_val = None
        tension_val = None
        if is_speech:
            # ── parselmouth is NOT thread-safe (C/C++ Praat internals) ──
            # Serialize all parselmouth calls behind a global lock to prevent
            # concurrent access from multiple audio_thread_pool workers,
            # which causes segfaults / "memory could not be read" crashes.
            try:
                import parselmouth
                import librosa
                import gc
                min_pitch = 75
                max_pitch = 500
                with parselmouth_lock:
                    snd = parselmouth.Sound(audio_np.copy(), sampling_frequency=sample_rate)
                    # HNR
                    try:
                        harmonicity = parselmouth.praat.call(snd, "To Harmonicity (cc)", 0.01, min_pitch, 0.1, 1.0)
                        hnr_val = parselmouth.praat.call(harmonicity, "Get mean", 0, 0)
                        if hnr_val is not None and hnr_val < 0:
                            hnr_val = None
                        del harmonicity
                    except Exception as e:
                        logger.warning(f"[HNR] Extraction failed: {e}")
                        hnr_val = None
                    # Shimmer
                    try:
                        point_process = parselmouth.praat.call(snd, "To PointProcess (periodic, cc)", min_pitch, max_pitch)
                        shimmer_val = parselmouth.praat.call([snd, point_process], "Get shimmer (local)", 0, 0, 0.0001, 0.02, 1.3, 1.6)
                        del point_process
                    except Exception as e:
                        logger.warning(f"[Shimmer] Extraction failed: {e}")
                        shimmer_val = None
                    # Explicitly free the Praat Sound object
                    del snd
                # Tension (librosa is thread-safe, no lock needed)
                try:
                    centroid = librosa.feature.spectral_centroid(y=audio_np.astype(float), sr=sample_rate)
                    tension_val = float(centroid.mean())
                except Exception as e:
                    logger.warning(f"[Tension] Extraction failed: {e}")
                    tension_val = None
                # Nudge GC to reclaim C-side Praat memory
                gc.collect()
            except Exception as e:
                logger.error(f"[Feature Extraction] Error: {e}")
                hnr_val = shimmer_val = tension_val = None
        # Append to session-specific buffers if not None
        if hnr_val is not None:
            session.hnr_window.append(hnr_val)
        if shimmer_val is not None:
            session.shimmer_window.append(shimmer_val)
        if tension_val is not None:
            session.tension_window.append(tension_val)
        # Compute moving averages (if buffer not empty)
        def avg_or_na(buf):
            return sum(buf)/len(buf) if buf else None
        hnr_mean = avg_or_na(session.hnr_window)
        shimmer_local = avg_or_na(session.shimmer_window)
        tension = avg_or_na(session.tension_window)
        if not is_speech:
            hnr_mean = shimmer_local = tension = None
        logger.debug(f"[Averages] HNR: {hnr_mean}, Shimmer: {shimmer_local}, Tension: {tension}")        
        # Smooth WPM over the sliding window — prevents single-frame spikes
        active_rates = [r for r in session.rate_window if r > 0.001]
        smoothed_rate = float(np.mean(active_rates)) if active_rates else 0.001
        data = {
            'time': str(session.x_counter),
            'pitch': {'value': p_score, 'raw': pitch},
            'energy': {'value': e_score, 'raw': energy},
            'speakingRate': {'value': r_score, 'raw': smoothed_rate},
            'engagement_level': engagement_level,
            'is_speech': is_speech,
            'hnr': f"{hnr_mean:.2f}" if hnr_mean is not None else "NA",
            'shimmer': f"{shimmer_local:.5f}" if shimmer_local is not None else "NA",
            'tension': f"{tension:.2f}" if tension is not None else "NA",
            'emotion': 'neutral'  # Placeholder
        }
        socketio.emit('graph_data', data, room=session_id)
        session.x_counter += 1
        logger.debug(f"[Graphs] Session {session_id}: Emitted graph data at time {session.x_counter}.")
        
        # ✅ Store agent audio for recording
        # Determine the correct recording session (same fallback pattern as employee audio)
        target_rec_session = None
        if session_id in recording_sessions and recording_sessions[session_id]['is_recording']:
            target_rec_session = session_id
        elif current_session_id and current_session_id in recording_sessions and recording_sessions[current_session_id]['is_recording']:
            target_rec_session = current_session_id
        
        if target_rec_session:
            with recording_lock:
                recording_sessions[target_rec_session]['agent_audio'].append({
                    'timestamp': time.time(),
                    'data': audio_chunk.astype(np.float32) / 32768.0  # Normalize to float32
                })
            logger.debug(f"[Recording] Stored agent audio for session: {target_rec_session} (requested: {session_id})")
    except Exception as e:
        logger.error(f"[Graphs] Session {session_id}: Error in graph processing: {e}")




# ========================
# ✅ Azure Streaming Callbacks
# ========================
# NOTE: datetime class and timedelta are imported at module level via:
# from datetime import datetime, timedelta  (line ~937)
def agent_streaming_callback(session_id, text, is_final):
    if not is_final or not text.strip():
        return
        
    session = session_manager.get_session(session_id)
    redacted_transcript, pii_detected = pii_redactor.redact_transcript(text)
    if pii_detected:
        logger.warning(f"[COMPLIANCE EVENT] Real-time PII detected and redacted from Agent transcript.")
        text = redacted_transcript

    emotion, prob = recognize_emotion(text)
    
    emotion_data_to_emit = {
        'emotion': emotion,
        'prob': prob,
        'transcript': text,
        'speaker': 'agent'
    }
    socketio.emit('emotion_data', emotion_data_to_emit, room=session_id)
    
    if not session.transcript_buffer or text != session.transcript_buffer[-1]:
        session.transcript_buffer.append(text)
        session.conversation_messages.append({'sender': 'Agent', 'text': text})
        logger.info(f"[Azure Streaming] Session {session_id}: Transcript='{text}' | Emotion={emotion} ({prob:.2f})")
        
        target_rec_session_t = None
        if session_id in recording_sessions and recording_sessions[session_id]['is_recording']:
            target_rec_session_t = session_id
        elif current_session_id and current_session_id in recording_sessions and recording_sessions[current_session_id]['is_recording']:
            target_rec_session_t = current_session_id
        
        if target_rec_session_t:
            with recording_lock:
                recording_sessions[target_rec_session_t]['transcript_data'].append({
                    'speaker': 'agent',
                    'text': text,
                    'emotion': emotion,
                    'timestamp': (datetime.utcnow() + timedelta(hours=5, minutes=30)).isoformat()
                })
        
        turn_count = len([m for m in session.conversation_messages if m.get('sender') in ['Agent', 'Employee']])
        if turn_count > 0 and turn_count % 5 == 0 and turn_count != session.last_guidance_turn_count:
            session.last_guidance_turn_count = turn_count
            threading.Thread(target=trigger_guidance, args=(session_id,), daemon=True).start()

def employee_streaming_callback(session_id, text, is_final):
    if not is_final or not text.strip():
        return
        
    session = session_manager.get_session(session_id)
    redacted_transcript, pii_detected = pii_redactor.redact_transcript(text)
    if pii_detected:
        logger.warning(f"[COMPLIANCE EVENT] Real-time PII detected and redacted from Employee transcript.")
        text = redacted_transcript

    try:
        emotion, prob = recognize_emotion(text)
    except Exception as exc:
        logger.warning(f"[Employee Streaming] Emotion recognition failed: {exc}")
        emotion, prob = "neutral", 0.0
        
    result = {
        "emotion": emotion,
        "prob": round(float(prob), 2),
        "transcript": text,
        "speaker": "employee",
        "timestamp": (datetime.utcnow() + timedelta(hours=5, minutes=30)).isoformat()
    }
    
    session.conversation_messages.append({'sender': 'Employee', 'text': text})
    logger.info(f"[Azure Streaming] Session {session_id}: Transcript='{text}' | Emotion={emotion} ({prob:.2f})")
    
    target_rec_session_t = None
    if session_id in recording_sessions and recording_sessions[session_id]['is_recording']:
        target_rec_session_t = session_id
    elif current_session_id and current_session_id in recording_sessions and recording_sessions[current_session_id]['is_recording']:
        target_rec_session_t = current_session_id
        
    if target_rec_session_t:
        with recording_lock:
            recording_sessions[target_rec_session_t]['transcript_data'].append({
                'speaker': 'employee',
                'text': text,
                'emotion': emotion,
                'timestamp': result['timestamp']
            })
            
    socketio.emit('audio_result', result, room=session_id)

# ========================
# ✅ Session-Aware Emotion Processing
# ========================
def process_session_emotion(session_id):
    """Process emotion/transcription for a specific session"""
    session = session_manager.get_session(session_id)
    logger.info(f"[EmotionThread] Starting emotion processing for session {session_id}")
    
    chunk_count = 0
    while session.emotion_thread_running:
        try:
            chunk = session.audio_queue.get(timeout=1.0)
            chunk_count += 1
            logger.info(f"[EmotionThread] Session {session_id}: Processing semantic audio frame (chunk #{chunk_count})")
            process_whisper_chunk_for_session([chunk], session_id)
        except Exception:
            # Queue empty or timeout, continue loop
            pass
    
    logger.info(f"[EmotionThread] Stopped emotion processing for session {session_id} (processed {chunk_count} chunks)")

def process_whisper_chunk_for_session(audio_frames, session_id):
    """Process whisper transcription and emotion for a specific session"""
    session = session_manager.get_session(session_id)
    
    try:
        audio_data = np.concatenate(audio_frames)
        if audio_data.ndim > 1:
            audio_data = audio_data[:, 0]
        
        energy = np.sqrt(np.mean(audio_data ** 2))
        
        if energy < 0.005:  # Lower threshold (was 0.01)
            logger.debug(f"[Whisper] Session {session_id}: Silence detected (low energy).")
            # Emit silence so the frontend graph has continuity (no gaps)
            socketio.emit('emotion_data', {
                'emotion': 'silence',
                'prob': 1.0,
                'transcript': '',
                'speaker': 'agent'
            }, room=session_id)
            return

        audio_int16 = (audio_data * 32767).astype(np.int16)
        
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmpfile:
            with wave.open(tmpfile, 'wb') as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(sample_rate)
                wf.writeframes(audio_int16.tobytes())
            temp_path = tmpfile.name
        
        try:
            result = model_manager.transcribe_safe(temp_path)
            transcript = result["text"].strip()
            os.remove(temp_path)

            if transcript:
                redacted_transcript, pii_detected = pii_redactor.redact_transcript(transcript)
                if pii_detected:
                    logger.warning(f"[COMPLIANCE EVENT] Real-time PII detected and redacted from Agent transcript.")
                    transcript = redacted_transcript

                emotion, prob = recognize_emotion(transcript)
                
                # Emit to session-specific room
                emotion_data_to_emit = {
                    'emotion': emotion,
                    'prob': prob,
                    'transcript': transcript,
                    'speaker': 'agent'
                }
                socketio.emit('emotion_data', emotion_data_to_emit, room=session_id)
                
                # Update session conversation
                if not session.transcript_buffer or transcript != session.transcript_buffer[-1]:
                    session.transcript_buffer.append(transcript)
                    session.conversation_messages.append({'sender': 'Agent', 'text': transcript})
                    logger.info(f"[Whisper] Session {session_id}: Transcript='{transcript}' | Emotion={emotion} ({prob:.2f})")
                    
                    # ✅ Store agent transcript for recording
                    # Determine the correct recording session (same fallback as employee)
                    target_rec_session_t = None
                    if session_id in recording_sessions and recording_sessions[session_id]['is_recording']:
                        target_rec_session_t = session_id
                    elif current_session_id and current_session_id in recording_sessions and recording_sessions[current_session_id]['is_recording']:
                        target_rec_session_t = current_session_id
                    
                    if target_rec_session_t:
                        with recording_lock:
                            recording_sessions[target_rec_session_t]['transcript_data'].append({
                                'speaker': 'agent',
                                'text': transcript,
                                'emotion': emotion,
                                'timestamp': (datetime.utcnow() + timedelta(hours=5, minutes=30)).isoformat()
                            })
                        logger.debug(f"[Recording] Stored agent transcript for session: {target_rec_session_t} (requested: {session_id})")
                    
                    # Trigger guidance every 5 turns
                    turn_count = len([m for m in session.conversation_messages if m.get('sender') in ['Agent', 'Employee']])
                    logger.info(f"[Guidance Check] Session {session_id}: turn_count={turn_count}, last_guidance={session.last_guidance_turn_count}")
                    
                    if turn_count > 0 and turn_count % 5 == 0 and turn_count != session.last_guidance_turn_count:
                        logger.info(f"[Guidance Check] Session {session_id}: TRIGGERING guidance (turn_count={turn_count})")
                        session.last_guidance_turn_count = turn_count
                        # Run guidance in a separate thread to prevent blocking the audio loop
                        threading.Thread(target=trigger_guidance, args=(session_id,), daemon=True).start()
            else:
                logger.debug(f"[Whisper] Session {session_id}: No transcript detected.")
                
        except Exception as e:
            logger.error(f"[Whisper] Session {session_id}: Error: {e}")
            if os.path.exists(temp_path):
                os.remove(temp_path)
                
    except Exception as e:
        logger.error(f"[Whisper] Session {session_id}: Error processing audio chunk: {e}")

# ========================
# ✅ OLD Global Emotion Processing (DEPRECATED)
# ========================
# Update the whisper_audio_callback to work with socket data
def whisper_audio_callback_socket():
    """
    Modified whisper callback that doesn't use sounddevice
    Just processes data from BUFFER queue
    """
    logger.debug("[Whisper] whisper_audio_callback_socket is deprecated (socket-based audio in use).")
    pass  # This function is no longer needed as audio comes from sockets

# ========================
# ✅ DEPRECATED: Old Global Whisper Loop (DO NOT USE)
# ========================
# REPLACE the entire whisper_emotion_loop function:
def whisper_emotion_loop():
    """DEPRECATED: Replaced by session-specific process_session_emotion"""
    logger.warning("[Whisper] whisper_emotion_loop is DEPRECATED - use process_session_emotion")
    pass

def process_whisper_chunk(audio_frames):
    """DEPRECATED: Replaced by process_whisper_chunk_for_session"""
    logger.warning("[Whisper] process_whisper_chunk is DEPRECATED - use process_whisper_chunk_for_session")
    pass


# ========================
# ✅ DEPRECATED: Old Global Voice Analysis (DO NOT USE)
# ========================
# These functions used global state and are replaced by session-based approach
# Remove the old sounddevice-based functions
def start_voice_analysis():
    """DEPRECATED: Use session-based recording via on_start_recording instead"""
    logger.warning("[VoiceAnalysis] start_voice_analysis is DEPRECATED - use session-based recording")
    pass

def stop_voice_analysis():
    """DEPRECATED: Use session-based recording via on_stop_recording instead"""
    logger.warning("[VoiceAnalysis] stop_voice_analysis is DEPRECATED - use session-based recording")
    pass


@socketio.on('start_recording')
def on_start_recording(data=None):
    # Get session_id from payload (if dict) or connection
    if isinstance(data, dict):
        session_id = data.get('session_id') or request.args.get('session_id') or request.sid
    else:
        session_id = request.args.get('session_id') or request.sid
        
    session = session_manager.get_session(session_id)
    
    logger.info(f"[Recording] Starting recording for session {session_id}")
    
    # Mark session as recording
    session.is_recording = True
    
    # Clear buffers and queues to prevent stale audio processing
    session.agent_audio_buffer.clear()
    session.agent_graph_buffer.clear()
    # Empty the queue
    while not session.audio_queue.empty():
        try:
            session.audio_queue.get_nowait()
        except:
            pass
    logger.info(f"[Recording] Cleared buffers for session {session_id}")
    
    # Start session-specific emotion processing thread
    if STT_PROVIDER == 'azure':
        if not session.agent_recognizer:
            session.agent_recognizer = AzureStreamingRecognizer(
                callback=lambda text, is_final: agent_streaming_callback(session_id, text, is_final)
            )
            session.agent_recognizer.start()
        if not session.employee_recognizer:
            session.employee_recognizer = AzureStreamingRecognizer(
                callback=lambda text, is_final: employee_streaming_callback(session_id, text, is_final)
            )
            session.employee_recognizer.start()
        logger.info(f"[Recording] Started Azure Streaming Recognizers for session {session_id}")
    else:
        if not session.emotion_thread or not session.emotion_thread.is_alive():
            session.emotion_thread_running = True
            session.emotion_thread = threading.Thread(
                target=process_session_emotion,
                args=(session_id,),
                daemon=True,
                name=f"EmotionThread-{session_id}"
            )
            session.emotion_thread.start()
            logger.info(f"[Recording] Started emotion thread for session {session_id}")

@socketio.on('stop_recording')
def on_stop_recording():
    # Get session_id from Socket.IO connection
    session_id = request.args.get('session_id') or request.sid
    session = session_manager.get_session(session_id)
    
    logger.info(f"[Recording] Stopping recording for session {session_id}")
    
    # Mark session as not recording
    session.is_recording = False
    
    if STT_PROVIDER == 'azure':
        if getattr(session, 'agent_recognizer', None):
            session.agent_recognizer.stop()
            session.agent_recognizer = None
        if getattr(session, 'employee_recognizer', None):
            session.employee_recognizer.stop()
            session.employee_recognizer = None
        logger.info(f"[Recording] Stopped Azure Streaming Recognizers for session {session_id}")
    
    # Stop session-specific emotion processing thread
    if session.emotion_thread and session.emotion_thread.is_alive():
        session.emotion_thread_running = False
        session.emotion_thread.join(timeout=2)
        logger.info(f"[Recording] Stopped emotion thread for session {session_id}")
    
    # Clear the buffer when stopping
    if hasattr(handle_audio_chunk, "buffer"):
        handle_audio_chunk.buffer.clear()

@socketio.on('start_recording_session')
def on_start_recording_session(data):
    global current_session_id
    session_id = data.get('session_id', f"session_{int(time.time())}")
    current_session_id = session_id
    
    # Also get the connection session_id (from query params) so that
    # agent audio processing (which uses connection session_id) can find
    # the recording session.
    connection_session_id = request.args.get('session_id')
    
    recording_data = {
        'agent_audio': [],
        'employee_audio': [],
        'transcript_data': [],
        'start_time': time.time(),
        'is_recording': True
    }
    
    with recording_lock:
        recording_sessions[session_id] = recording_data
        # Also register under the connection session_id if it differs
        # so agent audio/transcript lookups succeed
        if connection_session_id and connection_session_id != session_id:
            recording_sessions[connection_session_id] = recording_data
            logger.info(f"[Recording] Also registered under connection session: {connection_session_id}")
    
    logger.info(f"[Recording] Started session: {session_id}")
    emit('recording_session_started', {'session_id': session_id})

@socketio.on('stop_recording_session')
def on_stop_recording_session():
    global current_session_id
    if current_session_id:
        with recording_lock:
            if current_session_id in recording_sessions:
                recording_sessions[current_session_id]['is_recording'] = False
        logger.info(f"[Recording] Stopped session: {current_session_id}")
        emit('recording_session_stopped', {'session_id': current_session_id})


# ========================
# ✅ Audio Processing Threads
# ========================

def audio_callback(indata, frames, time, status):
    """Placeholder - no longer used with socket-based audio"""
    logger.debug("[Audio] audio_callback is deprecated (socket-based audio in use).")
    pass

# ========================
# ✅ DEPRECATED: Old Global Emotion Processing
# ========================
def process_audio_emotion():
    """DEPRECATED: Replaced by session-specific process_session_emotion"""
    logger.warning("[Audio] process_audio_emotion is DEPRECATED - use process_session_emotion instead")
    pass

# Helper function for deprecated whisper loop  
# NOTE: get_latest_whisper_emotion is defined above (line ~1790), not duplicated here.
# NOTE: /search route is defined above (line ~725), not duplicated here.

@app.route("/api/pending-tickets", methods=["GET"])
def pending_tickets():
    email = request.args.get("email", "").strip()
    if not email:
        logger.warning("[PendingTicketsAPI] Missing email parameter.")
        return jsonify({"error": "Missing email parameter"}), 400

    logger.info(f"[PendingTicketsAPI] Fetching tickets for email: {email}")
    tickets = get_open_tickets_by_email(email)
    logger.info(f"[PendingTicketsAPI] Found {len(tickets)} open tickets for: {email}")
    return jsonify(tickets), 200

@app.route("/api/close-incident", methods=["POST"])
def close_incident():
    data = request.get_json()
    incident_number = data.get("incident_number", "").strip()
    work_notes = data.get("work_notes", "").strip()
    session_id = data.get("session_id")  # Optional session_id for tracking

    if not incident_number or not work_notes:
        logger.warning("[CloseIncidentAPI] Required parameters missing.")
        return jsonify({"error": "incident_number and work_notes are required"}), 400

    # Add session context to work notes if session_id provided
    if session_id:
        work_notes = f"[Session: {session_id}] {work_notes}"
        logger.info(f"[CloseIncidentAPI] Closing incident {incident_number} for session {session_id}")
    else:
        logger.info(f"[CloseIncidentAPI] Closing incident: {incident_number}")
    
    result = close_incident_with_worknotes(incident_number, work_notes)
    logger.info(f"[CloseIncidentAPI] Incident {incident_number} close result: {result}")
    return jsonify(result)


# model = whisper.load_model("base")  

# def transcribe_audio(file_path):
#     logger.debug(f"[TranscribeAudio] Transcribing file: {file_path}")
#     result = model_manager.transcribe_safe(file_path)
#     logger.debug(f"[TranscribeAudio] Transcription result: {result}")
#     return result["text"]

# ========================
# ✅ Socket.IO Connection Handlers
# ========================
# NOTE: The @socketio.on('connect') handler is defined above (on_connect at line ~2471).
# Do NOT define a second 'connect' handler here — Flask-SocketIO only keeps the last one,
# which would silently discard the manager-room-join and escalation logic from the first handler.

@socketio.on('disconnect')
def handle_disconnect():
    """Handle Socket.IO client disconnection"""
    session_id = request.args.get('session_id') or request.sid
    logger.info(f"[Socket.IO] Client disconnected: {session_id}")
    
    # Optional: We could mark session.is_recording = False here, but 
    # relying on the explicit stop_recording event is safer for brief network blips.
    # The renderer.js auto-reconnects and continues sending.

@socketio.on('audio_chunk')
def handle_audio_chunk(data):
    # Extract session_id if data is an object (new format from Electron)
    # Otherwise use request.sid as session_id (backward compatibility)
    if isinstance(data, dict):
        audio_data = data.get('audio')
        session_id = data.get('session_id') or request.sid
    else:
        # Old format: data is raw audio bytes
        audio_data = data
        session_id = request.sid
    
    session = session_manager.get_session(session_id)

    # ✅ AUTO-START RECORDING: The audio streamer (Electron) never emits
    # 'start_recording', so we auto-start when the first audio_chunk arrives
    # with a session_id in the payload (i.e. from the streamer, not microphone).
    if not session.is_recording:
        logger.info(f"[AudioChunk] Session {session_id}: Auto-starting recording on first audio_chunk")
        session.is_recording = True
        
        if STT_PROVIDER == 'azure':
            if not session.agent_recognizer:
                session.agent_recognizer = AzureStreamingRecognizer(
                    callback=lambda text, is_final: agent_streaming_callback(session_id, text, is_final)
                )
                session.agent_recognizer.start()
            if not session.employee_recognizer:
                session.employee_recognizer = AzureStreamingRecognizer(
                    callback=lambda text, is_final: employee_streaming_callback(session_id, text, is_final)
                )
                session.employee_recognizer.start()
            logger.info(f"[AudioChunk] Session {session_id}: Auto-started Azure Streaming Recognizers")
        else:
            # Start session-specific emotion processing thread if not already running
            if not session.emotion_thread or not session.emotion_thread.is_alive():
                session.emotion_thread_running = True
                session.emotion_thread = threading.Thread(
                    target=process_session_emotion,
                    args=(session_id,),
                    daemon=True,
                    name=f"EmotionThread-{session_id}"
                )
                session.emotion_thread.start()
                logger.info(f"[AudioChunk] Session {session_id}: Auto-started emotion thread")

    # -- Fast real-time employee speaking detection (smoothed, no flicker) ----
    # Compute RMS on each PCM chunk. To avoid on/off flickering during small
    # inter-word gaps we use a per-session HOLD window (800 ms).
    # Once RMS > threshold is seen, we emit speaking=True and keep emitting
    # True for 800 ms after the LAST active chunk. Only after 800 ms of
    # continuous silence do we let the frontend time out.
    _SPEAK_HOLD_SECS = 0.2          # hold speaking=True for 800 ms after last peak
    _SPEAK_THRESHOLD  = 0.015       # same RMS gate as agent VAD
    try:
        raw = bytes(audio_data) if not isinstance(audio_data, (bytes, bytearray)) else audio_data
        if len(raw) >= 2:
            import numpy as _np
            audio_pcm = _np.frombuffer(raw, dtype=_np.int16).astype(_np.float32) / 32768.0
            rms = float(_np.sqrt(_np.mean(audio_pcm ** 2)))
            now = time.monotonic()
            # Per-session last-active-speech timestamp stored on the session object
            if not hasattr(session, '_emp_last_speech_t'):
                session._emp_last_speech_t = 0.0
            if rms > _SPEAK_THRESHOLD:
                session._emp_last_speech_t = now
            # Emit True while within hold window, False only after hold expires
            within_hold = (now - session._emp_last_speech_t) < _SPEAK_HOLD_SECS
            socketio.emit('employee_speaking', {'speaking': within_hold}, room=session_id)
    except Exception:
        pass  # Never let speaking detection break the audio pipeline
    # -------------------------------------------------------------------------

    # Submit to thread pool - non-blocking
    transcription_thread_pool.submit(process_employee_audio_parallel, audio_data, session_id)

def process_employee_audio_parallel(data, session_id):
    SAMPLE_RATE = 16000
    BYTES_PER_SAMPLE = 2
    CHUNK_DURATION_SEC = 5  # Reduced for faster processing
    CHUNK_SIZE = SAMPLE_RATE * BYTES_PER_SAMPLE * CHUNK_DURATION_SEC
    
    session = session_manager.get_session(session_id)
    
    # Safely convert data to bytearray (handles ArrayBuffer, bytes, list, etc.)
    try:
        if hasattr(data, 'tobytes'):
            data = bytearray(data.tobytes())
        elif isinstance(data, (bytes, bytearray)):
            data = bytearray(data)
        else:
            data = bytearray(data)
    except Exception as e:
        logger.error(f"[ProcessAudioParallel] Session {session_id}: Failed to convert data: {e}")
        return
    
    # Use session-specific buffer
    buffer = session.employee_audio_buffer
    buffer.extend(data)
    logger.debug(f"[ProcessAudioParallel] Session {session_id}: Buffer length: {len(buffer)}")
    
    if STT_PROVIDER == 'azure' and getattr(session, 'employee_recognizer', None):
        session.employee_recognizer.write_audio(bytes(data))
        # Store employee audio for recording
        target_session_id = None
        if session_id and session_id in recording_sessions and recording_sessions[session_id]['is_recording']:
            target_session_id = session_id
        elif current_session_id and current_session_id in recording_sessions and recording_sessions[current_session_id]['is_recording']:
            target_session_id = current_session_id
            
        if target_session_id:
            try:
                audio_np = np.frombuffer(data, dtype=np.int16)
                if len(audio_np) > 0:
                    with recording_lock:
                        recording_sessions[target_session_id]['employee_audio'].append({
                            'timestamp': time.time(),
                            'data': audio_np.astype(np.float32) / 32768.0
                        })
                    logger.debug(f"[Recording] Stored Azure employee audio chunk for session: {target_session_id}")
            except Exception as e:
                logger.error(f"[Recording] Failed to store Azure employee audio chunk: {e}")
    else:
        MIN_CHUNK_SIZE = int(SAMPLE_RATE * BYTES_PER_SAMPLE * 0.5)
        MAX_CHUNK_SIZE = int(SAMPLE_RATE * BYTES_PER_SAMPLE * 15)
        
        now = time.monotonic()
        last_speech_t = getattr(session, '_emp_last_speech_t', now)
        is_speaking = (now - last_speech_t) < 0.6
        
        while session.is_recording:
            if len(buffer) >= MAX_CHUNK_SIZE:
                process_size = MAX_CHUNK_SIZE
            elif not is_speaking and len(buffer) >= MIN_CHUNK_SIZE:
                process_size = len(buffer)
            else:
                break
                
            audio = np.frombuffer(buffer[:process_size], dtype=np.int16)
            
            # Process this chunk in another thread for max parallelism
            logger.debug(f"[ProcessAudioParallel] Session {session_id}: Processing semantic chunk in thread.")
            transcription_thread_pool.submit(process_single_employee_chunk, audio, session_id)
            buffer = buffer[process_size:]
    
    # Update session buffer
    session.employee_audio_buffer = buffer

def process_single_employee_chunk(audio, session_id):
    global current_session_id
    
    # Determine the correct recording session
    target_session_id = None
    
    # First check if the passed session_id is a valid recording session
    if session_id and session_id in recording_sessions and recording_sessions[session_id]['is_recording']:
        target_session_id = session_id
    # Fallback: check if the global current_session_id is valid
    elif current_session_id and current_session_id in recording_sessions and recording_sessions[current_session_id]['is_recording']:
        target_session_id = current_session_id
        
    # Store employee audio data for recording
    if target_session_id:
        with recording_lock:
            recording_sessions[target_session_id]['employee_audio'].append({
                'timestamp': time.time(),
                'data': audio.astype(np.float32) / 32768.0
            })
        logger.debug(f"[ProcessEmployeeChunk] Stored audio for session: {target_session_id} (requested: {session_id})")
    
    # ── Silence detection (mirrors agent logic) ───────────────────────────────
    # Normalize int16 → float32 [-1, +1] and compute RMS energy
    audio_float = audio.astype(np.float32) / 32768.0
    energy = np.sqrt(np.mean(audio_float ** 2))
    if energy < 0.005:  # Lower threshold (was 0.01)
        logger.debug(f"[ProcessEmployeeChunk] Session {session_id}: Silence detected (low energy).")
        # Emit silence so the frontend graph has continuity (no gaps)
        socketio.emit('audio_result', {
            'emotion': 'silence',
            'prob': 1.0,
            'transcript': '',
            'speaker': 'employee',
            'timestamp': (datetime.utcnow() + timedelta(hours=5, minutes=30)).isoformat()
        }, room=session_id)
        return

    # Existing transcription code
    with tempfile.NamedTemporaryFile(delete=False, suffix=".wav") as temp_wav:
        with wave.open(temp_wav.name, 'wb') as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(16000)
            wf.writeframes(audio.tobytes())
        temp_path = temp_wav.name
        logger.debug(f"[ProcessEmployeeChunk] Saved temp wav: {temp_path}")

    try:
        transcript = transcribe_audio(temp_path)
        os.remove(temp_path)
        logger.info(f"[ProcessEmployeeChunk] Session {session_id}: Transcript: '{transcript}'")

        if transcript.strip() and transcript != "(silence)":
            redacted_transcript, pii_detected = pii_redactor.redact_transcript(transcript)
            if pii_detected:
                logger.warning(f"[COMPLIANCE EVENT] Real-time PII detected and redacted from Employee transcript.")
                transcript = redacted_transcript

            try:
                emotion, prob = recognize_emotion(transcript)
            except Exception as exc:
                logger.warning(f"[ProcessEmployeeChunk] Emotion recognition failed: {exc}")
                emotion, prob = "neutral", 0.0
                
            result = {
                "emotion": emotion,
                "prob": round(float(prob), 2),
                "transcript": transcript,
                "speaker": "employee",
                "timestamp": (datetime.utcnow() + timedelta(hours=5, minutes=30)).isoformat()
            }
            
            # Store transcript data for recording
            if target_session_id:
                with recording_lock:
                    recording_sessions[target_session_id]['transcript_data'].append({
                        'speaker': 'employee',
                        'text': transcript,
                        'emotion': emotion,
                        'timestamp': result['timestamp']
                    })
            
            # Update session conversation
            session = session_manager.get_session(session_id)
            session.conversation_messages.append({'sender': 'Employee', 'text': transcript})
            
            logger.debug(f"[ProcessEmployeeChunk] Emitting transcript & emotion: {result}")
            
            # FIX: Emit to session-specific room
            # This ensures only the relevant client receives the data
            socketio.emit('audio_result', result, room=session_id)
            
            # Also log that emission happened
            logger.info(f"[ProcessEmployeeChunk] Successfully emitted audio_result to session {session_id}")
            
    except Exception as e:
        logger.error(f"[ProcessEmployeeChunk] Error: {e}")
        if os.path.exists(temp_path):
            os.remove(temp_path)


@app.route('/api/generate_call_files', methods=['POST'])
def generate_call_files():
    try:
        data = request.get_json()
        session_id = data.get('session_id', current_session_id)
        filename = data.get('filename', f'{int(time.time()) % 1000000:06d}')
        agent_name = data.get('agentName', 'unknown')
        ticket_id = data.get('ticketId', 'no-ticket')
        
        # Try to find a valid recording session from multiple possible IDs
        if not session_id or session_id not in recording_sessions:
            # Fallback: try current_session_id
            if current_session_id and current_session_id in recording_sessions:
                session_id = current_session_id
                logger.info(f"[GenerateCallFiles] Using fallback current_session_id: {session_id}")
            else:
                # Last resort: find any active recording session
                active_sessions = [sid for sid, s in recording_sessions.items() if s.get('transcript_data') or s.get('agent_audio') or s.get('employee_audio')]
                if active_sessions:
                    session_id = active_sessions[-1]  # Use most recent
                    logger.info(f"[GenerateCallFiles] Using last active session: {session_id}")
                else:
                    logger.warning(f"[GenerateCallFiles] No recording session found. Available sessions: {list(recording_sessions.keys())}, requested: {data.get('session_id')}, current: {current_session_id}")
                    return jsonify({
                        'status': 'error',
                        'message': 'No recording session found'
                    }), 400
        
        session_data = recording_sessions[session_id]
        
        # Generate files in memory and encode as base64
        files_data = {}
        
        # Generate combined transcript
        transcript_content = generate_combined_transcript_content(session_data['transcript_data'], agent_name, ticket_id)
        files_data['transcript'] = {
            'filename': f'{filename}.txt',
            'content': base64.b64encode(transcript_content.encode('utf-8')).decode('utf-8'),
            'type': 'text/plain'
        }
        
        # Generate agent WAV file
        if session_data['agent_audio']:
            agent_wav_content = generate_wav_content(session_data['agent_audio'])
            files_data['agent_audio'] = {
                'filename': f'{filename}_agent.wav',
                'content': base64.b64encode(agent_wav_content).decode('utf-8'),
                'type': 'audio/wav'
            }
        
        # Generate employee WAV file
        if session_data['employee_audio']:
            employee_wav_content = generate_wav_content(session_data['employee_audio'])
            files_data['employee_audio'] = {
                'filename': f'{filename}_emp.wav',
                'content': base64.b64encode(employee_wav_content).decode('utf-8'),
                'type': 'audio/wav'
            }
        
        # Clean up session data
        with recording_lock:
            if session_id in recording_sessions:
                del recording_sessions[session_id]
        logger.info(f"[GenerateCallFiles] Generated files for session: {session_id}")
        return jsonify({
            'status': 'success',
            'message': 'Call files generated successfully',
            'files': files_data
        })
        
    except Exception as e:
        logger.error(f"[GenerateCallFiles] Error: {e}")
        return jsonify({
            'status': 'error',
            'message': str(e)
        }), 500

def generate_combined_transcript_content(transcript_data, agent_name, ticket_id):
    """Generate combined transcript content as string"""
    lines = []
    lines.append("Call Transcript")
    lines.append("=====================================")
    lines.append(f"Agent: {agent_name}")
    lines.append(f"Ticket ID: {ticket_id}")
    
    # Use IST for header date too
    ist_now = datetime.utcnow() + timedelta(hours=5, minutes=30)
    lines.append(f"Date: {ist_now.strftime('%Y-%m-%d %H:%M:%S')} IST")
    lines.append("=====================================")
    lines.append("")
    
    # Sort transcript data by timestamp
    sorted_transcript = sorted(transcript_data, key=lambda x: x.get('timestamp', ''))
    
    for entry in sorted_transcript:
        timestamp = entry.get('timestamp', '')
        speaker = entry.get('speaker', 'unknown').capitalize()
        text = entry.get('text', '')
        emotion = entry.get('emotion', 'neutral')
        
        if text and text.strip():
            # Format timestamp for display
            try:
                if 'T' in timestamp:
                    dt = datetime.fromisoformat(timestamp)
                    time_str = dt.strftime('%H:%M:%S')
                else:
                    time_str = timestamp
            except:
                time_str = timestamp
            
            lines.append(f"[{time_str}] {speaker} ({emotion}): {text}")
    
    lines.append("")
    lines.append("=====================================")
    lines.append("End of Transcript")

    logger.debug("[TranscriptContent] Combined transcript content generated.")
    return '\n'.join(lines)

def generate_wav_content(audio_chunks):
    """Generate WAV file content as bytes"""
    if not audio_chunks:
        logger.warning("[GenerateWavContent] No audio chunks provided.")
        return b''
    
    # Sort chunks by timestamp
    sorted_chunks = sorted(audio_chunks, key=lambda x: x['timestamp'])
    
    # Concatenate all audio data
    all_audio_data = []
    for chunk in sorted_chunks:
        all_audio_data.extend(chunk['data'])
    
    # Convert to numpy array
    audio_array = np.array(all_audio_data, dtype=np.float32)
    
    # Normalize audio data
    if len(audio_array) > 0:
        max_val = np.max(np.abs(audio_array))
        if max_val > 0:
            audio_array = audio_array / max_val
    
    # Convert to 16-bit PCM
    audio_int16 = (audio_array * 32767).astype(np.int16)
    
    # Create WAV file in memory
    import io
    wav_buffer = io.BytesIO()
    with wave.open(wav_buffer, 'wb') as wav_file:
        wav_file.setnchannels(1)  # Mono
        wav_file.setsampwidth(2)  # 16-bit
        wav_file.setframerate(16000)  # 16kHz sample rate
        wav_file.writeframes(audio_int16.tobytes())
        
    logger.debug("[GenerateWavContent] WAV file generated in memory.")
    return wav_buffer.getvalue()



@app.route('/api/inbox-mails', methods=['GET'])
def inbox_mails():
    """Get inbox emails"""
    user_email = request.args.get('user_email', mail.MONITORED_EMAIL)
    top = int(request.args.get('top', 10))
    mails, error = mail.get_unread_emails(user_email, top)
    if error:
        return jsonify({'error': error}), 500
    return jsonify(mails), 200


@app.route('/api/email-monitor/status', methods=['GET'])
def monitor_status():
    """Get email monitoring status"""
    return jsonify(mail.get_monitor_status())


@app.route('/api/processed-emails', methods=['GET'])
def get_processed_emails():
    """Get processed emails from database"""
    limit = int(request.args.get('limit', 100))
    emails = mail.get_processed_emails(limit)
    return jsonify({
        'total': len(emails),
        'emails': emails
    })


@app.route('/api/email-monitor/trigger', methods=['POST'])
def trigger_poll():
    """Manually trigger email polling"""
    try:
        mail.poll_emails()
        return jsonify({'success': True, 'message': 'Email polling triggered'})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/email-monitor/start', methods=['POST'])
def start_monitor():
    """Start email monitoring"""
    try:
        mail.start_email_monitor()
        return jsonify({'success': True, 'message': 'Email monitor started'})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/email-monitor/stop', methods=['POST'])
def stop_monitor():
    """Stop email monitoring"""
    try:
        mail.stop_email_monitor()
        return jsonify({'success': True, 'message': 'Email monitor stopped'})
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/health', methods=['GET'])
def health_check():
    """Health check"""
    return jsonify({
        'status': 'healthy',
        'scheduler_running': mail.scheduler.running
    })



def cleanup_thread_pools():
    logger.info("[Cleanup] Shutting down thread pools...")
    audio_thread_pool.shutdown(wait=True)
    transcription_thread_pool.shutdown(wait=True)



# ========================
# ✅ Genesys Presence Proxy
# Agents go "On Queue" by setting presence to Available.
# Supports server-side Client Credentials to bypass user-level scope limits.
# ========================
import requests as req_lib
import time

GENESYS_API = 'https://api.aps1.pure.cloud'
GENESYS_LOGIN = 'https://login.aps1.pure.cloud'

genesys_cc_token = None
genesys_cc_token_expiry = 0

def get_genesys_cc_token():
    """Fetches and caches a server-side Client Credentials access token"""
    global genesys_cc_token, genesys_cc_token_expiry
    if genesys_cc_token and time.time() < genesys_cc_token_expiry:
        return genesys_cc_token
    
    client_id = os.getenv('GENESYS_CLIENT_ID')
    client_secret = os.getenv('GENESYS_CLIENT_SECRET')
    if not client_id or not client_secret:
        return None
        
    try:
        resp = req_lib.post(
            f"{GENESYS_LOGIN}/oauth/token",
            data={"grant_type": "client_credentials"},
            auth=(client_id.strip(), client_secret.strip()),
            timeout=10
        )
        if resp.ok:
            data = resp.json()
            genesys_cc_token = data.get("access_token")
            expires_in = data.get("expires_in", 3600)
            genesys_cc_token_expiry = time.time() + expires_in - 300
            logger.info("[Genesys] Server-side Client Credentials token obtained successfully")
            return genesys_cc_token
        else:
            logger.error(f"[Genesys] CC Auth Failed: {resp.text}")
            return None
    except Exception as e:
        logger.error(f"[Genesys] CC Auth Exception: {e}")
        return None

@app.route('/api/genesys/presence', methods=['PUT', 'OPTIONS'])
def genesys_presence():
    if request.method == 'OPTIONS':
        return '', 204
    try:
        data = request.get_json()
        user_id   = data.get('userId')
        available = data.get('available')   # True → On Queue, False → Off Queue
        user_token = data.get('token')

        if not user_id or available is None:
            return jsonify({'error': 'Missing userId or available status'}), 400

        # Prioritize server-side Client Credentials token if available
        cc_token = get_genesys_cc_token()
        active_token = cc_token if cc_token else user_token

        if not active_token:
            return jsonify({'error': 'No Genesys token available (neither Client Credentials nor user token)'}), 401

        headers = {'Authorization': f'Bearer {active_token}', 'Content-Type': 'application/json'}

        # Step 1: fetch presence definitions to find Available / Busy IDs
        pdefs_resp = req_lib.get(
            f'{GENESYS_API}/api/v2/presencedefinitions?pageSize=100&deactivated=false',
            headers=headers, timeout=10
        )
        if not pdefs_resp.ok:
            return jsonify({'error': f'Could not fetch presence definitions: {pdefs_resp.text}'}), 502

        pdefs = pdefs_resp.json().get('entities', [])

        # Log all available presence definitions for debugging
        logger.info(f"[Genesys] Available presence definitions: {[{'name': p.get('name'), 'systemPresence': p.get('systemPresence'), 'id': p.get('id')} for p in pdefs]}")

        if available:
            # Going ON Queue → use "On Queue" systemPresence (not just "Available")
            target = next((p for p in pdefs if p.get('systemPresence') == 'On Queue'), None)
            if not target:
                # Fallback: try Available, then Away
                target = next((p for p in pdefs if p.get('systemPresence') == 'Available'), None)
                logger.warning("[Genesys] 'On Queue' presence not found, falling back to 'Available'")
            target_system = 'On Queue'
        else:
            # Going OFF Queue → set to Available (not Busy — agent stays reachable but off queue)
            target = next((p for p in pdefs if p.get('systemPresence') == 'Available'), None)
            if not target:
                target = next((p for p in pdefs if p.get('systemPresence') == 'Away'), None)
            target_system = 'Available'

        if not target:
            return jsonify({'error': f'No presence definition found for systemPresence={target_system}'}), 400

        logger.info(f"[Genesys] Setting presence to: {target.get('name')} (systemPresence={target.get('systemPresence')}, id={target.get('id')})")

        # Step 2: PATCH user presence
        resp = req_lib.patch(
            f'{GENESYS_API}/api/v2/users/{user_id}/presences/PURECLOUD',
            json={'presenceDefinition': {'id': target['id']}, 'primary': True},
            headers=headers, timeout=10
        )
        if resp.ok:
            # Also update routing status (IDLE = On Queue, OFF_QUEUE = Off Queue)
            routing_status = 'IDLE' if available else 'OFF_QUEUE'
            
            # Self-healing Station Association Logic (if going On Queue)
            if available:
                try:
                    # 1. Fetch current station status
                    station_url = f'{GENESYS_API}/api/v2/users/{user_id}/station'
                    st_resp = req_lib.get(station_url, headers=headers, timeout=5)
                    
                    associated_st = None
                    default_st = None
                    
                    if st_resp.ok:
                        st_data = st_resp.json()
                        associated_st = st_data.get('associatedStation')
                        default_st = st_data.get('defaultStation')
                    
                    station_to_associate = None
                    if not associated_st:
                        if default_st and default_st.get('id'):
                            station_to_associate = default_st['id']
                            logger.info(f"[Genesys] User {user_id} has no active station. Found default station to associate: {default_st.get('name')} ({station_to_associate})")
                        else:
                            # Fallback: search all stations for one matching user's name
                            user_resp = req_lib.get(f'{GENESYS_API}/api/v2/users/{user_id}', headers=headers, timeout=5)
                            if user_resp.ok:
                                u_data = user_resp.json()
                                u_name = u_data.get('name', '').lower()
                                
                                # List stations
                                all_st_resp = req_lib.get(f'{GENESYS_API}/api/v2/stations?pageSize=100', headers=headers, timeout=5)
                                if all_st_resp.ok:
                                    stations_list = all_st_resp.json().get('entities', [])
                                    # Look for station containing user name or matching name
                                    matching_st = next((s for s in stations_list if u_name in s.get('name', '').lower() or "gowtham" in s.get('name', '').lower()), None)
                                    if matching_st:
                                        station_to_associate = matching_st.get('id')
                                        logger.info(f"[Genesys] Found matching station for user {u_name}: {matching_st.get('name')} ({station_to_associate})")
                        
                        if station_to_associate:
                            # 2. Associate station
                            assoc_url = f'{GENESYS_API}/api/v2/users/{user_id}/station/associatedstation/{station_to_associate}'
                            assoc_resp = req_lib.put(assoc_url, headers=headers, timeout=10)
                            if assoc_resp.status_code in [200, 202, 204]:
                                logger.info(f"[Genesys] Successfully associated station {station_to_associate} for user {user_id}")
                                time.sleep(2.0)  # Allow association to propagate before routing status change
                            else:
                                logger.warning(f"[Genesys] Failed to associate station: {assoc_resp.text}")
                except Exception as st_err:
                    logger.error(f"[Genesys] Station auto-association exception: {st_err}")

            if available:
                # When presence is set to "On Queue", Genesys typically handles
                # routing status (IDLE) automatically. We attempt an explicit PUT
                # as a belt-and-suspenders measure, but don't fail if it errors.
                try:
                    routing_resp = req_lib.put(
                        f'{GENESYS_API}/api/v2/users/{user_id}/routingstatus',
                        json={'status': 'IDLE'},
                        headers=headers, timeout=10
                    )
                    if routing_resp.ok:
                        logger.info(f"[Genesys] Routing status explicitly set to IDLE for user {user_id}")
                        return jsonify({
                            'success': True, 
                            'presence': target_system, 
                            'routingStatus': 'IDLE',
                            'usingClientCredentials': bool(cc_token)
                        }), 200
                    else:
                        # This is expected if Genesys already set IDLE via the On Queue presence,
                        # or if the agent lacks explicit queue membership. Still return success.
                        logger.info(f"[Genesys] Routing status PUT returned {routing_resp.status_code} — expected when 'On Queue' presence handles routing automatically. Response: {routing_resp.text}")
                except Exception as routing_err:
                    logger.warning(f"[Genesys] Routing status PUT exception (non-fatal): {routing_err}")

                # Presence is "On Queue" — agent should be routable. Return success.
                return jsonify({
                    'success': True,
                    'presence': target_system,
                    'routingStatus': 'ON_QUEUE',
                    'usingClientCredentials': bool(cc_token)
                }), 200
            else:
                # Going OFF Queue → presence set to Available, which removes agent from queue routing.
                # No need to explicitly set routingstatus — Genesys handles the transition.
                logger.info(f"[Genesys] Presence updated to {target_system} (Off Queue). Agent is now available but off queue.")
                return jsonify({
                    'success': True, 
                    'presence': target_system, 
                    'routingStatus': 'OFF_QUEUE',
                    'usingClientCredentials': bool(cc_token)
                }), 200
        else:
            return jsonify({'error': resp.text}), resp.status_code

    except Exception as e:
        logger.error(f'[Genesys] Presence proxy error: {e}')
        return jsonify({'error': str(e)}), 500


import atexit
atexit.register(cleanup_thread_pools)

# Main execution block
if __name__ == '__main__':
    logger.info("Starting Flask-SocketIO app...")
    mail.start_email_monitor()
    socketio.run(app, host='0.0.0.0', port=5989, debug=False, allow_unsafe_werkzeug=True)