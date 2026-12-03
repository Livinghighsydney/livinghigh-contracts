# Living High contracts API (Railway)
FROM python:3.14-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
# Chromium prints the PDF of contracts made from editor templates (services/render_service.py).
# Liberation = same widths as Arial/Times/Courier; Noto CJK = the Chinese templates.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# libatomic1: Playwright's own Node needs it and the slim image doesn't have it.
RUN apt-get update     && apt-get install -y --no-install-recommends libatomic1 fonts-liberation fonts-noto-cjk     && playwright install --with-deps chromium     && rm -rf /var/lib/apt/lists/*
COPY app ./app
COPY seed.py ./seed.py
# Railway sets $PORT. One worker: the send queue and live updates run inside the app process.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
