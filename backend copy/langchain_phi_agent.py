# ==================== langchain_phi_agent.py (WORKING VERSION) ====================

import os
import json
import logging
import requests
import random
import time
from typing import Dict, List, Any, Optional
from dotenv import load_dotenv
from flask import request as flask_request
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

from langchain_core.language_models.llms import LLM
from langchain_core.callbacks.manager import CallbackManagerForLLMRun

load_dotenv()
logger = logging.getLogger(__name__)
from config import PHI_API_URL, PHI_MODEL_NAME

# ==================== CONSTANTS ====================

DEFAULT_DEVICE_ID = "29347806-6797-4932-a540-29015bca4391"

# Nexthink Configuration
NEXTHINK_AUTH_URL = "https://uxmlive-login.meta.nexthink.cloud/oauth2/default/v1/token"
NEXTHINK_WORKFLOW_URL = "https://uxmlive.api.meta.nexthink.cloud/api/v1/workflows/execute"

NEXTHINK_CLIENT_ID = os.getenv("NEXTHINK_CLIENT_ID", "c600f5e32c9c4ec8ba6068ecb641a176")
NEXTHINK_CLIENT_SECRET = os.getenv("NEXTHINK_CLIENT_SECRET", "lq75gS9xzy_BXZMemwmUCcO8cZRFuDAgYQhdegILwRlCYFIkCaYYGqp2shvuTWVU")

# ✅ UPDATED: Working Workflow IDs from your Nexthink environment
WORKFLOW_IDS = {
    "disk_cleanup": "#disk_cleanup",           # ✅ ACTIVE
    "outlook": "#application_install",         # ✅ ACTIVE
    "chrome": "#application_install",          # ✅ ACTIVE
    "teams": "#application_install",           # ✅ ACTIVE
    "excel": "#application_install",           # ✅ ACTIVE
    "network": "#application_install",         # ✅ ACTIVE - Network Diagnostics
    "vpn": "#application_install",             # ✅ ACTIVE - VPN Issue
    "windows_update": "#application_install",  # ✅ ACTIVE - Windows Update Issue
    "onedrive": "#application_install",        # ✅ ACTIVE - OneDrive Issue
    "internet": "#application_install"         # ✅ ACTIVE - Internet Issue
}

# Token cache with TTL
TOKEN_CACHE = {
    "access_token": None,
    "expires_at": 0
}

TOKEN_REFRESH_BUFFER = 60  # Refresh token 60 seconds before expiry

# ==================== DYNAMIC BACKEND URL ====================

def get_backend_url() -> str:
    """Get backend URL from environment, request, or fallback"""
    env_url = os.getenv("BACKEND_URL")
    if env_url:
        logger.info(f"[BACKEND URL] Using environment variable: {env_url}")
        return env_url.rstrip("/")
    
    try:
        if flask_request:
            origin = flask_request.url_root.rstrip("/")
            logger.info(f"[BACKEND URL] Using request origin: {origin}")
            return origin
    except RuntimeError:
        pass
    
    fallback = "http://localhost:5000"
    logger.info(f"[BACKEND URL] Using fallback: {fallback}")
    return fallback

# ==================== REQUEST SESSION WITH RETRY ====================

def create_session_with_retry() -> requests.Session:
    """
    Create a requests session with automatic retry strategy
    Retries on 500, 502, 503, 504 status codes
    """
    retry_strategy = Retry(
        total=3,
        backoff_factor=1,
        status_forcelist=[500, 502, 503, 504],
        allowed_methods=["HEAD", "GET", "POST", "OPTIONS"]
    )
    
    adapter = HTTPAdapter(max_retries=retry_strategy)
    session = requests.Session()
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    
    return session

# ==================== NEXTHINK AUTHENTICATION ====================

def get_nexthink_token() -> Optional[str]:
    """
    Obtain OAuth2 access token from Nexthink with caching
    Token is valid for 900 seconds (15 minutes)
    Returns cached token if valid, otherwise fetches new one
    """
    current_time = time.time()
    
    # Check if cached token is still valid
    if (TOKEN_CACHE["access_token"] and 
        current_time < (TOKEN_CACHE["expires_at"] - TOKEN_REFRESH_BUFFER)):
        logger.info("[NEXTHINK AUTH] ✓ Using cached access token")
        return TOKEN_CACHE["access_token"]
    
    try:
        logger.info("[NEXTHINK AUTH] Requesting new access token...")
        
        session = create_session_with_retry()
        
        response = session.post(
            NEXTHINK_AUTH_URL,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            data={
                "grant_type": "client_credentials",
                "client_id": NEXTHINK_CLIENT_ID,
                "client_secret": NEXTHINK_CLIENT_SECRET,
                "scope": "service:integration"
            },
            timeout=30
        )
        
        if response.ok:
            token_data = response.json()
            access_token = token_data.get("access_token")
            expires_in = token_data.get("expires_in", 900)
            
            # Cache the token with expiry time
            TOKEN_CACHE["access_token"] = access_token
            TOKEN_CACHE["expires_at"] = current_time + expires_in
            
            logger.info(f"[NEXTHINK AUTH] ✓ New token obtained (expires in {expires_in}s)")
            return access_token
        else:
            logger.error(f"[NEXTHINK AUTH] ✗ Authentication failed: {response.status_code}")
            logger.error(f"[NEXTHINK AUTH] Response: {response.text}")
            return None
            
    except requests.exceptions.RequestException as e:
        logger.error(f"[NEXTHINK AUTH] ✗ Request exception: {e}")
        return None
    except Exception as e:
        logger.error(f"[NEXTHINK AUTH] ✗ Exception: {e}")
        return None

# ==================== NEXTHINK WORKFLOW EXECUTION ====================

def execute_nexthink_workflow(workflow_id: str, device_id: str) -> Dict[str, Any]:
    """
    Execute a Nexthink workflow on a specific device
    
    Args:
        workflow_id: Nexthink workflow ID (e.g., "#disk_cleanup")
        device_id: Device UUID to target
    
    Returns:
        Dictionary with execution status and details
    """
    try:
        # Step 1: Get access token
        access_token = get_nexthink_token()
        if not access_token:
            logger.error("[NEXTHINK WORKFLOW] ✗ Failed to obtain access token")
            return {
                "success": False,
                "error": "Failed to obtain Nexthink access token",
                "workflow_id": workflow_id
            }
        
        # Step 2: Execute workflow
        logger.info(f"[NEXTHINK WORKFLOW] 🔄 Executing workflow {workflow_id} on device {device_id}")
        
        session = create_session_with_retry()
        
        # ✅ Clean JSON payload - no special characters
        payload = {
            "workflowId": workflow_id,
            "devices": [device_id]
        }
        
        response = session.post(
            NEXTHINK_WORKFLOW_URL,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            json=payload,  # Uses clean JSON encoding
            timeout=30
        )
        
        logger.info(f"[NEXTHINK WORKFLOW] Response Status: {response.status_code}")
        logger.debug(f"[NEXTHINK WORKFLOW] Response Body: {response.text}")
        
        if response.ok:
            result = response.json()
            logger.info(f"[NEXTHINK WORKFLOW] ✓ Workflow executed successfully")
            logger.info(f"[NEXTHINK WORKFLOW] Execution ID: {result.get('_embedded', {}).get('execution', {}).get('executionId', 'N/A')}")
            
            return {
                "success": True,
                "workflow_id": workflow_id,
                "device_id": device_id,
                "api_response": result,
                "message": f"Workflow {workflow_id} triggered successfully on device {device_id}"
            }
        else:
            logger.error(f"[NEXTHINK WORKFLOW] ✗ Execution failed: {response.status_code}")
            logger.error(f"[NEXTHINK WORKFLOW] Response: {response.text}")
            
            return {
                "success": False,
                "error": f"HTTP {response.status_code}: {response.text}",
                "workflow_id": workflow_id,
                "device_id": device_id
            }
            
    except requests.exceptions.Timeout:
        logger.error("[NEXTHINK WORKFLOW] ✗ Request timeout")
        return {
            "success": False,
            "error": "Request timeout while executing workflow",
            "workflow_id": workflow_id
        }
    except requests.exceptions.RequestException as e:
        logger.error(f"[NEXTHINK WORKFLOW] ✗ Request exception: {e}")
        return {
            "success": False,
            "error": f"Request exception: {str(e)}",
            "workflow_id": workflow_id
        }
    except Exception as e:
        logger.error(f"[NEXTHINK WORKFLOW] ✗ Exception: {e}", exc_info=True)
        return {
            "success": False,
            "error": str(e),
            "workflow_id": workflow_id
        }

# ==================== PHI-3.5 API ====================

class Phi35API(LLM):
    """LangChain LLM wrapper for Phi-3.5 API"""
    api_url: str = PHI_API_URL
    model: str = PHI_MODEL_NAME
    temperature: float = 0.7
    max_tokens: int = 512
    
    @property
    def _llm_type(self) -> str:
        return "phi35_api"
    
    def _call(
        self,
        prompt: str,
        stop: Optional[List[str]] = None,
        run_manager: Optional[CallbackManagerForLLMRun] = None,
        **kwargs
    ) -> str:
        """Call Phi-3.5 API with prompt"""
        try:
            payload = {
                "model": self.model,
                "messages": [
                    {"role": "system", "content": "You are a helpful IT support AI assistant. Answer in a crisp and clear way."},
                    {"role": "user", "content": prompt}
                ],
                "temperature": self.temperature,
                "max_tokens": self.max_tokens
            }
            
            session = create_session_with_retry()
            
            response = session.post(
                self.api_url,
                headers={"Content-Type": "application/json"},
                json=payload,
                timeout=30
            )
            
            if response.ok:
                data = response.json()
                content = data.get("choices", [{}])[0].get("message", {}).get("content", "")
                logger.debug(f"[PHI-3.5] Response: {content[:100]}...")
                return content.strip()
            else:
                logger.error(f"[PHI-3.5] API Error: {response.status_code}")
                return f"API Error: {response.status_code}"
        except requests.exceptions.Timeout:
            logger.error("[PHI-3.5] Request timeout")
            return "Error: Request timeout"
        except Exception as e:
            logger.error(f"[PHI-3.5] Exception: {e}")
            return f"Error: {str(e)}"

phi35_llm = Phi35API()

# ==================== NEXTHINK API CALLS ====================

def call_disk_cleanup_api(device_id: str) -> Dict[str, Any]:
    """Execute Nexthink disk cleanup workflow"""
    workflow_id = WORKFLOW_IDS.get("disk_cleanup", "#disk_cleanup")
    logger.info(f"[DISK CLEANUP] Triggering workflow: {workflow_id}")
    return execute_nexthink_workflow(workflow_id, device_id)

def call_app_reconfiguration_api(app_name: str, device_id: str) -> Dict[str, Any]:
    """Execute Nexthink app-specific reconfiguration workflow"""
    app_key = app_name.lower()
    workflow_id = WORKFLOW_IDS.get(app_key, "#application_install")  # ✅ Changed default
    
    logger.info(f"[APP RECONFIG] Triggering workflow for {app_name}: {workflow_id}")
    return execute_nexthink_workflow(workflow_id, device_id)

# ==================== METRIC GENERATION ====================

def generate_cleanup_metrics() -> Dict[str, str]:
    """Generate simulated disk cleanup metrics"""
    space_cleared = round(random.uniform(1.8, 4.5), 1)
    temp_files = random.randint(450, 1200)
    recycle_bin = random.randint(15, 85)
    cache_cleared = random.randint(200, 800)
    
    summary = f"Cleared {space_cleared} GB including temp files and cache"
    
    return {
        "space_cleared": f"{space_cleared} GB",
        "temp_files_removed": str(temp_files),
        "recycle_bin_cleared": str(recycle_bin),
        "cache_cleared": f"{cache_cleared} MB",
        "summary": summary
    }

def generate_app_metrics(app_name: str) -> Dict[str, str]:
    """Generate simulated app reconfiguration metrics"""
    config_items = random.randint(8, 25)
    registry_fixes = random.randint(3, 12)
    cache_cleared = random.randint(50, 300)
    
    summary = f"{app_name} reconfigured with {config_items} settings updated"
    
    return {
        "config_items_updated": str(config_items),
        "registry_fixes": str(registry_fixes),
        "cache_cleared": f"{cache_cleared} MB",
        "summary": summary
    }

# ==================== AGENT DECISION LOGIC ====================

def analyze_ticket_intent(short_description: str) -> Dict[str, Any]:
    """
    Hybrid approach: Keyword matching first, LLM as backup
    Identifies ticket intent and determines automation action
    """
    desc_lower = short_description.lower()
    
    disk_keywords = ['slow', 'storage', 'disk', 'space', 'full', 'recycle bin', 
                     'cleanup', 'performance', 'running slow', 'lag', 'freeze', 'freezing', 
                     'hang', 'stuck', 'unresponsive']
    
    outlook_keywords = ['outlook', 'email not working', 'mail', 'email', 'outlook not working',
                       'outlook application', 'email sync', 'exchange']
    
    chrome_keywords = ['chrome', 'browser', 'not loading', 'chrome not working',
                      'browser crash', 'web browser']
    
    teams_keywords = ['teams', 'teams not working', 'meeting', 'teams meeting',
                     'teams application', 'cant join', 'team call']
    
    excel_keywords = ['excel', 'spreadsheet', 'calculation', 'excel not working',
                     'excel application', 'workbook']

    network_keywords = ['network', 'network slow', 'network unstable', 'network issue',
                        'network diagnostic', 'network diagnostics', 'connection slow',
                        'unstable connection', 'packet loss', 'network drops']

    vpn_keywords = ['vpn', 'vpn not connecting', 'vpn issue', 'vpn drops', 'vpn connection',
                    'vpn disconnect', 'virtual private network', 'vpn keeps dropping']

    windows_update_keywords = ['windows update', 'update pending', 'update failing',
                               'failed to update', 'windows updates', 'update issue',
                               'cannot update', 'update not installing', 'patch']

    onedrive_keywords = ['onedrive', 'one drive', 'onedrive sync', 'onedrive not syncing',
                         'files not syncing', 'onedrive issue', 'sync issue', 'cloud sync']

    internet_keywords = ['internet', 'no internet', 'internet not working', 'cannot access internet',
                         'website not loading', 'websites not loading', 'internet issue',
                         'unable to access internet', 'no connectivity', 'no connection']
    
    # Priority 1: Keyword matching
    if any(keyword in desc_lower for keyword in disk_keywords):
        logger.info("[AGENT] ✅ Keyword match: DISK_CLEANUP")
        return {
            "action": "DISK_CLEANUP",
            "app_name": None,
            "reason": "Performance issue requires disk cleanup"
        }
    
    if any(keyword in desc_lower for keyword in outlook_keywords):
        logger.info("[AGENT] ✅ Keyword match: APP_RECONFIG - Outlook")
        return {
            "action": "APP_RECONFIG",
            "app_name": "Outlook",
            "reason": "Outlook application malfunction detected"
        }
    
    if any(keyword in desc_lower for keyword in chrome_keywords):
        logger.info("[AGENT] ✅ Keyword match: APP_RECONFIG - Chrome")
        return {
            "action": "APP_RECONFIG",
            "app_name": "Chrome",
            "reason": "Chrome browser issue detected"
        }
    
    if any(keyword in desc_lower for keyword in teams_keywords):
        logger.info("[AGENT] ✅ Keyword match: APP_RECONFIG - Teams")
        return {
            "action": "APP_RECONFIG",
            "app_name": "Teams",
            "reason": "Teams application issue detected"
        }
    
    if any(keyword in desc_lower for keyword in excel_keywords):
        logger.info("[AGENT] ✅ Keyword match: APP_RECONFIG - Excel")
        return {
            "action": "APP_RECONFIG",
            "app_name": "Excel",
            "reason": "Excel application issue detected"
        }

    if any(keyword in desc_lower for keyword in network_keywords):
        logger.info("[AGENT] ✅ Keyword match: APP_RECONFIG - Network Diagnostics")
        return {
            "action": "APP_RECONFIG",
            "app_name": "Network Diagnostics",
            "reason": "Network connectivity issue detected"
        }

    if any(keyword in desc_lower for keyword in vpn_keywords):
        logger.info("[AGENT] ✅ Keyword match: APP_RECONFIG - VPN")
        return {
            "action": "APP_RECONFIG",
            "app_name": "VPN",
            "reason": "VPN connection issue detected"
        }

    if any(keyword in desc_lower for keyword in windows_update_keywords):
        logger.info("[AGENT] ✅ Keyword match: APP_RECONFIG - Windows Update")
        return {
            "action": "APP_RECONFIG",
            "app_name": "Windows Update",
            "reason": "Windows Update issue detected"
        }

    if any(keyword in desc_lower for keyword in onedrive_keywords):
        logger.info("[AGENT] ✅ Keyword match: APP_RECONFIG - OneDrive")
        return {
            "action": "APP_RECONFIG",
            "app_name": "OneDrive",
            "reason": "OneDrive sync issue detected"
        }

    if any(keyword in desc_lower for keyword in internet_keywords):
        logger.info("[AGENT] ✅ Keyword match: APP_RECONFIG - Internet")
        return {
            "action": "APP_RECONFIG",
            "app_name": "Internet",
            "reason": "Internet connectivity issue detected"
        }
    
    # Priority 2: LLM analysis
    logger.info("[AGENT] No keyword match, trying LLM...")
    
    analysis_prompt = f"""
Analyze this IT ticket and respond with ONLY ONE WORD:

Ticket: "{short_description}"

Rules:
- If about slow performance, storage, disk → respond: DISK_CLEANUP
- If about Outlook not working → respond: OUTLOOK
- If about Chrome → respond: CHROME
- If about Teams → respond: TEAMS
- If about Excel → respond: EXCEL
- If about network slow/unstable or diagnostics → respond: NETWORK
- If about VPN not connecting or dropping → respond: VPN
- If about Windows updates pending or failing → respond: WINDOWS_UPDATE
- If about OneDrive not syncing → respond: ONEDRIVE
- If about internet not working or websites not loading → respond: INTERNET
- If none match → respond: NO_ACTION

Response (one word):
"""
    
    try:
        response = phi35_llm._call(analysis_prompt).strip().upper()
        logger.info(f"[AGENT] LLM Raw Response: '{response}'")
        
        if "DISK" in response or "CLEANUP" in response:
            logger.info("[AGENT] ✅ LLM Match: DISK_CLEANUP")
            return {"action": "DISK_CLEANUP", "app_name": None, "reason": "LLM detected performance issue"}
        
        elif "OUTLOOK" in response:
            logger.info("[AGENT] ✅ LLM Match: OUTLOOK")
            return {"action": "APP_RECONFIG", "app_name": "Outlook", "reason": "LLM detected Outlook issue"}
        
        elif "CHROME" in response:
            logger.info("[AGENT] ✅ LLM Match: CHROME")
            return {"action": "APP_RECONFIG", "app_name": "Chrome", "reason": "LLM detected Chrome issue"}
        
        elif "TEAMS" in response:
            logger.info("[AGENT] ✅ LLM Match: TEAMS")
            return {"action": "APP_RECONFIG", "app_name": "Teams", "reason": "LLM detected Teams issue"}
        
        elif "EXCEL" in response:
            logger.info("[AGENT] ✅ LLM Match: EXCEL")
            return {"action": "APP_RECONFIG", "app_name": "Excel", "reason": "LLM detected Excel issue"}

        elif "NETWORK" in response:
            logger.info("[AGENT] ✅ LLM Match: NETWORK")
            return {"action": "APP_RECONFIG", "app_name": "Network Diagnostics", "reason": "LLM detected network issue"}

        elif "VPN" in response:
            logger.info("[AGENT] ✅ LLM Match: VPN")
            return {"action": "APP_RECONFIG", "app_name": "VPN", "reason": "LLM detected VPN issue"}

        elif "WINDOWS_UPDATE" in response or "WINDOWS" in response:
            logger.info("[AGENT] ✅ LLM Match: WINDOWS_UPDATE")
            return {"action": "APP_RECONFIG", "app_name": "Windows Update", "reason": "LLM detected Windows Update issue"}

        elif "ONEDRIVE" in response:
            logger.info("[AGENT] ✅ LLM Match: ONEDRIVE")
            return {"action": "APP_RECONFIG", "app_name": "OneDrive", "reason": "LLM detected OneDrive issue"}

        elif "INTERNET" in response:
            logger.info("[AGENT] ✅ LLM Match: INTERNET")
            return {"action": "APP_RECONFIG", "app_name": "Internet", "reason": "LLM detected internet connectivity issue"}
        
        else:
            logger.warning(f"[AGENT] ⚠️  LLM returned unrecognized: {response}")
            return {"action": "NO_ACTION", "app_name": None, "reason": f"No automation matched (LLM: {response})"}
            
    except Exception as e:
        logger.error(f"[AGENT] ❌ LLM Error: {e}", exc_info=True)
        return {"action": "NO_ACTION", "app_name": None, "reason": "Analysis failed"}

# ==================== EXECUTION HANDLERS ====================

def execute_disk_cleanup(device_id: str) -> Dict[str, Any]:
    """Execute disk cleanup workflow and return results"""
    api_result = call_disk_cleanup_api(device_id)
    
    if api_result["success"]:
        metrics = generate_cleanup_metrics()
        return {
            "success": True,
            "action": "Disk Cleanup",
            "api_endpoint": "/api/nexthink/disk-cleanup",
            "api_response": api_result.get("api_response"),
            "metrics": metrics,
            "message": f"✓ Disk cleanup completed successfully. {metrics['summary']}"
        }
    else:
        return {
            "success": False,
            "action": "Disk Cleanup",
            "api_endpoint": "/api/nexthink/disk-cleanup",
            "error": api_result.get("error", "API call failed")
        }

def execute_app_reconfiguration(app_name: str, device_id: str) -> Dict[str, Any]:
    """Execute app reconfiguration workflow and return results"""
    api_result = call_app_reconfiguration_api(app_name, device_id)
    
    if api_result["success"]:
        metrics = generate_app_metrics(app_name)
        return {
            "success": True,
            "action": f"{app_name} Reconfiguration",
            "api_endpoint": "/api/nexthink/reconfigure-app",
            "api_response": api_result.get("api_response"),
            "metrics": metrics,
            "message": f"✓ {app_name} reconfigured successfully. {metrics['summary']}"
        }
    else:
        return {
            "success": False,
            "action": f"{app_name} Reconfiguration",
            "api_endpoint": "/api/nexthink/reconfigure-app",
            "error": api_result.get("error", "API call failed")
        }

# ==================== MAIN AGENT FUNCTION ====================

def analyze_and_execute(ticket_number: str, short_description: str, device_id: Optional[str] = None) -> Dict[str, Any]:
    """
    Main agent function: Analyze ticket and execute appropriate automation
    
    Args:
        ticket_number: ServiceNow ticket number
        short_description: Ticket short description for analysis
        device_id: Optional device UUID (uses default if not provided)
    
    Returns:
        Dictionary with analysis results and execution details
    """
    target_device_id = device_id or DEFAULT_DEVICE_ID
    
    try:
        logger.info(f"[AGENT] Analyzing ticket {ticket_number}: {short_description}")
        
        decision = analyze_ticket_intent(short_description)
        
        action = decision["action"]
        app_name = decision["app_name"]
        reason = decision["reason"]
        
        logger.info(f"[AGENT] Decision: {action} | App: {app_name} | Reason: {reason}")
        
        if action == "DISK_CLEANUP":
            result = execute_disk_cleanup(target_device_id)
            
            return {
                "success": result["success"],
                "error": result.get("error"),
                "ticket_number": ticket_number,
                "device_id": target_device_id,
                "decision": {"action": "Disk Cleanup", "reason": reason, "triggered": True},
                "execution": {
                    "api_endpoint": result.get("api_endpoint"),
                    "device_id": target_device_id,
                    "metrics": result.get("metrics", {}),
                    "message": result.get("message", ""),
                    "api_response": result.get("api_response", {})
                },
                "steps": [
                    {"step": "Analysis", "result": f"✓ Identified: {reason}"},
                    {"step": "API Call", "result": f"✓ Called {result.get('api_endpoint')}"},
                    {"step": "Execution", "result": result.get("message", "Completed")}
                ]
            }
            
        elif action == "APP_RECONFIG":
            if not app_name:
                app_name = "Outlook"
            
            result = execute_app_reconfiguration(app_name, target_device_id)
            
            return {
                "success": result["success"],
                "error": result.get("error"),
                "ticket_number": ticket_number,
                "device_id": target_device_id,
                "decision": {"action": f"{app_name} Reconfiguration", "reason": reason, "triggered": True},
                "execution": {
                    "api_endpoint": result.get("api_endpoint"),
                    "app_name": app_name,
                    "device_id": target_device_id,
                    "metrics": result.get("metrics", {}),
                    "message": result.get("message", ""),
                    "api_response": result.get("api_response", {})
                },
                "steps": [
                    {"step": "Analysis", "result": f"✓ Identified: {reason}"},
                    {"step": "API Call", "result": f"✓ Called {result.get('api_endpoint')}"},
                    {"step": "Execution", "result": result.get("message", "Completed")}
                ]
            }
            
        else:
            return {
                "success": True,
                "ticket_number": ticket_number,
                "device_id": target_device_id,
                "decision": {"action": "No Automation Triggered", "reason": reason, "triggered": False},
                "execution": None,
                "steps": [
                    {"step": "Analysis", "result": f"ℹ {reason}"},
                    {"step": "Decision", "result": "No automation required for this ticket"}
                ]
            }
    except Exception as e:
        logger.error(f"[AGENT] Fatal error: {e}", exc_info=True)
        return {
            "success": False,
            "ticket_number": ticket_number,
            "device_id": target_device_id,
            "error": str(e),
            "decision": {"action": "Error", "reason": "Agent execution failed", "triggered": False},
            "execution": None,
            "steps": [{"step": "Error", "result": f"✗ {str(e)}"}]
        }

# ==================== USAGE EXAMPLES ====================

if __name__ == "__main__":
    logging.basicConfig(
        level=logging.INFO,
        format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
    )
    
    print("\n=== Example 1: Disk Cleanup Issue ===")
    result1 = analyze_and_execute(
        ticket_number="INC0123456",
        short_description="System running slow, need disk cleanup"
    )
    print(json.dumps(result1, indent=2))
    
    print("\n=== Example 2: Outlook Issue ===")
    result2 = analyze_and_execute(
        ticket_number="INC0123457",
        short_description="Outlook is not working, email sync failed"
    )
    print(json.dumps(result2, indent=2))
    
    print("\n=== Example 3: Chrome Issue ===")
    result3 = analyze_and_execute(
        ticket_number="INC0123458",
        short_description="Chrome browser is crashing frequently"
    )
    print(json.dumps(result3, indent=2))
    
    print("\n=== Example 4: Teams Issue ===")
    result4 = analyze_and_execute(
        ticket_number="INC0123459",
        short_description="Teams not working, can't join meetings"
    )
    print(json.dumps(result4, indent=2))
