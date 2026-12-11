import os
import requests
from requests.auth import HTTPBasicAuth

BASE_URL = os.getenv("SERVICENOW_BASE_URL", "https://wiprodemo4.service-now.com")
AUTH = HTTPBasicAuth(os.getenv("SERVICENOW_USERNAME", ""), os.getenv("SERVICENOW_PASSWORD", ""))

def get_open_tickets_by_email(email):
    STATE_MAP = {
        "1": "New",
        "2": "In Progress",
        "3": "On Hold",
        "6": "Resolved",
        "7": "Closed"
    }

    URGENCY_MAP = {
        "1": "High",
        "2": "Medium",
        "3": "Low"
    }

    PRIORITY_MAP = {
        "1": "Critical",
        "2": "High",
        "3": "Moderate",
        "4": "Low"
    }

    # Get user sys_id by email
    user_resp = requests.get(
        f"{BASE_URL}/api/now/table/sys_user",
        auth=AUTH,
        headers={"Accept": "application/json"},
        params={"sysparm_query": f"email={email}", "sysparm_fields": "sys_id"}
    )

    results = user_resp.json().get("result", [])
    if not results:
        return []

    sys_id = results[0]["sys_id"]

    # Fetch incidents for the user where state != Closed
    incident_resp = requests.get(
        f"{BASE_URL}/api/now/table/incident",
        auth=AUTH,
        headers={"Accept": "application/json"},
        params={
            "sysparm_query": f"caller_id={sys_id}^state!=7",
            "sysparm_fields": "number,short_description,state,opened_at,urgency,priority,category",
            "sysparm_limit": 50
        }
    )

    incidents = []
    for i in incident_resp.json().get("result", []):
        incidents.append({
            "number": i.get("number"),
            "short_description": i.get("short_description"),
            "state": STATE_MAP.get(i.get("state"), i.get("state")),
            "opened_at": i.get("opened_at"),
            "urgency": URGENCY_MAP.get(i.get("urgency"), i.get("urgency")),
            "priority": PRIORITY_MAP.get(i.get("priority"), i.get("priority")),
            "category": i.get("category", "N/A")
        })

    return incidents

def search_users(keyword):
    # Build a dynamic query
    query = f"nameLIKE{keyword}^ORemailLIKE{keyword}^ORemployee_numberLIKE{keyword}"
    url = f"{BASE_URL}/api/now/table/sys_user"
    params = {
        "sysparm_query": query,
        "sysparm_fields": "name,email,employee_number,u_nexthink_device",
        "sysparm_limit": 20  # Limit results
    }

    response = requests.get(url, auth=AUTH, headers={"Accept": "application/json"}, params=params)
    results = response.json().get("result", [])

    users = []
    for user in results:
        users.append({
            "name": user.get("name", "N/A"),
            "email": user.get("email", "N/A"),
            "employee_number": user.get("employee_number", "N/A"),
            "nexthink_device": user.get("u_nexthink_device", "")
        })
    return users

def close_incident_with_worknotes(incident_number, work_notes):
    # 1. Get the incident sys_id by number
    incident_resp = requests.get(
        f"{BASE_URL}/api/now/table/incident",
        auth=AUTH,
        headers={"Accept": "application/json"},
        params={
            "sysparm_query": f"number={incident_number}",
            "sysparm_fields": "sys_id"
        }
    )

    result = incident_resp.json().get("result", [])
    if not result:
        return {"error": "Incident not found"}

    sys_id = result[0]["sys_id"]

    # 2. Update the incident
    update_payload = {
        "work_notes": work_notes,
        "state": "7",  # Closed
        "close_code": "Solved (Permanently)",  # Optional but often required
        "close_notes": work_notes  # Optional
    }

    update_resp = requests.patch(
        f"{BASE_URL}/api/now/table/incident/{sys_id}",
        auth=AUTH,
        headers={"Accept": "application/json", "Content-Type": "application/json"},
        json=update_payload
    )

    if update_resp.status_code in [200, 204]:
        return {"message": f"Incident {incident_number} closed successfully"}
    else:
        return {
            "error": "Failed to update incident",
            "details": update_resp.text
        }



def create_incident_for_user(email, ticket_fields):
    """
    Create a new incident ticket for a user by email
    
    Args:
        email: User's email address
        ticket_fields: Dictionary with ticket data (short_description, category, priority, urgency, etc.)
    
    Returns:
        dict: Created ticket data or error message
    """
    # Get user sys_id by email
    user_resp = requests.get(
        f"{BASE_URL}/api/now/table/sys_user",
        auth=AUTH,
        headers={"Accept": "application/json"},
        params={"sysparm_query": f"email={email}", "sysparm_fields": "sys_id"}
    )
    
    results = user_resp.json().get("result", [])
    if not results:
        return {"error": "User not found"}
    
    sys_id = results[0]["sys_id"]
    
    # Prepare payload
    payload = {
        "caller_id": sys_id,
        **ticket_fields  # Merge fields from frontend
    }
    
    # Create incident
    create_resp = requests.post(
        f"{BASE_URL}/api/now/table/incident",
        auth=AUTH,
        headers={"Accept": "application/json", "Content-Type": "application/json"},
        json=payload
    )
    
    if create_resp.status_code in [200, 201]:
        return {"success": True, "ticket": create_resp.json().get("result")}
    else:
        return {"error": "Failed to create ticket", "details": create_resp.text}


