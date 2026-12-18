# The frontend build is the same on every processor, so it never needs emulation.
FROM --platform=$BUILDPLATFORM node:24-alpine AS frontend
WORKDIR /build
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Packages are installed here, so PyMuPDF's C headers stay out of the final image.
FROM python:3.12-slim AS packages
COPY backend/requirements.txt .
RUN pip install --no-cache-dir --target=/packages -r requirements.txt \
    && rm -rf /packages/pymupdf/mupdf-devel /packages/bin

# Not Alpine: PyMuPDF has no Alpine package for ARM, such as Apple Silicon.
FROM python:3.12-slim
WORKDIR /app
ENV PYTHONPATH=/packages PYTHONUNBUFFERED=1
COPY --from=packages /packages /packages
COPY backend/app backend/app
COPY --from=frontend /build/dist frontend/dist
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "backend.app.main:app", "--host", "0.0.0.0", "--port", "8000"]
