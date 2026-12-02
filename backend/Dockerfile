FROM python:3.12-slim-bookworm

WORKDIR /app

# pg_dump para las copias de seguridad automaticas; la version debe ser igual o mayor a la de la base (16)
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
    && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/pgdg.gpg \
    && echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client-16 \
    && rm -rf /var/lib/apt/lists/*

# Instalamos uv
RUN pip install --no-cache-dir uv

# Variables de entorno para uv y Python
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PYTHONUNBUFFERED=1

# Copiamos solo los manifiestos primero para aprovechar la cache de Docker:
# si no cambian las dependencias, no se reinstalan en cada build
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-install-project --no-dev

# Ahora sí copiamos el código de la app
COPY . .

# Instalamos el propio proyecto (por si tiene entry points o se importa como paquete)
RUN uv sync --frozen --no-dev

# El venv de uv queda en /app/.venv — lo ponemos al frente del PATH
ENV PATH="/app/.venv/bin:$PATH"

EXPOSE 8000

# Aplica las migraciones pendientes antes de levantar la API
CMD ["sh", "-c", "alembic upgrade head && uvicorn main:app --host 0.0.0.0 --port 8000"]