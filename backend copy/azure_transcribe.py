"""
Azure Speech-to-Text Transcription Module
Replaces Soniox for transcription
"""

import os
import tempfile
import wave
import numpy as np
import azure.cognitiveservices.speech as speechsdk

# Get logger from your existing logger_config
from logger_config import get_logger
logger = get_logger("AIVoiceLogger")

class AzureTranscriber:
    """
    Handles all Azure API transcription operations
    Drop-in replacement for Soniox transcription
    """
    
    def __init__(self, api_key=None, region=None, language="en-US"):
        self.api_key = api_key or os.getenv("AZURE_SPEECH_KEY")
        self.region = region or os.getenv("AZURE_SPEECH_REGION")
        self.language = language
        
        if not self.api_key or not self.region:
            error_msg = "[Azure] AZURE_SPEECH_KEY or AZURE_SPEECH_REGION environment variable not set!"
            logger.error(error_msg)
            raise ValueError("AZURE_SPEECH_KEY and AZURE_SPEECH_REGION are required.")
        
        try:
            self.speech_config = speechsdk.SpeechConfig(subscription=self.api_key, region=self.region)
            self.speech_config.speech_recognition_language = self.language
            logger.info("[Azure] Client configured successfully")
        except Exception as e:
            logger.error(f"[Azure] Failed to initialize config: {e}", exc_info=True)
            raise

    def transcribe_file(self, file_path, language=None):
        if language:
            speech_config = speechsdk.SpeechConfig(subscription=self.api_key, region=self.region)
            speech_config.speech_recognition_language = language
        else:
            speech_config = self.speech_config

        try:
            if not os.path.exists(file_path):
                logger.error(f"[Azure] File not found: {file_path}")
                return ""
            
            # Check audio properties to avoid empty/short files
            try:
                with wave.open(file_path, 'rb') as wf:
                    framerate = wf.getframerate()
                    n_frames = wf.getnframes()
                    duration = n_frames / float(framerate)
                    
                    if duration < 0.3:
                        logger.warning(f"[Azure] Audio too short ({duration:.2f}s), skipping")
                        return ""
            except Exception as e:
                logger.error(f"[Azure] Error reading WAV properties: {e}")
                return ""

            audio_config = speechsdk.audio.AudioConfig(filename=file_path)
            speech_recognizer = speechsdk.SpeechRecognizer(speech_config=speech_config, audio_config=audio_config)
            
            result = speech_recognizer.recognize_once_async().get()
            
            if result.reason == speechsdk.ResultReason.RecognizedSpeech:
                transcript = result.text
                logger.info(f"[Azure] ✅ SUCCESS: '{transcript}'")
                return transcript
            elif result.reason == speechsdk.ResultReason.NoMatch:
                logger.warning(f"[Azure] ⚠️ No speech could be recognized.")
                return ""
            elif result.reason == speechsdk.ResultReason.Canceled:
                cancellation_details = result.cancellation_details
                logger.error(f"[Azure] ❌ Speech Recognition canceled: {cancellation_details.reason}")
                if cancellation_details.reason == speechsdk.CancellationReason.Error:
                    logger.error(f"[Azure] Error details: {cancellation_details.error_details}")
                return ""
        except Exception as e:
            logger.error(f"[Azure] ❌ Transcription error for {file_path}: {e}", exc_info=True)
            return ""

    def transcribe_numpy_audio(self, audio_data, sample_rate=16000, language=None):
        try:
            duration = len(audio_data) / float(sample_rate)
            if duration < 0.3:
                return ""
            
            if audio_data.dtype == np.float32 or audio_data.dtype == np.float64:
                audio_int16 = (audio_data * 32767).astype(np.int16)
            else:
                audio_int16 = audio_data.astype(np.int16)
            
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmpfile:
                with wave.open(tmpfile.name, 'wb') as wf:
                    wf.setnchannels(1)
                    wf.setsampwidth(2)
                    wf.setframerate(sample_rate)
                    wf.writeframes(audio_int16.tobytes())
                temp_path = tmpfile.name
            
            transcript = self.transcribe_file(temp_path, language=language)
            
            try:
                os.remove(temp_path)
            except:
                pass
            
            return transcript
        except Exception as e:
            logger.error(f"[Azure] Error transcribing numpy audio: {e}", exc_info=True)
            return ""

_azure_transcriber = None

def init_azure(api_key=None, region=None, language="en-US"):
    global _azure_transcriber
    try:
        _azure_transcriber = AzureTranscriber(api_key=api_key, region=region, language=language)
        logger.info("[Azure] Global transcriber initialized")
        return _azure_transcriber
    except Exception as e:
        logger.error(f"[Azure] Failed to initialize global transcriber: {e}")
        raise

def transcribe_audio(file_path, language=None):
    if _azure_transcriber is None:
        raise RuntimeError("[Azure] Transcriber not initialized. Call init_azure() first.")
    return _azure_transcriber.transcribe_file(file_path, language=language)

def transcribe_numpy(audio_data, sample_rate=16000, language=None):
    if _azure_transcriber is None:
        raise RuntimeError("[Azure] Transcriber not initialized. Call init_azure() first.")
    return _azure_transcriber.transcribe_numpy_audio(audio_data, sample_rate, language)

class AzureModelManager:
    def __init__(self):
        logger.info("[Azure] AzureModelManager initialized (replacing SonioxModelManager)")
    
    def transcribe_safe(self, audio_path):
        transcript = transcribe_audio(audio_path)
        return {'text': transcript}

class AzureStreamingRecognizer:
    def __init__(self, callback, api_key=None, region=None, language="en-US"):
        self.api_key = api_key or os.getenv("AZURE_SPEECH_KEY")
        self.region = region or os.getenv("AZURE_SPEECH_REGION")
        self.language = language
        self.callback = callback
        
        if not self.api_key or not self.region:
            logger.error("[AzureStreaming] AZURE_SPEECH_KEY or AZURE_SPEECH_REGION not set!")
            return
            
        self.push_stream = speechsdk.audio.PushAudioInputStream()
        self.audio_config = speechsdk.audio.AudioConfig(stream=self.push_stream)
        
        self.speech_config = speechsdk.SpeechConfig(subscription=self.api_key, region=self.region)
        self.speech_config.speech_recognition_language = self.language
        # Force exact match for standard PCM
        self.speech_config.set_property(speechsdk.PropertyId.SpeechServiceConnection_LanguageIdMode, "Continuous")
        
        self.recognizer = speechsdk.SpeechRecognizer(
            speech_config=self.speech_config, 
            audio_config=self.audio_config
        )
        
        self.recognizer.recognizing.connect(self._recognizing_handler)
        self.recognizer.recognized.connect(self._recognized_handler)
        self.recognizer.session_stopped.connect(self._session_stopped_handler)
        self.recognizer.canceled.connect(self._canceled_handler)
        
        self._running = False
        
    def _recognizing_handler(self, evt):
        if evt.result.reason == speechsdk.ResultReason.RecognizingSpeech:
            text = evt.result.text.strip()
            if text:
                self.callback(text, False)
                
    def _recognized_handler(self, evt):
        if evt.result.reason == speechsdk.ResultReason.RecognizedSpeech:
            text = evt.result.text.strip()
            if text:
                self.callback(text, True)
                
    def _canceled_handler(self, evt):
        logger.error(f"[AzureStreaming] Canceled: {evt.reason}")
        if evt.reason == speechsdk.CancellationReason.Error:
            logger.error(f"[AzureStreaming] Error details: {evt.error_details}")
            
    def _session_stopped_handler(self, evt):
        logger.info(f"[AzureStreaming] Session stopped.")
            
    def start(self):
        self._running = True
        self.recognizer.start_continuous_recognition_async()
        
    def stop(self):
        self._running = False
        self.recognizer.stop_continuous_recognition_async()
        try:
            self.push_stream.close()
        except Exception:
            pass
        
    def write_audio(self, audio_bytes):
        if self._running:
            self.push_stream.write(audio_bytes)

