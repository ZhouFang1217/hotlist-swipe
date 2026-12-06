FROM python:3.12-slim

WORKDIR /app
ENV APP_ENV=production \
    BIND_HOST=0.0.0.0 \
    PORT=8080 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

COPY --chown=65532:65532 server.py zhihu_comment_evidence.py zhihu_takeaways.py ./
COPY --chown=65532:65532 prototype/ ./prototype/
COPY --chown=65532:65532 explore/ ./explore/

USER 65532:65532
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:' + os.environ['PORT'] + '/healthz', timeout=2).close()"]
CMD ["python", "server.py"]
