FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8001

WORKDIR /app

# OpenCV headless runtime libraries
RUN apt-get update && apt-get install -y --no-install-recommends \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY scripts ./scripts
COPY models/LICENSES.md ./models/LICENSES.md
RUN python scripts/download_models.py

COPY engine ./engine
COPY app ./app

RUN useradd --create-home --uid 10001 face && chown -R face /app
USER face

EXPOSE 8001

# One process: the rate limits and single-use challenges are kept in memory.
# MODEL_WORKERS sets how many checks run at the same time.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8001} --workers 1 --proxy-headers"]
