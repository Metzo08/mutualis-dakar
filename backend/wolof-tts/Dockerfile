FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    OMP_NUM_THREADS=4 \
    MKL_NUM_THREADS=4

RUN apt-get update \
    && apt-get install -y --no-install-recommends libsndfile1 curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu -r /app/requirements.txt

COPY server.py /app/server.py

EXPOSE 5005

HEALTHCHECK --interval=20s --timeout=5s --start-period=180s --retries=5 \
    CMD curl -fsS http://127.0.0.1:5005/health || exit 1

CMD ["python", "/app/server.py"]
