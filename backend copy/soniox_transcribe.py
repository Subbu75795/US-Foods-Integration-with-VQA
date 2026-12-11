"""
Soniox Speech-to-Text Transcription Module
Replaces Whisper for more accurate, hallucination-free transcription
Author: Voice Analysis Team
Date: October 22, 2025
"""

import os
import logging
import tempfile
import wave
import numpy as np
from soniox.speech_service import SpeechClient
from soniox.transcribe_file import transcribe_file_short

# Get logger from your existing logger_config
from logger_config import get_logger
logger = get_logger("AIVoiceLogger")


class SonioxTranscriber:
    """
    Handles all Soniox API transcription operations
    Drop-in replacement for Whisper transcription
    """
    
    def __init__(self, api_key=None, language="en"):
        """
        Initialize Soniox transcription client
        
        Args:
            api_key (str): Soniox API key (defaults to SONIOX_API_KEY env var)
            language (str): Default language code (default: "en")
        """
        self.api_key = api_key or os.getenv("SONIOX_API_KEY")
        self.language = language
        
        if not self.api_key:
            error_msg = "[Soniox] SONIOX_API_KEY environment variable not set!"
            logger.error(error_msg)
            raise ValueError("SONIOX_API_KEY is required. Get it from https://soniox.com")
        
        try:
            # Initialize Soniox client
            self.client = SpeechClient(api_key=self.api_key)
            logger.info("[Soniox] Client initialized successfully")
        except Exception as e:
            logger.error(f"[Soniox] Failed to initialize client: {e}", exc_info=True)
            raise
    
    def transcribe_file(self, file_path, language=None):
        """
        Transcribe audio file using Soniox API
        
        Args:
            file_path (str): Path to WAV audio file
            language (str): Language code (defaults to instance language)
        
        Returns:
            str: Transcribed text (empty string on error)
        """
        lang = language or self.language
        
        try:
            # Check file exists and get size
            if not os.path.exists(file_path):
                logger.error(f"[Soniox] File not found: {file_path}")
                return ""
            
            file_size = os.path.getsize(file_path)
            logger.debug(f"[Soniox] File: {file_path} | Size: {file_size} bytes")
            
            # Check audio properties
            try:
                with wave.open(file_path, 'rb') as wf:
                    channels = wf.getnchannels()
                    sample_width = wf.getsampwidth()
                    framerate = wf.getframerate()
                    n_frames = wf.getnframes()
                    duration = n_frames / float(framerate)
                    
                    logger.info(f"[Soniox] Audio: {duration:.2f}s | {framerate}Hz | {channels}ch | {sample_width*8}bit")
                    
                    # Skip if too short
                    if duration < 0.3:  # Less than 300ms
                        logger.warning(f"[Soniox] Audio too short ({duration:.2f}s), skipping")
                        return ""
            except Exception as e:
                logger.error(f"[Soniox] Error reading WAV properties: {e}")
                return ""
            
            # Transcribe using Soniox short file API
            logger.debug(f"[Soniox] Calling API with model={lang}_v2")
            result = transcribe_file_short(
                file_path,
                self.client,
                model=f"{lang}_v2"
            )
            
            # Debug: Log raw result
            logger.debug(f"[Soniox] Raw result type: {type(result)}")
            logger.debug(f"[Soniox] Has 'words' attr: {hasattr(result, 'words')}")
            
            # Extract text from word results
            if result and hasattr(result, 'words') and result.words:
                transcript = " ".join([word.text for word in result.words])
                word_count = len(result.words)
                logger.info(f"[Soniox] ✅ SUCCESS: '{transcript}' ({word_count} words)")
                return transcript
            else:
                logger.warning(f"[Soniox] ⚠️ Empty result (no speech detected in {duration:.2f}s audio)")
                return ""
                
        except Exception as e:
            logger.error(f"[Soniox] ❌ Transcription error for {file_path}: {e}", exc_info=True)
            return ""
    
    def transcribe_numpy_audio(self, audio_data, sample_rate=16000, language=None):
        """
        Transcribe numpy audio array directly (saves to temp WAV first)
        
        Args:
            audio_data (np.ndarray): Audio data as numpy array (int16 or float32)
            sample_rate (int): Audio sample rate (default: 16000)
            language (str): Language code (defaults to instance language)
        
        Returns:
            str: Transcribed text (empty string on error)
        """
        try:
            # Check audio length
            duration = len(audio_data) / float(sample_rate)
            logger.debug(f"[Soniox] Processing numpy audio: {duration:.2f}s")
            
            # Skip if too short
            if duration < 0.3:
                logger.debug(f"[Soniox] Audio too short ({duration:.2f}s), skipping")
                return ""
            
            # Convert float32 to int16 if needed
            if audio_data.dtype == np.float32 or audio_data.dtype == np.float64:
                audio_int16 = (audio_data * 32767).astype(np.int16)
            else:
                audio_int16 = audio_data.astype(np.int16)
            
            # Create temporary WAV file
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmpfile:
                with wave.open(tmpfile.name, 'wb') as wf:
                    wf.setnchannels(1)  # Mono
                    wf.setsampwidth(2)  # 16-bit
                    wf.setframerate(sample_rate)
                    wf.writeframes(audio_int16.tobytes())
                temp_path = tmpfile.name
            
            # Transcribe the temporary file
            transcript = self.transcribe_file(temp_path, language=language)
            
            # Clean up temp file
            try:
                os.remove(temp_path)
            except:
                pass
            
            return transcript
            
        except Exception as e:
            logger.error(f"[Soniox] Error transcribing numpy audio: {e}", exc_info=True)
            return ""


# ============================================
# GLOBAL INSTANCE AND CONVENIENCE FUNCTIONS
# ============================================

# Global transcriber instance (initialized by init_soniox)
_soniox_transcriber = None


def init_soniox(api_key=None, language="en"):
    """
    Initialize global Soniox transcriber instance
    Call this once at app startup
    
    Args:
        api_key (str): Soniox API key (defaults to SONIOX_API_KEY env var)
        language (str): Default language code (default: "en")
    
    Returns:
        SonioxTranscriber: Initialized transcriber instance
    """
    global _soniox_transcriber
    
    try:
        _soniox_transcriber = SonioxTranscriber(api_key=api_key, language=language)
        logger.info("[Soniox] Global transcriber initialized")
        return _soniox_transcriber
    except Exception as e:
        logger.error(f"[Soniox] Failed to initialize global transcriber: {e}")
        raise


def transcribe_audio(file_path, language=None):
    """
    Transcribe audio file - DROP-IN REPLACEMENT for Whisper transcribe_audio
    
    Args:
        file_path (str): Path to WAV audio file
        language (str): Language code (defaults to "en")
    
    Returns:
        str: Transcribed text
    """
    if _soniox_transcriber is None:
        raise RuntimeError(
            "[Soniox] Transcriber not initialized. Call init_soniox() first at app startup."
        )
    
    return _soniox_transcriber.transcribe_file(file_path, language=language)


def transcribe_numpy(audio_data, sample_rate=16000, language=None):
    """
    Transcribe numpy audio array directly
    
    Args:
        audio_data (np.ndarray): Audio data as numpy array
        sample_rate (int): Audio sample rate (default: 16000)
        language (str): Language code (defaults to "en")
    
    Returns:
        str: Transcribed text
    """
    if _soniox_transcriber is None:
        raise RuntimeError(
            "[Soniox] Transcriber not initialized. Call init_soniox() first at app startup."
        )
    
    return _soniox_transcriber.transcribe_numpy_audio(audio_data, sample_rate, language)


# ============================================
# MOCK MODEL MANAGER (DROP-IN REPLACEMENT)
# ============================================

class SonioxModelManager:
    """
    Drop-in replacement for your existing Whisper ModelManager class
    Provides same interface but uses Soniox backend
    """
    
    def __init__(self):
        logger.info("[Soniox] SonioxModelManager initialized (replacing Whisper ModelManager)")
    
    def transcribe_safe(self, audio_path):
        """
        Drop-in replacement for ModelManager.transcribe_safe()
        Returns dict with 'text' key to match Whisper API
        
        Args:
            audio_path (str): Path to audio file
        
        Returns:
            dict: {'text': transcript_text}
        """
        transcript = transcribe_audio(audio_path)
        return {'text': transcript}
