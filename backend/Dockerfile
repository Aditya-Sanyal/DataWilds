FROM python:3.11-slim

WORKDIR /app

COPY pyproject.toml ./
COPY datawilds ./datawilds

RUN pip install --no-cache-dir . && mkdir -p /app/data

ENV DATAWILDS_DATA_DIR=/app/data

EXPOSE 8000

CMD ["uvicorn", "datawilds.main:app", "--host", "0.0.0.0", "--port", "8000"]
