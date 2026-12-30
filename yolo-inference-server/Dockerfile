FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    YOLO_MODEL_PATH=/app/models/yolo26n.pt \
    YOLO_CONFIG_DIR=/tmp/Ultralytics

WORKDIR /app

# Runtime libs required by OpenCV and Pillow
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

# Install CPU PyTorch first to keep the Cloud Run container lean
RUN pip install --no-cache-dir \
    torch torchvision --index-url https://download.pytorch.org/whl/cpu

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Copy app and model weights folder (place yolo26n.pt in ./models/yolo26n.pt before building)
COPY app.py ./
COPY models ./models

# Run as non-root user
RUN useradd -m -u 1001 appuser \
    && mkdir -p /tmp/Ultralytics \
    && chown -R appuser:appuser /app /tmp/Ultralytics
USER appuser

EXPOSE 8080

CMD ["sh", "-c", "uvicorn app:app --host 0.0.0.0 --port ${PORT:-8080}"]
