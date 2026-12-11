# ==============================================================
# Shared Configuration
# All shared constants used across app.py, langchain_phi_agent.py,
# and mail.py should be defined here and imported from here.
# ==============================================================

# LLM endpoint — Ollama (local) with OpenAI-compatible API
PHI_API_URL = "http://localhost:11434/v1/chat/completions"

# Model loaded in Ollama
PHI_MODEL_NAME = "llama3.2"
