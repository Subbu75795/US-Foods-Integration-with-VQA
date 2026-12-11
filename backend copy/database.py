import os
import logging
from dotenv import load_dotenv

# Load environment variables if not already loaded
load_dotenv()

logger = logging.getLogger("Database")
# Configure logger if it doesn't have handlers (to avoid meaningful logs being lost if imported before main app config)
if not logger.handlers:
    logging.basicConfig(level=logging.INFO)

class PyMssqlCursorWrapper:
    def __init__(self, cursor):
        self.cursor = cursor

    def execute(self, query, params=None):
        # Convert pyodbc '?' placeholders to pymssql '%s'
        if query and '?' in query:
            query = query.replace('?', '%s')
        
        # pymssql expects params as a tuple/list, same as pyodbc
        return self.cursor.execute(query, params)

    def executemany(self, query, params_list):
        if query and '?' in query:
            query = query.replace('?', '%s')
        return self.cursor.executemany(query, params_list)

    def fetchall(self):
        return self.cursor.fetchall()

    def fetchone(self):
        return self.cursor.fetchone()

    def close(self):
        self.cursor.close()

    @property
    def rowcount(self):
        return self.cursor.rowcount

    def __getattr__(self, name):
        return getattr(self.cursor, name)

class PyMssqlConnectionWrapper:
    def __init__(self, conn):
        self.conn = conn

    def cursor(self):
        return PyMssqlCursorWrapper(self.conn.cursor())

    def commit(self):
        self.conn.commit()

    def close(self):
        self.conn.close()

def get_db_connection():
    """
    Get a database connection using available drivers.
    Priority:
    1. pymssql (Pure Python-ish, easier for Linux) - Wrapped to mimic pyodbc
    2. pyodbc (Standard, requires OS drivers)
    """
    
    server = os.getenv('MSSQL_SERVER', '')
    database = os.getenv('MSSQL_DATABASE', 'vqa_logs')
    user = os.getenv('MSSQL_USER', '')
    password = os.getenv('MSSQL_PASSWORD', '')
    
    # ---------------------------------------------------------
    # STRATEGY 1: Try pymssql (Preferred for simple Linux deploy)
    # ---------------------------------------------------------
    try:
        import pymssql
        
        # Parse server string for pymssql (it dislikes 'tcp:' prefix and wants port separately)
        # Format: tcp:server.address,1433 -> server.address
        clean_server = server.replace("tcp:", "")
        port = 1433
        
        if "," in clean_server:
            parts = clean_server.split(",")
            clean_server = parts[0]
            if len(parts) > 1 and parts[1].isdigit():
                port = int(parts[1])
        
        # Azure SQL with pymssql often requires 'user@server' format
        # Extract short server name (first part of dbsustainability.database.windows.net -> dbsustainability)
        db_user = user
        if 'database.windows.net' in clean_server and '@' not in user:
            short_server_name = clean_server.split('.')[0]
            db_user = f"{user}@{short_server_name}"
            logger.info(f"Adjusted user to '{db_user}' for Azure SQL/pymssql compatibility")

        logger.info(f"Connecting with pymssql to {clean_server}:{port}...")
        
        conn = pymssql.connect(
            server=clean_server,
            user=db_user,
            password=password,
            database=database,
            port=port,
            charset='UTF-8',
            as_dict=True 
        )
        logger.info("Successfully connected using pymssql (wrapped)")
        return PyMssqlConnectionWrapper(conn)
        
    except ImportError:
        logger.debug("pymssql not installed, skipping.")
    except Exception as e:
        logger.warning(f"Failed to connect with pymssql: {e}")

    # ---------------------------------------------------------
    # STRATEGY 2: Try pyodbc (Standard Windows/Enterprise)
    # ---------------------------------------------------------
    try:
        import pyodbc
        
        drivers_to_try = [
            "ODBC Driver 18 for SQL Server",
            "ODBC Driver 17 for SQL Server",
            "SQL Server"
        ]
        
        for driver in drivers_to_try:
            try:
                conn_str = (
                    f"DRIVER={{{driver}}};"
                    f"SERVER={server};"
                    f"DATABASE={database};"
                    f"UID={user};"
                    f"PWD={password};"
                    f"Encrypt=yes;"
                    f"TrustServerCertificate=yes;"
                    f"Connection Timeout=30;"
                )
                conn = pyodbc.connect(conn_str, timeout=30)
                logger.info(f"Successfully connected using pyodbc with driver '{driver}'")
                return conn
            except Exception as e:
                logger.debug(f"Failed pyodbc driver '{driver}': {e}")
                continue
                
    except ImportError:
        logger.error("pyodbc not installed.")
    except Exception as e:
        logger.error(f"pyodbc connection failed: {e}")

    raise Exception("Could not connect to database. Please install 'pymssql' (recommended for Linux) or configure ODBC drivers for 'pyodbc'.")
