import logging
import os
from apscheduler.schedulers.background import BackgroundScheduler
import atexit
import pyodbc
from datetime import datetime
import json
import threading
import requests


def get_logger(name="AppLogger"):
    """
    Simple logger with file and console output
    Logs all levels (DEBUG, INFO, WARNING, ERROR, CRITICAL)
    """
    logger = logging.getLogger(name)
    logger.setLevel(logging.INFO)

    if not logger.handlers:
        # File handler for all logs
        file_handler = logging.FileHandler(LOG_FILE_PATH)
        
        # Console handler
        console_handler = logging.StreamHandler()

        # Formatter matching the parse_log_line format
        formatter = logging.Formatter(
            "%(asctime)s - %(levelname)s - %(lineno)d - %(funcName)s - %(module)s - %(message)s"
        )

        file_handler.setFormatter(formatter)
        console_handler.setFormatter(formatter)

        logger.addHandler(file_handler)
        logger.addHandler(console_handler)

        # Datadog Handler
        datadog_token = 'pub071c27de17e76331a8ce7e497cb142d3'
        datadog_handler = DatadogHandler(datadog_token)
        datadog_handler.setFormatter(formatter)
        logger.addHandler(datadog_handler)

    return logger


class DatadogHandler(logging.Handler):
    def __init__(self, client_token, site='ap1.datadoghq.com', service='ai-voice-analysis-backend', env='production'):
        super().__init__()
        self.client_token = client_token
        self.url = f"https://http-intake.logs.{site}/v1/input/{client_token}"
        self.service = service
        self.env = env

    def emit(self, record):
        try:
            log_entry = self.prepare_log_entry(record)
            # Send log in a separate thread to avoid blocking the main application
            threading.Thread(target=self.send_to_datadog, args=(log_entry,), daemon=True).start()
        except Exception:
            self.handleError(record)

    def prepare_log_entry(self, record):
        return {
            "message": self.format(record),
            "status": record.levelname.lower(),
            "ddsource": "python",
            "service": self.service,
            "env": self.env,
            "logger": {
                "name": record.name,
                "module": record.module,
                "funcName": record.funcName,
                "lineno": record.lineno
            }
        }

    def send_to_datadog(self, log_entry):
        try:
            requests.post(self.url, json=log_entry, timeout=5)
        except Exception:
            # Silent fail for production logging
            pass


# MSSQL Configuration
MSSQL_CONFIG = {
    "server": os.getenv('MSSQL_SERVER', ''),
    "user": os.getenv('MSSQL_USER', ''),
    "password": os.getenv('MSSQL_PASSWORD', ''),
    "database": os.getenv('MSSQL_DATABASE', 'vqa_logs')
}

# Determine absolute path for log file (works cross-platform)
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
LOG_FILE_PATH = os.path.join(BASE_DIR, "app_logs.log")


def parse_log_line(line):
    """
    Parse log line into structured format
    Format: "2025-10-03 12:34:56,789 - INFO - 45 - myfunc - mymodule - message"
    """
    try:
        parts = line.strip().split(" - ", 5)
        if len(parts) != 6:
            return None

        timestamp = datetime.strptime(parts[0], "%Y-%m-%d %H:%M:%S,%f")
        level = parts[1]
        lineno = int(parts[2])
        func_name = parts[3]
        module = parts[4]
        message = parts[5]

        return (timestamp, level, lineno, func_name, module, message)
    except Exception:
        return None


def push_logs_to_db():
    """
    Push logs from file to MySQL database and clear the file
    """
    if not os.path.exists(LOG_FILE_PATH):
        print(f"[INFO] Log file not found: {LOG_FILE_PATH}")
        return

    with open(LOG_FILE_PATH, "r") as f:
        log_lines = f.readlines()

    parsed_logs = [parse_log_line(line) for line in log_lines if parse_log_line(line)]

    if not parsed_logs:
        print("[INFO] No valid logs to push.")
        return

    try:
        from database import get_db_connection
        conn = get_db_connection()
        cursor = conn.cursor()

        # ✅ Table name - change this once to update everywhere
        table_name = "livecall_logs"

        # Create table if it doesn't exist
        create_table_query = f"""
        IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='{table_name}' AND xtype='U')
        BEGIN
            CREATE TABLE [{table_name}] (
                [id] INT IDENTITY(1,1) PRIMARY KEY,
                [timestamp] DATETIME NOT NULL,
                [level] VARCHAR(20) NOT NULL,
                [lineno] INT,
                [func_name] VARCHAR(100),
                [module] VARCHAR(100),
                [message] VARCHAR(MAX),
                [created_at] DATETIME DEFAULT GETDATE()
            );
            CREATE INDEX [idx_timestamp] ON [{table_name}] ([timestamp]);
            CREATE INDEX [idx_level] ON [{table_name}] ([level]);
            CREATE INDEX [idx_func_name] ON [{table_name}] ([func_name]);
        END
        """
        cursor.execute(create_table_query)
        conn.commit()

        # Insert logs
        insert_query = f"""
        INSERT INTO [{table_name}] ([timestamp], [level], [lineno], [func_name], [module], [message])
        VALUES (?, ?, ?, ?, ?, ?)
        """

        # Prepare data for executemany
        # pyodbc expects a list of tuples/lists
        cursor.executemany(insert_query, parsed_logs)
        conn.commit()
        cursor.close()
        conn.close()

        # Clear log file after successful push
        open(LOG_FILE_PATH, "w").close()

        print(f"[SUCCESS] Pushed {len(parsed_logs)} logs to database table: {table_name} and cleared the log file at {datetime.now()}")

    except Exception as e:
        print(f"[ERROR] Error pushing logs to database: {e}")
        print(f"[WARNING] Log file NOT cleared due to database error")


# ============================================
# ✅ APScheduler Setup - Auto-start
# ============================================
def start_log_scheduler():
    """
    Initialize and start the APScheduler for periodic log shipping
    """
    try:
        scheduler = BackgroundScheduler(daemon=True)
        
        # Schedule log push every 50 minutes (3000 seconds)
        # Change to 3600 for hourly, 60 for every minute
        scheduler.add_job(
            func=push_logs_to_db,
            trigger='interval',
            seconds=3000,  
            id='log_shipping_job',
            name='Ship logs to MySQL',
            replace_existing=True
        )
        
        scheduler.start()
        print(f"[SUCCESS] APScheduler started - pushing logs every 3000 seconds (50 minutes)")
        
        # Register graceful shutdown
        atexit.register(lambda: scheduler.shutdown(wait=True))
        
        return scheduler
        
    except Exception as e:
        print(f"[ERROR] Failed to start log scheduler: {e}")
        return None


# Auto-start the scheduler when module is imported
log_scheduler = start_log_scheduler()
