import os
import requests
from requests.auth import HTTPBasicAuth
import re

# Setup credentials
SN_INSTANCE = os.environ.get("SN_INSTANCE", "wiprodemo4")
SN_USERNAME = os.environ.get("SN_KBA_USERNAME", os.environ.get("SERVICENOW_USERNAME", ""))
SN_PASSWORD = os.environ.get("SN_KBA_PASSWORD", os.environ.get("SERVICENOW_PASSWORD", ""))

RP_SYS_ID = os.environ.get("SN_RP_SYS_ID", "3f1dd0320a0a0b99000a53f7604a2ef9")
SEARCH_CONTEXT_CONFIG_ID = os.environ.get("SN_SEARCH_CONTEXT_CONFIG_ID", "2056f9de67621010b3d782f45685efd0")
X_USERTOKEN = os.environ.get("SN_X_USERTOKEN", "")
X_TRANSACTION_SOURCE = "Interface=Web,Interface-Type=Classic Environment,Interface-Name=Core UI"

search_term = "System going BSOD every time"
print(f"[INFO] Sending search request for term: '{search_term}'")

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

    print(f"[INFO] Status Code: {response.status_code}")
    result = response.json()

    search_results = result.get("result", {}).get("search", {}).get("searchResults", [])

    top_articles = []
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

        top_articles.append({
            "title": title,
            "content": content,
            "category": category
        })

    print("\n[✅] Top Articles:\n")
    for idx, article in enumerate(top_articles, 1):
        print(f"#{idx} Title: {article['title']}")
        print(f"   Category: {article['category']}")
        print(f"   Content:\n{article['content']}\n")

except Exception as e:
    print(f"[🚨] Exception occurred: {str(e)}")
