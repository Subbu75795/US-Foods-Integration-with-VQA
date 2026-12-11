import os
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger
import requests
from requests.auth import HTTPBasicAuth
import re
import logging
from threading import Lock
from datetime import datetime
import pyodbc
from config import PHI_API_URL, PHI_MODEL_NAME


# Setup logging
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)


# ========================
# CONFIGURATION
# ========================

# Microsoft Graph API Configuration (loaded from backend copy/.env)
TENANT_ID = os.getenv('MAIL_TENANT_ID', 'f5791d91-daca-4d28-8700-680f7a2f8b6a')
CLIENT_ID = os.getenv('MAIL_CLIENT_ID', '')
CLIENT_SECRET = os.getenv('MAIL_CLIENT_SECRET', '')
MONITORED_EMAIL = os.getenv('MAIL_MONITORED_EMAIL', 'ravula.reddy3@lwpcoe.com')

# ServiceNow Configuration (loaded from backend copy/.env)
SN_INSTANCE = os.getenv('SN_INSTANCE', 'wiprodemo4')
SN_USERNAME = os.getenv('SERVICENOW_USERNAME', '')
SN_PASSWORD = os.getenv('SERVICENOW_PASSWORD', '')
RP_SYS_ID = os.getenv('SN_RP_SYS_ID', '')
SEARCH_CONTEXT_CONFIG_ID = os.getenv('SN_SEARCH_CONTEXT_CONFIG_ID', '')
X_USERTOKEN = os.getenv('SN_X_USERTOKEN', '')
X_TRANSACTION_SOURCE = "Interface=Web,Interface-Type=Classic Environment,Interface-Name=Core UI"

# Phi-3.5 AI Configuration - imported from config.py

# Database Configuration
DB_CONFIG = {
    'server': os.getenv('MSSQL_SERVER', ''),
    'user': os.getenv('MSSQL_USER', ''),
    'password': os.getenv('MSSQL_PASSWORD', ''),
    'database': os.getenv('MSSQL_DATABASE', 'vqa_logs')
}

# Auto-Reply Configuration
AUTO_REPLY_ENABLED = True
MIN_KB_ARTICLES_FOR_REPLY = 0  # Even if no KB, send reply (changed from 1)
REPLY_ONLY_PRIORITIES = [2, 3, 4]  # Don't auto-reply to critical issues (priority 1)
GENERATE_RESOLUTION_STEPS = True  # NEW: Generate resolution steps if KB not found

# Global State
processing_lock = Lock()
scheduler = BackgroundScheduler()


# ========================
# DATABASE FUNCTIONS
# ========================

def get_db_connection():
    """Create database connection"""
    try:
        conn_str = (
            f"DRIVER={{SQL Server}};"
            f"SERVER={DB_CONFIG['server']};"
            f"DATABASE={DB_CONFIG['database']};"
            f"UID={DB_CONFIG['user']};"
            f"PWD={DB_CONFIG['password']};"
            f"Encrypt=yes;"
            f"TrustServerCertificate=yes;"
            f"Connection Timeout=30;"
        )
        connection = pyodbc.connect(conn_str, timeout=30)
        return connection
    except Exception as e:
        logger.error(f"[Database] Connection error: {e}")
        return None


def init_database():
    """Initialize database table for tracking processed emails"""
    try:
        # Connect to the database
        connection = get_db_connection()
        if not connection:
            return False
        
        cursor = connection.cursor()
        
        # Create table with reply tracking
        create_table_query = """
        IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='processed_emails' AND xtype='U')
        BEGIN
            CREATE TABLE processed_emails (
                id INT IDENTITY(1,1) PRIMARY KEY,
                email_id VARCHAR(255) NOT NULL UNIQUE,
                sender_email VARCHAR(255),
                subject VARCHAR(MAX),
                received_date DATETIME,
                category VARCHAR(100),
                priority INT,
                ticket_number VARCHAR(100),
                kb_articles_count INT,
                reply_sent BIT DEFAULT 0,
                resolution_steps_generated BIT DEFAULT 0,
                processing_status VARCHAR(50),
                error_message VARCHAR(MAX),
                processed_at DATETIME DEFAULT GETDATE()
            );
            CREATE INDEX idx_email_id ON processed_emails (email_id);
            CREATE INDEX idx_ticket_number ON processed_emails (ticket_number);
            CREATE INDEX idx_processed_at ON processed_emails (processed_at);
        END
        """
        
        cursor.execute(create_table_query)
        connection.commit()
        cursor.close()
        connection.close()
        logger.info("[Database] ✓ Table created/verified successfully")
        return True
        
    except Exception as e:
        logger.error(f"[Database] ✗ Init error: {e}")
        return False


def is_email_processed(email_id):
    """Check if email has already been processed"""
    try:
        connection = get_db_connection()
        if not connection:
            return False
        
        cursor = connection.cursor()
        query = "SELECT id FROM processed_emails WHERE email_id = ?"
        cursor.execute(query, (email_id,))
        result = cursor.fetchone()
        
        cursor.close()
        connection.close()
        
        return result is not None
        
    except Exception as e:
        logger.error(f"[Database] ✗ Check error: {e}")
        return False


def mark_email_processed(email_data):
    """Mark email as processed in database"""
    try:
        connection = get_db_connection()
        if not connection:
            return False
        
        cursor = connection.cursor()
        
        insert_query = """
        IF NOT EXISTS (SELECT 1 FROM processed_emails WHERE email_id = ?)
        INSERT INTO processed_emails 
        (email_id, sender_email, subject, received_date, category, priority, 
         ticket_number, kb_articles_count, reply_sent, resolution_steps_generated, processing_status, error_message)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """
        
        cursor.execute(insert_query, (
            email_data.get('email_id'),
            email_data.get('email_id'), # Param for IF NOT EXISTS check
            email_data.get('sender'),
            email_data.get('subject'),
            email_data.get('received_date'),
            email_data.get('category'),
            email_data.get('priority'),
            email_data.get('ticket_number'),
            email_data.get('kb_articles_count', 0),
            email_data.get('reply_sent', False),
            email_data.get('resolution_steps_generated', False),
            email_data.get('status', 'success'),
            email_data.get('error')
        ))
        
        connection.commit()
        rows_affected = cursor.rowcount
        cursor.close()
        connection.close()
        
        if rows_affected > 0:
            logger.info(f"[Database] ✓ Email marked as processed: {email_data.get('email_id')[:20]}...")
            return True
        else:
            logger.warning(f"[Database] ⚠️ Email already exists in DB: {email_data.get('email_id')[:20]}...")
            return False
        
    except Exception as e:
        logger.error(f"[Database] ✗ Insert error: {e}")
        return False


def mark_email_processing_started(email_id, sender, subject):
    """Mark email as being processed IMMEDIATELY to prevent duplicates"""
    try:
        connection = get_db_connection()
        if not connection:
            return False
        
        cursor = connection.cursor()
        
        # Insert with 'processing' status immediately
        insert_query = """
        IF NOT EXISTS (SELECT 1 FROM processed_emails WHERE email_id = ?)
        INSERT INTO processed_emails 
        (email_id, sender_email, subject, processing_status, processed_at)
        VALUES (?, ?, ?, 'processing', GETDATE())
        """
        
        cursor.execute(insert_query, (email_id, email_id, sender, subject))
        connection.commit()
        rows_affected = cursor.rowcount
        
        cursor.close()
        connection.close()
        
        if rows_affected > 0:
            logger.info(f"[Database] ✓ Email marked as processing: {email_id[:20]}...")
            return True
        else:
            logger.warning(f"[Database] ⚠️ Email already being processed: {email_id[:20]}...")
            return False
        
    except Exception as e:
        logger.error(f"[Database] ✗ Insert error: {e}")
        return False


def get_processed_emails(limit=100):
    """Get list of processed emails from database"""
    try:
        connection = get_db_connection()
        if not connection:
            return []
        
        # pyodbc cursor doesn't support dictionary=True directly usually, but we can convert
        # or just use tuples. For now, let's assume we need to fetch and convert to dict if needed.
        # But wait, the original code used dictionary=True.
        # Let's use a row_factory or just fetchall and zip with description.
        
        cursor = connection.cursor()
        query = f"""
        SELECT TOP {limit} email_id, sender_email, subject, received_date, category, priority,
               ticket_number, kb_articles_count, reply_sent, resolution_steps_generated, processing_status, processed_at
        FROM processed_emails
        ORDER BY processed_at DESC
        """
        cursor.execute(query)
        columns = [column[0] for column in cursor.description]
        results = [dict(zip(columns, row)) for row in cursor.fetchall()]
        
        cursor.close()
        connection.close()
        
        return results
        
    except Exception as e:
        logger.error(f"[Database] ✗ Query error: {e}")
        return []


# ========================
# MICROSOFT GRAPH API FUNCTIONS
# ========================

def get_graph_token():
    """Get Microsoft Graph API access token"""
    url = f"https://login.microsoftonline.com/{TENANT_ID}/oauth2/v2.0/token"
    data = {
        'grant_type': 'client_credentials',
        'client_id': CLIENT_ID,
        'client_secret': CLIENT_SECRET,
        'scope': 'https://graph.microsoft.com/.default',
    }
    try:
        response = requests.post(url, data=data, timeout=10)
        token = response.json().get('access_token')
        if token:
            logger.info("[Graph Token] ✓ Access token obtained")
        return token
    except Exception as e:
        logger.error(f"[Graph Token] ✗ Error: {e}")
        return None


def get_unread_emails(user_email, top=10):
    """Fetch unread emails from inbox"""
    token = get_graph_token()
    if not token:
        return None, 'Failed to obtain access token'
    
    url = f"https://graph.microsoft.com/v1.0/users/{user_email}/mailFolders/inbox/messages?$filter=isRead eq false&$top={top}&$orderby=receivedDateTime desc"
    headers = {
        'Authorization': f'Bearer {token}',
        'Content-Type': 'application/json'
    }
    
    try:
        resp = requests.get(url, headers=headers, timeout=15)
        if resp.status_code == 200:
            emails = resp.json().get('value', [])
            logger.info(f"[Graph API] Fetched {len(emails)} unread emails")
            return emails, None
        else:
            logger.error(f"[Graph API] Error: {resp.status_code}")
            return None, f"Error: {resp.status_code}"
    except Exception as e:
        logger.error(f"[Graph API] Exception: {e}")
        return None, str(e)


def mark_email_as_read(user_email, message_id):
    """Mark an email as read"""
    token = get_graph_token()
    if not token:
        return False
    
    url = f"https://graph.microsoft.com/v1.0/users/{user_email}/messages/{message_id}"
    headers = {
        'Authorization': f'Bearer {token}',
        'Content-Type': 'application/json'
    }
    data = {'isRead': True}
    
    try:
        resp = requests.patch(url, headers=headers, json=data, timeout=10)
        return resp.status_code == 200
    except Exception as e:
        logger.error(f"[Graph API] Mark read error: {e}")
        return False


def send_reply_email(user_email, message_id, reply_body, original_subject):
    """Send reply email using Microsoft Graph API"""
    token = get_graph_token()
    if not token:
        logger.error("[Reply Email] ✗ Failed to get access token")
        return False
    
    url = f"https://graph.microsoft.com/v1.0/users/{user_email}/messages/{message_id}/reply"
    headers = {
        'Authorization': f'Bearer {token}',
        'Content-Type': 'application/json'
    }
    
    # Format reply body with HTML
    html_body = f"""
    <html>
    <body style="font-family: 'Segoe UI', Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px;">
        <div style="background: #000000; padding: 20px; border-radius: 8px 8px 0 0;">
            <h2 style="color: white; margin: 0;">IT Service Desk - Ticket Created</h2>
        </div>
        <div style="background: #f9f9f9; padding: 20px; border: 1px solid #e0e0e0; border-top: none;">
            {reply_body.replace(chr(10), '<br>')}
        </div>
        <div style="margin-top: 20px; padding: 15px; background: #fff3cd; border-left: 4px solid #ffc107; border-radius: 4px;">
            <p style="margin: 0; font-size: 13px; color: #856404;">
                <strong>⚡ Quick Tip:</strong> Try the resolution steps above first - they often resolve the issue quickly!
            </p>
        </div>
        <hr style="border: none; border-top: 1px solid #ddd; margin: 20px 0;">
        <p style="font-size: 12px; color: #666; margin: 10px 0;">
            <strong>Automated Response</strong><br>
            This is an automated reply from the IT Service Desk system.<br>
            Our team will review your ticket and respond within 24-48 hours.<br>
            For urgent issues, please contact the Service Desk directly at <a href="tel:+911234567890">+91-123-456-7890</a>
        </p>
        <p style="font-size: 11px; color: #999; margin-top: 15px;">
            © 2025 IT Service Desk | Powered by AI Agent
        </p>
    </body>
    </html>
    """
    
    email_body = {
        "message": {
            "body": {
                "contentType": "HTML",
                "content": html_body
            }
        },
        "comment": ""
    }
    
    try:
        resp = requests.post(url, headers=headers, json=email_body, timeout=15)
        
        if resp.status_code == 202:  # 202 Accepted is success
            logger.info(f"[Reply Email] ✓ Reply sent successfully")
            return True
        else:
            logger.error(f"[Reply Email] ✗ Error: {resp.status_code} - {resp.text}")
            return False
    except Exception as e:
        logger.error(f"[Reply Email] ✗ Exception: {e}")
        return False


# ========================
# AI & SERVICENOW FUNCTIONS
# ========================

def analyze_with_phi(email_subject, email_body):
    """Analyze email with Phi-3.5"""
    try:
        prompt = f"""Analyze this support email and extract key information.

Subject: {email_subject}
Body: {email_body}

Provide response in EXACT format:
CATEGORY: [Hardware/Software/Network/Access/Other]
PRIORITY: [1-Critical/2-High/3-Medium/4-Low]
SHORT_DESC: [One-line summary, max 100 chars]
DESCRIPTION: [Technical description, max 300 chars]
"""
        response = requests.post(
            PHI_API_URL,
            headers={'Content-Type': 'application/json'},
            json={
                "model": PHI_MODEL_NAME,
                "messages": [
                    {"role": "system", "content": "You are an IT support ticket classification assistant."},
                    {"role": "user", "content": prompt}
                ],
                "temperature": 0.3,
                "max_tokens": 400
            },
            timeout=15
        )
        
        if response.ok:
            content = response.json().get("choices", [{}])[0].get("message", {}).get("content", "")
            logger.info(f"[Phi-3.5] ✓ Analysis complete")
            return parse_phi_response(content)
        else:
            logger.error(f"[Phi-3.5] ✗ API Error: {response.status_code}")
            return None
    except Exception as e:
        logger.error(f"[Phi-3.5] ✗ Exception: {e}")
        return None


def parse_phi_response(response_text):
    """Parse Phi-3.5 response"""
    result = {'category': 'Other', 'priority': 3, 'short_description': '', 'description': ''}
    
    lines = response_text.strip().split('\n')
    for line in lines:
        if 'CATEGORY:' in line.upper():
            result['category'] = line.split(':', 1)[1].strip()
        elif 'PRIORITY:' in line.upper():
            priority_str = line.split(':', 1)[1].strip()
            match = re.search(r'\d+', priority_str)
            if match:
                result['priority'] = int(match.group())
        elif 'SHORT_DESC:' in line.upper():
            result['short_description'] = line.split(':', 1)[1].strip()[:100]
        elif 'DESCRIPTION:' in line.upper():
            result['description'] = line.split(':', 1)[1].strip()[:300]
    
    return result


def generate_resolution_steps(category, issue_description, email_subject):
    """Generate troubleshooting steps using Phi-3.5 when KB articles are not available"""
    try:
        prompt = f"""You are an expert IT support technician. Generate practical troubleshooting steps for this issue.

Issue Category: {category}
Subject: {email_subject}
Description: {issue_description}

Provide 4-5 clear, actionable troubleshooting steps that users can try themselves. Format exactly as:

STEP 1: [Brief title]
- [Detailed instruction]
- [What to look for]

STEP 2: [Brief title]
- [Detailed instruction]
- [What to look for]

(Continue for all steps)

FINAL: If the above steps don't work, please wait for our team to contact you with further assistance.

Keep language clear and non-technical where possible. Each step should take 2-3 minutes.
"""
        
        response = requests.post(
            PHI_API_URL,
            headers={'Content-Type': 'application/json'},
            json={
                "model": PHI_MODEL_NAME,
                "messages": [
                    {"role": "system", "content": "You are a helpful IT support technician providing clear troubleshooting steps."},
                    {"role": "user", "content": prompt}
                ],
                "temperature": 0.7,
                "max_tokens": 600
            },
            timeout=20
        )
        
        if response.ok:
            content = response.json().get("choices", [{}])[0].get("message", {}).get("content", "")
            logger.info(f"[Phi-3.5 Steps] ✓ Generated resolution steps")
            return content.strip()
        else:
            logger.error(f"[Phi-3.5 Steps] ✗ API Error: {response.status_code}")
            return None
    except Exception as e:
        logger.error(f"[Phi-3.5 Steps] ✗ Exception: {e}")
        return None


def generate_reply_with_phi(sender_name, subject, kb_articles, resolution_steps, ticket_number, category, priority):
    """Generate professional email reply using Phi-3.5"""
    try:
        # Prepare KB article summaries or resolution steps
        content_section = ""
        
        if resolution_steps:
            # Prioritize resolution steps over KB articles
            content_section = f"\n\nTroubleshooting Steps:\n{resolution_steps[:2000]}"  # Limit resolution steps too
        elif kb_articles:
            content_section = "\n\nRelevant Knowledge Base Articles:\n"
            for idx, article in enumerate(kb_articles[:3], 1):
                # Smart truncation: limit to 600 chars per article to prevent API errors
                # This allows 3 articles * 600 chars = 1800 chars total
                article_content = article['content']
                if len(article_content) > 600:
                    # Truncate at sentence boundary if possible
                    truncated = article_content[:600]
                    last_period = truncated.rfind('.')
                    if last_period > 400:  # Only use sentence boundary if it's not too early
                        article_content = truncated[:last_period + 1] + "..."
                    else:
                        article_content = truncated + "..."
                
                content_section += f"{idx}. {article['title']}\n{article_content}\n\n"
        
        priority_map = {1: "Critical", 2: "High", 3: "Medium", 4: "Low"}
        priority_text = priority_map.get(priority, "Medium")
        
        # Extract sender first name
        sender_first_name = sender_name.split()[0] if sender_name else 'User'
        
        # Prepare step 4 instruction
        step4_instruction = 'Provides the EXACT troubleshooting steps below - include ALL steps word-for-word' if resolution_steps else 'Mentions the KB articles that might help'
        
        # Prepare critical section
        critical_section = f'CRITICAL: You MUST include these EXACT troubleshooting steps in your response (copy them word-for-word):\n{resolution_steps}' if resolution_steps else content_section
        
        prompt = f"""You are an IT support assistant. Generate a professional email reply.

Sender: {sender_name}
Original Subject: {subject}
Ticket Number: {ticket_number}
Category: {category}
Priority: {priority_text}

Write a professional email that:
1. Greets the user by name (Mr./Ms. {sender_first_name})
2. Thanks them for contacting support and confirms ticket {ticket_number} was created
3. States this is a {priority_text} priority issue
4. {step4_instruction}
5. Encourages them to try the steps and assures the team is working on it
6. Keep it concise (max 250 words)
7. Professional, friendly tone
8. End with "Best regards, IT Service Desk"

{critical_section}

Format as plain text (no HTML tags, no ** bold markers, no markdown).
"""
        
        response = requests.post(
            PHI_API_URL,
            headers={'Content-Type': 'application/json'},
            json={
                "model": PHI_MODEL_NAME,
                "messages": [
                    {"role": "system", "content": "You are a professional IT support email assistant. Write clear, helpful, and empathetic responses. Always include troubleshooting steps exactly as provided."},
                    {"role": "user", "content": prompt}
                ],
                "temperature": 0.7,
                "max_tokens": 600
            },
            timeout=20
        )
        
        if response.ok:
            content = response.json().get("choices", [{}])[0].get("message", {}).get("content", "")
            logger.info(f"[Phi-3.5 Reply] ✓ Generated reply email")
            return content.strip()
        else:
            logger.error(f"[Phi-3.5 Reply] ✗ API Error: {response.status_code}")
            return None
    except Exception as e:
        logger.error(f"[Phi-3.5 Reply] ✗ Exception: {e}")
        return None


def search_kb_articles(search_term, top=3):
    """Search ServiceNow Knowledge Base with improved content extraction"""
    url = f"https://{SN_INSTANCE}.service-now.com/api/now/aisa/search?sysparm_limit={top}"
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
        
        if response.status_code == 200:
            result = response.json()
            search_results = result.get("result", {}).get("search", {}).get("searchResults", [])
            
            articles = []
            for item in search_results[:top]:
                title_raw = item.get("title", "No Title")
                title = re.sub(r"</?highlight>", "", title_raw, flags=re.IGNORECASE)
                
                # Improved: Check multiple fields for content
                content = "No Content"
                category = "Unknown"
                
                for col in item.get("columns", []):
                    field_name = col.get("fieldName")
                    value = col.get("value", "")
                    
                    # Priority order: text > description > short_description
                    if field_name == "text" and value:
                        content = value
                    elif field_name == "description" and content == "No Content" and value:
                        content = value
                    elif field_name == "short_description" and content == "No Content" and value:
                        content = value
                    elif field_name == "kb_category":
                        category = col.get("displayValue", "Unknown")
                
                # Don't truncate - keep full content for resolution steps
                articles.append({
                    "title": title,
                    "content": content,
                    "category": category
                })
            
            logger.info(f"[KB Search] ✓ Found {len(articles)} articles")
            return articles
        else:
            logger.error(f"[KB Search] ✗ Error: {response.status_code}")
            return []
    except Exception as e:
        logger.error(f"[KB Search] ✗ Exception: {e}")
        return []


def verify_user_in_servicenow(email):
    """Verify if user exists in ServiceNow"""
    url = f"https://{SN_INSTANCE}.service-now.com/api/now/table/sys_user"
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    params = {
        "sysparm_query": f"email={email}",
        "sysparm_limit": 1,
        "sysparm_fields": "sys_id,name,email,active"
    }
    
    try:
        response = requests.get(
            url,
            headers=headers,
            params=params,
            auth=HTTPBasicAuth(SN_USERNAME, SN_PASSWORD),
            timeout=10
        )
        
        if response.status_code == 200:
            result = response.json().get("result", [])
            if result and len(result) > 0:
                user = result[0]
                if user.get("active") == "true":
                    logger.info(f"[ServiceNow] ✓ User verified: {user.get('name')}")
                    return {"verified": True, "user": user}
                else:
                    logger.warning(f"[ServiceNow] ⚠️ User inactive: {email}")
                    return {"verified": False, "reason": "inactive"}
            else:
                logger.warning(f"[ServiceNow] ⚠️ User not found: {email}")
                return {"verified": False, "reason": "not_found"}
        else:
            logger.error(f"[ServiceNow] ✗ Verification error: {response.status_code}")
            return {"verified": False, "reason": "api_error"}
    except Exception as e:
        logger.error(f"[ServiceNow] ✗ Verification exception: {e}")
        return {"verified": False, "reason": "exception"}


def send_authentication_failure_email(user_email, message_id, sender_name, original_subject):
    """Send email when user is not authenticated in ServiceNow"""
    token = get_graph_token()
    if not token:
        logger.error("[Auth Failure Email] ✗ Failed to get access token")
        return False
    
    url = f"https://graph.microsoft.com/v1.0/users/{user_email}/messages/{message_id}/reply"
    headers = {
        'Authorization': f'Bearer {token}',
        'Content-Type': 'application/json'
    }
    
    reply_body = f"""Dear {sender_name},

Thank you for contacting the IT Service Desk.

Unfortunately, we could not authenticate your email address in our system. To ensure security and proper ticket tracking, we can only process requests from registered users.

Please contact your IT administrator or HR department to:
1. Verify your email is registered in our system
2. Ensure your account is active
3. Request access if you're a new employee

If you believe this is an error, please contact the Service Desk directly at:
📞 Phone: +91-123-456-7890
📧 Email: wiprodemo4@service-now.com

We apologize for any inconvenience.

Best regards,
IT Service Desk"""
    
    html_body = f"""
    <html>
    <body style="font-family: 'Segoe UI', Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px;">
        <div style="background: linear-gradient(135deg, #e74c3c 0%, #c0392b 100%); padding: 20px; border-radius: 8px 8px 0 0;">
            <h2 style="color: white; margin: 0;">⚠️ Authentication Required</h2>
        </div>
        <div style="background: #f9f9f9; padding: 20px; border: 1px solid #e0e0e0; border-top: none;">
            {reply_body.replace(chr(10), '<br>')}
        </div>
        <hr style="border: none; border-top: 1px solid #ddd; margin: 20px 0;">
        <p style="font-size: 12px; color: #666; margin: 10px 0;">
            <strong>Automated Security Response</strong><br>
            This is an automated reply from the IT Service Desk system.<br>
            Your request could not be processed due to authentication requirements.
        </p>
        <p style="font-size: 11px; color: #999; margin-top: 15px;">
            © 2025 IT Service Desk | Automated Security Response
        </p>
    </body>
    </html>
    """
    
    email_body = {
        "message": {
            "body": {
                "contentType": "HTML",
                "content": html_body
            }
        },
        "comment": ""
    }
    
    try:
        resp = requests.post(url, headers=headers, json=email_body, timeout=15)
        if resp.status_code == 202:
            logger.info(f"[Auth Failure Email] ✓ Authentication failure email sent")
            return True
        else:
            logger.error(f"[Auth Failure Email] ✗ Error: {resp.status_code}")
            return False
    except Exception as e:
        logger.error(f"[Auth Failure Email] ✗ Exception: {e}")
        return False


def create_servicenow_incident(sender_email, short_description, description, priority, category, kb_articles, resolution_steps=None):
    """Create ServiceNow incident"""
    url = f"https://{SN_INSTANCE}.service-now.com/api/now/table/incident"
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    
    additional_info = ""
    
    # Add KB articles if available
    if kb_articles:
        additional_info += "\n\n=== Knowledge Base Articles ===\n"
        for idx, article in enumerate(kb_articles, 1):
            additional_info += f"{idx}. {article['title']}\n   {article['content'][:300]}...\n\n"
    
    # Add generated resolution steps if available
    if resolution_steps:
        additional_info += "\n\n=== Generated Troubleshooting Steps ===\n"
        additional_info += resolution_steps
    
    data = {
        "caller_id": sender_email,
        "short_description": short_description,
        "description": description + additional_info,
        "urgency": priority,
        "impact": priority,
        "category": category,
        "assignment_group": "Service Desk",
        "state": "1",
        "contact_type": "email"
    }
    
    try:
        response = requests.post(
            url,
            headers=headers,
            json=data,
            auth=HTTPBasicAuth(SN_USERNAME, SN_PASSWORD),
            timeout=15
        )
        
        if response.status_code == 201:
            ticket = response.json().get("result", {})
            ticket_number = ticket.get("number")
            logger.info(f"[ServiceNow] ✓ Created ticket: {ticket_number}")
            return {"success": True, "ticket_number": ticket_number, "sys_id": ticket.get("sys_id")}
        else:
            logger.error(f"[ServiceNow] ✗ Error: {response.status_code}")
            return {"success": False, "error": response.text}
    except Exception as e:
        logger.error(f"[ServiceNow] ✗ Exception: {e}")
        return {"success": False, "error": str(e)}


# ========================
# EMAIL PROCESSING WORKFLOW
# ========================

def process_email(email):
    """Process a single email through agentic workflow with auto-reply"""
    email_id = email.get('id')
    sender = email.get('from', {}).get('emailAddress', {}).get('address', 'unknown')
    sender_name = email.get('from', {}).get('emailAddress', {}).get('name', sender.split('@')[0])
    subject = email.get('subject', 'No Subject')
    body = email.get('body', {}).get('content', '')
    received_date = email.get('receivedDateTime', '')
    
    logger.info(f"\n{'='*60}")
    logger.info(f"[Email] From: {sender_name} <{sender}>")
    logger.info(f"[Email] Subject: {subject}")
    logger.info(f"{'='*60}")
    
    # NEW: Mark as processing IMMEDIATELY to prevent duplicates
    if not mark_email_processing_started(email_id, sender, subject):
        logger.warning(f"[Email] Already being processed, skipping: {email_id[:20]}...")
        return False
    
    # STEP 1: Verify user in ServiceNow (NEW)
    logger.info("[STEP 1/8] Verifying user in ServiceNow...")
    user_verification = verify_user_in_servicenow(sender)
    
    if not user_verification.get("verified"):
        logger.warning(f"[STEP 1/8] ✗ User not verified: {user_verification.get('reason')}")
        
        # Send authentication failure email
        auth_email_sent = send_authentication_failure_email(
            MONITORED_EMAIL, email_id, sender_name, subject
        )
        
        # Mark email as read to prevent reprocessing
        mark_email_as_read(MONITORED_EMAIL, email_id)
        logger.info("[STEP 1/8] ✓ Email marked as read (unverified user)")
        
        # Log in database
        mark_email_processed({
            'email_id': email_id,
            'sender': sender,
            'sender_name': sender_name,
            'subject': subject,
            'received_date': received_date,
            'status': 'user_not_verified',
            'error': f"User verification failed: {user_verification.get('reason')}",
            'reply_sent': auth_email_sent,
            'resolution_steps_generated': False
        })
        
        logger.info(f"{'='*60}")
        logger.info(f"[Summary] User: NOT VERIFIED ({user_verification.get('reason')})")
        logger.info(f"[Summary] Auth Email: {'SENT' if auth_email_sent else 'FAILED'}")
        logger.info(f"{'='*60}\n")
        
        return False
    
    logger.info(f"[STEP 1/8] ✓ User verified: {user_verification['user']['name']}")
    
    # STEP 2: Analyze with Phi-3.5
    logger.info("[STEP 2/8] Analyzing email with AI...")
    analysis = analyze_with_phi(subject, body[:1000])
    
    if not analysis:
        logger.error("[STEP 2/8] ✗ Failed to analyze")
        mark_email_processed({
            'email_id': email_id,
            'sender': sender,
            'sender_name': sender_name,
            'subject': subject,
            'received_date': received_date,
            'status': 'analysis_failed',
            'error': 'AI analysis failed',
            'reply_sent': False,
            'resolution_steps_generated': False
        })
        return False
    
    logger.info(f"[STEP 2/8] ✓ Category: {analysis['category']}, Priority: {analysis['priority']}")
    
    # STEP 3: Search KB
    logger.info(f"[STEP 3/8] Searching Knowledge Base...")
    kb_articles = search_kb_articles(analysis['short_description'] or subject)
    logger.info(f"[STEP 3/8] ✓ Found {len(kb_articles)} KB articles")
    
    # STEP 4: Generate resolution steps if KB not found
    resolution_steps = None
    resolution_steps_generated = False
    
    if len(kb_articles) == 0 and GENERATE_RESOLUTION_STEPS:
        logger.info("[STEP 4/8] Generating AI resolution steps...")
        resolution_steps = generate_resolution_steps(
            analysis['category'],
            analysis['description'] or body[:500],
            subject
        )
        
        if resolution_steps:
            logger.info("[STEP 4/8] ✓ Resolution steps generated")
            resolution_steps_generated = True
        else:
            logger.warning("[STEP 4/8] ⚠️ Failed to generate resolution steps")
    else:
        logger.info("[STEP 4/8] ⏭️ KB articles found, skipping resolution step generation")
    
    # STEP 5: Create Ticket
    logger.info("[STEP 5/8] Creating ServiceNow ticket...")
    ticket_result = create_servicenow_incident(
        sender_email=sender,
        short_description=analysis['short_description'] or subject[:100],
        description=analysis['description'] or body[:500],
        priority=analysis['priority'],
        category=analysis['category'],
        kb_articles=kb_articles,
        resolution_steps=resolution_steps
    )
    
    ticket_number = None
    if ticket_result.get('success'):
        ticket_number = ticket_result['ticket_number']
        logger.info(f"[STEP 5/8] ✓ Ticket created: {ticket_number}")
    else:
        logger.error(f"[STEP 5/8] ✗ Failed to create ticket: {ticket_result.get('error')}")
    
    # STEP 6: Generate and send auto-reply
    reply_sent = False
    if (AUTO_REPLY_ENABLED and 
        ticket_number and 
        (len(kb_articles) >= MIN_KB_ARTICLES_FOR_REPLY or resolution_steps_generated) and
        analysis['priority'] in REPLY_ONLY_PRIORITIES):
        
        logger.info("[STEP 6/8] Generating AI-powered auto-reply...")
        reply_content = generate_reply_with_phi(
            sender_name, 
            subject, 
            kb_articles, 
            resolution_steps,
            ticket_number,
            analysis['category'],
            analysis['priority']
        )
        
        if reply_content:
            logger.info("[STEP 6/8] Sending reply email...")
            reply_sent = send_reply_email(MONITORED_EMAIL, email_id, reply_content, subject)
            
            if reply_sent:
                logger.info("[STEP 6/8] ✓ Auto-reply sent successfully")
            else:
                logger.warning("[STEP 6/8] ⚠️ Failed to send auto-reply")
        else:
            logger.warning("[STEP 6/8] ⚠️ Failed to generate reply content")
    else:
        skip_reason = []
        if not AUTO_REPLY_ENABLED:
            skip_reason.append("disabled")
        if not ticket_number:
            skip_reason.append("no ticket")
        if len(kb_articles) < MIN_KB_ARTICLES_FOR_REPLY and not resolution_steps_generated:
            skip_reason.append("no KB/resolution steps")
        if analysis['priority'] not in REPLY_ONLY_PRIORITIES:
            skip_reason.append(f"priority {analysis['priority']} excluded")
        
        logger.info(f"[STEP 6/8] ⏭️ Skipping auto-reply: {', '.join(skip_reason) if skip_reason else 'conditions not met'}")
    
    # STEP 7: Mark email as read
    logger.info("[STEP 7/8] Marking email as read...")
    mark_email_as_read(MONITORED_EMAIL, email_id)
    logger.info("[STEP 7/8] ✓ Email marked as read")
    
    # STEP 8: Save to database
    logger.info("[STEP 8/8] Saving to database...")
    email_data = {
        'email_id': email_id,
        'sender': sender,
        'sender_name': sender_name,
        'subject': subject,
        'received_date': received_date,
        'category': analysis.get('category'),
        'priority': analysis.get('priority'),
        'ticket_number': ticket_number,
        'kb_articles_count': len(kb_articles),
        'reply_sent': reply_sent,
        'resolution_steps_generated': resolution_steps_generated,
        'status': 'success' if ticket_result.get('success') else 'ticket_failed',
        'error': ticket_result.get('error') if not ticket_result.get('success') else None
    }
    
    mark_email_processed(email_data)
    logger.info("[STEP 8/8] ✓ Processing complete")
    
    logger.info(f"{'='*60}")
    logger.info(f"[Summary] Ticket: {ticket_number or 'FAILED'}")
    logger.info(f"[Summary] KB Articles: {len(kb_articles)}")
    logger.info(f"[Summary] Resolution Steps: {'GENERATED' if resolution_steps_generated else 'NOT NEEDED'}")
    logger.info(f"[Summary] Reply: {'SENT' if reply_sent else 'NOT SENT'}")
    logger.info(f"{'='*60}\n")
    
    return True


def poll_emails():
    """Poll emails and process them"""
    with processing_lock:
        logger.info(f"\n[Monitor] 📧 Polling inbox: {MONITORED_EMAIL}")
        logger.info(f"[Monitor] 🕐 Time: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
        
        emails, error = get_unread_emails(MONITORED_EMAIL, top=10)
        
        if error:
            logger.error(f"[Monitor] ✗ Error fetching emails: {error}")
            return
        
        if not emails:
            logger.info("[Monitor] ✓ No unread emails found")
            return
        
        logger.info(f"[Monitor] 📬 Found {len(emails)} unread email(s)")
        
        processed_count = 0
        skipped_count = 0
        
        for idx, email in enumerate(emails, 1):
            email_id = email.get('id')
            
            logger.info(f"\n[Monitor] Processing email {idx}/{len(emails)}...")
            
            # Check if already processed
            if is_email_processed(email_id):
                logger.info(f"[Monitor] ⏭️  Email already processed, skipping...")
                mark_email_as_read(MONITORED_EMAIL, email_id)
                skipped_count += 1
                continue
            
            try:
                success = process_email(email)
                if success:
                    processed_count += 1
            except Exception as e:
                logger.error(f"[Monitor] ✗ Error processing email: {e}")
                # Mark as processed to prevent infinite loop
                mark_email_processed({
                    'email_id': email_id,
                    'sender': 'error',
                    'sender_name': 'error',
                    'subject': 'Processing error',
                    'status': 'error',
                    'error': str(e),
                    'reply_sent': False,
                    'resolution_steps_generated': False
                })
                continue
        
        logger.info(f"\n[Monitor] 📊 Summary: {processed_count} processed, {skipped_count} skipped")


def start_email_monitor():
    """Start the email monitoring scheduler"""
    logger.info("\n" + "="*60)
    logger.info("🚀 STARTING EMAIL MONITORING SYSTEM")
    logger.info("="*60)
    
    # Initialize database
    logger.info("[Init] Initializing database...")
    if init_database():
        logger.info("[Init] ✓ Database ready")
    else:
        logger.error("[Init] ✗ Database initialization failed")
        return False
    
    # Start scheduler
    scheduler.add_job(
        func=poll_emails,
        trigger=IntervalTrigger(minutes=5),
        id='email_polling_job',
        name='Email Inbox Monitor',
        replace_existing=True
    )
    scheduler.start()
    
    logger.info(f"[Config] Monitored Email: {MONITORED_EMAIL}")
    logger.info(f"[Config] Polling Interval: 5 minutes")
    logger.info(f"[Config] Auto-Reply: {'ENABLED' if AUTO_REPLY_ENABLED else 'DISABLED'}")
    logger.info(f"[Config] Generate Resolution Steps: {'ENABLED' if GENERATE_RESOLUTION_STEPS else 'DISABLED'}")
    logger.info(f"[Config] Min KB Articles for Reply: {MIN_KB_ARTICLES_FOR_REPLY}")
    logger.info(f"[Config] Reply Priorities: {REPLY_ONLY_PRIORITIES}")
    logger.info("="*60)
    logger.info("✅ Email monitor is now running!")
    logger.info("="*60 + "\n")
    
    return True


def stop_email_monitor():
    """Stop the email monitoring scheduler"""
    if scheduler.running:
        scheduler.shutdown()
        logger.info("\n[Scheduler] ✓ Email monitor stopped")
        return True
    return False


def get_monitor_status():
    """Get monitoring status"""
    jobs = scheduler.get_jobs()
    processed_emails = get_processed_emails(limit=100)
    processed_count = len(processed_emails)
    
    # Count emails with replies sent
    reply_count = sum(1 for email in processed_emails if email.get('reply_sent'))
    resolution_count = sum(1 for email in processed_emails if email.get('resolution_steps_generated'))
    
    status = {
        'status': 'running' if scheduler.running else 'stopped',
        'monitored_email': MONITORED_EMAIL,
        'polling_interval': '5 minutes',
        'total_processed_emails': processed_count,
        'total_replies_sent': reply_count,
        'total_resolution_steps_generated': resolution_count,
        'auto_reply_enabled': AUTO_REPLY_ENABLED,
        'generate_resolution_steps': GENERATE_RESOLUTION_STEPS,
        'next_run': str(jobs[0].next_run_time) if jobs else None,
        'recent_emails': processed_emails[:10]  # Last 10 processed
    }
    
    return status


# ========================
# MAIN EXECUTION
# ========================

if __name__ == "__main__":
    try:
        # Start the monitor
        start_email_monitor()
        
        # Run initial check immediately
        logger.info("[Main] Running initial email check...")
        poll_emails()
        
        # Keep the script running
        logger.info("[Main] Press Ctrl+C to stop the monitor\n")
        
        while True:
            import time
            time.sleep(60)  # Sleep for 1 minute between status checks
            
    except KeyboardInterrupt:
        logger.info("\n[Main] Received shutdown signal...")
        stop_email_monitor()
        logger.info("[Main] ✓ System stopped gracefully")
    except Exception as e:
        logger.error(f"[Main] ✗ Fatal error: {e}")
        stop_email_monitor()