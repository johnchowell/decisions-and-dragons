FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DND_HOST=0.0.0.0 \
    DND_PORT=8080 \
    DND_LORE_FILE=/var/lib/dnd/campaign-lore.json

WORKDIR /app

COPY pyproject.toml ./
COPY decisions_and_dragons ./decisions_and_dragons

RUN groupadd -g 1654 app && useradd -u 1654 -g 1654 -m -s /usr/sbin/nologin app \
    && mkdir -p /var/lib/dnd && chown -R 1654:1654 /app /var/lib/dnd

USER 1654:1654
EXPOSE 8080

ENTRYPOINT ["python", "-m", "decisions_and_dragons"]
