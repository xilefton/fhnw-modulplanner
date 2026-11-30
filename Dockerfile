FROM python:3.12-alpine
WORKDIR /app
COPY server.py .
COPY static ./static
ARG APP_VERSION=dev
ENV DATA_DIR=/data PORT=8000 PYTHONUNBUFFERED=1 APP_VERSION=${APP_VERSION}
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8000/api/version || exit 1
CMD ["python", "server.py"]
