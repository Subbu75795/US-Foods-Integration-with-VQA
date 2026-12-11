import logging
import subprocess
import sys
import re

logger = logging.getLogger("AI_Voice_Logger")

def ensure_spacy_model(model_name="en_core_web_lg"):
    """
    Ensures that the required spaCy model is downloaded.
    If not, it downloads it programmatically.
    """
    import spacy
    try:
        spacy.load(model_name)
        logger.info(f"[PII] spaCy model '{model_name}' is already installed.")
    except OSError:
        logger.info(f"[PII] spaCy model '{model_name}' not found. Downloading...")
        try:
            subprocess.check_call([sys.executable, "-m", "spacy", "download", model_name])
            logger.info(f"[PII] Successfully downloaded spaCy model '{model_name}'.")
        except subprocess.CalledProcessError as e:
            logger.error(f"[PII] Failed to download spaCy model '{model_name}': {e}")

# Attempt to load dependencies. Since this might be imported before pip install completes
# in a dev environment, handle missing imports gracefully.
try:
    from presidio_analyzer import AnalyzerEngine
    from presidio_anonymizer import AnonymizerEngine
    PRESIDIO_AVAILABLE = True
except ImportError:
    PRESIDIO_AVAILABLE = False
    logger.warning("[PII] presidio-analyzer or presidio-anonymizer not installed.")

class PIIRedactor:
    def __init__(self):
        self.analyzer = None
        self.anonymizer = None
        
        self.curse_words = [
            "fuck",
            "fucking",
            "bitch",
            "shit",
            "asshole",
            "bastard",
            "damn"
        ]
        self.curse_pattern = re.compile(
            r'\b(?:' + '|'.join(map(re.escape, self.curse_words)) + r')\b', 
            re.IGNORECASE
        )
        
        # Configure the active entities here. 
        # To add or remove entities, modify this list.
        # Removed 'PERSON' and 'EMAIL_ADDRESS' as per user request.
        self.active_entities = [
            "CREDIT_CARD",
            "PHONE_NUMBER",
            "US_SSN",
            "US_BANK_NUMBER",
            "IBAN_CODE",
            "IP_ADDRESS",
            "LOCATION"
        ]

        if PRESIDIO_AVAILABLE:
            try:
                ensure_spacy_model("en_core_web_lg")
                self.analyzer = AnalyzerEngine()
                self.anonymizer = AnonymizerEngine()
                logger.info("[PII] Presidio PIIRedactor initialized successfully.")
            except Exception as e:
                logger.error(f"[PII] Error initializing Presidio engines: {e}")

    def redact_transcript(self, text: str):
        """
        Detects and redacts PII from the transcript based on active_entities.
        Returns: (redacted_text: str, pii_detected: bool)
        """
        if not text:
            return text, False
            
        original_text = text
        text = self.curse_pattern.sub("[PROFANITY]", text)
        profanity_detected = text != original_text

        if not self.analyzer or not self.anonymizer:
            return text, profanity_detected

        try:
            # Analyze text for PII
            results = self.analyzer.analyze(
                text=text,
                entities=self.active_entities,
                language='en'
            )
            
            pii_detected = len(results) > 0 or profanity_detected

            # Anonymize/Redact
            if pii_detected:
                anonymized_result = self.anonymizer.anonymize(
                    text=text,
                    analyzer_results=results
                )
                return anonymized_result.text, True
            
            return text, False
        except Exception as e:
            logger.error(f"[PII] Redaction failed: {e}")
            return text, False
